import Foundation
#if canImport(FoundationNetworking)
import FoundationNetworking
#endif
#if !SKIP && canImport(GoogleSignIn) && canImport(UIKit)
import GoogleSignIn
import UIKit
#endif

enum NativeAuthProvider: String, Codable, Hashable {
    case apple
    case google
}

struct NativeAuthenticatedUser: Decodable {
    let id: String?
    let email: String?
    let name: String?
}

struct NativeGoogleIdentityToken {
    let token: String
    let name: String?
    let email: String?
}

enum NativeAuthErrorKind: String, CaseIterable, Equatable {

    case cancelled

    case notConfigured

    case unavailable

    case inProgress
    case timedOut

    case network

    case server

    case rejected

    case invalidResponse

    case noCredential

    case providerFailed
    case unknown
}

struct NativeAuthError: LocalizedError {
    let message: String
    let kind: NativeAuthErrorKind
    let serverMessage: String

    init(message: String, kind: NativeAuthErrorKind = .unknown, serverMessage: String = "") {
        self.message = message
        self.kind = kind
        self.serverMessage = serverMessage
    }

    var errorDescription: String? {
        message
    }
}

private struct NativeSocialSignInRequest: Encodable {
    struct IdentityToken: Encodable {
        struct User: Encodable {
            struct Name: Encodable {
                let firstName: String?
                let lastName: String?
            }

            let name: Name?
            let email: String?
        }

        let token: String
        let nonce: String?
        let accessToken: String?
        let user: User?
    }

    let provider: NativeAuthProvider
    let callbackURL: String
    let disableRedirect: Bool
    let idToken: IdentityToken
}

private struct NativeSocialSignInResponse: Decodable {
    struct Session: Decodable {
        let user: NativeAuthenticatedUser?
    }

    let user: NativeAuthenticatedUser?
    let session: Session?
    let error: String?
    let message: String?
}

private struct NativeCurrentSessionResponse: Decodable {
    struct Session: Decodable {
        let user: NativeAuthenticatedUser?
    }

    let user: NativeAuthenticatedUser?
    let session: Session?
}

private struct NativeDeleteUserResponse: Decodable {
    let success: Bool?
    let error: String?
    let message: String?
}

private struct NativeAuthProvidersResponse: Decodable {
    let providers: NativeAuthProviderList?
}

private struct NativeAuthProviderList: Decodable {
    let ids: [String]

    init(from decoder: Decoder) throws {
        let container = try decoder.singleValueContainer()
        if let ids = try? container.decode([String].self) {
            self.ids = ids
            return
        }
        if let providers = try? container.decode([NativeAuthProviderDescriptor].self) {
            self.ids = providers.compactMap(\.id)
            return
        }
        if let providers = try? container.decode([String: NativeAuthIgnoredProviderValue].self) {
            self.ids = providers.keys.sorted()
            return
        }
        self.ids = []
    }
}

private struct NativeAuthProviderDescriptor: Decodable {
    let id: String?

    enum CodingKeys: String, CodingKey {
        case id
        case provider
        case providerId
        case name
    }

    init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        id = try Self.decodeFirstString(
            from: container,
            keys: [.id, .provider, .providerId, .name]
        )
    }

    private static func decodeFirstString(
        from container: KeyedDecodingContainer<CodingKeys>,
        keys: [CodingKeys]
    ) throws -> String? {
        for key in keys {
            if let value = try container.decodeIfPresent(String.self, forKey: key) {
                return value
            }
        }
        return nil
    }
}

private struct NativeAuthIgnoredProviderValue: Decodable {
    init(from decoder: Decoder) throws {}
}

enum NativeAppleCode {
    static let header = "X-Conclave-Apple-Code"

    static func text(_ data: Data?) -> String? {
        guard let data, let code = String(data: data, encoding: .utf8) else { return nil }
        let trimmed = code.trimmingCharacters(in: .whitespacesAndNewlines)
        return trimmed.isEmpty ? nil : trimmed
    }
}

enum NativeAuthCookiePolicy {
    static func isAuthCookieName(_ name: String) -> Bool {
        let normalized = name.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        return normalized.contains("better-auth") ||
            normalized.contains("session") ||
            normalized.contains("auth")
    }

    static func cookieDomainMatchesHost(cookieDomain rawDomain: String?, targetHost rawHost: String?) -> Bool {
        guard let host = normalizedHost(rawHost) else { return false }
        guard let domain = normalizedHost(rawDomain) else { return true }
        return host == domain ||
            host.hasSuffix(".\(domain)") ||
            domain.hasSuffix(".\(host)")
    }

    private static func normalizedHost(_ value: String?) -> String? {
        let normalized = value?
            .trimmingCharacters(in: CharacterSet(charactersIn: ".").union(.whitespacesAndNewlines))
            .lowercased() ?? ""
        return normalized.isEmpty ? nil : normalized
    }
}

struct NativeAuthHTTPResult {
    let data: Data
    let statusCode: Int
    let setCookieHeaders: [String]

    init(data: Data, statusCode: Int, setCookieHeaders: [String] = []) {
        self.data = data
        self.statusCode = statusCode
        self.setCookieHeaders = setCookieHeaders
    }
}

@MainActor
final class NativeAuthCookieTransaction {
    let epoch: Int
    private var batches: [(URL, [String])] = []

    init(epoch: Int) {
        self.epoch = epoch
    }

    func stage(_ result: NativeAuthHTTPResult, url: URL) {
        batches.append((url, result.setCookieHeaders))
    }

    func cookieHeader(for url: URL) -> String? {
        #if SKIP
        return NativeAuthSessionBridge.pendingCookieHeader(
            setCookieHeaders: batches.flatMap { $0.1 }, forURL: url.absoluteString)
        #else
        var cookies: [String: HTTPCookie] = [:]
        for batch in batches {
            for header in batch.1 {
                for cookie in HTTPCookie.cookies(withResponseHeaderFields: ["Set-Cookie": header], for: batch.0) {
                    cookies[cookie.name] = cookie
                }
            }
        }
        return HTTPCookie.requestHeaderFields(with: Array(cookies.values))["Cookie"]
        #endif
    }

    func commit() throws {
        try NativeAuthService.requireAuthenticationEpoch(epoch)
        for batch in batches {
            NativeAuthService.commitCookieHeaders(batch.1, url: batch.0)
        }
    }
}

#if SKIP
private struct AndroidNativeHTTPResponse: Decodable {
    let statusCode: Int
    let body: String
    let setCookieHeaders: [String]
}
#endif

enum NativeAuthService {
    @MainActor private(set) static var authenticationEpoch = 0
    #if os(macOS) && !SKIP
    @MainActor static var testAuthRequest: ((URLRequest) async throws -> NativeAuthHTTPResult)? = nil
    #endif

    @MainActor
    @discardableResult
    static func beginAuthentication() -> Int {
        authenticationEpoch += 1
        return authenticationEpoch
    }

    @MainActor
    static func requireAuthenticationEpoch(_ epoch: Int) throws {
        guard epoch == authenticationEpoch, !Task.isCancelled else {
            throw NativeAuthError(message: "Sign-in cancelled.", kind: .cancelled)
        }
    }

    @MainActor
    static func fetchEnabledProviders() async throws -> Set<NativeAuthProvider> {
        guard let baseURL = resolveAppBaseURL(),
              let url = authURL(path: "/api/auth/providers", baseURL: baseURL) else {
            throw NativeAuthError(message: "Authentication server is not configured.", kind: .notConfigured)
        }

        var request = URLRequest(url: url)
        request.httpMethod = "GET"
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        prepareAuthRequest(&request, url: url)

        let result = try await performAuthRequest(request, url: url)
        let data = result.data

        guard (200...299).contains(result.statusCode) else {
            throw NativeAuthError(message: responseSummary(from: data) ?? "Couldn't load sign-in providers.",
                                  kind: statusKind(result.statusCode))
        }

        return try decodeEnabledProviders(from: data)
    }

    @MainActor
    static func fetchCurrentSessionUser(transaction: NativeAuthCookieTransaction? = nil) async throws -> NativeAuthenticatedUser? {
        guard let baseURL = resolveAppBaseURL(),
              let url = authURL(path: "/api/auth/get-session", baseURL: baseURL) else {
            throw NativeAuthError(message: "Authentication server is not configured.", kind: .notConfigured)
        }

        var request = URLRequest(url: url)
        request.httpMethod = "GET"
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        prepareAuthRequest(&request, url: url)

        let result = try await performAuthRequest(request, url: url, transaction: transaction)
        let data = result.data
        let statusCode = result.statusCode

        if statusCode == 401 || statusCode == 403 {
            return nil
        }

        guard (200...299).contains(statusCode) else {
            throw NativeAuthError(message: responseSummary(from: data) ?? "Session refresh failed.", kind: .server)
        }

        if data.isEmpty {
            return nil
        }

        if let raw = String(data: data, encoding: .utf8) {
            let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
            if trimmed.isEmpty || trimmed == "null" {
                return nil
            }
        }

        let decoded = try JSONDecoder().decode(NativeCurrentSessionResponse.self, from: data)
        let user = decoded.user ?? decoded.session?.user
        guard let user, hasUsableIdentity(user) else {
            return nil
        }
        return user
    }

    @MainActor
    static func signInWithSocialToken(
        provider: NativeAuthProvider,
        idToken: String,
        authorizationCode: String? = nil,
        nonce: String? = nil,
        accessToken: String? = nil,
        userName: String? = nil,
        userEmail: String? = nil,
        authenticationEpoch: Int? = nil
    ) async throws -> NativeAuthenticatedUser {
        let epoch = authenticationEpoch ?? beginAuthentication()
        try requireAuthenticationEpoch(epoch)
        let transaction = NativeAuthCookieTransaction(epoch: epoch)
        let trimmedToken = idToken.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmedToken.isEmpty else {
            throw NativeAuthError(message: "Missing identity token.", kind: .invalidResponse)
        }
        guard let baseURL = resolveAppBaseURL(),
              let url = authURL(path: "/api/auth/sign-in/social", baseURL: baseURL) else {
            throw NativeAuthError(message: "Authentication server is not configured.", kind: .notConfigured)
        }

        let requestBody = NativeSocialSignInRequest(
            provider: provider,
            callbackURL: trustedAuthBaseURL(from: baseURL).absoluteString,
            disableRedirect: true,
            idToken: .init(
                token: trimmedToken,
                nonce: normalizedOptional(nonce),
                accessToken: normalizedOptional(accessToken),
                user: socialUserPayload(name: userName, email: userEmail)
            )
        )

        var request = URLRequest(url: url)
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        request.setValue(originString(from: trustedAuthBaseURL(from: baseURL)), forHTTPHeaderField: "Origin")
        if provider == .apple, let code = normalizedOptional(authorizationCode) {
            request.setValue(code, forHTTPHeaderField: NativeAppleCode.header)
        }
        request.httpBody = try JSONEncoder().encode(requestBody)
        prepareAuthRequest(&request, url: url)

        let result = try await performAuthRequest(request, url: url, transaction: transaction)
        let data = result.data
        let statusCode = result.statusCode
        let decoded = try? JSONDecoder().decode(NativeSocialSignInResponse.self, from: data)

        guard (200...299).contains(statusCode) else {
            let message = decoded?.error ?? decoded?.message ?? responseSummary(from: data) ?? "Sign-in failed."
            throw NativeAuthError(message: message, kind: statusKind(statusCode))
        }

        if let sessionUser = try? await fetchCurrentSessionUser(transaction: transaction),
           hasUsableIdentity(sessionUser) {
            try transaction.commit()
            return sessionUser
        }

        try requireAuthenticationEpoch(epoch)
        guard let user = decoded?.user ?? decoded?.session?.user,
              hasUsableIdentity(user) else {
            let message = decoded?.error ?? decoded?.message ?? "Sign-in completed, but no user was returned."
            throw NativeAuthError(message: message, kind: .invalidResponse)
        }

        try transaction.commit()
        return user
    }

    @MainActor
    static func signOut() async {
        let epoch = beginAuthentication()
        #if SKIP
        NativeGoogleSignInBridge.clearCredentialState()
        #endif
        guard let baseURL = resolveAppBaseURL(),
              let url = authURL(path: "/api/auth/sign-out", baseURL: baseURL) else {
            clearStoredSessionCookies()
            return
        }

        var request = URLRequest(url: url)
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        request.setValue(originString(from: trustedAuthBaseURL(from: baseURL)), forHTTPHeaderField: "Origin")
        prepareAuthRequest(&request, url: url)

        _ = try? await performAuthRequest(request, url: url)
        guard epoch == authenticationEpoch else { return }
        clearStoredSessionCookies(matching: baseURL)
    }

    @MainActor
    static func deleteCurrentUser() async throws -> String {
        beginAuthentication()
        guard let baseURL = resolveAppBaseURL(),
              let url = authURL(path: "/api/auth/delete-user", baseURL: baseURL) else {
            throw NativeAuthError(message: "Authentication server is not configured.", kind: .notConfigured)
        }

        var request = URLRequest(url: url)
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        request.setValue(originString(from: trustedAuthBaseURL(from: baseURL)), forHTTPHeaderField: "Origin")
        request.httpBody = Data("{}".utf8)
        prepareAuthRequest(&request, url: url)

        let result = try await performAuthRequest(request, url: url)
        let data = result.data
        let statusCode = result.statusCode
        let decoded = try? JSONDecoder().decode(NativeDeleteUserResponse.self, from: data)

        guard (200...299).contains(statusCode) else {
            let message = decoded?.error ?? decoded?.message ?? responseSummary(from: data) ?? "Unable to delete account."
            throw NativeAuthError(message: message, kind: statusKind(statusCode),
                                  serverMessage: statusCode == 401 ? "" : (decoded?.error ?? decoded?.message ?? ""))
        }

        if decoded?.success == false {
            let message = decoded?.error ?? decoded?.message ?? ""
            throw NativeAuthError(message: message.isEmpty ? "Unable to delete account." : message, kind: .server,
                                  serverMessage: message)
        }

        clearStoredSessionCookies(matching: baseURL)
        return decoded?.message ?? ""
    }

    static func serverMessage(_ error: Error) -> String {
        guard let authError = error as? NativeAuthError else { return "" }
        return authError.serverMessage
    }

    @MainActor
    static func clearStoredSessionCookies() {
        beginAuthentication()
        clearStoredSessionCookies(matching: resolveAppBaseURL())
    }

    static func resolveAppBaseURL() -> URL? {
        #if SKIP
        if SfuJoinService.isAndroidDebugRuntime() {
            return resolveDebugAppBaseURL()
        }
        return resolveProductionAppBaseURL()
        #elseif DEBUG
        return resolveDebugAppBaseURL()
        #else
        return resolveProductionAppBaseURL()
        #endif
    }

    private static func resolveProductionAppBaseURL() -> URL? {
        for key in appBaseURLConfigKeys {
            if let value = ProcessInfo.processInfo.environment[key],
               let url = configuredProductionAppBaseURL(from: value) {
                return url
            }
            if let value = NativeRuntimeConfig.bundledString(forKey: key),
               let url = configuredProductionAppBaseURL(from: value) {
                return url
            }
        }

        return baseURL(from: SfuJoinService.productionJoinURL())
    }

    private static func resolveDebugAppBaseURL() -> URL? {
        #if DEBUG && targetEnvironment(simulator) && !SKIP
        let allowProductionBundle = NativeRuntimeConfig.usesDebugViewerProfile
        #else
        let allowProductionBundle = true
        #endif
        for key in appBaseURLConfigKeys {
            #if DEBUG && !SKIP

            let launchValue = NativeRuntimeConfig.debugLaunchValue(forKey: key)
            #else
            let launchValue = ProcessInfo.processInfo.environment[key]
            #endif
            if let value = launchValue,
               let url = configuredBaseURL(from: value) {
                return url
            }
            if let value = NativeRuntimeConfig.bundledString(forKey: key),
               let url = configuredDebugBundledBaseURL(from: value, allowProductionHost: allowProductionBundle) {
                return url
            }
        }

        let joinURL = SfuJoinService.resolveJoinURL()
        return baseURL(from: joinURL)
    }

    private static let appBaseURLConfigKeys = [
        "CONCLAVE_AUTH_BASE_URL",
        "AUTH_BASE_URL",
        "BETTER_AUTH_BASE_URL",
        "BETTER_AUTH_URL",
        "APP_BASE_URL",
        "NEXT_PUBLIC_APP_URL",
        "NEXT_PUBLIC_SITE_URL",
        "EXPO_PUBLIC_APP_URL"
    ]

    static func isNativeGoogleSignInAvailable() -> Bool {
        #if SKIP
        NativeGoogleSignInBridge.isAvailable()
        #elseif canImport(GoogleSignIn) && canImport(UIKit)
        NativeGoogleSignInBridgeIOS.isAvailable()
        #else
        false
        #endif
    }

    static func decodeEnabledProviders(from data: Data) throws -> Set<NativeAuthProvider> {
        let decoder = JSONDecoder()
        let rawProviders: [String]

        if let response = try? decoder.decode(NativeAuthProvidersResponse.self, from: data),
           let providers = response.providers {
            rawProviders = providers.ids
        } else {
            rawProviders = try decoder.decode(NativeAuthProviderList.self, from: data).ids
        }

        return Set(rawProviders.compactMap { NativeAuthProvider(rawValue: normalizedProviderId($0)) })
    }

    static func requestNativeGoogleIdentityToken() async throws -> NativeGoogleIdentityToken {
        #if SKIP
        try await withCheckedThrowingContinuation { continuation in
            var didResume = false
            NativeGoogleSignInBridge.requestIdToken { token, name, email, errorCode, errorMessage in
                guard !didResume else { return }
                didResume = true

                if let errorMessage = normalizedOptional(errorMessage) {
                    continuation.resume(throwing: NativeAuthError(
                        message: errorMessage,
                        kind: kind(forGoogleBridgeCode: normalizedOptional(errorCode) ?? "")
                    ))
                    return
                }

                guard let token = normalizedOptional(token) else {
                    continuation.resume(throwing: NativeAuthError(message: "Google Sign-In did not return an identity token.",
                                                                  kind: .invalidResponse))
                    return
                }

                continuation.resume(returning: NativeGoogleIdentityToken(
                    token: token,
                    name: normalizedOptional(name),
                    email: normalizedOptional(email)
                ))
            }
        }
        #elseif canImport(GoogleSignIn) && canImport(UIKit)
        try await NativeGoogleSignInBridgeIOS.requestIdToken()
        #else
        throw NativeAuthError(message: "Google Sign-In is not available in this native build.", kind: .notConfigured)
        #endif
    }

    static func errorKind(_ error: Error) -> NativeAuthErrorKind {
        if let authError = error as? NativeAuthError {
            return authError.kind
        }
        #if !SKIP
        if error is URLError {
            return .network
        }
        #endif
        return .unknown
    }

    static func kind(forGoogleBridgeCode code: String) -> NativeAuthErrorKind {
        switch code {
        case "cancelled":
            return .cancelled
        case "not_configured":
            return .notConfigured
        case "unavailable":
            return .unavailable
        case "in_progress":
            return .inProgress
        case "timed_out":
            return .timedOut
        case "no_credential":
            return .noCredential
        case "invalid_response":
            return .invalidResponse
        default:
            return .providerFailed
        }
    }

    private static func statusKind(_ statusCode: Int) -> NativeAuthErrorKind {
        statusCode == 401 || statusCode == 403 ? NativeAuthErrorKind.rejected : NativeAuthErrorKind.server
    }

    static func handleOpenURL(_ url: URL) -> Bool {
        #if !SKIP && canImport(GoogleSignIn) && canImport(UIKit)
        NativeGoogleSignInBridgeIOS.handleOpenURL(url)
        #else
        false
        #endif
    }

    @MainActor
    static func cancelNativeGoogleSignIn() {
        beginAuthentication()
        #if SKIP
        NativeGoogleSignInBridge.cancel()
        #endif
    }

    static func configuredAppBaseURL(from value: String) -> URL? {
        configuredBaseURL(from: value)
    }

    static func configuredProductionAppBaseURL(from value: String) -> URL? {
        guard let url = configuredBaseURL(from: value),
              url.scheme?.lowercased() == "https",
              let host = url.host,
              SfuJoinService.isProductionHost(host) else {
            return nil
        }
        return url
    }

    private static func configuredBaseURL(from value: String) -> URL? {
        let trimmed = value.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty,
              !SfuJoinService.isUnresolvedBuildSetting(trimmed),
              !SfuJoinService.shouldIgnoreAndroidPhysicalDebugLocalURL(trimmed) else {
            return nil
        }

        let reachable = SfuJoinService.platformReachableURLString(trimmed)
        guard let url = URL(string: reachable),
              let scheme = url.scheme?.lowercased(),
              scheme == "http" || scheme == "https",
              url.host?.isEmpty == false else {
            return nil
        }

        return baseURL(from: url)
    }

    private static func normalizedProviderId(_ value: String) -> String {
        value.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
    }

    static func configuredDebugBundledBaseURL(from value: String, allowProductionHost: Bool) -> URL? {
        guard let url = configuredBaseURL(from: value),
              let host = url.host,
              allowProductionHost || !SfuJoinService.isProductionHost(host) else { return nil }
        return url
    }

    private static func baseURL(from url: URL) -> URL? {
        guard var components = URLComponents(url: url, resolvingAgainstBaseURL: false),
              components.host?.isEmpty == false else {
            return nil
        }
        components.path = ""
        components.query = nil
        components.fragment = nil
        return components.url
    }

    private static func authURL(path: String, baseURL: URL) -> URL? {
        guard var components = URLComponents(url: baseURL, resolvingAgainstBaseURL: false) else {
            return nil
        }
        components.path = path
        components.query = nil
        components.fragment = nil
        return components.url
    }

    private static func originString(from url: URL) -> String {
        guard let scheme = url.scheme,
              let host = url.host else {
            return url.absoluteString
        }
        let port = url.port.map { ":\($0)" } ?? ""
        return "\(scheme)://\(host)\(port)"
    }

    private static func trustedAuthBaseURL(from baseURL: URL) -> URL {
        #if SKIP
        #if DEBUG
        guard var components = URLComponents(url: baseURL, resolvingAgainstBaseURL: false),
              isAndroidAuthLoopbackHost(components.host) else {
            return baseURL
        }
        components.host = "localhost"
        return components.url ?? baseURL
        #else
        return baseURL
        #endif
        #else
        return baseURL
        #endif
    }

    private static func isAndroidAuthLoopbackHost(_ host: String?) -> Bool {
        guard let host else { return false }
        return host == SfuJoinService.androidEmulatorLoopbackHost() ||
            host == ["10", "0", "3", "2"].joined(separator: ".")
    }

    private static func prepareAuthRequest(_ request: inout URLRequest, url: URL) {
        request.httpShouldHandleCookies = false
        #if SKIP
        request.setValue(NativeAuthSessionBridge.cookieHeader(forURL: url.absoluteString), forHTTPHeaderField: "Cookie")
        #else
        NativeCookieSupport.attachCookies(to: &request)
        #endif
    }

    @MainActor
    private static func performAuthRequest(_ original: URLRequest, url: URL,
                                           transaction: NativeAuthCookieTransaction? = nil) async throws -> NativeAuthHTTPResult {
        let epoch = transaction?.epoch ?? authenticationEpoch
        try requireAuthenticationEpoch(epoch)
        var request = original
        request.httpShouldHandleCookies = false
        if let transaction {
            request.setValue(transaction.cookieHeader(for: url), forHTTPHeaderField: "Cookie")
        }
        let result: NativeAuthHTTPResult
        #if os(macOS) && !SKIP
        if let transport = testAuthRequest {
            result = try await transport(request)
        } else {
            result = try await isolatedAuthRequest(request, url: url)
        }
        #else
        result = try await isolatedAuthRequest(request, url: url)
        #endif
        try requireAuthenticationEpoch(epoch)
        if let transaction {
            transaction.stage(result, url: url)
        } else {
            commitCookieHeaders(result.setCookieHeaders, url: url)
        }
        return result
    }

    private static func isolatedAuthRequest(_ request: URLRequest, url: URL) async throws -> NativeAuthHTTPResult {
        #if SKIP
        let bodyString = request.httpBody.flatMap { String(data: $0, encoding: .utf8) }
        let rawResponse: String = try await withCheckedThrowingContinuation { continuation in
            NativeAuthSessionBridge.requestAuthJson(
                method: request.httpMethod ?? "GET", url: url.absoluteString, body: bodyString,
                cookieHeader: request.value(forHTTPHeaderField: "Cookie"),
                origin: request.value(forHTTPHeaderField: "Origin")
            ) { response, errorMessage in
                if let response {
                    continuation.resume(returning: response)
                } else {
                    continuation.resume(throwing: NativeAuthError(message: errorMessage ?? "Authentication request failed.", kind: .network))
                }
            }
        }
        let envelope = try JSONDecoder().decode(AndroidNativeHTTPResponse.self, from: Data(rawResponse.utf8))
        return NativeAuthHTTPResult(data: Data(envelope.body.utf8), statusCode: envelope.statusCode,
                                    setCookieHeaders: envelope.setCookieHeaders)
        #else
        let configuration = URLSessionConfiguration.ephemeral
        configuration.httpCookieStorage = nil
        configuration.httpShouldSetCookies = false
        let session = URLSession(configuration: configuration)
        defer { session.finishTasksAndInvalidate() }
        let (data, response) = try await session.data(for: request)
        let http = response as? HTTPURLResponse
        let headers = http?.value(forHTTPHeaderField: "Set-Cookie").map { [$0] } ?? []
        return NativeAuthHTTPResult(data: data, statusCode: http?.statusCode ?? 0, setCookieHeaders: headers)
        #endif
    }

    @MainActor
    static func commitCookieHeaders(_ headers: [String], url: URL) {
        for header in headers {
            #if SKIP
            NativeAuthSessionBridge.storeSetCookieHeader(setCookieHeader: header, forURL: url.absoluteString)
            #else
            let cookies = HTTPCookie.cookies(withResponseHeaderFields: ["Set-Cookie": header], for: url)
            HTTPCookieStorage.shared.setCookies(cookies, for: url, mainDocumentURL: nil)
            #endif
        }
    }

    private static func normalizedOptional(_ value: String?) -> String? {
        let trimmed = value?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        return trimmed.isEmpty ? nil : trimmed
    }

    private static func hasUsableIdentity(_ user: NativeAuthenticatedUser) -> Bool {
        normalizedOptional(user.id) != nil || normalizedOptional(user.email) != nil
    }

    private static func socialUserPayload(
        name: String?,
        email: String?
    ) -> NativeSocialSignInRequest.IdentityToken.User? {
        let normalizedEmail = normalizedOptional(email)
        let normalizedName = normalizedOptional(name)
        let namePayload = normalizedName.map { socialNamePayload(from: $0) }

        guard namePayload != nil || normalizedEmail != nil else {
            return nil
        }

        return .init(name: namePayload, email: normalizedEmail)
    }

    private static func socialNamePayload(
        from name: String
    ) -> NativeSocialSignInRequest.IdentityToken.User.Name {
        var parts: [String] = []
        var current = ""
        for character in name {
            if character.isWhitespace || character.isNewline {
                if !current.isEmpty {
                    parts.append(current)
                    current = ""
                }
            } else {
                current += String(character)
            }
        }
        if !current.isEmpty {
            parts.append(current)
        }

        guard let firstName = parts.first else {
            return .init(firstName: nil, lastName: nil)
        }
        let lastName = parts.dropFirst().joined(separator: " ")
        return .init(
            firstName: firstName,
            lastName: lastName.isEmpty ? nil : lastName
        )
    }

    private static func clearStoredSessionCookies(matching baseURL: URL? = nil) {
        #if SKIP
        if let baseURL {
            NativeAuthSessionBridge.clearCookies(forURL: baseURL.absoluteString)
        } else {
            NativeAuthSessionBridge.clearCookies()
        }
        #else
        let storage = HTTPCookieStorage.shared
        guard let cookies = storage.cookies else { return }

        let targetHost = baseURL?.host?.lowercased()
        for cookie in cookies {
            let isAuthCookie = NativeAuthCookiePolicy.isAuthCookieName(cookie.name)
            let matchesHost = targetHost.map {
                NativeAuthCookiePolicy.cookieDomainMatchesHost(
                    cookieDomain: cookie.domain,
                    targetHost: $0
                )
            } ?? true

            if matchesHost && isAuthCookie {
                storage.deleteCookie(cookie)
            }
        }
        #endif
    }

    private static func responseSummary(from data: Data) -> String? {
        guard let text = String(data: data, encoding: .utf8) else { return nil }
        let collapsed = text
            .replacingOccurrences(of: "\n", with: " ")
            .replacingOccurrences(of: "\t", with: " ")
            .trimmingCharacters(in: .whitespacesAndNewlines)
        guard !collapsed.isEmpty else { return nil }
        return String(collapsed.prefix(180))
    }
}

#if !SKIP && canImport(GoogleSignIn) && canImport(UIKit)
private enum NativeGoogleSignInBridgeIOS {
    static func isAvailable() -> Bool {
        configuredClientID() != nil && configuredReversedClientID() != nil
    }

    @MainActor
    static func requestIdToken() async throws -> NativeGoogleIdentityToken {
        guard let clientID = configuredClientID() else {
            throw NativeAuthError(message: "Google Sign-In is not configured for this iOS build.", kind: .notConfigured)
        }
        guard configuredReversedClientID() != nil else {
            throw NativeAuthError(message: "Google Sign-In needs GOOGLE_IOS_REVERSED_CLIENT_ID in the iOS build settings.",
                                  kind: .notConfigured)
        }
        guard let presentingViewController = topPresentingViewController() else {
            throw NativeAuthError(message: "Google Sign-In needs an active app window.", kind: .unavailable)
        }

        GIDSignIn.sharedInstance.configuration = GIDConfiguration(clientID: clientID)

        return try await withCheckedThrowingContinuation { continuation in
            GIDSignIn.sharedInstance.signIn(withPresenting: presentingViewController) { result, error in
                if let error {
                    continuation.resume(throwing: NativeAuthError(message: error.localizedDescription,
                                                                  kind: isCancellation(error) ? .cancelled : .providerFailed))
                    return
                }

                guard let user = result?.user else {
                    continuation.resume(throwing: NativeAuthError(message: "Google Sign-In did not return a user.",
                                                                  kind: .invalidResponse))
                    return
                }

                guard let token = normalizedOptional(user.idToken?.tokenString) else {
                    continuation.resume(throwing: NativeAuthError(message: "Google Sign-In did not return an identity token.",
                                                                  kind: .invalidResponse))
                    return
                }

                let profile = user.profile
                continuation.resume(returning: NativeGoogleIdentityToken(
                    token: token,
                    name: normalizedOptional(profile?.name),
                    email: normalizedOptional(profile?.email)
                ))
            }
        }
    }

    static func handleOpenURL(_ url: URL) -> Bool {
        GIDSignIn.sharedInstance.handle(url)
    }

    private static func isCancellation(_ error: Error) -> Bool {
        let nsError = error as NSError
        return nsError.domain == GIDSignInError.errorDomain && nsError.code == GIDSignInError.canceled.rawValue
    }

    private static func configuredClientID() -> String? {
        configuredValue(for: [
            "GOOGLE_IOS_CLIENT_ID",
            "GOOGLE_SIGN_IN_IOS_CLIENT_ID",
            "EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID",
            "GIDClientID"
        ])
    }

    private static func configuredReversedClientID() -> String? {
        configuredValue(for: [
            "GOOGLE_IOS_REVERSED_CLIENT_ID",
            "GIDReversedClientID",
            "REVERSED_CLIENT_ID"
        ])
    }

    private static func configuredValue(for keys: [String]) -> String? {
        for key in keys {
            if let value = ProcessInfo.processInfo.environment[key],
               let normalized = normalizedOptional(value),
               !isUnresolvedBuildSetting(normalized) {
                return normalized
            }

            if let value = NativeRuntimeConfig.bundledString(forKey: key),
               let normalized = normalizedOptional(value),
               !isUnresolvedBuildSetting(normalized) {
                return normalized
            }
        }
        return nil
    }

    @MainActor
    private static func topPresentingViewController() -> UIViewController? {
        let rootViewController = UIApplication.shared.connectedScenes
            .compactMap { $0 as? UIWindowScene }
            .flatMap(\.windows)
            .first { $0.isKeyWindow }?
            .rootViewController
        return topViewController(from: rootViewController)
    }

    @MainActor
    private static func topViewController(from viewController: UIViewController?) -> UIViewController? {
        if let navigationController = viewController as? UINavigationController {
            return topViewController(from: navigationController.visibleViewController)
        }
        if let tabBarController = viewController as? UITabBarController {
            return topViewController(from: tabBarController.selectedViewController)
        }
        if let presentedViewController = viewController?.presentedViewController {
            return topViewController(from: presentedViewController)
        }
        return viewController
    }

    private static func normalizedOptional(_ value: String?) -> String? {
        let trimmed = value?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        return trimmed.isEmpty ? nil : trimmed
    }

    private static func isUnresolvedBuildSetting(_ value: String) -> Bool {
        value.contains("$(") || value.contains("${")
    }
}
#endif

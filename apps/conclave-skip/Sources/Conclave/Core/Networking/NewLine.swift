import Foundation

enum NewLine {
    static let answerSeconds = 8.0

    static func isAnswered(at url: URL) async -> Bool {
        #if SKIP
        return await withCheckedContinuation { continuation in
            AndroidNativeHttpClient.askOnNewLine(url: url.absoluteString, withinSeconds: answerSeconds) { isAnswered in
                continuation.resume(returning: isAnswered)
            }
        }
        #else
        var request = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: answerSeconds)
        request.httpShouldHandleCookies = false
        return (try? await data(for: request)) != nil
        #endif
    }

    #if !SKIP
    static func data(for request: URLRequest) async throws -> (Data, URLResponse) {
        let configuration = URLSessionConfiguration.ephemeral
        configuration.httpCookieStorage = nil
        configuration.httpShouldSetCookies = false
        let session = URLSession(configuration: configuration)
        defer { session.finishTasksAndInvalidate() }
        return try await session.data(for: request)
    }
    #endif
}

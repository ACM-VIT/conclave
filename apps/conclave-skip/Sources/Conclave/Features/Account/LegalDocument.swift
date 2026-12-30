import Foundation

enum LegalPage: String, CaseIterable, Hashable {
    case terms, privacy, support

    static let webOrigin = "https://conclave.acmvit.in"

    var blocks: [LegalBlock] {
        switch self {
        case .terms: return LegalDocuments.terms
        case .privacy: return LegalDocuments.privacy
        case .support: return LegalDocuments.support
        }
    }

    var webURLString: String {
        let path = "/" + rawValue
        guard let base = NativeAuthService.resolveAppBaseURL(),
              var components = URLComponents(url: base, resolvingAgainstBaseURL: false) else {
            return LegalPage.webOrigin + path
        }
        components.path = path
        components.query = nil
        components.fragment = nil
        return components.url?.absoluteString ?? (LegalPage.webOrigin + path)
    }
}

enum LegalBlockKind: String, CaseIterable, Equatable {
    case heading, paragraph, bullet, step, row
}

struct LegalSpan: Equatable {
    let text: String
    let isBold: Bool
    let link: String
}

struct LegalCell: Equatable {
    let label: String
    let spans: [LegalSpan]
}

struct LegalBlock: Equatable, Identifiable {
    let id: Int
    let kind: LegalBlockKind
    let marker: String
    let spans: [LegalSpan]
    let cells: [LegalCell]

    var text: String {
        var result = ""
        for span in spans { result += span.text }
        return result
    }
}

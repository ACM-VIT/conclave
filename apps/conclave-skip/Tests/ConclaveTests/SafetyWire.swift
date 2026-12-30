#if !SKIP
import Foundation
import Testing
@testable import Conclave

struct SafetyWire {
    let companies: [String]
    let agreedLists: [[String]]
    let assistantRefusal: [String: Any]
    let gameQuestionsRefusal: [String: Any]
    let chatImagesRefusal: [String: Any]
    let notesRefusals: [[String: Any]]
    let unreadableRefusals: [[String: Any]]
    let notesAccepted: [String: Any]
    let unreadableAcceptances: [[String: Any]]

    static func reportAnswer(_ name: String) throws -> ReportSubmitResponse {
        let url = try #require(Bundle.module.url(forResource: "SafetyWire", withExtension: "json"))
        let json = try #require(try JSONSerialization.jsonObject(with: Data(contentsOf: url)) as? [String: Any])
        return try JSONDecoder().decode(ReportSubmitResponse.self, from: JSONSerialization.data(withJSONObject: try #require(json[name])))
    }

    static func load() throws -> SafetyWire {
        let url = try #require(Bundle.module.url(forResource: "SafetyWire", withExtension: "json"))
        let json = try #require(try JSONSerialization.jsonObject(with: Data(contentsOf: url)) as? [String: Any])
        return SafetyWire(companies: try #require(json["companies"] as? [String]),
                          agreedLists: try #require(json["agreedLists"] as? [[String]]),
                          assistantRefusal: try #require(json["assistantRefusal"] as? [String: Any]),
                          gameQuestionsRefusal: try #require(json["gameQuestionsRefusal"] as? [String: Any]),
                          chatImagesRefusal: try #require(json["chatImagesRefusal"] as? [String: Any]),
                          notesRefusals: try #require(json["notesRefusals"] as? [[String: Any]]),
                          unreadableRefusals: try #require(json["unreadableRefusals"] as? [[String: Any]]),
                          notesAccepted: try #require(json["notesAccepted"] as? [String: Any]),
                          unreadableAcceptances: try #require(json["unreadableAcceptances"] as? [[String: Any]]))
    }
}
#endif

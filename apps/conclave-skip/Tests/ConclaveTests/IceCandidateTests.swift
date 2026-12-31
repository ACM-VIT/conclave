import Foundation
import Testing
@testable import Conclave

struct IceCandidateTests {
    private func candidate(_ host: String) throws -> IceCandidate {
        let json = "{\"foundation\":\"udpcandidate\",\"priority\":1076558079," + host
            + "\"protocol\":\"udp\",\"port\":44000,\"type\":\"host\"}"
        return try JSONDecoder().decode(IceCandidate.self, from: Data(json.utf8))
    }

    @Test(arguments: [
        "\"address\":\"203.0.113.5\",",
        "\"ip\":\"203.0.113.5\",",
        "\"ip\":\"203.0.113.5\",\"address\":\"203.0.113.5\",",
    ])
    func theMediaLibraryGetsTheAddressUnderBothNames(host: String) throws {
        let sent = try JSONSerialization.jsonObject(with: JSONEncoder().encode(candidate(host))) as? [String: Any]
        #expect(sent?["ip"] as? String == "203.0.113.5")
        #expect(sent?["address"] as? String == "203.0.113.5")
        #expect(sent?["protocol"] as? String == "udp")
        #expect(sent?["port"] as? Int == 44000)
    }

    @Test func aCandidateWithoutAnAddressIsRefused() {
        #expect(throws: DecodingError.self) { try candidate("") }
    }
}

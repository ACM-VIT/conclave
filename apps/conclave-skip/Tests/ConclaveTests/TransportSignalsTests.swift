#if !SKIP
import Foundation
import Testing
@testable import Conclave

@MainActor
struct TransportSignalsTests {
    private let ids = ReservedProducerIds(audio: "mic-id", video: "cam-id")

    @Test func aReservedIdIsGivenOutOnceAndOnlyForItsTransport() {
        let signals = TransportSignals()
        signals.reserve(ids, transportId: "send")
        #expect(signals.takeReservedId(transportId: "other", kind: "audio") == nil)
        #expect(signals.takeReservedId(transportId: "send", kind: "audio") == "mic-id")
        #expect(signals.takeReservedId(transportId: "send", kind: "audio") == nil)
        #expect(signals.takeReservedId(transportId: "send", kind: "video") == "cam-id")
    }

    @Test func aTransportFromAnOrdinaryRequestReservesNothing() {
        let signals = TransportSignals()
        signals.reserve(nil, transportId: "send")
        #expect(signals.takeReservedId(transportId: "send", kind: "audio") == nil)
    }

    @Test func aProducerTheServerRefusesIsNotConfirmed() async {
        let signals = TransportSignals()
        signals.producing(Task { throw URLError(.badServerResponse) }, producerId: "mic-id")
        signals.producing(Task { "cam-id" }, producerId: "cam-id")
        await #expect(throws: URLError.self) { try await signals.confirmProduce(producerId: "mic-id") }
        await #expect(throws: Never.self) { try await signals.confirmProduce(producerId: "cam-id") }
        await #expect(throws: Never.self) { try await signals.confirmProduce(producerId: "from-the-server") }
    }

    @Test func aRefusedConnectIsKnownForEveryoneWhoAsks() async {
        let signals = TransportSignals()
        signals.connecting(Task { false }, transportId: "send")
        signals.connecting(Task { true }, transportId: "receive")
        #expect(await signals.isConnectRefused(transportId: "send"))
        #expect(await signals.isConnectRefused(transportId: "send"))
        #expect(await !signals.isConnectRefused(transportId: "receive"))
        #expect(await !signals.isConnectRefused(transportId: "not-connected-yet"))
    }

    @Test func theJoinAnswerBringsTransportsAndABrokenOneIsLeftOut() throws {
        let transport = #"{"id":"t1","iceParameters":{"usernameFragment":"u","password":"p"},"iceCandidates":[],"dtlsParameters":{"role":"auto","fingerprints":[]}"#
        func answer(_ transports: String) throws -> JoinRoomResponse {
            try JSONDecoder().decode(JoinRoomResponse.self, from: Data(
                #"{"status":"joined","rtpCapabilities":{},"existingProducers":[],"transports":\#(transports)}"#.utf8
            ))
        }
        let both = try answer(#"{"producer":\#(transport),"producerIds":{"audio":"mic-id","video":"cam-id"}},"consumer":\#(transport)}}"#)
        #expect(both.transports?.producer?.producerIds == ids)
        #expect(both.transports?.consumer?.id == "t1")
        #expect(both.transports?.consumer?.producerIds == nil)
        #expect(try answer(#"{"consumer":\#(transport)}}"#).transports?.producer == nil)
        #expect(try answer(#"{"producer":{"id":7}}"#).transports == nil)
    }
}
#endif

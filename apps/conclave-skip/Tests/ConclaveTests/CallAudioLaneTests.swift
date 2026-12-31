#if !SKIP
import Foundation
import Testing
@testable import Conclave

@MainActor
struct CallAudioLaneTests {
    @Test func theAppNeverWaitsForThePhoneOnTheMainThread() async throws {
        let phone = VirtualPhoneAudio()
        phone.device = .airPods
        let owner = AudioRouteOwner()
        let session = CallAudioSession(system: phone, owner: owner, lane: .serial(),
                                       names: CallAudioBuiltInNames(speaker: "Speaker", receiver: "iPhone"))
        session.attachRouteChoices()
        session.begin()
        try await session.configure()
        owner.requestRoute(id: "speaker")
        #expect(owner.route.phase == .switching)
        try await session.configure()
        #expect(owner.route.phase == .idle)
        #expect(owner.route.currentId == "speaker")
        #expect(phone.callsOnMain == 0)
    }

    @Test func aSystemCallStartsOnlyAfterTheCategoryIsSet() {
        let phone = VirtualPhoneAudio()
        let mailbox = AudioMailbox()
        let session = CallAudioSession(system: phone, owner: AudioRouteOwner(), lane: .manual(mailbox),
                                       names: CallAudioBuiltInNames(speaker: "Speaker", receiver: "iPhone"))
        var categoryAtStart: CallAudioCategory?
        session.prepareForSystemCall { categoryAtStart = phone.category }
        #expect(categoryAtStart == nil)
        #expect(mailbox.runUntilQuiet())
        #expect(categoryAtStart?.isForCalls == true)
        #expect(!phone.calls.contains("activate"))
    }
}
#endif

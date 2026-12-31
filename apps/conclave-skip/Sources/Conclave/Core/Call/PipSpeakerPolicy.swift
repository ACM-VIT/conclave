import Foundation

struct PipSpeakerHold: Equatable {
    let userId: String
    let sinceMillis: Double
    let candidateId: String
    let candidateSinceMillis: Double
    let candidateHeardMillis: Double

    static let none = PipSpeakerHold(userId: "", sinceMillis: 0.0, candidateId: "", candidateSinceMillis: 0.0,
                                     candidateHeardMillis: 0.0)
}

enum PipSpeakerPolicy {
    static let takeoverMillis = 1_000.0
    static let pauseMillis = 800.0
    static let minimumStayMillis = 2_500.0

    static func heard(_ hold: PipSpeakerHold, loudestUserId: String, nowMillis: Double) -> PipSpeakerHold {
        if loudestUserId == hold.userId && !loudestUserId.isEmpty { return kept(hold) }
        if loudestUserId.isEmpty {
            let hasGoneQuiet = nowMillis - hold.candidateHeardMillis > pauseMillis
            return hasGoneQuiet ? kept(hold) : hold
        }
        let isSamePerson = loudestUserId == hold.candidateId && nowMillis - hold.candidateHeardMillis <= pauseMillis
        let since = isSamePerson ? hold.candidateSinceMillis : nowMillis
        let hasSpokenLongEnough = nowMillis - since >= takeoverMillis
        let hasStayedLongEnough = hold.userId.isEmpty || nowMillis - hold.sinceMillis >= minimumStayMillis
        if hasSpokenLongEnough && hasStayedLongEnough {
            return PipSpeakerHold(userId: loudestUserId, sinceMillis: nowMillis, candidateId: "", candidateSinceMillis: 0.0,
                                  candidateHeardMillis: 0.0)
        }
        return PipSpeakerHold(userId: hold.userId, sinceMillis: hold.sinceMillis, candidateId: loudestUserId,
                              candidateSinceMillis: since, candidateHeardMillis: nowMillis)
    }

    private static func kept(_ hold: PipSpeakerHold) -> PipSpeakerHold {
        if hold.candidateId.isEmpty { return hold }
        return PipSpeakerHold(userId: hold.userId, sinceMillis: hold.sinceMillis, candidateId: "", candidateSinceMillis: 0.0,
                              candidateHeardMillis: 0.0)
    }
}

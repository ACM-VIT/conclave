import Foundation

enum CallRecoveryPhase: String, Equatable {
    case idle, waiting, trying
}

enum CallRecoveryStep: Equatable {
    case rest
    case pause(seconds: Double)
    case tryNow
    case askLine
    case dropTry
    case giveUp
}

struct LineQuestion: Equatable {
    let movedAt: Double
    let isFirst: Bool
}

enum CallRecoveryClock {
    static func seconds() -> Double {
        #if SKIP
        return DiagnosticsClock.monotonicMillis() / 1000.0
        #else
        return Double(clock_gettime_nsec_np(CLOCK_MONOTONIC_RAW)) / 1_000_000_000.0
        #endif
    }
}

struct CallRecovery: Equatable {
    static let limitSeconds = 300.0
    static let stalledTrySeconds = 25.0
    static let firstQuestionSeconds = 1.0
    static let nextQuestionSeconds = 2.0
    static let offlineTrySeconds = 20.0
    static let longestDelaySeconds = 8.0
    static let longestRetryAfterSeconds = 60
    static let refusalLimit = 5

    private(set) var phase = CallRecoveryPhase.idle
    private(set) var failedTries = 0
    private var delaySeconds = 1.0
    private var refusals = 0
    private var lostAt = 0.0
    private var lastMoveAt = 0.0
    private var nextTryAt = 0.0
    private var isDueNow = false
    private var questions = 0
    private var nextQuestionAt: Double? = nil

    var isActive: Bool { phase != .idle }

    mutating func lineLost(now: Double) {
        switch phase {
        case .idle:
            phase = .waiting
            lostAt = now
            lastMoveAt = now
            nextTryAt = now
        case .trying:
            tryFailed(now: now)
        case .waiting:
            break
        }
    }

    mutating func tryStarted(now: Double) {
        phase = .trying
        isDueNow = false
        tryMoved(now: now)
    }

    mutating func tryMoved(now: Double) {
        guard phase == .trying else { return }
        lastMoveAt = now
        questions = 0
        nextQuestionAt = now + Self.firstQuestionSeconds
    }

    mutating func lineAsked(now: Double) -> LineQuestion {
        questions += 1
        nextQuestionAt = now + Self.nextQuestionSeconds
        return LineQuestion(movedAt: lastMoveAt, isFirst: questions == 1)
    }

    mutating func lineAnswered(_ question: LineQuestion) {
        guard phase == .trying, question.movedAt == lastMoveAt, nextQuestionAt != nil else { return }
        if question.isFirst {
            nextQuestionAt = nil
        } else {
            tryAtOnce()
        }
    }

    mutating func tryFailed(now: Double, wasRefused: Bool = false, retryAfterSeconds: Int = 0) {
        guard phase == .trying else { return }
        phase = .waiting
        failedTries += 1
        refusals = wasRefused ? refusals + 1 : 0
        lastMoveAt = now
        nextTryAt = now + max(delaySeconds, Double(min(retryAfterSeconds, Self.longestRetryAfterSeconds)))
        delaySeconds = min(delaySeconds * 2.0, Self.longestDelaySeconds)
    }

    mutating func tryStalled(now: Double) {
        let hasSlept = now - lastMoveAt >= Self.stalledTrySeconds * 2.0
        tryFailed(now: now)
        if hasSlept { isDueNow = true }
    }

    mutating func tryAtOnce() {
        guard isActive else { return }
        phase = .waiting
        isDueNow = true
        delaySeconds = 1.0
    }

    func step(now: Double, isOffline: Bool) -> CallRecoveryStep {
        switch phase {
        case .idle:
            return .rest
        case .trying:
            let endsAt = lastMoveAt + Self.stalledTrySeconds
            if now >= endsAt { return .dropTry }
            let questionAt = nextQuestionAt ?? endsAt
            return now >= questionAt ? .askLine : .pause(seconds: min(questionAt, endsAt) - now)
        case .waiting:
            if refusals >= Self.refusalLimit { return .giveUp }
            let dueAt = isOffline ? max(lastMoveAt + Self.offlineTrySeconds, nextTryAt) : nextTryAt
            if isDueNow || now >= dueAt { return .tryNow }
            let endsAt = lostAt + Self.limitSeconds
            if now >= endsAt { return .giveUp }
            return .pause(seconds: min(dueAt, endsAt) - now)
        }
    }
}

struct JoinRefusal: LocalizedError, Equatable {
    let message: String
    let endNotice: String?

    var errorDescription: String? { message }
}

enum RejoinFailurePolicy {
    static let notAllowed = "You are not allowed to join this meeting."

    static func isFinal(_ error: ClassifiedError) -> Bool {
        switch error.category {
        case .roomNotFound, .inviteCodeRequired, .inviteCodeInvalid, .signInRequired, .lockedByHost, .attendeeOnly:
            return true
        default:
            return false
        }
    }

    static func isAnswer(_ error: Error, _ classified: ClassifiedError) -> Bool {
        if error is JoinRefusal { return true }
        if let refusal = error as? SfuConnectionError { return refusal.isRefusal }
        if let http = error as? MeetingHTTPStatusError { return http.statusCode < 500 && !classified.serverText.isEmpty }
        return false
    }

    static func isLineFailure(_ classified: ClassifiedError) -> Bool {
        switch classified.category {
        case .offline, .serverUnreachable, .timedOut, .serverBusy, .serverRestarting, .mediaSessionStale, .notJoined:
            return true
        default:
            return false
        }
    }

    static func wasRefused(_ classified: ClassifiedError) -> Bool {
        switch classified.category {
        case .offline, .serverUnreachable, .timedOut, .serverBusy, .serverRestarting, .rateLimited, .cancelled:
            return false
        default:
            return !classified.serverText.lowercased().contains("try again")
        }
    }
}

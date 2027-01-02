import Foundation

enum HostControlsPolicy {

    static let noticeLimit = 2000
    static let noticeCounterFrom = 1800

    static let accessKeyLimit = 256
    static let capacityMin = 1
    static let capacityMax = 5000

    static func policyKey(_ id: HostPolicyID) -> String { "policy:" + id.rawValue }

    static func bulkKey(_ id: HostBulkID) -> String { "bulk:" + id.rawValue }

    static func accessKey(_ kind: PeopleCommandKind, key: String) -> String { kind.rawValue + ":" + key }

    static func fieldKey(_ field: String) -> String { "field:" + field }

    static func isOn(_ id: HostPolicyID, inputs: HostControlsInputs) -> Bool {
        switch id {
        case .lockMeeting: return inputs.isRoomLocked
        case .blockGuests: return inputs.isNoGuests
        case .allowUnmute: return inputs.isParticipantUnmuteAllowed
        case .allowVideo: return inputs.isParticipantVideoAllowed
        case .allowScreenShare: return inputs.isParticipantScreenShareAllowed
        case .allowChat: return !inputs.isChatLocked
        case .directMessages: return inputs.isDmEnabled
        case .photos: return inputs.isImageAttachmentsEnabled
        case .readAloud: return !inputs.isTtsDisabled
        case .reactions: return !inputs.isReactionsDisabled
        case .webinarMode: return inputs.isWebinarEnabled
        case .webinarPublic: return inputs.isWebinarPublic
        case .webinarLocked: return inputs.isWebinarLocked
        case .webinarQa: return inputs.isWebinarQaEnabled
        }
    }

    static func policyRows(_ inputs: HostControlsInputs, blockedReason: String, pendingPolicies: [String],
                           requested: [String: Bool]) -> [HostPolicyRow] {
        var rows: [HostPolicyRow] = []
        let blocked = blockedReason != MeetingBlockedReason.none.rawValue
        for id in HostPolicyID.allCases {
            let on = isOn(id, inputs: inputs)
            let pending = pendingPolicies.contains(id.rawValue)
            let reason = blocked ? blockedReason : (pending ? PeopleActionReason.pending : PeopleActionReason.none)
            rows.append(HostPolicyRow(policy: id, isOn: on, requestedOn: pending ? (requested[id.rawValue] ?? on) : on,
                                      isEnabled: reason == PeopleActionReason.none, isPending: pending, reason: reason))
        }
        return rows
    }

    static func bulkRows(blockedReason: String, hasActiveShare: Bool, anyHandRaised: Bool, pendingBulk: [String]) -> [HostBulkRow] {
        var rows: [HostBulkRow] = []
        let blocked = blockedReason != MeetingBlockedReason.none.rawValue
        for id in HostBulkID.allCases {
            var visible = true
            if id == HostBulkID.stopAllShares { visible = hasActiveShare }
            if id == HostBulkID.lowerAllHands { visible = anyHandRaised }
            let pending = pendingBulk.contains(id.rawValue)
            let reason = blocked ? blockedReason : (pending ? PeopleActionReason.pending : PeopleActionReason.none)
            rows.append(HostBulkRow(bulk: id, isVisible: visible, isEnabled: reason == PeopleActionReason.none,
                                    isPending: pending, reason: reason))
        }
        return rows
    }

    static func confirmationKind(_ id: HostBulkID) -> PeopleConfirmationKind? {
        switch id {
        case .muteAll: return PeopleConfirmationKind.muteAll
        case .camerasOff: return PeopleConfirmationKind.camerasOff
        case .stopAllShares: return PeopleConfirmationKind.stopAllShares
        case .lowerAllHands: return nil
        }
    }

    static func bulk(for kind: PeopleConfirmationKind) -> HostBulkID? {
        switch kind {
        case .muteAll: return HostBulkID.muteAll
        case .camerasOff: return HostBulkID.camerasOff
        case .stopAllShares: return HostBulkID.stopAllShares
        default: return nil
        }
    }

    static func accessSummary(_ inputs: HostControlsInputs) -> HostAccessSummary {
        let allowed = inputs.allowedKeys.sorted()
        let locked = inputs.lockedAllowedKeys.sorted()
        let blocked = inputs.blockedKeys.sorted()
        return HostAccessSummary(requiresCode: inputs.meetingRequiresInviteCode, allowedCount: allowed.count,
                                 lockedAllowedCount: locked.count, blockedCount: blocked.count,
                                 isRefreshing: inputs.isAccessListRefreshing, allowed: allowed, lockedAllowed: locked,
                                 blocked: blocked, names: inputs.accessNames)
    }

    static func accessTitle(_ key: String, names: [String: String], account: String, guest: String) -> String {
        if let name = names[key], !name.isEmpty { return name }
        if key.hasPrefix("person_") { return account }
        if key.hasPrefix("guest-") { return guest }
        return key
    }

    static func normalizedAccessKey(_ value: String) -> String? {
        let normalized = value.trimmingCharacters(in: .whitespacesAndNewlines)
        if normalized.isEmpty || normalized.count > accessKeyLimit { return nil }
        if normalized.contains("\n") || normalized.contains("\r") || normalized.contains("\t")
            || normalized.contains("\u{0000}") || normalized.contains("\u{007F}") {
            return nil
        }
        return normalized
    }

    static func showsInvalidAccessKey(_ value: String) -> Bool {
        let trimmed = value.trimmingCharacters(in: .whitespacesAndNewlines)
        return !trimmed.isEmpty && normalizedAccessKey(value) == nil
    }

    static func canSaveInviteCode(_ draft: String, isPending: Bool, isBlocked: Bool) -> Bool {
        !draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty && !isPending && !isBlocked
    }

    static func showsNoticeCounter(_ count: Int) -> Bool { count >= noticeCounterFrom }

    static func isNoticeTooLong(_ count: Int) -> Bool { count > noticeLimit }

    static func canSendNotice(_ text: String, isPending: Bool, isBlocked: Bool) -> Bool {
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        return !trimmed.isEmpty && text.count <= noticeLimit && !isPending && !isBlocked
    }

    static func normalizedLevel(_ level: String) -> String {
        HostNoticeLevel.all.contains(level) ? level : HostNoticeLevel.info
    }

    static func isValidSlug(_ slug: String) -> Bool {
        let trimmed = slug.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        if trimmed.count < 3 || trimmed.count > 32 { return false }
        let allowed = "abcdefghijklmnopqrstuvwxyz0123456789-"
        for character in trimmed {
            if !allowed.contains(character) { return false }
        }
        return true
    }

    static func capacity(_ text: String) -> Int? {
        guard let value = Int(text.trimmingCharacters(in: .whitespacesAndNewlines)) else { return nil }
        if value < capacityMin || value > capacityMax { return nil }
        return value
    }
}

enum HostInviteCodeStatus: String, Equatable {
    case off, onKnown, onUnknown
}

enum HostInviteCodePolicy {
    static let alphabet: [String] = ["A", "B", "C", "D", "E", "F", "G", "H", "J", "K", "M", "N", "P", "Q", "R", "S", "T", "U",
                                     "V", "W", "X", "Y", "Z", "2", "3", "4", "5", "6", "7", "8", "9"]
    static let generatedLength = 6

    static func status(requiresCode: Bool, knownCode: String) -> HostInviteCodeStatus {
        if !requiresCode { return HostInviteCodeStatus.off }
        return knownCode.isEmpty ? HostInviteCodeStatus.onUnknown : HostInviteCodeStatus.onKnown
    }

    static func code(indices: [Int]) -> String {
        var result = ""
        for index in indices {
            let wrapped = ((index % alphabet.count) + alphabet.count) % alphabet.count
            result += alphabet[wrapped]
        }
        return result
    }

    static func generate() -> String {
        var indices: [Int] = []
        for _ in 0..<generatedLength { indices.append(Int.random(in: 0..<alphabet.count)) }
        return code(indices: indices)
    }

    static func isUnchanged(_ draft: String, knownCode: String) -> Bool {
        !knownCode.isEmpty && draft.trimmingCharacters(in: .whitespacesAndNewlines) == knownCode
    }
}

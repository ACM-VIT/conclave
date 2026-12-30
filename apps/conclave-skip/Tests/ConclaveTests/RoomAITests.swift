#if !SKIP
import Foundation
import Testing
@testable import Conclave

@MainActor
struct RoomAITests {
    private static let openAIKey = "sk-abcdefghijklmnop"
    private static let anthropicKey = "sk-ant-abcdefghijklmnop"
    private static let sarvamKey = "sk_abcdefghijklmnop"

    private static func room(_ keys: [RoomAIProvider], owner: String = "me", features: RoomAIFeatures? = nil,
                             model: String? = "gpt-6-luna") -> RoomAIState {
        func key(_ provider: RoomAIProvider) -> RoomAIKey? {
            keys.contains(provider) ? RoomAIKey(source: "room", ownerId: owner, model: model) : nil
        }
        return RoomAIState(features: features, openai: key(.openai), anthropic: key(.anthropic), sarvam: key(.sarvam),
                           cloudflare: key(.cloudflare), typesafe: key(.typesafe))
    }

    private static func presenter(_ state: RoomAIState? = RoomAIState(), isHost: Bool = false) -> RoomAIPresenter {
        let presenter = RoomAIPresenter()
        presenter.apply(RoomAIInputs.make(callSession: 1, userId: "me", isHost: isHost))
        if let state { presenter.applyRoom(state) }
        return presenter
    }

    @Test func theServerStateDecodesWithKeysAndFeatures() throws {
        let json = #"{"openai":{"source":"deployment"},"anthropic":{"source":"room","ownerId":"bob"},"sarvam":{"source":null},"# +
            #""cloudflare":{"source":null},"typesafe":{"source":null},"assistantModel":"claude-opus-5-5","# +
            #""features":{"games":{"enabled":false},"voice":{"model":"gpt-realtime-1.5"}}}"#
        let state = try JSONDecoder().decode(RoomAIState.self, from: Data(json.utf8))
        #expect(RoomAIPolicy.keyStatus(.openai, in: state, userId: "me") == .included)
        #expect(RoomAIPolicy.keyStatus(.anthropic, in: state, userId: "me") == .added)
        #expect(RoomAIPolicy.keyStatus(.anthropic, in: state, userId: "bob") == .mine)
        #expect(RoomAIPolicy.keyStatus(.sarvam, in: state, userId: "me") == .missing)
        #expect(RoomAIPolicy.status(.games, in: state) == .off && RoomAIPolicy.status(.voice, in: state) == .on)
        #expect(RoomAIPolicy.connected(in: state) == "OpenAI, Anthropic")
    }

    @Test func aFeatureNeedsAKeyFromTheCompanyItsModelComesFrom() {
        #expect(RoomAIPolicy.status(.assistant, in: RoomAIState()) == .needsKey)
        #expect(RoomAIPolicy.status(.notes, in: Self.room([.openai])) == .on)
        #expect(RoomAIPolicy.missingKeyProviders(.voice, in: Self.room([.anthropic])) == [.openai])
        let sarvamNotes = RoomAIFeatures(transcription: RoomAIFeature(model: "saaras:v3", enabled: nil))
        #expect(RoomAIPolicy.missingKeyProviders(.notes, in: Self.room([.sarvam], features: sarvamNotes)) == [.openai, .anthropic],
                "the written notes still need a writer")
        let claude = RoomAIFeatures(assistant: RoomAIFeature(model: "claude-sonnet-5-5", enabled: nil))
        #expect(RoomAIPolicy.status(.assistant, in: Self.room([.anthropic], features: claude)) == .on)
        #expect(RoomAIPolicy.status(.assistant, in: Self.room([.openai], features: claude)) == .needsKey)
    }

    @Test func onlyTheOwnerOfAKeyOrAHostCanTakeItAway() {
        let mine = Self.room([.openai])
        #expect(RoomAIPolicy.canRemoveKey(.openai, in: mine, userId: "me", isHost: false))
        #expect(!RoomAIPolicy.canRemoveKey(.openai, in: mine, userId: "bob", isHost: false))
        #expect(RoomAIPolicy.canRemoveKey(.openai, in: mine, userId: "bob", isHost: true))
        let included = RoomAIState(openai: RoomAIKey(source: "deployment", ownerId: nil))
        #expect(!RoomAIPolicy.canRemoveKey(.openai, in: included, userId: "me", isHost: true))
    }

    @Test func modelsAreTheOnesWithAKeyPlusTheOneInUse() {
        #expect(RoomAIPolicy.models(.assistant, in: Self.room([.anthropic]), userId: "me", isHost: true).map(\.id)
                == ["gpt-6.1-sol", "claude-sonnet-5-5", "claude-haiku-5-5", "claude-opus-5-5", "claude-fable-5-1"])
        let other = RoomAIFeatures(assistant: RoomAIFeature(model: "gpt-7-preview", enabled: nil))
        #expect(RoomAIPolicy.models(.assistant, in: Self.room([.openai], features: other), userId: "me", isHost: true).first?.id == "gpt-7-preview")
        #expect(RoomAIPolicy.models(.transcription, in: Self.room([.openai, .sarvam]), userId: "me", isHost: true).map(\.label) == ["OpenAI", "Sarvam"])
    }

    @Test func aKeyThatRunsFewerModelsOffersOnlyThose() async {
        let presenter = Self.presenter(Self.room([.openai, .anthropic], features: RoomAIFeatures(assistant: RoomAIFeature(model: "gpt-6-luna", enabled: nil))),
                                       isHost: true)
        var catalogs = [RoomAICatalog(provider: "openai", source: "live", models: [RoomAICatalogModel(id: "gpt-6-luna", label: "GPT-6 Luna")]),
                        RoomAICatalog(provider: "anthropic", source: "built-in", models: [])]
        presenter.loadCatalogs = { catalogs }
        #expect(presenter.models(.assistant).count == RoomAIPolicy.writingModels.count)
        await presenter.refreshModels()
        #expect(presenter.models(.assistant).map(\.id)
            == ["gpt-6-luna", "claude-sonnet-5-5", "claude-haiku-5-5", "claude-opus-5-5", "claude-fable-5-1"])
        catalogs = [RoomAICatalog(provider: "openai", source: "live", models: [RoomAICatalogModel(id: "gpt-5.6", label: "GPT-5.6")])]
        await presenter.refreshModels()
        #expect(presenter.models(.assistant).filter { $0.provider == .openai }.map(\.label) == ["GPT-6 Luna", "GPT-5.6"],
                "the model in use stays, and a key without our models offers its own")
        presenter.apply(RoomAIInputs.make(callSession: 2, userId: "me", isHost: true))
        #expect(presenter.catalogs.isEmpty)
    }

    @Test func aReplacedKeyThatLooksTheSameStillAsksForItsModelsAgain() async {
        let room = Self.room([.openai], owner: "bob")
        let presenter = Self.presenter(room, isHost: true)
        let old = [RoomAICatalog(provider: "openai", source: "live", models: [RoomAICatalogModel(id: "gpt-6-luna", label: "GPT-6 Luna")])]
        let seen = presenter.roomChanges
        presenter.loadCatalogs = {
            await MainActor.run { presenter.applyRoom(room) }
            return old
        }
        await presenter.refreshModels()
        #expect(presenter.roomChanges != seen, "the page asks again")
        #expect(presenter.catalogs.isEmpty, "the answer for the earlier key is dropped")
    }

    @Test func eachUseNamesTheModelOrCompanyThatDoesTheWork() {
        let openAI = Self.room([.openai])
        #expect(RoomAIPolicy.workers(.assistant, in: openAI) == "GPT-6.1 Sol")
        #expect(RoomAIPolicy.workers(.notes, in: openAI) == "OpenAI, GPT-6.1 Sol")
        #expect(RoomAIPolicy.workers(.voice, in: openAI) == "OpenAI")
        #expect(RoomAIPolicy.workers(.games, in: openAI) == "GPT-6 Luna")
        let claude = RoomAIFeatures(minutes: RoomAIFeature(model: "claude-sonnet-5-5", enabled: nil),
                                    games: RoomAIFeature(model: "gpt-9-next", enabled: false))
        let mixed = Self.room([.sarvam, .anthropic], features: claude)
        #expect(RoomAIPolicy.workers(.notes, in: mixed) == "Sarvam, Claude Sonnet 5.5")
        #expect(RoomAIPolicy.workers(.games, in: mixed) == "gpt-9-next", "a model this app does not know shows its own name")
    }

    @Test func pastingAKeyPicksItsCompany() {
        let editor = RoomAIKeyEditor(choices: [.openai, .sarvam])
        #expect(editor.provider == .openai && !editor.canSubmit)
        editor.editKey("  " + Self.sarvamKey + "\n")
        #expect(editor.provider == .sarvam && editor.canSubmit && editor.begin())
        #expect(!editor.begin(), "one check at a time")
    }

    @Test func aKeyThatCannotWorkFailsBeforeItIsSent() {
        let one = RoomAIKeyEditor(choices: [.openai])
        one.editKey(Self.anthropicKey)
        #expect(!one.begin() && one.problem == .otherCompany)
        one.editKey("hello")
        #expect(one.problem == .none && !one.begin() && one.problem == .notAKey)
        let notes = RoomAIKeyEditor(choices: [.openai, .sarvam])
        notes.editKey(Self.anthropicKey)
        #expect(!notes.begin() && notes.problem == .notForThis)
        let cloudflare = RoomAIKeyEditor(choices: [.cloudflare])
        cloudflare.editKey("token")
        #expect(!cloudflare.canSubmit)
        cloudflare.editAccountId("no spaces please")
        #expect(!cloudflare.begin() && cloudflare.problem == .account)
        cloudflare.editAccountId("0123456789abcdef")
        #expect(cloudflare.begin())
    }

    @Test func aRefusedKeyStaysInTheFieldWithTheReason() async throws {
        let presenter = Self.presenter()
        presenter.perform = { _ in RoomAIConfigureResponse(state: nil, error: "OpenAI didn't accept this key.") }
        presenter.openKey(.openai, on: .panel)
        let editor = try #require(presenter.request(on: .panel)).editor
        editor.editKey(Self.openAIKey)
        await presenter.addRequestedKey()
        #expect(editor.problem == .refused && editor.refusal == "OpenAI didn't accept this key." && editor.key == Self.openAIKey)
        presenter.perform = { _ in RoomAIConfigureResponse.unanswered }
        await presenter.addRequestedKey()
        #expect(editor.problem == .notSaved && presenter.request != nil)
        presenter.perform = { command in
            #expect(command.payload(roomId: "abc") == RoomAIConfigureRequest(roomId: "abc", provider: "openai", apiKey: Self.openAIKey,
                                                                             remove: nil, feature: nil, settings: nil))
            return RoomAIConfigureResponse(state: Self.room([.openai]), error: nil)
        }
        await presenter.addRequestedKey()
        #expect(editor.key.isEmpty && presenter.keyStatus(.openai) == .mine && presenter.request == nil)
    }

    @Test func aStoredKeySaysWhoAddedItAndClosesOnceItIsGone() async throws {
        let presenter = Self.presenter(Self.room([.openai], owner: "bob"), isHost: true)
        presenter.openKey(.openai, on: .panel)
        #expect(try #require(presenter.request(on: .panel)).status == .added && presenter.canRemoveKey(.openai))
        presenter.perform = { _ in RoomAIConfigureResponse(state: nil, error: "Try again.") }
        await presenter.removeKey(.openai)
        #expect(presenter.failure == "openai" && presenter.request != nil)
        presenter.perform = { _ in RoomAIConfigureResponse(state: RoomAIState(), error: nil) }
        await presenter.removeKey(.openai)
        #expect(presenter.request == nil && presenter.keyStatus(.openai) == .missing)
    }

    @Test func someoneElsesKeyTakesThePlaceOfTheFormForThatCompany() throws {
        let presenter = Self.presenter()
        presenter.openKey(.anthropic, on: .panel)
        presenter.applyRoom(Self.room([.openai], owner: "bob"))
        #expect(try #require(presenter.request).status == .missing, "another company's key changes nothing here")
        presenter.applyRoom(Self.room([.openai, .anthropic], owner: "bob"))
        #expect(try #require(presenter.request).status == .added)
    }

    @Test func aCheckGoesOnWhileTheSheetIsClosed() async throws {
        let presenter = Self.presenter()
        var answer: CheckedContinuation<RoomAIConfigureResponse, Never>?
        presenter.perform = { _ in await withCheckedContinuation { answer = $0 } }
        presenter.openKey(.openai, on: .panel)
        let first = try #require(presenter.request)
        first.editor.editKey(Self.openAIKey)
        let check = Task { await presenter.addRequestedKey() }
        while answer == nil { await Task.yield() }
        presenter.cancelRequest(id: first.id)
        presenter.openKey(.openai, on: .panel)
        let second = try #require(presenter.request)
        #expect(second.id != first.id && second.editor.isChecking)
        answer?.resume(returning: RoomAIConfigureResponse(state: Self.room([.openai]), error: nil))
        await check.value
        #expect(presenter.request == nil && presenter.keyStatus(.openai) == .mine)
        presenter.applyRoom(RoomAIState())
        presenter.openKey(.openai, on: .panel)
        #expect(try #require(presenter.request).editor.canSubmit == false && presenter.request?.editor.isBusy == false)
    }

    @Test func aRefusedKeyIsForgottenWhenItsSheetIsAlreadyClosed() async throws {
        let presenter = Self.presenter()
        presenter.openKey(.openai, on: .panel)
        let first = try #require(presenter.request)
        first.editor.editKey(Self.openAIKey)
        presenter.perform = { _ in
            presenter.cancelRequest(id: first.id)
            return RoomAIConfigureResponse(state: nil, error: "OpenAI didn't accept this key.")
        }
        await presenter.addRequestedKey()
        presenter.openKey(.openai, on: .panel)
        #expect(try #require(presenter.request).editor.key.isEmpty)
    }

    @Test func whoeverGaveTheListeningKeyCanStopTheNotesButNotChangeTheWriter() {
        let captionsOnly = RoomAIFeatures(minutes: RoomAIFeature(model: nil, enabled: false), questions: RoomAIFeature(model: nil, enabled: false))
        let presenter = Self.presenter(Self.room([.sarvam], features: captionsOnly))
        #expect(presenter.status(.notes) == .on && presenter.canChange(.notes) && presenter.canChooseModel([.transcription]))
        #expect(!presenter.canChooseModel(RoomAIUse.notes.writingFeatures))
        #expect(!Self.presenter(Self.room([.sarvam], owner: "bob", features: captionsOnly)).canChange(.notes))
    }

    @Test func aClosedSheetForgetsTheKeyInIt() throws {
        let presenter = Self.presenter()
        presenter.openKey(for: .assistant, on: .panel)
        try #require(presenter.request).editor.editKey(Self.openAIKey)
        presenter.hostDidClose(.panel)
        #expect(presenter.request == nil)
        presenter.openKey(for: .assistant, on: .panel)
        #expect(try #require(presenter.request).editor.key.isEmpty)
    }

    @Test func aKeyNamesThePersonWhoAddedItWhileTheyAreKnown() {
        let state = MeetingState()
        state.displayNames = ["bob#second": "Maya Rao"]
        let presenter = Self.presenter(Self.room([.openai], owner: "bob#first"))
        presenter.personName = { state.knownDisplayName(for: $0) }
        #expect(presenter.keyOwnerName(.openai) == "Maya Rao")
        #expect(presenter.keyOwnerName(.sarvam) == nil)
        state.displayNames = [:]
        #expect(presenter.keyOwnerName(.openai) == nil)
        presenter.applyRoom(Self.room([.openai]))
        #expect(presenter.keyOwnerName(.openai) == nil)
    }

    @Test func aFeatureThatHasItsKeyOpensNothing() {
        let presenter = Self.presenter(Self.room([.openai]))
        presenter.openKey(for: .assistant, on: .panel)
        #expect(presenter.request == nil)
    }

    @Test(arguments: [
        ("sk-proj-AbCdEfGhIjKlMn3f9a", "sk-proj \u{2022}\u{2022}\u{2022}\u{2022} 3f9a"),
        (" sk-ant-api03-AbCdEfGhIjKlwxyz\n", "sk-ant-api03 \u{2022}\u{2022}\u{2022}\u{2022} wxyz"),
        ("sk_AbCdEfGhIjKl9876", "sk \u{2022}\u{2022}\u{2022}\u{2022} 9876"),
        ("AbCdEfGhIjKl9876", "\u{2022}\u{2022}\u{2022}\u{2022} 9876"),
        ("sk-proj-Ab3f9a", "\u{2022}\u{2022}\u{2022}\u{2022} 3f9a"),
        ("sk-abcd3f9a", "\u{2022}\u{2022}\u{2022}\u{2022}\u{2022}\u{2022}\u{2022}\u{2022}\u{2022}\u{2022}\u{2022}")
    ])
    func aKeyShowsOnlyItsKnownStartAndItsLastFour(key: String, shown: String) {
        #expect(RoomAIKeyPolicy.shortForm(key) == shown)
    }

    @Test func theShortFormWaitsForAPasteOrForYouToLeaveTheField() {
        let editor = RoomAIKeyEditor(choices: [.openai])
        for count in 1...Self.openAIKey.count { editor.editKey(String(Self.openAIKey.prefix(count))) }
        #expect(editor.shortForm.isEmpty, "typing by hand shows dots as before")
        editor.leaveKey()
        #expect(editor.shortForm.hasSuffix("mnop"))
        editor.editKey(Self.openAIKey + "q")
        #expect(editor.shortForm.isEmpty)
        editor.editKey("")
        editor.pasteKey(" " + Self.openAIKey + "\n")
        #expect(editor.key == Self.openAIKey && editor.shortForm.hasSuffix("mnop"))
        editor.editKey("")
        editor.editKey(Self.openAIKey)
        #expect(editor.shortForm.hasSuffix("mnop"), "a paste from the keyboard counts too")
    }

    @Test func aFeatureNamesTheCompanyOnceTheKeyDoes() {
        let editor = RoomAIKeyEditor(choices: [.openai, .anthropic])
        #expect(editor.recognized == nil)
        editor.editKey(Self.anthropicKey)
        #expect(editor.recognized == .anthropic)
        editor.editKey("hello")
        #expect(editor.recognized == nil)
        #expect(RoomAIKeyEditor(choices: [.openai]).recognized == .openai)
    }

    @Test func theFormAsksForTheSecondKeyBeforeItCarriesOn() async throws {
        let presenter = Self.presenter()
        var states = [
            Self.room([.sarvam], features: RoomAIFeatures(transcription: RoomAIFeature(model: "saaras:v3", enabled: nil))),
            Self.room([.sarvam, .openai], features: RoomAIFeatures(transcription: RoomAIFeature(model: "saaras:v3", enabled: nil)))
        ]
        presenter.perform = { _ in RoomAIConfigureResponse(state: states.removeFirst(), error: nil) }
        var carriedOn = 0
        #expect(!presenter.hasKey(for: .notes, host: .transcript, carryOn: { carriedOn += 1 }))
        let first = try #require(presenter.request(on: .transcript))
        #expect(first.editor.choices == [.openai, .sarvam] && presenter.request(on: .chat) == nil)
        first.editor.editKey(Self.sarvamKey)
        await presenter.addRequestedKey()
        let second = try #require(presenter.request)
        #expect(second.id == first.id && second.editor.choices == [.openai, .anthropic])
        second.editor.editKey(Self.openAIKey)
        await presenter.addRequestedKey()
        #expect(presenter.request == nil && carriedOn == 0)
        presenter.requestDidClose()
        presenter.requestDidClose()
        #expect(carriedOn == 1)
    }

    @Test func aKeyFromTheOtherCompanyMovesTheFeatureToAModelTheKeyCanRun() async throws {
        let presenter = Self.presenter(RoomAIState(features: RoomAIFeatures(assistant: RoomAIFeature(model: "claude-opus-5-5", enabled: nil))))
        var sent: [String] = []
        presenter.perform = { command in
            sent.append(command.kind.rawValue + " " + command.model)
            let model = command.kind == .setModel ? command.model : "claude-opus-5-5"
            let features = RoomAIFeatures(assistant: RoomAIFeature(model: model, enabled: nil))
            return RoomAIConfigureResponse(state: Self.room([.openai], features: features), error: nil)
        }
        #expect(!presenter.hasKey(for: .assistant, host: .chat, carryOn: {}))
        let request = try #require(presenter.request)
        request.editor.editKey(Self.openAIKey)
        await presenter.addRequestedKey()
        #expect(sent == ["addKey ", "setModel gpt-6-luna"] && presenter.request == nil && presenter.status(.assistant) == .on)
    }

    @Test func aKeyForACompanyThatIsIncludedMovesTheFeatureToIt() async throws {
        let included = RoomAIKey(source: "deployment", ownerId: nil)
        func state(_ model: String) -> RoomAIState {
            RoomAIState(features: RoomAIFeatures(assistant: RoomAIFeature(model: model, enabled: nil)), openai: included)
        }
        let presenter = Self.presenter(state("claude-opus-5-5"), isHost: true)
        var sent: [String] = []
        presenter.perform = { command in
            sent.append(command.kind.rawValue + " " + command.model)
            return RoomAIConfigureResponse(state: state(command.kind == .setModel ? command.model : "claude-opus-5-5"), error: nil)
        }
        #expect(!presenter.hasKey(for: .assistant, host: .chat, carryOn: {}))
        try #require(presenter.request).editor.editKey(Self.openAIKey)
        await presenter.addRequestedKey()
        #expect(sent == ["addKey ", "setModel gpt-6.1-sol"] && presenter.request == nil && presenter.status(.assistant) == .on)
    }

    @Test func aKeyThatCannotWriteLeavesTheWritingWhereItWas() async throws {
        let claude = RoomAIFeatures(assistant: RoomAIFeature(model: "claude-opus-5-5", enabled: nil))
        let presenter = Self.presenter(RoomAIState(features: claude))
        presenter.openKey(for: .assistant, on: .chat)
        try #require(presenter.request).editor.editKey(Self.openAIKey)
        var sent: [RoomAICommandKind] = []
        presenter.perform = { command in
            sent.append(command.kind)
            return RoomAIConfigureResponse(state: Self.room([.openai], features: claude, model: nil), error: nil)
        }
        await presenter.addRequestedKey()
        #expect(sent == [.addKey] && presenter.request?.editor.choices == [.openai, .anthropic])
    }

    @Test func aKeyFromSomeoneElseClosesTheFormAndCarriesOn() throws {
        let presenter = Self.presenter()
        var carriedOn = 0
        #expect(!presenter.hasKey(for: .assistant, host: .chat, carryOn: { carriedOn += 1 }))
        presenter.applyRoom(Self.room([.openai], owner: "bob"))
        #expect(presenter.request == nil)
        presenter.requestDidClose()
        #expect(carriedOn == 1)
    }

    @Test func closingTheFormOrItsPanelForgetsTheTap() throws {
        let presenter = Self.presenter()
        #expect(!presenter.hasKey(for: .assistant, host: .chat, carryOn: { Issue.record("the form was closed") }))
        presenter.cancelRequest(id: try #require(presenter.request).id)
        presenter.requestDidClose()
        #expect(!presenter.hasKey(for: .notes, host: .transcript, carryOn: { Issue.record("the panel closed") }))
        presenter.hostDidClose(.chat)
        #expect(presenter.request != nil)
        presenter.hostDidClose(.transcript)
        presenter.requestDidClose()
        #expect(presenter.request == nil)
    }

    @Test func beforeTheStateArrivesTheServerDecides() {
        #expect(Self.presenter(nil).hasKey(for: .assistant, host: .chat, carryOn: {}))
    }

    @Test func aSwitchThatFailsSaysSoAndTheNextTryClearsIt() async {
        let presenter = Self.presenter(Self.room([.openai]), isHost: true)
        presenter.perform = { _ in RoomAIConfigureResponse(state: nil, error: "Only a host can change this.") }
        await presenter.setEnabled(.games, on: false)
        #expect(presenter.failure == "games" && presenter.failureText == "Only a host can change this." && presenter.pending.isEmpty)
        presenter.perform = { command in
            #expect(command.payload(roomId: "abc").settings == RoomAIFeature(model: nil, enabled: false))
            return RoomAIConfigureResponse(state: Self.room([.openai], features: RoomAIFeatures(games: RoomAIFeature(model: nil, enabled: false))),
                                           error: nil)
        }
        await presenter.setEnabled(.games, on: false)
        #expect(presenter.status(.games) == .off && presenter.failure.isEmpty)
    }

    @Test func theWritingModelChangesForNotesAndAnswersTogether() async {
        let presenter = Self.presenter(Self.room([.openai]), isHost: true)
        var changed: [String] = []
        presenter.perform = { command in
            changed.append(command.feature.rawValue + " " + command.model)
            return RoomAIConfigureResponse(state: presenter.state, error: nil)
        }
        await presenter.setModel(.notes, features: RoomAIUse.notes.writingFeatures, model: "gpt-6-astra")
        #expect(changed == ["minutes gpt-6-astra", "questions gpt-6-astra"])
    }

    @Test func aNewCallForgetsTheLastOne() async throws {
        let presenter = Self.presenter()
        presenter.openKey(.openai, on: .panel)
        try #require(presenter.request).editor.editKey(Self.openAIKey)
        presenter.perform = { _ in
            presenter.apply(RoomAIInputs.make(callSession: 2, userId: "me", isHost: false))
            return RoomAIConfigureResponse(state: Self.room([.openai]), error: nil)
        }
        await presenter.addRequestedKey()
        #expect(!presenter.isKnown && presenter.request == nil && presenter.keyStatus(.openai) == .missing)
        presenter.openKey(.openai, on: .panel)
        #expect(try #require(presenter.request).editor.key.isEmpty)
    }

    @Test func leavingWhileAKeyIsAddedChangesNothingInTheNextMeeting() async throws {
        let claude = RoomAIFeature(model: "claude-opus-5-5", enabled: nil)
        let features = RoomAIFeatures(minutes: claude, questions: claude)
        let presenter = Self.presenter(RoomAIState(features: features))
        presenter.openKey(for: .notes, on: .transcript)
        try #require(presenter.request).editor.editKey(Self.openAIKey)
        var sent: [RoomAICommandKind] = []
        presenter.perform = { command in
            sent.append(command.kind)
            if command.kind == .setModel { presenter.apply(RoomAIInputs.make(callSession: 2, userId: "me", isHost: true)) }
            return RoomAIConfigureResponse(state: Self.room([.openai], features: features), error: nil)
        }
        await presenter.addRequestedKey()
        #expect(sent == [.addKey, .setModel] && !presenter.isKnown)
    }

    @Test func aHostCanMoveAUseToAKeyThatIsThereWithoutAddingAnother() async {
        let features = RoomAIFeatures(assistant: RoomAIFeature(model: "claude-opus-5-5", enabled: nil))
        let host = Self.presenter(Self.room([.openai], owner: "bob", features: features), isHost: true)
        #expect(host.status(.assistant) == .needsKey && host.showsSettings(.assistant))
        host.perform = { command in
            let moved = RoomAIFeatures(assistant: RoomAIFeature(model: command.model, enabled: nil))
            return RoomAIConfigureResponse(state: Self.room([.openai], owner: "bob", features: moved), error: nil)
        }
        await host.setModel(.assistant, features: RoomAIUse.assistant.writingFeatures, model: "gpt-6.1-sol")
        #expect(host.status(.assistant) == .on)

        #expect(!Self.presenter(Self.room([.openai], owner: "bob", features: features)).showsSettings(.assistant), "a guest cannot change it")
        #expect(!Self.presenter(Self.room([], features: features), isHost: true).showsSettings(.assistant), "there is no other key")
        #expect(!Self.presenter(Self.room([.sarvam], features: features), isHost: true).showsSettings(.assistant), "Sarvam does not write")
        #expect(host.showsSettings(.voice))
    }

    @Test func theAssistantWaitsForAKeyThenForConsentThenSends() async throws {
        let keys = Self.presenter()
        let consent = AIConsentPresenter(defaults: IsolatedDefaults.make())
        consent.applyRoom(RoomAIState())
        let chat = ChatPresenter(aiConsent: consent, roomAI: keys)
        chat.apply(ChatPoliciesTests.inputs([]), change: .messages)
        var log: [ChatCommandRequest] = []
        chat.onCommand = { log.append($0) }
        keys.perform = { _ in RoomAIConfigureResponse(state: Self.room([.openai]), error: nil) }
        #expect(chat.send(text: "@Conclave summarize") == .held)
        #expect(consent.prompt == nil, "the key comes first")
        let request = try #require(keys.request(on: .chat))
        request.editor.editKey(Self.openAIKey)
        await keys.addRequestedKey()
        keys.requestDidClose()
        #expect(log.isEmpty)
        consent.accept(id: try #require(consent.prompt(on: .chat)).id)
        #expect(log.count == 1)
    }

    @Test func aQuestionAskedBeforeTheRoomIsKnownStillWaitsForAKey() async throws {
        let keys = Self.presenter(nil)
        let consent = AIConsentPresenter(defaults: IsolatedDefaults.make())
        let chat = ChatPresenter(aiConsent: consent, roomAI: keys)
        chat.apply(ChatPoliciesTests.inputs([]), change: .messages)
        var log: [ChatCommandRequest] = []
        chat.onCommand = { log.append($0) }
        keys.perform = { _ in RoomAIConfigureResponse(state: Self.room([.openai]), error: nil) }
        #expect(chat.send(text: "@Conclave summarize") == .held)
        keys.applyRoom(RoomAIState())
        consent.applyRoom(RoomAIState())
        consent.accept(id: try #require(consent.prompt(on: .chat)).id)
        #expect(log.isEmpty)
        try #require(keys.request(on: .chat)).editor.editKey(Self.openAIKey)
        await keys.addRequestedKey()
        keys.requestDidClose()
        #expect(log.count == 1)
    }

    @Test func aGuestChoosesOnlyModelsTheirOwnKeyCanRun() {
        let claude = RoomAIFeatures(assistant: RoomAIFeature(model: "claude-opus-5-5", enabled: nil))
        let mixed = RoomAIState(features: claude, openai: RoomAIKey(source: "room", ownerId: "me"),
                                anthropic: RoomAIKey(source: "room", ownerId: "bob"))
        let guest = Self.presenter(mixed)
        #expect(!guest.canChange(.assistant) && guest.canChooseModel([.assistant]))
        #expect(guest.models(.assistant).map(\.id) == ["gpt-6.1-sol", "gpt-6-luna", "gpt-6-astra", "claude-opus-5-5"])
        let included = Self.presenter(RoomAIState(openai: RoomAIKey(source: "deployment", ownerId: nil)))
        #expect(!included.canChooseModel([.assistant]) && included.models(.assistant).map(\.id) == ["gpt-6.1-sol"])
        let stuck = Self.presenter(Self.room([.openai], features: claude))
        #expect(stuck.status(.assistant) == .needsKey && stuck.showsSettings(.assistant), "their own key can take over")
    }

    @Test func choosingTheModelInUseAgainAsksForNothingTheirKeyCannotRun() async {
        let features = RoomAIFeatures(minutes: RoomAIFeature(model: "claude-opus-5-5", enabled: nil),
                                      questions: RoomAIFeature(model: "gpt-6.1-sol", enabled: nil))
        let guest = Self.presenter(RoomAIState(features: features, openai: RoomAIKey(source: "room", ownerId: "me"),
                                               anthropic: RoomAIKey(source: "room", ownerId: "bob")))
        var sent: [String] = []
        guest.perform = { command in
            sent.append(command.feature.rawValue + " " + command.model)
            return RoomAIConfigureResponse(state: guest.state, error: nil)
        }
        await guest.setModel(.notes, features: RoomAIUse.notes.writingFeatures, model: "claude-opus-5-5")
        #expect(sent.isEmpty && guest.failure.isEmpty)
        await guest.setModel(.notes, features: RoomAIUse.notes.writingFeatures, model: "gpt-6-luna")
        #expect(sent == ["minutes gpt-6-luna", "questions gpt-6-luna"])
    }

    @Test func aTypedKeyIsForgottenOnceSomeoneElseAddsThatCompany() throws {
        let presenter = Self.presenter()
        presenter.openKey(.openai, on: .panel)
        let typed = try #require(presenter.request).editor
        typed.editKey(Self.openAIKey)
        presenter.applyRoom(Self.room([.openai], owner: "bob"))
        #expect(try #require(presenter.request).editor !== typed)
        presenter.applyRoom(RoomAIState())
        presenter.openKey(.openai, on: .panel)
        #expect(try #require(presenter.request).editor.key.isEmpty)
    }

    @Test func aModelThatCannotFollowTheKeySaysSoAndTheNextTryFinishes() async throws {
        let claude = RoomAIFeatures(assistant: RoomAIFeature(model: "claude-opus-5-5", enabled: nil))
        let presenter = Self.presenter(RoomAIState(features: claude))
        presenter.openKey(for: .assistant, on: .panel)
        let editor = try #require(presenter.request).editor
        editor.editKey(Self.openAIKey)
        var refuses = true
        presenter.perform = { command in
            if command.kind == .addKey { return RoomAIConfigureResponse(state: Self.room([.openai], features: claude), error: nil) }
            if refuses { return RoomAIConfigureResponse(state: nil, error: "Try again.") }
            let moved = RoomAIFeatures(assistant: RoomAIFeature(model: command.model, enabled: nil))
            return RoomAIConfigureResponse(state: Self.room([.openai], features: moved), error: nil)
        }
        await presenter.addRequestedKey()
        #expect(presenter.request?.editor === editor && editor.problem == .refused && editor.refusal == "Try again.")
        refuses = false
        await presenter.addRequestedKey()
        #expect(presenter.request == nil && presenter.status(.assistant) == .on)
    }

    @Test func everyQuestionAskedBeforeTheRoomIsKnownIsSentOnceTheKeyIsIn() async throws {
        let keys = Self.presenter(nil)
        let consent = AIConsentPresenter(defaults: AIConsentFixtures.acceptedDefaults())
        let chat = ChatPresenter(aiConsent: consent, roomAI: keys)
        chat.apply(ChatPoliciesTests.inputs([]), change: .messages)
        var texts: [String] = []
        chat.onCommand = { texts.append($0.text) }
        keys.perform = { _ in RoomAIConfigureResponse(state: Self.room([.openai]), error: nil) }
        #expect(chat.send(text: "@Conclave one") == .held && chat.send(text: "@Conclave two") == .held)
        keys.applyRoom(RoomAIState())
        consent.applyRoom(RoomAIState())
        #expect(texts.isEmpty && chat.returnedMessage == nil)
        try #require(keys.request(on: .chat)).editor.editKey(Self.openAIKey)
        await keys.addRequestedKey()
        keys.requestDidClose()
        #expect(texts == ["@Conclave one", "@Conclave two"])
    }
}
#endif

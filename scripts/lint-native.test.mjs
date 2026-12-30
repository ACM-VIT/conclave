import assert from "node:assert/strict";
import { test } from "node:test";
import { evaluate, lintFile, lintSource } from "./lint-native.mjs";

const rules = (source) => lintSource(source).map((finding) => `${finding.line}:${finding.rule}`);
const fileRules = (file, text) => lintFile(file, text).map((finding) => `${finding.line}:${finding.rule}`);

test("conditions are evaluated as Skip's Android transpile sees them", () => {
  assert.equal(evaluate("SKIP"), true);
  assert.equal(evaluate("!SKIP"), false);
  assert.equal(evaluate("os(iOS) && !SKIP"), false);
  assert.equal(evaluate("SKIP || os(iOS)"), true);
  assert.equal(evaluate("canImport(UIKit)"), false);
  assert.equal(evaluate("canImport(SkipUI)"), true);
  assert.equal(evaluate("DEBUG && targetEnvironment(simulator)"), false);
});

test("transpiled code with a type-qualified function reference fails", () => {
  assert.deepEqual(rules("let a = ids.map(String.init)\nlet b = rows.compactMap(Self.parse)\n"), ["1:function-reference", "2:function-reference"]);
});

test("closures, key paths and bound instance references pass", () => {
  assert.deepEqual(rules("let a = ids.map { String($0) }\nlet b = rows.map(\\.id)\nlet c = id.map(state.isLocal)\n"), []);
});

test("code that Skip never transpiles is skipped", () => {
  const source = ["#if !SKIP", "let a = ids.map(String.init)", "#else", "let b = ids.map(String.init)", "#endif", "#if os(iOS) && !SKIP", "let c = x &+ 1", "#endif"].join("\n");
  assert.deepEqual(rules(source), ["4:function-reference"]);
});

test("elseif chains and nesting track the active branch", () => {
  const source = ["#if os(iOS)", "let a = c.isLetter", "#elseif SKIP", "#if DEBUG", "let b = c.isLetter", "#endif", "#else", "let d = c.isLetter", "#endif"].join("\n");
  assert.deepEqual(rules(source), ["5:is-letter"]);
});

test("overflow operators fail; && and inout do not", () => {
  assert.deepEqual(rules("var h = a &+ b\nif a && b { f(&x) }\n"), ["1:overflow-operator"]);
});

test("a two-value onChange fails only where Skip transpiles it", () => {
  const source = [".onChange(of: state.count) { _, next in apply(next) }", "#if !SKIP", ".onChange(of: state.count) { old, new in apply(new) }", "#endif", ".onChange(of: state.count) { apply() }"].join("\n");
  assert.deepEqual(rules(source), ["1:two-value-on-change"]);
});

test("a property read under the outside label of a parameter fails", () => {
  const source = [
    "func attach(sessionId id: String, mount: Int) -> Bool {",
    "    if id != sessionId { return false }",
    "    return id == self.sessionId && start(sessionId: id)",
    "}",
    "init(name given: String) { name = given }",
  ].join("\n");
  assert.deepEqual(rules(source), ["2:label-hides-property", "5:label-hides-property"]);
});

test("labels that hide nothing pass", () => {
  const source = [
    "func rows(for id: String) { for row in rows { show(row) } }",
    "func pick(at index: Int) -> Int { let at = index; return at }",
    "func install(on host: Host) { host.mirror = { [weak self] on in self?.set(on) } }",
    "func send(to user: String) { send(to: user); log(user.to, .to) }",
    "func move(x: Int, _ y: Int) { x + y }",
    "protocol Host { func attach(sessionId id: String) }",
    "var sessionId: String { return sessionId }",
  ].join("\n");
  assert.deepEqual(rules(source), []);
});

test("a local name covers a label only inside its own scope", () => {
  const reads = [
    "func a(id value: Int) { rows.forEach { id in use(id) }; use(id) }",
    "func b(id value: Int) { rows.forEach { (id: Int, _) in use(id) }; use(id) }",
    "func c(id value: Int) { for id in rows { use(id) }; use(id) }",
    "func d(id value: Int) { if let id = other { use(id) } else { use(id) } }",
    "func e(id value: Int) { do { let id = 1; use(id) }; use(id) }",
    "func f(id value: Int) { func inner(id: Int) { use(id) }; use(id) }",
    "func g(id value: Int) { use(id); let id = 1; use(id) }",
    "func h(id value: Int) { run { [id] in use(id) } }",
    "func i(id value: Int) { let id = id; use(id) }",
    "func j(id value: Int) { switch kind { case .one(let id): use(id); case .two: use(id) } }",
    "func k(id value: Int) { run { for row in rows { use(id) } } }",
    "func l(id value: Int) { run { [identity] in use(identity, id) } }",
    "func m(id value: Int) { run { [identity = other] in use(identity, id) } }",
    "func n(id value: Int) { rows.forEach { identity in use(identity, id) } }",
    "func o(id value: Int) { let identity = 1; use(identity, id) }",
  ];
  for (const source of reads) assert.deepEqual(rules(source), ["1:label-hides-property"], source);
});

test("a local name under a label passes in its own scope", () => {
  const source = [
    "func a(item value: Int) { use(value); for item in [1] { use(item) } }",
    "func b(item value: Int) { rows.map { item in item + 1 } }",
    "func c(item value: Int) { guard let item = next() else { return }; use(item) }",
    "func d(item value: Int) { if let item = next(), item > 0 { use(item) } }",
    "func e(item value: Int) { switch kind { case .one(let item) where item > 0: use(item)\n default: break } }",
    "func f(item value: Int) { let (item, other) = pair; use(item, other) }",
    "func g(completion callback: () -> Void) { animate {} completion: { callback() } }",
  ].join("\n");
  assert.deepEqual(rules(source), []);
});

test("text inside strings and comments never fails a transpile rule", () => {
  const source = [
    'let a = "Character.isLetter is unavailable"',
    'let b = #"ids.map(String.init) and a &+ b"#',
    'let c = """',
    'c.isLetter',
    '"""',
    "/* x &+ 1 /* nested c.isLetter */ still a comment */ let d = 1",
    'let e = "https://example.com" + label.isLetter.description',
  ].join("\n");
  assert.deepEqual(rules(source), ["7:is-letter"]);
});

test("code inside string interpolation is still checked", () => {
  assert.deepEqual(rules('let a = "\\(ids.map(String.init)) \\(name ?? "x")"\n'), ["1:function-reference"]);
});

test("a two-value onChange split across lines fails", () => {
  const source = [".onChange(of: state.count) {", "    old, new in", "    apply(new)", "}", ".onChange(of: a,", "          initial: true) { _, next in apply(next) }"].join("\n");
  assert.deepEqual(rules(source), ["1:two-value-on-change", "5:two-value-on-change"]);
});

test("a two-value onChange whose value holds a closure or parentheses fails", () => {
  const source = [
    ".onChange(of: rows.map { $0.id }) { _, next in apply(next) }",
    ".onChange(of: rows.filter { ok($0) }.map(\\.id)) { old, new in apply(new) }",
    ".onChange(of: rows.map { $0.id }) { next in apply(next) }",
  ].join("\n");
  assert.deepEqual(rules(source), ["1:two-value-on-change", "2:two-value-on-change"]);
});

test("a two-value onChange with its argument label on the next line fails", () => {
  const source = [".onChange(", "    of: state.count", ") { old, new in", "    apply(new)", "}", ".onChange (of: state.count) { _, next in apply(next) }"].join("\n");
  assert.deepEqual(rules(source), ["1:two-value-on-change", "6:two-value-on-change"]);
});

test("a two-value onChange with a capture list, typed parameters or an argument closure fails", () => {
  const source = [
    ".onChange(of: value) { [weak self] old, new in self?.apply(new) }",
    ".onChange(of: value) { (old: [String: Int], new: [String: Int]) in apply(new) }",
    ".onChange(of: value) { (old, new) async throws -> Void in apply(new) }",
    ".onChange(of: value, initial: true, { old, new in apply(new) })",
    ".onChange(of: value, { _, next in apply(next) })",
  ].join("\n");
  assert.deepEqual(rules(source), [1, 2, 3, 4, 5].map((line) => `${line}:two-value-on-change`));
});

test("a two-value onChange written with shorthand arguments fails, counting only its own scope", () => {
  const source = [
    ".onChange(of: markdown) { renderState.update(markdown: $1, isStreaming: isStreaming) }",
    ".onChange(of: markdown) { apply($0) }",
    ".onChange(of: markdown) { rows.forEach { use($0, $1) } }",
    ".onChange(of: markdown) { rows.forEach { use($0) }; log($1) }",
    ".onChange(of: markdown) { if flag { apply($1) } else { reset() } }",
    ".onChange(of: markdown) { for row in rows { use(row, $1) } }",
    ".onChange(of: markdown) { rows.sorted { $0 < $1 }.forEach(apply) }",
    ".onChange(of: markdown) { if rows.contains(where: { $0 == $1 }) { reset() } }",
    ".onChange(of: markdown) {",
    "    guard ready else { return }",
    "    apply($1)",
    "}",
  ].join("\n");
  assert.deepEqual(rules(source), [1, 4, 5, 6, 9].map((line) => `${line}:two-value-on-change`));
});

test("control-flow headers that span lines keep shorthand arguments in the closure's scope", () => {
  const source = [
    ".onChange(of: markdown) {",
    "    apply()",
    "    if ready,",
    "       isStreaming {",
    "        update($1)",
    "    }",
    "}",
    ".onChange(of: markdown) {",
    "    guard let value = lookup(",
    "        key: $1",
    "    ) else { return }",
    "}",
    ".onChange(of: markdown) {",
    "    let first = 1",
    "    rows.forEach { use($0, $1) }",
    "}",
    ".onChange(of: markdown) {",
    "    if ready",
    "        && rows",
    "            .isEmpty {",
    "        reset($1)",
    "    }",
    "}",
  ].join("\n");
  assert.deepEqual(rules(source), [1, 8, 17].map((line) => `${line}:two-value-on-change`));
});

test("a control-flow header whose condition holds a closure still keeps the closure's scope", () => {
  const source = [
    ".onChange(of: markdown) { if markdown.contains(where: { $0 == \" \" }) { update($1) } }",
    ".onChange(of: markdown) {",
    "    if rows.contains(where: {",
    "        $0.isEmpty",
    "    }) {",
    "        update($1)",
    "    }",
    "}",
    ".onChange(of: markdown) { rows.first(where: { $0.ok }).map { use($0, $1) } }",
  ].join("\n");
  assert.deepEqual(rules(source), [1, 2].map((line) => `${line}:two-value-on-change`));
});

test("a one-value or no-value onChange passes in every closure form", () => {
  const source = [
    ".onChange(of: value) { [weak self] next in self?.apply(next) }",
    ".onChange(of: value) { (next: [String: Int]) in apply(next) }",
    ".onChange(of: value) { () in apply() }",
    ".onChange(of: value, perform: { next in apply(next) })",
    ".onChange(of: value) { for (a, b) in pairs { apply(a, b) } }",
    ".onChange(of: rows.map { a, b in a + b }) { next in apply(next) }",
  ].join("\n");
  assert.deepEqual(rules(source), []);
});

test("gradients fail in Swift, Kotlin and Android drawables", () => {
  assert.deepEqual(fileRules("Sources/Conclave/A.swift", "let g = LinearGradient(colors: c, startPoint: .top, endPoint: .bottom)\n"), ["1:gradient"]);
  assert.deepEqual(fileRules("Sources/Conclave/Skip/ui/A.kt", "val b = Brush.verticalGradient(listOf(a, b))\n"), ["1:gradient"]);
  assert.deepEqual(fileRules("Android/app/src/main/res/drawable/bg.xml", "<shape><gradient android:startColor=\"#000\"/></shape>\n"), ["1:gradient"]);
  assert.deepEqual(fileRules("Sources/Conclave/A.swift", "let gradientFree = Color.black\n"), []);
});

test("en and em dashes fail in code, resources and store text", () => {
  assert.deepEqual(fileRules("Sources/Conclave/Resources/Localizable.xcstrings", "\"value\" : \"Join \u2014 now\"\n"), ["1:dash"]);
  assert.deepEqual(fileRules("Android/fastlane/metadata/android/en-US/full_description.txt", "Calls \u2013 fast\n"), ["1:dash"]);
  assert.deepEqual(fileRules("Sources/Conclave/A.swift", "let range = 1 - 2\n"), []);
});

test("tests that name a source file fail outside the allowlist", () => {
  assert.deepEqual(fileRules("Tests/ConclaveTests/LobbyTests.swift", "let file = \"Sources/Conclave/Features/Lobby/LobbyView+iOS.swift\"\n"), ["1:source-read-in-test"]);
  const existing = "let source = try sourceFileContents(\"Sources/Conclave/Core/Networking/SfuEvents.swift\")\n";
  const added = "let other = try sourceFileContents(\"Sources/Conclave/Features/Meeting/MeetingViewModel.swift\")\n";
  assert.deepEqual(fileRules("Tests/ConclaveTests/ConclaveTests.swift", existing), []);
  assert.deepEqual(fileRules("Tests/ConclaveTests/ConclaveTests.swift", existing + added), ["1:source-read-in-test", "2:source-read-in-test"]);
  assert.deepEqual(fileRules("Tests/ConclaveTests/SYS9DeepLinkTests.swift", "let source = try sys9Source(\"Sources/Conclave/Core/Networking/NativeJoinLinkParser.swift\")\n"), []);
  assert.deepEqual(fileRules("Tests/ConclaveTests/A.swift", "let data = try fixture(\"WordleServerViews.json\")\n"), []);
  assert.deepEqual(fileRules("Tests/ConclaveTests/CrashTests.swift", "let frame = Frame(filename: \"MeetingViewModel.kt\", line: 361)\n"), []);
});

test("skip-fuse in the package manifest fails", () => {
  assert.deepEqual(fileRules("Package.swift", ".package(url: \"https://source.skip.tools/skip-fuse.git\", from: \"1.0.0\")\n"), ["1:skip-fuse"]);
});

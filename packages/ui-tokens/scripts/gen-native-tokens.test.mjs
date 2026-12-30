import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, stat, writeFile, unlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import { native } from "../src/tokens.ts";
import { androidRoles, generateNativeTokens, renderNativeTokens } from "./gen-native-tokens.mjs";

const script = fileURLToPath(new URL("./gen-native-tokens.mjs", import.meta.url));
const swiftPath = "apps/conclave-skip/Sources/Conclave/DesignSystem/DesignTokens.swift";
const assetsPath = "apps/conclave-skip/Darwin/Assets.xcassets";
const resourcesPath = "apps/conclave-skip/Android/app/src/main/res";
const capitalize = (key) => key[0].toUpperCase() + key.slice(1);

async function tempRoot(t) {
  const root = await mkdtemp(join(tmpdir(), "conclave-native-tokens-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  return root;
}

async function snapshot(root) {
  return Promise.all([...renderNativeTokens().keys()].map(async (path) => {
    const fullPath = join(root, path);
    try {
      return { path, text: await readFile(fullPath, "utf8"), mtime: (await stat(fullPath)).mtimeMs };
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
      return { path, missing: true };
    }
  }));
}

test("renders all 48 roles per scheme as unsigned ARGB Int64, plus typed metrics and avatar order", () => {
  const swift = renderNativeTokens().get(swiftPath);
  const constants = new Map([...swift.matchAll(/static let (\w+): Int64 = 0x([0-9A-F]{8})/g)]
    .map((match) => [match[1], parseInt(match[2], 16)]));
  assert.deepEqual([...swift.matchAll(/^import (.+)$/gm)].map((match) => match[1]), ["Foundation"]);
  assert.equal(androidRoles.length, 48);
  for (const mode of ["light", "dark", "inCall"]) {
    assert.deepEqual(Object.keys(native.android[mode]).sort(), [...androidRoles].sort());
    for (const role of androidRoles) {
      assert.equal(constants.get(`android${capitalize(mode)}${capitalize(role)}`), native.android[mode][role]);
    }
  }
  assert.equal(constants.get("androidLightSurfaceTint"), 0);
  assert.equal(constants.get("iosInCallLabelScrim"), 0xA3000000);
  assert.equal(constants.get("iosInCallTextSecondary"), 0xBDFAFAFA);
  assert.equal(constants.get("coral"), 0xFFF95F4A);
  for (const [name, value] of Object.entries(native.space)) {
    assert.ok(swift.includes(`static let ${name}: Double = ${value}\n`));
  }
  assert.ok(swift.includes("static let radiusTile: Double = 16\n"));
  const avatar = swift.match(/static let avatarPalette: \[Int64\] = \[([^\]]+)\]/)[1]
    .split(", ").map((value) => Number(value));
  assert.deepEqual(avatar, [...native.avatar.palette]);
  assert.equal(avatar.length, 16);
  assert.equal(constants.get("avatarRing"), 0x2EFFFFFF);
  assert.equal(constants.get("iosInCallLeaveHighContrast"), 0xFFE9152D);
  assert.equal(constants.get("avatarTongue"), 0xFFFF8FB1);
  assert.equal(constants.get("iosGameBoardLight"), 0xFF71717A);
  assert.equal(constants.get("iosGameBoardDark"), 0xFF3F3F46);
  assert.equal(constants.get("androidExtendedGameBoardLight"), constants.get("iosGameBoardLight"));
  assert.equal(constants.get("androidExtendedGameBoardDark"), constants.get("iosGameBoardDark"));
  assert.equal(native.ios.game.boardLight, native.neutral.zinc500);
  assert.equal(native.ios.game.boardDark, native.neutral.zinc700);
  assert.doesNotMatch(swift, /SwiftUI|UIKit/);
});

function assetColors(json) {
  return JSON.parse(json).colors.map(({ appearances = [], color }) => ({
    appearances,
    rgb: ["red", "green", "blue"].map((channel) => color.components[channel].slice(2)).join(""),
    alpha: Number(color.components.alpha),
  }));
}

test("asset catalogs encode all four coral appearances and platform-specific launch colors", () => {
  const outputs = renderNativeTokens();
  assert.deepEqual(assetColors(outputs.get(`${assetsPath}/AccentColor.colorset/Contents.json`)), [
    { appearances: [], rgb: "B93A28", alpha: 1 },
    { appearances: [{ appearance: "luminosity", value: "dark" }], rgb: "FF7D66", alpha: 1 },
    { appearances: [{ appearance: "contrast", value: "high" }], rgb: "9E3024", alpha: 1 },
    { appearances: [{ appearance: "luminosity", value: "dark" }, { appearance: "contrast", value: "high" }], rgb: "FF8C75", alpha: 1 },
  ]);
  assert.deepEqual(assetColors(outputs.get(`${assetsPath}/LaunchBackground.colorset/Contents.json`)).map((color) => color.rgb), ["F7F6F1", "0A0A0B"]);
  const expected = {
    values: [["conclave_window_background", "#FFF7F6F1"], ["sys_notification_accent", "#FFB93A28"],
      ["conclave_primary", "#FFB93A28"], ["conclave_on_primary", "#FFFFFFFF"],
      ["ic_launcher_background", "#FF0A0A0B"]],
    "values-night": [["conclave_window_background", "#FF0A0A0B"], ["sys_notification_accent", "#FFF95F4A"],
      ["conclave_primary", "#FFF95F4A"], ["conclave_on_primary", "#FF0A0A0B"]],
  };
  for (const [folder, colors] of Object.entries(expected)) {
    const xml = outputs.get(`${resourcesPath}/${folder}/colors.xml`);
    assert.deepEqual([...xml.matchAll(/<color name="([^"]+)">([^<]+)<\/color>/g)]
      .map((match) => [match[1], match[2]]), colors);
  }
});

test("system notification accent and launcher tile follow their tokens, never a second palette", () => {
  const fixture = structuredClone(native);
  fixture.android.light.primary = 0xFF102030;
  fixture.android.dark.primary = 0xFF405060;
  fixture.android.light.onPrimary = 0xFF112131;
  fixture.android.dark.onPrimary = 0xFF415161;
  fixture.android.extended.stage = 0xFF708090;
  const outputs = renderNativeTokens(fixture);
  const day = outputs.get(`${resourcesPath}/values/colors.xml`);
  const night = outputs.get(`${resourcesPath}/values-night/colors.xml`);
  assert.match(day, /<color name="sys_notification_accent">#FF102030<\/color>/);
  assert.match(night, /<color name="sys_notification_accent">#FF405060<\/color>/);
  assert.match(day, /<color name="conclave_primary">#FF102030<\/color>/);
  assert.match(night, /<color name="conclave_primary">#FF405060<\/color>/);
  assert.match(day, /<color name="conclave_on_primary">#FF112131<\/color>/);
  assert.match(night, /<color name="conclave_on_primary">#FF415161<\/color>/);
  assert.match(day, /<color name="ic_launcher_background">#FF708090<\/color>/);
  assert.doesNotMatch(night, /ic_launcher_background/);
  assert.equal(native.android.light.primary, native.brand.coralDeep);
  assert.equal(native.android.dark.primary, native.brand.coral);
  assert.equal(native.android.light.onPrimary, native.neutral.white);
  assert.equal(native.android.dark.onPrimary, native.brand.ink);
  assert.equal(native.android.extended.stage, native.brand.ink);
});

test("the app palette changes with light and dark while calls keep their own dark colours", () => {
  const { light, dark, inCall } = native.android;
  assert.deepEqual([light.background, light.surfaceContainerLow, light.onSurface, light.primary],
    [0xFFF7F6F1, 0xFFFFFFFF, 0xFF141416, 0xFFB93A28]);
  assert.deepEqual([dark.background, dark.surfaceContainerLow, dark.onSurface, dark.primary],
    [0xFF0A0A0B, 0xFF161618, 0xFFFAFAFA, 0xFFF95F4A]);
  assert.deepEqual([light.outlineVariant, dark.outlineVariant], [0x1A000000, 0x1AFFFFFF]);
  assert.deepEqual([light.primaryContainer, light.onPrimaryContainer, dark.primaryContainer, dark.onPrimaryContainer],
    [0xFFF95F4A, 0xFFFFFFFF, 0xFFF95F4A, 0xFFFFFFFF]);
  assert.deepEqual([inCall.primary, inCall.onPrimaryContainer, inCall.inversePrimary, inCall.surfaceContainerLow,
    inCall.surfaceContainerHigh, inCall.surfaceContainerHighest, inCall.onSurfaceVariant, inCall.outlineVariant,
    inCall.secondaryContainer], [0xFFFF7D66, 0xFF0A0A0B, 0xFFB94333, 0xFF131316, 0xFF232327, 0xFF2E2E33, 0xFFA1A1AA,
    0xFF3F3F46, 0xFF3F3F46]);
  assert.deepEqual([native.ios.inCall.coralText, native.ios.inCall.onCoral], [0xFFFF7D66, 0xFF0A0A0B]);
});

function channels(argb) {
  return [(argb >>> 16) & 255, (argb >>> 8) & 255, argb & 255];
}

function over(argb, background) {
  const alpha = (argb >>> 24) / 255;
  return channels(argb).map((value, i) => value * alpha + channels(background)[i] * (1 - alpha));
}

function luminance(rgb) {
  const [r, g, b] = rgb.map((value) => value / 255)
    .map((value) => value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(foreground, background) {
  const [a, b] = [luminance(over(foreground, background)), luminance(channels(background))].sort((x, y) => y - x);
  return (a + 0.05) / (b + 0.05);
}

test("every app text colour is readable on every surface it sits on", () => {
  const app = native.ios.app;
  for (const mode of ["Light", "Dark"]) {
    const surfaces = ["background", "card", "raised", "control"].map((name) => [name, app[`${name}${mode}`]]);
    for (const [surface, background] of surfaces) {
      for (const text of [`text${mode}`, `textSecondary${mode}`, `textSecondary${mode}HighContrast`,
        `coralText${mode}`, `coralText${mode}HighContrast`]) {
        const ratio = contrast(app[text], background);
        assert.ok(ratio >= 4.5, `${text} on ${surface}${mode} is ${ratio.toFixed(2)}`);
      }
    }
    for (const [text, minimum] of [[`textSecondary${mode}HighContrast`, 7], [`line${mode}HighContrast`, 3]]) {
      const ratio = contrast(app[text], app[`background${mode}`]);
      assert.ok(ratio >= minimum, `${text} is ${ratio.toFixed(2)}`);
    }
    assert.ok(contrast(app[`text${mode}`], app[`secondButtonFill${mode}`]) >= 7);
  }
  for (const mode of ["light", "dark"]) {
    const scheme = native.android[mode];
    for (const [text, surface] of [["onPrimary", "primary"], ["onSecondary", "secondary"],
      ["onSecondaryContainer", "secondaryContainer"], ["onError", "error"], ["onErrorContainer", "errorContainer"],
      ["inverseOnSurface", "inverseSurface"], ["error", "background"], ["error", "surfaceContainerLow"],
      ...["primary", "onSurface", "onSurfaceVariant"].flatMap((text) => ["background", "surface",
        "surfaceContainerLowest", "surfaceContainerLow", "surfaceContainer", "surfaceContainerHigh",
        "surfaceContainerHighest"].map((surface) => [text, surface]))]) {
      const ratio = contrast(scheme[text], scheme[surface]);
      assert.ok(ratio >= 4.5, `android ${mode} ${text} on ${surface} is ${ratio.toFixed(2)}`);
    }
  }
});

test("white on the main button passes only as large bold text, and fully with increased contrast", () => {
  const app = native.ios.app;
  assert.ok(contrast(app.onCoral, app.coralFill) >= 3);
  assert.ok(contrast(app.onCoral, app.coralFill) < 4.5);
  assert.ok(contrast(app.onCoral, app.coralFillPressed) > contrast(app.onCoral, app.coralFill));
  assert.ok(contrast(app.onCoral, app.coralFillHighContrast) >= 7);
});

test("rendering is independent of source key order and propagates actual token changes", () => {
  function reordered(value) {
    if (Array.isArray(value)) return value.map(reordered);
    if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).reverse()
      .map(([key, child]) => [key, reordered(child)]));
    return value;
  }
  assert.deepEqual(renderNativeTokens(reordered(native)), renderNativeTokens());
  const fixture = structuredClone(native);
  fixture.android.light.background = 0xFF112233;
  fixture.ios.app.coralTextLight = 0xFF445566;
  fixture.space.space4 = 4.5;
  const outputs = renderNativeTokens(fixture);
  assert.match(outputs.get(swiftPath), /androidLightBackground: Int64 = 0xFF112233/);
  assert.match(outputs.get(swiftPath), /space4: Double = 4.5/);
  assert.match(outputs.get(`${resourcesPath}/values/colors.xml`), /#FF112233/);
  assert.equal(assetColors(outputs.get(`${assetsPath}/AccentColor.colorset/Contents.json`))[0].rgb, "445566");
});

test("generation is deterministic and matching check/generate never rewrite files", async (t) => {
  const root = await tempRoot(t);
  assert.equal((await generateNativeTokens({ outputRoot: root })).drift.length, 5);
  const before = await snapshot(root);
  assert.deepEqual(await generateNativeTokens({ outputRoot: root }), { drift: [], outputCount: 5 });
  assert.deepEqual(await generateNativeTokens({ outputRoot: root, check: true }), { drift: [], outputCount: 5 });
  assert.deepEqual(await snapshot(root), before);
});

test("CLI check detects edited and missing output with nonzero exit and no writes", async (t) => {
  const root = await tempRoot(t);
  await generateNativeTokens({ outputRoot: root });
  const good = spawnSync(process.execPath, [script, "--check", "--output-root", root], { encoding: "utf8" });
  assert.equal(good.status, 0, good.stderr);
  await writeFile(join(root, swiftPath), "// deliberately stale fixture\n");
  await unlink(join(root, `${assetsPath}/AccentColor.colorset/Contents.json`));
  const before = await snapshot(root);
  const bad = spawnSync(process.execPath, [script, "--check", "--output-root", root], { encoding: "utf8" });
  assert.equal(bad.status, 1);
  assert.match(bad.stderr, /Native token drift/);
  assert.ok(bad.stderr.includes(swiftPath));
  assert.match(bad.stderr, /AccentColor.colorset/);
  assert.deepEqual(await snapshot(root), before);
});

test("check on a missing output root does not create directories", async (t) => {
  const root = join(await tempRoot(t), "missing");
  const result = await generateNativeTokens({ outputRoot: root, check: true });
  assert.equal(result.drift.length, 5);
  await assert.rejects(stat(root), { code: "ENOENT" });
});

test("malformed token input fails before changing any output", async (t) => {
  const root = await tempRoot(t);
  await generateNativeTokens({ outputRoot: root });
  const before = await snapshot(root);
  const cases = [
    ["missing M3 role", (x) => { delete x.android.dark.primary; }, /native.android.dark.*missing \[primary\]/],
    ["misspelled role", (x) => { x.android.light.surfaec = 1; }, /unexpected \[surfaec\]/],
    ["missing section", (x) => { delete x.ios; }, /native: missing \[ios\]/],
    ["null section", (x) => { x.brand = null; }, /native.brand must be an object/],
    ["string color", (x) => { x.brand.coral = "#F95F4A"; }, /native.brand.coral.*ARGB integer/],
    ["negative color", (x) => { x.brand.coral = -1; }, /native.brand.coral.*ARGB integer/],
    ["color overflow", (x) => { x.brand.coral = 0x100000000; }, /native.brand.coral.*ARGB integer/],
    ["fractional color", (x) => { x.brand.coral = 1.5; }, /native.brand.coral.*ARGB integer/],
    ["NaN color", (x) => { x.brand.coral = NaN; }, /native.brand.coral.*ARGB integer/],
    ["nonfinite metric", (x) => { x.space.space4 = Infinity; }, /native.space.space4.*positive metric/],
    ["negative metric", (x) => { x.radius.tile = -4; }, /native.radius.tile.*positive metric/],
    ["short palette", (x) => { x.avatar.palette.pop(); }, /must contain 16/],
    ["sparse palette", (x) => { delete x.avatar.palette[3]; }, /native.avatar.palette\[3\].*ARGB integer/],
    ["invalid ring", (x) => { x.avatar.ring = undefined; }, /native.avatar.ring.*ARGB integer/],
    ["missing leave high contrast", (x) => { delete x.ios.inCall.leaveHighContrast; }, /native.ios.inCall.*missing \[leaveHighContrast\]/],
    ["missing tongue", (x) => { delete x.avatar.tongue; }, /native.avatar: missing \[tongue\]/],
    ["missing game group", (x) => { delete x.ios.game; }, /native.ios: missing \[game\]/],
    ["missing board light", (x) => { delete x.ios.game.boardLight; }, /native.ios.game.*missing \[boardLight\]/],
    ["missing android board dark", (x) => { delete x.android.extended.gameBoardDark; }, /native.android.extended.*missing \[gameBoardDark\]/],
  ];
  for (const [name, mutate, error] of cases) {
    await t.test(name, async () => {
      const fixture = structuredClone(native);
      mutate(fixture);
      await assert.rejects(generateNativeTokens({ outputRoot: root, tokens: fixture }), error);
      assert.deepEqual(await snapshot(root), before);
    });
  }
});

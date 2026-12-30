import assert from "node:assert/strict";
import test from "node:test";
import { PageInputQueue } from "../src/kitesurf/pageInput.js";

const queue = () => {
    const sent: { method: string; params: Record<string, unknown> }[] = [];
    const answers: (() => void)[] = [];
    let check = (_selected: string): void => undefined;
    const inputs = new PageInputQueue((command) => {
        sent.push(command);
        return new Promise<void>((resolve) => answers.push(resolve));
    }, (text) => new Promise((resolve) => (check = (selected) => resolve(selected === text))));
    const settle = async () => {
        answers.splice(0).forEach((answer) => answer());
        await new Promise((resolve) => setImmediate(resolve));
    };
    const answerSelection = async (selected: string) => {
        check(selected);
        await new Promise((resolve) => setImmediate(resolve));
    };
    return { inputs, sent, settle, answerSelection };
};

test("keeps only the newest pointer position while one is on its way", async () => {
    const { inputs, sent, settle } = queue();
    for (const x of [1, 2, 3]) inputs.push({ type: "move", x, y: 0, buttons: 0, modifiers: 0 });
    assert.deepEqual(sent.map(({ params }) => params.x), [1]);
    await settle();
    assert.deepEqual(sent.map(({ params }) => params.x), [1, 3]);
});

test("adds up wheel steps while one is on its way", async () => {
    const { inputs, sent, settle } = queue();
    for (const deltaY of [10, 20, 30]) inputs.push({ type: "wheel", x: 5, y: 5, deltaX: 1, deltaY, modifiers: 0 });
    await settle();
    assert.deepEqual(sent.map(({ params }) => [params.deltaX, params.deltaY]), [[1, 10], [2, 50]]);
});

test("a press never overtakes the move before it and never waits", () => {
    const { inputs, sent } = queue();
    inputs.push({ type: "move", x: 1, y: 1, buttons: 0, modifiers: 0 });
    inputs.push({ type: "move", x: 9, y: 9, buttons: 0, modifiers: 0 });
    inputs.push({ type: "down", x: 9, y: 9, button: "left", buttons: 1, clickCount: 1, modifiers: 0 });
    assert.deepEqual(sent.map(({ params }) => [params.type, params.x]), [
        ["mouseMoved", 1],
        ["mouseMoved", 9],
        ["mousePressed", 9],
    ]);
});

test("a key types its text once, on the way down", () => {
    const { inputs, sent } = queue();
    const key = { type: "key", key: "a", code: "KeyA", keyCode: 65, text: "a", modifiers: 0 } as const;
    inputs.push({ ...key, action: "down" });
    inputs.push({ ...key, action: "up" });
    inputs.push({ ...key, action: "down", key: "Shift", code: "ShiftLeft", keyCode: 16, text: "" });
    assert.deepEqual(sent.map(({ params }) => [params.type, params.text]), [
        ["keyDown", "a"],
        ["keyUp", undefined],
        ["rawKeyDown", undefined],
    ]);
});

test("a cut deletes what was copied before anyone else can act", async () => {
    const { inputs, sent, answerSelection } = queue();
    inputs.push({ type: "cut", text: "mine" });
    inputs.push({ type: "text", text: "from someone else" });
    assert.deepEqual(sent, []);
    await answerSelection("mine");
    assert.deepEqual(sent.map(({ params }) => params.key ?? params.text), ["Delete", "Delete", "from someone else"]);
});

test("a cut leaves the page alone when something else is selected by then", async () => {
    const { inputs, sent, answerSelection } = queue();
    inputs.push({ type: "cut", text: "mine" });
    inputs.push({ type: "text", text: "from someone else" });
    await answerSelection("theirs");
    assert.deepEqual(sent.map(({ params }) => params.text), ["from someone else"]);
});

test("a page too slow to answer a cut loses the cut and no other input", async () => {
    const { inputs, sent, answerSelection } = queue();
    const control = { type: "key", key: "Control", code: "ControlLeft", keyCode: 17, text: "", modifiers: 2 } as const;
    inputs.push({ ...control, action: "down" });
    inputs.push({ type: "cut", text: "mine" });
    const typed = Array.from({ length: 1_000 }, (_, index) => String(index));
    for (const text of typed) inputs.push({ type: "text", text });
    inputs.push({ ...control, action: "up" });
    await answerSelection("mine");
    assert.deepEqual(sent.map(({ params }) => params.text ?? params.type), ["rawKeyDown", ...typed, "keyUp"]);
});

import assert from "node:assert/strict";
import test from "node:test";
import { PageInputQueue } from "../src/kitesurf/pageInput.js";

const queue = () => {
    const sent: { method: string; params: Record<string, unknown> }[] = [];
    const answers: (() => void)[] = [];
    const inputs = new PageInputQueue((command) => {
        sent.push(command);
        return new Promise<void>((resolve) => answers.push(resolve));
    });
    const settle = async () => {
        answers.splice(0).forEach((answer) => answer());
        await new Promise((resolve) => setImmediate(resolve));
    };
    return { inputs, sent, settle };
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

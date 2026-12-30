import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { cutScene, sceneSize } from "../src/app/lib/shared-browser/scene-area";
import { askForSharperImages } from "../src/app/lib/shared-browser/scene-images";
import { floats, integer, readScene, writeScene } from "./support/shared-browser-scene";

const realScene = new Uint8Array(readFileSync(new URL("./fixtures/shared-browser-page.scene", import.meta.url)));
const whole = (scene: Uint8Array, scale: number) => ({ left: 0, top: 0, ...sceneSize(scene), scale });

const join = (...parts: (Uint8Array | number[])[]) => Buffer.concat(parts.map((part) => Buffer.from(part)));
const RED = [0, 255, 0, 0, 255];
const BOX = join([0, 0], [8, 0, 8, 0], [1], [16, 0, 8, 0], [4, 255]);
const fill = (place: Uint8Array | number[], paint: Uint8Array | number[] = RED, path: Uint8Array = BOX) =>
  join([4, 0], place, [0], paint, path);
const full = (...values: number[]) => join([2], floats(...values));

it("moves and enlarges every command, so a part of the page fills the picture", () => {
  const commands = join(
    [17, 0, 0, 0, 0],
    fill([0]),
    fill([1]),
    fill(full(1, 0, 0, 1, 30, 40)),
    fill(full(0, 1, -1, 0, 10, 20)),
  );
  const cut = readScene(cutScene(writeScene({ commands, name: "fonts" }), { left: 10, top: 20, width: 100, height: 50, scale: 3 })!);
  expect(cut).toMatchObject({ width: 300, height: 150, drawnHeight: 150, name: "fonts" });
  expect(cut.commands).toEqual(
    join(
      [17, 0, 0, 0, 0],
      fill(full(3, 0, 0, 3, -30, -60)),
      fill([1]),
      fill(full(3, 0, 0, 3, 60, 60)),
      fill(full(0, 3, -3, 0, 0, 0)),
    ),
  );
});

it("knows the short forms of the newer wire version", () => {
  const rect = join([2], [0, 0, 0, 0, 8, 0, 8, 0]);
  const wideRect = join([3], floats(0, 0, 5_000, 5));
  const pattern = join([3], floats(0, 0, 4, 4), integer(3), [4, 1, 2]);
  const text = (place: Uint8Array | number[]) =>
    join([16], integer(1), floats(16), [1, 0, 9, 9], place, [4], floats(12), integer(2), [1, 0], floats(1), [2, 0], floats(9));
  const scene = (first: Uint8Array | number[], second: Uint8Array, third: Uint8Array) =>
    writeScene({ version: 19, commands: join(fill(first, RED, rect), fill(second, pattern, wideRect), text(third)) });
  const given = scene([3, 16, 0, 252, 255], join([4], floats(7, 8)), join([4], floats(1, 2)));
  expect(cutScene(given, whole(given, 2))).toEqual(
    new Uint8Array(
      Buffer.from(
        writeScene({
          version: 19,
          width: 2560,
          height: 1600,
          commands: join(
            fill(full(2, 0, 0, 2, 4, -1), RED, rect),
            fill(full(2, 0, 0, 2, 14, 16), pattern, wideRect),
            text(full(2, 0, 0, 2, 2, 4)),
          ),
        }),
      ),
    ),
  );
});

it("reads a real page to its end, with shadows, filters, gradients, masks and text", () => {
  const same = cutScene(realScene, whole(realScene, 1))!;
  const twice = cutScene(realScene, whole(realScene, 2))!;
  expect(sceneSize(twice)).toEqual({ width: 1000, height: 1040 });
  expect(cutScene(twice, whole(twice, 0.5))).toEqual(same);
  expect(readScene(twice).name).toBe(readScene(realScene).name);
});

it("leaves alone what it does not know", () => {
  const cut = (commands: Uint8Array, version?: number) =>
    cutScene(writeScene({ commands, version }), { left: 0, top: 0, width: 10, height: 10, scale: 2 });
  expect(cut(fill([0]))).not.toBeNull();
  expect(cut(fill([0]), 20)).toBeNull();
  expect(cut(join([99]))).toBeNull();
  expect(cut(fill([9]))).toBeNull();
  expect(cut(fill([0]).subarray(0, 5))).toBeNull();
  const runsIntoImages = writeScene({ commands: fill([0]).subarray(0, 5), name: "a".repeat(80) });
  const imagesInHead = writeScene({ commands: fill([0]) });
  imagesInHead[28] = 20;
  for (const scene of [runsIntoImages, imagesInHead]) expect(cutScene(scene, whole(scene, 2))).toBeNull();
  expect(cutScene(new Uint8Array(3), { left: 0, top: 0, width: 1, height: 1, scale: 1 })).toBeNull();
});

const imageFile = (width: number, height: number, shownWidth: number, shownHeight: number, format = 2) => {
  const payload = join(integer(width), integer(height), [format], integer(shownWidth), integer(shownHeight), [7, 7]);
  return join([2], [1, 2, 3, 4, 5, 6, 7, 8], integer(payload.length), payload);
};
const batch = (...entries: Uint8Array[]) => new Uint8Array(join(integer(entries.length), ...entries));

it("asks for photos at twice the size they are shown, while there is room", () => {
  const font = join([3], [1, 2, 3, 4, 5, 6, 7, 8], integer(2), [1, 1]);
  const given = batch(font, imageFile(800, 800, 100, 100), imageFile(800, 800, 100, 100), imageFile(50, 50, 9, 9, 1));
  expect(askForSharperImages(given, 200 * 200 * 4)).toBe(200 * 200 * 4);
  expect(given).toEqual(
    batch(font, imageFile(800, 800, 200, 200), imageFile(800, 800, 100, 100), imageFile(50, 50, 9, 9, 1)),
  );
  expect(askForSharperImages(new Uint8Array(2), 1_000)).toBe(0);
});

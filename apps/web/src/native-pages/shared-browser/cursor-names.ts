import type { CursorOwner } from "./app-messages";

const SVG = "http://www.w3.org/2000/svg";
const ARROW = "M0 0V14.5L4.2 10.8H11.2Z";
const KEYBOARD =
  "M10 8h.01M12 12h.01M14 8h.01M16 12h.01M18 8h.01M6 8h.01M7 16h10M8 12h.01M4 4h16a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2Z";

const drawing = (name: string, line: string, viewBox: string, width: number, height: number): SVGSVGElement => {
  const svg = document.createElementNS(SVG, "svg");
  const path = document.createElementNS(SVG, "path");
  svg.setAttribute("class", name);
  svg.setAttribute("viewBox", viewBox);
  svg.setAttribute("width", String(width));
  svg.setAttribute("height", String(height));
  path.setAttribute("d", line);
  svg.append(path);
  return svg;
};

const makeCursor = (key: number): HTMLElement => {
  const cursor = document.createElement("div");
  const tag = document.createElement("div");
  const name = document.createElement("span");
  cursor.className = "cursor";
  cursor.dataset.cursor = String(key);
  tag.className = "tag";
  name.dir = "auto";
  tag.append(name, drawing("keyboard", KEYBOARD, "0 0 24 24", 13, 13));
  cursor.append(drawing("arrow", ARROW, "0 0 14 17", 14, 17), tag);
  return cursor;
};

export const nameCursors = (layer: HTMLElement, owners: readonly CursorOwner[]): void => {
  const drawn = new Map(([...layer.children] as HTMLElement[]).map((cursor) => [Number(cursor.dataset.cursor), cursor]));
  for (const { key, name, color } of owners) {
    const cursor = drawn.get(key) ?? makeCursor(key);
    drawn.delete(key);
    cursor.style.setProperty("--color", color);
    const label = cursor.querySelector("span");
    if (label) label.textContent = name;
    if (!cursor.isConnected) layer.append(cursor);
  }
  for (const cursor of drawn.values()) cursor.remove();
};

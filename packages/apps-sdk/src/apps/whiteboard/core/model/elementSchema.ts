import { s, SchemaError, type Schema } from "#authority/schema";
import type { WhiteboardElement } from "./types.js";

const FARTHEST = 1_000_000;
const MOST_POINTS = 50_000;

const text = s.string({ max: Number.MAX_SAFE_INTEGER });
const place = s.number({ min: -FARTHEST, max: FARTHEST });
const size = s.number({ min: 0, max: FARTHEST });
const rotation = s.optional(s.number());

const schemas: {
  [K in WhiteboardElement["type"]]: Schema<Extract<WhiteboardElement, { type: K }>>;
} = {
  stroke: s.object({
    id: text,
    type: s.oneOf(["stroke"]),
    tool: s.oneOf(["pen", "highlighter"]),
    points: s.array(s.object({ x: place, y: place, pressure: s.optional(s.number()) }), {
      max: MOST_POINTS,
    }),
    color: text,
    width: size,
    opacity: s.optional(s.number()),
    rotation,
  }),
  shape: s.object({
    id: text,
    type: s.oneOf(["shape"]),
    shape: s.oneOf(["rect", "ellipse", "line", "arrow"]),
    x: place,
    y: place,
    width: place,
    height: place,
    strokeColor: text,
    fillColor: s.optional(text),
    strokeWidth: size,
    rotation,
    startTargetId: s.optional(text),
    endTargetId: s.optional(text),
  }),
  text: s.object({
    id: text,
    type: s.oneOf(["text"]),
    x: place,
    y: place,
    text,
    color: text,
    fontSize: size,
    width: s.optional(place),
    height: s.optional(place),
    rotation,
  }),
  sticky: s.object({
    id: text,
    type: s.oneOf(["sticky"]),
    x: place,
    y: place,
    width: place,
    height: place,
    text,
    color: text,
    textColor: text,
    fontSize: size,
    rotation,
  }),
  image: s.object({
    id: text,
    type: s.oneOf(["image"]),
    x: place,
    y: place,
    width: place,
    height: place,
    src: text,
    rotation,
  }),
};

const kind = s.object({ type: s.oneOf(["stroke", "shape", "text", "sticky", "image"]) });

const matchesSchema = (value: object): boolean => {
  try {
    schemas[kind.parse(value).type].parse(value);
    return true;
  } catch (error) {
    if (error instanceof SchemaError) return false;
    throw error;
  }
};

const checked = new WeakMap<object, boolean>();

export const isDrawableElement = (value: unknown): value is WhiteboardElement => {
  if (typeof value !== "object" || value === null) return false;
  const known = checked.get(value) ?? matchesSchema(value);
  checked.set(value, known);
  return known;
};

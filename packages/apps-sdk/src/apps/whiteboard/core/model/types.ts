export type Point = {
  x: number;
  y: number;
  pressure?: number;
};

export type StrokeElement = {
  id: string;
  type: "stroke";
  tool: "pen" | "highlighter";
  points: Point[];
  color: string;
  width: number;
  opacity?: number;
  rotation?: number;
};

type ShapeBase = {
  id: string;
  type: "shape";
  x: number;
  y: number;
  width: number;
  height: number;
  strokeColor: string;
  fillColor?: string;
  strokeWidth: number;
  rotation?: number;
};

export type ArrowElement = ShapeBase & {
  shape: "arrow";
  startTargetId?: string;
  endTargetId?: string;
};

export type ShapeElement =
  | (ShapeBase & { shape: "rect" | "ellipse" | "line" })
  | ArrowElement;

export type TextElement = {
  id: string;
  type: "text";
  x: number;
  y: number;
  text: string;
  color: string;
  fontSize: number;
  width?: number;
  height?: number;
  rotation?: number;
};

export type StickyElement = {
  id: string;
  type: "sticky";
  x: number;
  y: number;
  width: number;
  height: number;
  text: string;
  color: string;
  textColor: string;
  fontSize: number;
  rotation?: number;
};

export type ImageElement = {
  id: string;
  type: "image";
  x: number;
  y: number;
  width: number;
  height: number;
  src: string;
  rotation?: number;
};

export type WhiteboardElement =
  | StrokeElement
  | ShapeElement
  | TextElement
  | StickyElement
  | ImageElement;

export type WhiteboardPage = {
  id: string;
  name: string;
  elements: WhiteboardElement[];
};

export type WhiteboardDocMeta = {
  activePageId: string;
};

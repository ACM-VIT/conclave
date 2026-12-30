export type PageInput =
    | { type: "move"; x: number; y: number; buttons: number; modifiers: number }
    | {
          type: "down" | "up";
          x: number;
          y: number;
          button: "left" | "middle" | "right";
          buttons: number;
          clickCount: number;
          modifiers: number;
      }
    | { type: "wheel"; x: number; y: number; deltaX: number; deltaY: number; modifiers: number }
    | {
          type: "key";
          action: "down" | "up";
          key: string;
          code: string;
          keyCode: number;
          text: string;
          modifiers: number;
      }
    | { type: "text"; text: string }
    | { type: "selectAll" };

type Move = Extract<PageInput, { type: "move" }>;
type Wheel = Extract<PageInput, { type: "wheel" }>;
type Command = { method: string; params: Record<string, unknown> };

const SELECT_ALL_SCRIPT = `(() => {
    const field = document.activeElement;
    if (field && typeof field.select === "function") field.select();
    else if (field && field.isContentEditable) getSelection().selectAllChildren(field);
    else getSelection().selectAllChildren(document.body);
})()`;

const commandFor = (input: PageInput): Command => {
    switch (input.type) {
        case "move":
            return {
                method: "Input.dispatchMouseEvent",
                params: {
                    type: "mouseMoved",
                    x: input.x,
                    y: input.y,
                    button: input.buttons & 1 ? "left" : "none",
                    buttons: input.buttons,
                    modifiers: input.modifiers,
                },
            };
        case "down":
        case "up":
            return {
                method: "Input.dispatchMouseEvent",
                params: {
                    type: input.type === "down" ? "mousePressed" : "mouseReleased",
                    x: input.x,
                    y: input.y,
                    button: input.button,
                    buttons: input.buttons,
                    clickCount: input.clickCount,
                    modifiers: input.modifiers,
                },
            };
        case "wheel":
            return {
                method: "Input.dispatchMouseEvent",
                params: {
                    type: "mouseWheel",
                    x: input.x,
                    y: input.y,
                    deltaX: input.deltaX,
                    deltaY: input.deltaY,
                    modifiers: input.modifiers,
                },
            };
        case "key":
            return {
                method: "Input.dispatchKeyEvent",
                params: {
                    type: input.action === "up" ? "keyUp" : input.text ? "keyDown" : "rawKeyDown",
                    key: input.key,
                    code: input.code,
                    windowsVirtualKeyCode: input.keyCode,
                    modifiers: input.modifiers,
                    ...(input.action === "down" && input.text ? { text: input.text } : {}),
                },
            };
        case "text":
            return { method: "Input.insertText", params: { text: input.text } };
        case "selectAll":
            return { method: "Runtime.evaluate", params: { expression: SELECT_ALL_SCRIPT } };
    }
};

export class PageInputQueue {
    private move: Move | null = null;
    private wheel: Wheel | null = null;
    private isPumping = false;

    constructor(private readonly dispatch: (command: Command) => Promise<unknown>) {}

    push(input: PageInput): void {
        if (input.type === "move") {
            this.move = input;
            void this.pump();
        } else if (input.type === "wheel") {
            this.wheel = {
                ...input,
                deltaX: input.deltaX + (this.wheel?.deltaX ?? 0),
                deltaY: input.deltaY + (this.wheel?.deltaY ?? 0),
            };
            void this.pump();
        } else {
            for (let next = this.takePointer(); next; next = this.takePointer()) void this.run(next);
            void this.run(input);
        }
    }

    private takePointer(): Move | Wheel | null {
        const next = this.move ?? this.wheel;
        if (next === this.move) this.move = null;
        else this.wheel = null;
        return next;
    }

    private run(input: PageInput): Promise<unknown> {
        return this.dispatch(commandFor(input)).catch(() => undefined);
    }

    private async pump(): Promise<void> {
        if (this.isPumping) return;
        this.isPumping = true;
        for (let next = this.takePointer(); next; next = this.takePointer()) await this.run(next);
        this.isPumping = false;
    }
}

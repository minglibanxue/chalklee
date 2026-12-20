import { parseHTML } from "linkedom";
import { describe, expect, it } from "vitest";
import { onPress } from "./press";

function setup() {
  const { window, document } = parseHTML("<html><body></body></html>"), heard: string[] = [];
  const stop = onPress(document.body, event => heard.push(event.type));
  const send = (type: string, pointerType?: string) => document.body.dispatchEvent(Object.assign(new window.Event(type), { pointerType }));
  return { heard, send, stop };
}

describe("presses on the paper", () => {
  it("hears a mouse once, as it goes down", () => {
    const { heard, send, stop } = setup();
    send("pointerdown", "mouse");
    send("mousedown");
    expect(heard).toEqual(["pointerdown"]);
    stop();
    send("pointerdown", "mouse");
    expect(heard).toHaveLength(1);
  });

  it("hears a finger that taps, not one that scrolls", () => {
    const { heard, send } = setup();
    send("pointerdown", "touch");
    send("pointercancel", "touch");
    expect(heard).toEqual([]);
    send("pointerdown", "touch");
    send("pointerup", "touch");
    send("mousedown");
    expect(heard).toEqual(["mousedown"]);
  });
});

import { act, render, screen } from "@testing-library/react";
import { useRef } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  fitRoom,
  useVisibleHeight,
} from "@/features/rooms/use-visible-height";

function Room() {
  const roomRef = useRef<HTMLElement | null>(null);
  useVisibleHeight(roomRef);
  return (
    <main ref={roomRef}>
      <input aria-label="Guess" />
      <input aria-label="Pack" type="radio" />
    </main>
  );
}

describe("fitRoom", () => {
  it.each([
    ["pinch zoom", { height: 422, scale: 2, isTyping: true }, 844, false],
    ["a low window", { height: 390, scale: 1, isTyping: false }, 390, false],
    ["the bars of a browser", { height: 760, scale: 1, isTyping: true }, 760, false],
    ["a keyboard", { height: 480, scale: 1, isTyping: true }, 480, true],
    ["a keyboard and zoom", { height: 240, scale: 2, isTyping: true }, 480, true],
  ])("understands %s", (_, viewport, visibleHeight, hasKeyboard) => {
    expect(fitRoom({ fullHeight: 844, ...viewport })).toEqual({
      hasKeyboard,
      visibleHeight,
    });
  });
});

describe("useVisibleHeight", () => {
  let viewport: EventTarget & {
    height: number;
    offsetTop: number;
    scale: number;
  };

  function stubPointer(pointer: "coarse" | "fine") {
    vi.stubGlobal("matchMedia", (query: string) => ({
      matches: query === `(pointer: ${pointer})`,
    }));
  }

  function resize(change: Partial<typeof viewport>) {
    act(() => {
      Object.assign(viewport, change);
      viewport.dispatchEvent(new Event("resize"));
    });
  }

  beforeEach(() => {
    viewport = Object.assign(new EventTarget(), {
      height: 844,
      offsetTop: 0,
      scale: 1,
    });
    vi.stubGlobal("visualViewport", viewport);
    vi.stubGlobal("innerHeight", 844);
    stubPointer("coarse");
  });
  afterEach(() => vi.unstubAllGlobals());

  it("makes room for the keyboard and takes it back", () => {
    render(<Room />);
    const room = screen.getByRole("main");
    expect(room).not.toHaveAttribute("data-keyboard");

    act(() => screen.getByLabelText("Guess").focus());
    resize({ height: 480, offsetTop: 90 });
    expect(room).toHaveAttribute("data-keyboard");
    expect(room.style.getPropertyValue("--vv")).toBe("480px");
    expect(room.style.getPropertyValue("--vt")).toBe("90px");

    resize({ height: 844, offsetTop: 0 });
    expect(room).not.toHaveAttribute("data-keyboard");
    expect(room.style.getPropertyValue("--vt")).toBe("0px");
  });

  it("keeps everything in a window that was low before", () => {
    vi.stubGlobal("innerHeight", 384);
    viewport.height = 384;
    render(<Room />);

    act(() => screen.getByLabelText("Guess").focus());

    expect(screen.getByRole("main")).not.toHaveAttribute("data-keyboard");
  });

  it("keeps the scores when a desktop window gets lower while typing", () => {
    stubPointer("fine");
    render(<Room />);

    act(() => screen.getByLabelText("Guess").focus());
    resize({ height: 600 });

    const room = screen.getByRole("main");
    expect(room).not.toHaveAttribute("data-keyboard");
    expect(room.style.getPropertyValue("--vv")).toBe("600px");
  });

  it("does not take a radio button for a text field", () => {
    render(<Room />);

    act(() => screen.getByLabelText("Pack").focus());
    resize({ height: 480 });

    expect(screen.getByRole("main")).not.toHaveAttribute("data-keyboard");
  });
});

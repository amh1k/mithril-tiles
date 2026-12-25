import { createEvent, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { useLeaveByLink } from "@/features/rooms/use-leave-by-link";

const onLeave = vi.fn();

function Room() {
  useLeaveByLink(onLeave);
  return null;
}

beforeEach(() => {
  onLeave.mockReset();
  window.history.replaceState(null, "", "/room/ROOM01");
  // jsdom cannot follow links.
  window.addEventListener("click", preventNavigation);
});

afterEach(() => {
  window.removeEventListener("click", preventNavigation);
  window.history.replaceState(null, "", "/");
});

function preventNavigation(event: Event) {
  event.preventDefault();
}

function renderLink(attributes: React.ComponentProps<"a">) {
  const view = render(
    <>
      <header>
        <a {...attributes}>
          <span>Go</span>
        </a>
      </header>
      <Room />
    </>,
  );
  return { ...view, target: screen.getByText("Go") };
}

it("leaves when a link outside the room is followed", () => {
  const { target } = renderLink({ href: "/rules" });

  fireEvent.click(target);

  expect(onLeave).toHaveBeenCalledOnce();
});

it.each([
  ["a new tab by key", { href: "/rules" }, { ctrlKey: true }],
  ["a new tab by key on a Mac", { href: "/rules" }, { metaKey: true }],
  ["a new window", { href: "/rules" }, { shiftKey: true }],
  ["a new tab by target", { href: "/rules", target: "_blank" }, {}],
  ["the same page", { href: "/room/ROOM01#chat" }, {}],
])("stays for %s", (_name, attributes, init) => {
  const { target } = renderLink(attributes);

  fireEvent(target, createEvent.click(target, init));

  expect(onLeave).not.toHaveBeenCalled();
});

it("stays when the room only goes away", () => {
  const { target, unmount } = renderLink({ href: "/rules" });
  const link = target.closest("a")!;
  unmount();
  document.body.append(link);

  fireEvent.click(link);
  link.remove();

  expect(onLeave).not.toHaveBeenCalled();
});

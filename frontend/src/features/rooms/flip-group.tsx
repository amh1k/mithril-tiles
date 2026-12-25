"use client";

import { Component, createRef, type ReactNode } from "react";

import { animate, EASE_IN_OUT, EASE_OUT } from "@/features/rooms/motion";

const FLIP_ID = "flip";

type FlipGroupProps = {
  children: ReactNode;
  className?: string;
  /** The parts marked with `data-flip` glide to their new places on a change. */
  flipKey: string;
};

type Boxes = Map<Element, DOMRect>;

/**
 * Moves its marked parts from where they are on the screen, even in the middle
 * of a move, to where the new layout puts them. It is a class because only
 * `getSnapshotBeforeUpdate` can measure the moment before React changes the page.
 *
 * `data-flip="scale"` also grows or shrinks, `"row"` comes in from the side,
 * and any other value only moves.
 */
export class FlipGroup extends Component<FlipGroupProps> {
  private readonly container = createRef<HTMLDivElement>();

  getSnapshotBeforeUpdate(previous: FlipGroupProps): Boxes | null {
    return previous.flipKey === this.props.flipKey
      ? null
      : measure(this.container.current);
  }

  componentDidUpdate(
    _props: FlipGroupProps,
    _state: unknown,
    before: Boxes | null,
  ) {
    if (before !== null) {
      play(before, this.container.current);
    }
  }

  render() {
    return (
      <div ref={this.container} className={this.props.className}>
        {this.props.children}
      </div>
    );
  }
}

function parts(container: Element | null): HTMLElement[] {
  return container === null
    ? []
    : [...container.querySelectorAll<HTMLElement>("[data-flip]")];
}

function measure(container: Element | null): Boxes {
  return new Map(
    parts(container).map((part) => [part, part.getBoundingClientRect()]),
  );
}

function play(before: Boxes, container: Element | null) {
  const nodes = parts(container);
  for (const node of nodes) {
    node
      .getAnimations?.()
      .filter((animation) => animation.id === FLIP_ID)
      .forEach((animation) => animation.cancel());
  }

  // Measured together, before any new animation moves something again.
  const after = nodes.map((node) => node.getBoundingClientRect());
  nodes.forEach((node, index) => {
    const from = before.get(node);
    const to = after[index];
    const kind = node.dataset.flip;
    if (to.width === 0) {
      return;
    }

    if (from === undefined || from.width === 0) {
      animate(
        node,
        [
          {
            opacity: 0,
            transform: kind === "row" ? "translateX(-28px)" : "translateY(18px)",
          },
          { opacity: 1, transform: "none" },
        ],
        {
          delay: kind === "row" ? 0 : 160,
          duration: 460,
          easing: EASE_OUT,
          fill: "backwards",
          id: FLIP_ID,
        },
      );
      return;
    }

    const x = from.left - to.left;
    const y = from.top - to.top;
    const scaleX = kind === "scale" ? from.width / to.width : 1;
    const scaleY = kind === "scale" ? from.height / to.height : 1;
    if (
      Math.abs(x) + Math.abs(y) < 1 &&
      Math.abs(scaleX - 1) + Math.abs(scaleY - 1) < 0.01
    ) {
      return;
    }

    animate(
      node,
      [
        {
          transform: `translate(${x}px, ${y}px) scale(${scaleX}, ${scaleY})`,
          transformOrigin: "0 0",
        },
        { transform: "none", transformOrigin: "0 0" },
      ],
      { duration: kind === "row" ? 560 : 720, easing: EASE_IN_OUT, id: FLIP_ID },
    );
  });
}

import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import {
  BackNotice,
  ConnectionNotice,
  RoomSynchronizingPanel,
} from "@/features/rooms/connection-notice";

function expectLeaveLink() {
  expect(
    screen.getByRole("link", { name: "Choose another room" }),
  ).toHaveAttribute("href", "/");
}

describe("RoomSynchronizingPanel", () => {
  it.each([
    ["requesting_ticket", 0, "Asking the server to let you in…"],
    ["connecting", 0, "Connecting to the room…"],
    [
      "reconnecting",
      2,
      "The room did not answer yet. Trying again… Attempt 2.",
    ],
  ] as const)("explains the wait while %s", (status, retryAttempt, text) => {
    render(
      <RoomSynchronizingPanel
        retryAttempt={retryAttempt}
        socketStatus={status}
      />,
    );

    expect(screen.getByRole("status")).toHaveTextContent(text);
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
    expectLeaveLink();
  });

  it("says why entering failed", () => {
    render(
      <RoomSynchronizingPanel
        errorMessage="This room is full."
        onReconnect={vi.fn()}
        retryAttempt={0}
        socketStatus="failed"
      />,
    );

    expect(
      screen.getByRole("heading", { name: "Could not enter the room" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent("This room is full.");
    expect(screen.getByRole("button", { name: "Reconnect" })).toBeEnabled();
    expectLeaveLink();
  });
});

describe("ConnectionNotice", () => {
  it("offers a way out when reconnecting cannot help", () => {
    render(
      <ConnectionNotice
        errorMessage="This room has closed."
        retryAttempt={0}
        status="failed"
      />,
    );

    expect(screen.queryByRole("button")).not.toBeInTheDocument();
    expectLeaveLink();
  });
});

describe("BackNotice", () => {
  it("greets a player who was away, but not one who just came", () => {
    const { rerender } = render(<BackNotice isConnected />);
    expect(screen.queryByRole("status")).not.toBeInTheDocument();

    rerender(<BackNotice isConnected={false} />);
    expect(screen.queryByRole("status")).not.toBeInTheDocument();

    rerender(<BackNotice isConnected />);
    expect(screen.getByRole("status")).toHaveTextContent("You are back");
  });
});

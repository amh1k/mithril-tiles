import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ComponentProps } from "react";
import { describe, expect, it, vi } from "vitest";

import { ChatPanel } from "@/features/rooms/chat-panel";

type Props = ComponentProps<typeof ChatPanel>;

function panel(props: Partial<Props>) {
  return (
    <ChatPanel
      guessResults={[]}
      hasGuessed={false}
      isConnected
      isCurrentPlayerDrawer={false}
      messages={[]}
      onSend={() => true}
      phase="active_round"
      roundKey="game:1"
      {...props}
    />
  );
}

function messages(from: number, to: number) {
  return Array.from({ length: to - from + 1 }, (_, index) => ({
    id: from + index,
    text: `message ${from + index}`,
  }));
}

describe("ChatPanel guessing", () => {
  it.each([
    ["gandalf", "/guess gandalf"],
    ["  the one ring ", "/guess the one ring"],
    ["/guess gandalf", "/guess gandalf"],
    ["/GUESS   gandalf", "/guess gandalf"],
  ])("sends %j as a guess", async (typed, sent) => {
    const user = userEvent.setup();
    const onSend = vi.fn(() => true);
    render(panel({ onSend }));

    await user.type(screen.getByLabelText("Your guess"), `${typed}{Enter}`);

    expect(onSend).toHaveBeenCalledExactlyOnceWith(sent);
    expect(screen.getByLabelText("Your guess")).toHaveValue("");
  });

  it("forgets the warning about a misplaced guess in the next round", async () => {
    const user = userEvent.setup();
    const { rerender } = render(panel({ phase: "round_cooldown" }));
    await user.type(screen.getByLabelText("Chat message"), "/guess ring{Enter}");
    expect(screen.getByRole("status")).toHaveTextContent("Not sent");

    rerender(panel({ roundKey: "game:2" }));
    expect(screen.getByRole("status")).toBeEmptyDOMElement();

    await user.click(screen.getByRole("button", { name: "Chat" }));
    expect(screen.getByRole("status")).not.toHaveTextContent(/not sent/i);
  });

  it("shows the warning about a misplaced guess only in the chat", async () => {
    const user = userEvent.setup();
    const { rerender } = render(panel({ hasGuessed: true }));
    await user.type(screen.getByLabelText("Chat message"), "/guess ring{Enter}");
    expect(screen.getByRole("status")).toHaveTextContent("Not sent");

    rerender(panel({ hasGuessed: false }));

    expect(screen.getByLabelText("Your guess")).toBeInTheDocument();
    expect(screen.getByRole("status")).toBeEmptyDOMElement();
  });

  it("does not send an empty guess", async () => {
    const user = userEvent.setup();
    const onSend = vi.fn(() => true);
    render(panel({ onSend }));

    await user.type(screen.getByLabelText("Your guess"), "/guess {Enter}");

    expect(onSend).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Send guess" })).toBeDisabled();
  });

  it("keeps guesses and chat apart", async () => {
    const user = userEvent.setup();
    const onSend = vi.fn(() => true);
    const { rerender } = render(panel({ onSend }));

    await user.type(screen.getByLabelText("Your guess"), "gandalf");
    await user.click(screen.getByRole("button", { name: "Chat" }));
    expect(screen.getByLabelText("Chat message")).toHaveValue("");
    await user.type(screen.getByLabelText("Chat message"), "nice hat{Enter}");
    expect(onSend).toHaveBeenCalledExactlyOnceWith("nice hat");

    await user.click(screen.getByRole("button", { name: "Guess" }));
    expect(screen.getByLabelText("Your guess")).toHaveValue("gandalf");

    // The round ends while the guess is still being typed.
    rerender(panel({ onSend, phase: "round_cooldown" }));
    await user.type(screen.getByLabelText("Chat message"), "{Enter}");
    expect(onSend).toHaveBeenCalledOnce();

    rerender(panel({ onSend, roundKey: "game:2" }));
    expect(screen.getByLabelText("Your guess")).toHaveValue("");
  });

  it("limits the whole message to 500 characters", async () => {
    const user = userEvent.setup();
    const onSend = vi.fn((message: string) => message.length <= 500);
    render(panel({ onSend }));

    await user.click(screen.getByLabelText("Your guess"));
    await user.paste("a".repeat(600));
    await user.keyboard("{Enter}");
    expect(onSend).toHaveLastReturnedWith(true);

    await user.click(screen.getByRole("button", { name: "Chat" }));
    expect(screen.getByLabelText("Chat message")).toHaveAttribute(
      "maxlength",
      "500",
    );
  });

  it("closes the chat of the drawer and says why", () => {
    const { rerender } = render(panel({ isCurrentPlayerDrawer: true }));

    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
    expect(
      screen.getByText(/You cannot chat while you draw/),
    ).toBeInTheDocument();

    rerender(panel({ isCurrentPlayerDrawer: true, phase: "round_cooldown" }));
    expect(screen.getByLabelText("Chat message")).toBeEnabled();
  });

  it("switches to chat after a correct guess", () => {
    render(panel({ hasGuessed: true }));

    expect(screen.getByRole("status")).toHaveTextContent("You found the word!");
    expect(screen.queryByLabelText("Your guess")).not.toBeInTheDocument();
    expect(screen.getByLabelText("Chat message")).toBeEnabled();
  });

  it("shows results where they happened in the conversation", () => {
    render(
      panel({
        guessResults: [
          {
            id: 2,
            result: {
              correct: true,
              display_name: "Sam",
              participant_id: "550e8400-e29b-41d4-a716-446655440001",
              points_awarded: 50,
            },
          },
        ],
        messages: [
          { id: 1, text: "first" },
          { id: 3, text: "last" },
        ],
      }),
    );

    expect(screen.getByTestId("chat-message-list")).toHaveTextContent(
      /first.*Sam found the word.*\+50.*last/,
    );
  });
});

describe("ChatPanel answers", () => {
  it.each([
    ["can still guess", {}, /Switch to Guess to send it/],
    ["found the word", { hasGuessed: true }, /already found the word/],
    ["waits for a round", { phase: "lobby" }, /while a round is running/],
  ] as const)(
    "keeps a guess out of the chat of a player who %s",
    async (_name, props, reason) => {
      const user = userEvent.setup();
      const onSend = vi.fn(() => true);
      render(panel({ onSend, ...props }));
      const chatButton = screen.queryByRole("button", { name: "Chat" });
      if (chatButton !== null) {
        await user.click(chatButton);
      }

      const input = screen.getByLabelText("Chat message");
      await user.type(input, "/guess gandalf{Enter}");

      expect(onSend).not.toHaveBeenCalled();
      expect(input).toHaveValue("/guess gandalf");
      expect(screen.getByRole("status")).toHaveTextContent(reason);

      await user.type(input, "!");
      expect(screen.getByRole("status")).not.toHaveTextContent(reason);
    },
  );

  it("still sends other commands from the chat", async () => {
    const user = userEvent.setup();
    const onSend = vi.fn(() => true);
    render(panel({ onSend, phase: "lobby" }));

    await user.type(
      screen.getByLabelText("Chat message"),
      "/guessing is fun{Enter}",
    );

    expect(onSend).toHaveBeenCalledExactlyOnceWith("/guessing is fun");
  });

  it("answers a wrong guess at the guess box, not in the chat", () => {
    render(
      panel({
        messages: [
          { id: 1, text: "[Sam]: Wrong Guess\n" },
          { id: 2, text: "Wrong Guess" },
        ],
        wrongGuess: { id: 2, text: "gandalf" },
      }),
    );

    expect(screen.getAllByText(/Wrong Guess/)).toHaveLength(1);
    expect(screen.getByRole("status")).toHaveTextContent(
      "Not “gandalf”. Only you can see this.",
    );
  });
});

describe("ChatPanel scrolling", () => {
  function chatList(position: { height: number; top: number }) {
    const list = screen.getByTestId("chat-message-list");
    Object.defineProperties(list, {
      clientHeight: { configurable: true, value: 100 },
      scrollHeight: { configurable: true, get: () => position.height },
      scrollTop: {
        configurable: true,
        get: () => position.top,
        set: (top: number) => {
          position.top = top;
        },
      },
    });
    return list;
  }

  it("follows new messages after the list reached its limit", () => {
    const position = { height: 1_000, top: 900 };
    const { rerender } = render(panel({ messages: messages(1, 100) }));
    chatList(position);

    position.height = 1_020;
    rerender(panel({ messages: messages(2, 101) }));

    expect(position.top).toBe(1_020);
  });

  it("leaves a reader alone and counts everything they miss", async () => {
    const user = userEvent.setup();
    const position = { height: 1_000, top: 200 };
    const { rerender } = render(panel({ messages: messages(1, 100) }));
    const list = chatList(position);
    fireEvent.scroll(list);

    rerender(panel({ messages: messages(2, 101) }));
    rerender(panel({ messages: messages(4, 103) }));
    expect(position.top).toBe(200);

    await user.click(screen.getByRole("button", { name: "3 new messages" }));
    expect(position.top).toBe(1_000);
    expect(
      screen.queryByRole("button", { name: /new message/ }),
    ).not.toBeInTheDocument();
  });
});

import { act, renderHook } from "@testing-library/react";
import { expect, it } from "vitest";

import { useRoundWord } from "@/features/rooms/use-round-word";

type Input = Parameters<typeof useRoundWord>[0];

const round: Input = {
  drawerWord: null,
  isConnected: true,
  messages: [{ id: 1, text: "Wrong Guess" }],
  roundKey: "game:1",
};

function setup(input: Partial<Input> = {}) {
  const view = renderHook((props: Input) => useRoundWord(props), {
    initialProps: { ...round, ...input },
  });
  let messages = round.messages;
  return {
    guess: (text: string) => act(() => view.result.current.noteGuess(text)),
    receive(text: string, change: Partial<Input> = {}) {
      messages = [...messages, { id: messages.at(-1)!.id + 1, text }];
      view.rerender({ ...round, messages, ...change });
    },
    result: view.result,
    rerender: (change: Partial<Input>) =>
      view.rerender({ ...round, messages, ...change }),
  };
}

it("learns the word from the guess that was right", () => {
  const { guess, receive, rerender, result } = setup();
  expect(result.current.wrongGuess).toBeNull();

  guess("gandalf");
  guess("mountain");
  receive("Wrong Guess");
  expect(result.current.wrongGuess?.text).toBe("gandalf");
  expect(result.current.word).toBeNull();

  receive("Correct Guess! Congrats");
  expect(result.current.word).toBe("mountain");
  expect(result.current.wrongGuess).toBeNull();

  rerender({ roundKey: "game:2" });
  expect(result.current.word).toBeNull();
});

it("claims no word when it is not certain which guess was right", () => {
  const { guess, receive, result } = setup();

  receive("Correct Guess! Congrats"); // found with a chat message
  expect(result.current.word).toBeNull();

  guess("gandalf");
  guess("mountain");
  receive("Correct Guess! Congrats");
  expect(result.current.word).toBeNull();
});

it("forgets guesses whose answers were lost with the connection", () => {
  const { guess, receive, rerender, result } = setup();
  guess("gandalf");
  rerender({ isConnected: false });
  rerender({});
  guess("mountain");
  receive("Wrong Guess");

  expect(result.current.wrongGuess?.text).toBe("mountain");
});

it("keeps the word of the drawer for the break", () => {
  const { rerender, result } = setup({
    drawerWord: { round_number: 1, word: "castle" },
  });
  expect(result.current.word).toBe("castle");
  rerender({ drawerWord: null });
  expect(result.current.word).toBe("castle");
});

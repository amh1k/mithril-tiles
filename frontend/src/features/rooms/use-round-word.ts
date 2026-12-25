"use client";

import { useState } from "react";

import type { DrawerWord } from "@/features/realtime/protocol";
import type { RoomChatMessage } from "@/features/realtime/use-room-socket";
import { CORRECT_GUESS, WRONG_GUESS } from "@/features/rooms/chat-lines";

const NO_ANSWER_COMES = /^(You are sending messages too quickly|You have already guessed)/;

type WrongGuess = {
  /** Changes with every wrong guess. */
  id: number;
  /** Null if it is not certain which guess was wrong. */
  text: string | null;
};

type RoundWordState = {
  /** Guesses that the server has not answered yet. It answers in order. */
  pending: string[];
  roundKey: string;
  seenMessageId: number;
  word: string | null;
  wrongGuess: WrongGuess | null;
};

type RoundWordInput = {
  drawerWord: DrawerWord | null;
  isConnected: boolean;
  messages: RoomChatMessage[];
  /** Changes with every round, but stays the same in the break after it. */
  roundKey: string;
};

/**
 * What this player knows about the word: the drawer was told, and whoever found
 * it had typed it. The server never sends it to anybody else.
 */
export function useRoundWord(input: RoundWordInput) {
  const [state, setState] = useState<RoundWordState>(() => ({
    pending: [],
    roundKey: input.roundKey,
    seenMessageId: input.messages.at(-1)?.id ?? 0,
    word: input.drawerWord?.word ?? null,
    wrongGuess: null,
  }));
  const current = advance(state, input);
  if (current !== state) {
    setState(current);
  }

  return {
    noteGuess: (guess: string) =>
      setState((latest) => ({ ...latest, pending: [...latest.pending, guess] })),
    word: current.word,
    wrongGuess: current.wrongGuess,
  };
}

function advance(state: RoundWordState, input: RoundWordInput): RoundWordState {
  let next = state;
  if (state.roundKey !== input.roundKey) {
    next = {
      ...next,
      pending: [],
      roundKey: input.roundKey,
      word: null,
      wrongGuess: null,
    };
  }
  if (input.drawerWord !== null && next.word !== input.drawerWord.word) {
    next = { ...next, word: input.drawerWord.word };
  }
  if (!input.isConnected && next.pending.length > 0) {
    next = { ...next, pending: [] }; // the answers are lost
  }

  for (const { id, text } of input.messages) {
    if (id <= next.seenMessageId) {
      continue;
    }
    next = { ...next, seenMessageId: id };
    const answer = text.trim();
    if (answer === WRONG_GUESS) {
      const [guess, ...pending] = next.pending;
      next = { ...next, pending, wrongGuess: { id, text: guess ?? null } };
    } else if (answer === CORRECT_GUESS) {
      next = {
        ...next,
        pending: [],
        word: next.pending.length === 1 ? next.pending[0] : next.word,
        wrongGuess: null,
      };
    } else if (NO_ANSWER_COMES.test(answer)) {
      next = { ...next, pending: [] };
    }
  }
  return next;
}

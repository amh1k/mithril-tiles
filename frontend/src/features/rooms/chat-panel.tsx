"use client";

import { Send } from "lucide-react";
import { useMemo, useState, type FormEvent } from "react";

import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import type {
  RoomChatMessage,
  RoomGuessResult,
} from "@/features/realtime/use-room-socket";
import type { RoomPhase } from "@/features/rooms/room-state";
import { useChatScroll } from "@/features/rooms/use-chat-scroll";

/** The server refuses longer messages. */
const MAX_MESSAGE_LENGTH = 500;
const GUESS_COMMAND = "/guess ";

type MessageMode = "chat" | "guess";

type ChatPanelProps = {
  guessResults: RoomGuessResult[];
  /** Whether this player already found the word of the running round. */
  hasGuessed: boolean;
  isConnected: boolean;
  isCurrentPlayerDrawer: boolean;
  messages: RoomChatMessage[];
  onSend: (message: string) => boolean;
  phase: RoomPhase;
  /** Changes with every round. */
  roundKey: string;
};

export function ChatPanel({
  guessResults,
  hasGuessed,
  isConnected,
  isCurrentPlayerDrawer,
  messages,
  onSend,
  phase,
  roundKey,
}: ChatPanelProps) {
  // Separate drafts, so that an unsent guess never ends up in the chat.
  const [chatDraft, setChatDraft] = useState("");
  const [guessDraft, setGuessDraft] = useState("");
  const [chosenMode, setChosenMode] = useState<MessageMode>("guess");
  const [draftRoundKey, setDraftRoundKey] = useState(roundKey);
  if (draftRoundKey !== roundKey) {
    setDraftRoundKey(roundKey);
    setGuessDraft("");
    setChosenMode("guess");
  }

  const isActiveRound = phase === "active_round";
  const isChatClosed = isActiveRound && isCurrentPlayerDrawer;
  const canGuess = isActiveRound && !isCurrentPlayerDrawer && !hasGuessed;
  const mode = canGuess ? chosenMode : "chat";
  const draft = mode === "guess" ? guessDraft : chatDraft;
  const setDraft = mode === "guess" ? setGuessDraft : setChatDraft;
  const message = mode === "guess" ? guessCommand(draft) : draft.trim();
  const canSend = isConnected && !isChatClosed && message !== "";

  // Messages and results share one sequence of ids, the order of arrival.
  const entries = useMemo(
    () =>
      [
        ...messages.map(({ id, text }) => ({ id, result: null, text })),
        ...guessResults.map(({ id, result }) => ({ id, result, text: null })),
      ].sort((left, right) => left.id - right.id),
    [guessResults, messages],
  );
  const { listRef, onScroll, scrollToLatest, unreadCount } = useChatScroll(
    entries.map((entry) => entry.id),
  );

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (canSend && onSend(message)) {
      setDraft("");
    }
  }

  return (
    <Card className="order-3 min-h-0 max-h-[36rem] gap-0 overflow-hidden border-[#9b7449]/70 bg-[#24170f] py-0 text-[#f8ecd8] shadow-[0_18px_46px_rgba(24,14,8,0.4)] lg:max-h-none">
      <CardHeader className="border-b border-[#9b7449]/45 bg-[#1b100a] py-4">
        <CardTitle className="text-[#fff7e7]">Chat & guesses</CardTitle>
        <CardDescription className="text-[#d8c7aa]">
          {isChatClosed
            ? "Guesses and reactions appear here while you draw."
            : canGuess
              ? "Guess the word, or chat with the room."
              : "Chat with everyone in the room."}
        </CardDescription>
      </CardHeader>
      <CardContent className="flex min-h-0 flex-1 flex-col gap-3 py-4">
        <div
          ref={listRef}
          data-testid="chat-message-list"
          className="flex min-h-[18rem] flex-1 flex-col gap-2 overflow-y-auto overscroll-contain rounded-xl border border-[#9b7449]/60 bg-[#352318] p-3 text-sm text-[#f6e8d0] shadow-[inset_0_2px_10px_rgba(16,8,4,0.35)] lg:min-h-0 dark:bg-[#352318] dark:text-[#f6e8d0]"
          aria-live="polite"
          onScroll={onScroll}
        >
          {entries.length === 0 && (
            <p className="text-[#c5b292]">
              {isActiveRound
                ? "Guesses and room activity will appear here."
                : "No chat messages yet."}
            </p>
          )}
          {entries.map(({ id, result, text }) =>
            result === null ? (
              <p
                key={`message-${id}`}
                className="status-enter break-words whitespace-pre-wrap"
              >
                {text}
              </p>
            ) : (
              <p
                key={`guess-result-${id}`}
                className="status-enter rounded-md border border-[#71845c]/45 bg-[#30402b] px-2 py-1.5 text-[#e8f0d5] dark:bg-[#30402b] dark:text-[#e8f0d5]"
              >
                <span className="font-medium">{result.display_name}</span>{" "}
                guessed correctly (+{result.points_awarded} pts)
              </p>
            ),
          )}
        </div>

        {unreadCount > 0 && (
          <Button
            className="status-enter self-center border-[#9b7449]/65 bg-[#3a281b] text-[#f6e8d0] hover:bg-[#4a3322] dark:border-[#9b7449]/65 dark:bg-[#3a281b] dark:text-[#f6e8d0] dark:hover:bg-[#4a3322]"
            onClick={scrollToLatest}
            size="sm"
            type="button"
            variant="outline"
          >
            {unreadCount} new {unreadCount === 1 ? "message" : "messages"}
          </Button>
        )}

        {canGuess && (
          <div
            aria-label="Message type"
            className="grid grid-cols-2 gap-1 rounded-lg border border-[#9b7449]/60 bg-[#352318] p-1"
            role="group"
          >
            {(["guess", "chat"] as const).map((option) => (
              <button
                key={option}
                aria-pressed={mode === option}
                className="min-h-9 touch-manipulation rounded-md text-sm font-semibold text-[#d8c7aa] transition-colors hover:text-[#fff1d6] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#e5c982] aria-pressed:bg-[#d3b878] aria-pressed:text-[#24170f]"
                onClick={() => setChosenMode(option)}
                type="button"
              >
                {option === "guess" ? "Guess" : "Chat"}
              </button>
            ))}
          </div>
        )}

        {isActiveRound && hasGuessed && !isCurrentPlayerDrawer && (
          <p
            className="status-enter rounded-md border border-[#71845c]/45 bg-[#30402b] px-2 py-1.5 text-sm text-[#e8f0d5]"
            role="status"
          >
            You found the word! Keep it secret until the round ends.
          </p>
        )}

        <form className="flex gap-2" onSubmit={handleSubmit}>
          <Input
            aria-describedby="chat-hint"
            aria-label={mode === "guess" ? "Your guess" : "Chat message"}
            autoComplete="off"
            className="border-[#9b7449]/65 bg-[#352318] text-[#f6e8d0] placeholder:text-[#b9a689] focus-visible:border-[#d3b878] focus-visible:ring-[#d3b878]/35 disabled:bg-[#2a1d15] disabled:text-[#9d8c73] dark:bg-[#352318] dark:text-[#f6e8d0] dark:disabled:bg-[#2a1d15]"
            disabled={!isConnected || isChatClosed}
            maxLength={
              mode === "guess"
                ? MAX_MESSAGE_LENGTH - GUESS_COMMAND.length
                : MAX_MESSAGE_LENGTH
            }
            onChange={(event) => setDraft(event.target.value)}
            placeholder={
              !isConnected
                ? "Waiting for connection..."
                : isChatClosed
                  ? "Chat is closed while you draw"
                  : mode === "guess"
                    ? "Type your guess..."
                    : "Send a message..."
            }
            value={isChatClosed ? "" : draft}
          />
          <Button
            className="border border-[#f1d59a]/55 bg-[#c89b52] text-[#21160e] hover:bg-[#e0b66f]"
            disabled={!canSend}
            size="icon"
            type="submit"
          >
            <Send className="size-4" aria-hidden="true" />
            <span className="sr-only">
              {mode === "guess" ? "Send guess" : "Send message"}
            </span>
          </Button>
        </form>
        <p className="text-xs text-[#c5b292] empty:hidden" id="chat-hint">
          {isChatClosed
            ? "You are drawing, so you cannot chat until the round ends. This keeps the word secret."
            : canGuess && mode === "chat"
              ? "Everyone can read this. Switch to Guess to answer."
              : null}
        </p>
      </CardContent>
    </Card>
  );
}

/** Accepts guesses typed with or without the command, and returns "" if empty. */
function guessCommand(draft: string): string {
  const guess = draft.trim().replace(/^\/guess(\s+|$)/i, "");
  return guess === "" ? "" : GUESS_COMMAND + guess;
}

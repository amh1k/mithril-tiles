"use client";

import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
} from "react";

import type {
  RoomChatMessage,
  RoomGuessResult,
} from "@/features/realtime/use-room-socket";
import {
  CORRECT_GUESS,
  parseChatText,
  WRONG_GUESS,
  type ChatLine,
} from "@/features/rooms/chat-lines";
import { FoundSeal } from "@/features/rooms/found-seal";
import { animate, riseIn } from "@/features/rooms/motion";
import type { RoomPhase } from "@/features/rooms/room-state";
import { useChatScroll } from "@/features/rooms/use-chat-scroll";

/** The server refuses longer messages. */
const MAX_MESSAGE_LENGTH = 500;
const GUESS_COMMAND = "/guess ";
const GUESS_PATTERN = /^\/guess(\s|$)/i;
const MAX_SHOWN_GUESS = 40;

type MessageMode = "chat" | "guess";

type ChatPanelProps = {
  guessResults: RoomGuessResult[];
  /** Whether this player already found the word of the running round. */
  hasGuessed: boolean;
  isConnected: boolean;
  isCurrentPlayerDrawer: boolean;
  messages: RoomChatMessage[];
  /** Told about every guess that was sent, without the command. */
  onGuessSent?: (guess: string) => void;
  onSend: (message: string) => boolean;
  phase: RoomPhase;
  /** Changes with every round. */
  roundKey: string;
  wrongGuess?: { id: number; text: string | null } | null;
};

type ChatEntry = {
  id: number;
  lines: ChatLine[];
  result: RoomGuessResult["result"] | null;
};

export function ChatPanel({
  guessResults,
  hasGuessed,
  isConnected,
  isCurrentPlayerDrawer,
  messages,
  onGuessSent,
  onSend,
  phase,
  roundKey,
  wrongGuess = null,
}: ChatPanelProps) {
  // Separate drafts, so that an unsent guess never ends up in the chat.
  const [chatDraft, setChatDraft] = useState("");
  const [guessDraft, setGuessDraft] = useState("");
  const [chosenMode, setChosenMode] = useState<MessageMode>("guess");
  /** Set when a guess was typed into the chat, until the text or the round changes. */
  const [isMisplacedGuess, setIsMisplacedGuess] = useState(false);
  const [draftRoundKey, setDraftRoundKey] = useState(roundKey);
  if (draftRoundKey !== roundKey) {
    setDraftRoundKey(roundKey);
    setGuessDraft("");
    setChosenMode("guess");
    setIsMisplacedGuess(false);
  }
  const inputRef = useRef<HTMLInputElement | null>(null);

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
        ...messages
          // The guess box answers these, for this player alone.
          .filter(
            ({ text }) => ![WRONG_GUESS, CORRECT_GUESS].includes(text.trim()),
          )
          .map(
            ({ id, text }): ChatEntry => ({
              id,
              lines: parseChatText(text),
              result: null,
            }),
          ),
        ...guessResults.map(
          ({ id, result }): ChatEntry => ({ id, lines: [], result }),
        ),
      ].sort((left, right) => left.id - right.id),
    [guessResults, messages],
  );
  const { listRef, onScroll, scrollToLatest, unreadCount } = useChatScroll(
    entries.map((entry) => entry.id),
  );

  const lastEntryId = entries.at(-1)?.id ?? 0;
  const shownEntryIdRef = useRef(lastEntryId);
  useLayoutEffect(() => {
    listRef.current
      ?.querySelectorAll<HTMLElement>("[data-entry]")
      .forEach((line) => {
        if (Number(line.dataset.entry) > shownEntryIdRef.current) {
          riseIn(line);
        }
      });
    shownEntryIdRef.current = Math.max(shownEntryIdRef.current, lastEntryId);
  }, [lastEntryId, listRef]);

  const wrongGuessId = wrongGuess?.id;
  useEffect(() => {
    if (wrongGuessId === undefined) {
      return;
    }
    const shake = animate(
      inputRef.current,
      ["0", "-9px", "7px", "-4px", "0"].map((x) => ({
        transform: `translateX(${x})`,
      })),
      { duration: 320, easing: "ease-out" },
    );
    return () => shake?.cancel();
  }, [wrongGuessId]);

  // Ready to type when a round starts. On a phone this would open the keyboard
  // over the drawing, and a focused control is never taken away.
  useEffect(() => {
    if (
      canGuess &&
      isConnected &&
      document.activeElement === document.body &&
      window.matchMedia?.("(hover: hover) and (min-width: 860px)").matches
    ) {
      inputRef.current?.focus({ preventScroll: true });
    }
  }, [canGuess, isConnected, roundKey]);

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (!canSend) {
      return;
    }
    // The server would take it as a guess, and not show it in the chat.
    if (mode === "chat" && GUESS_PATTERN.test(message)) {
      setIsMisplacedGuess(true);
      return;
    }
    if (onSend(message)) {
      if (mode === "guess") {
        onGuessSent?.(message.slice(GUESS_COMMAND.length));
      }
      setDraft("");
    }
  }

  function choose(nextMode: MessageMode) {
    setChosenMode(nextMode);
    setIsMisplacedGuess(false);
    inputRef.current?.focus({ preventScroll: true });
  }

  const isMisplaced = mode === "chat" && isMisplacedGuess;
  const isWarning = isMisplaced || (mode === "guess" && wrongGuess !== null);
  const note = isMisplaced
    ? canGuess
      ? "This is a guess, so it was not sent to the chat. Switch to Guess to send it."
      : isActiveRound && hasGuessed
        ? "Not sent: you already found the word."
        : "Not sent: you can only guess while a round is running."
    : mode === "guess"
      ? wrongGuess === null
        ? null
        : `${wrongGuess.text === null ? "That is not the word" : `Not “${shorten(wrongGuess.text)}”`}. Only you can see this.`
      : canGuess
        ? "Everyone can read this. Switch to Guess to answer."
        : isActiveRound && hasGuessed
          ? "You found the word! Keep it secret until the round ends."
          : null;

  return (
    <>
      <section
        aria-label="Chat and guesses"
        className="rm-feed"
        data-flip="move"
      >
        <div
          ref={listRef}
          aria-label="Messages"
          aria-live="polite"
          className="rm-log overflow-y-auto"
          data-testid="chat-message-list"
          onScroll={onScroll}
          role="log"
          tabIndex={0}
        >
          {entries.length === 0 && (
            <p className="rm-line rm-line-system">
              {isActiveRound
                ? "Guesses and room activity will appear here."
                : "No chat messages yet."}
            </p>
          )}
          {entries.map(({ id, lines, result }) =>
            result === null ? (
              lines.map((line, index) => (
                <Line key={`${id}:${index}`} entryId={id} line={line} />
              ))
            ) : (
              <p
                key={id}
                className="rm-line rm-line-found"
                data-entry={id}
              >
                <FoundSeal />
                <span>
                  <b>{result.display_name}</b> found the word
                </span>{" "}
                <strong>+{result.points_awarded}</strong>
              </p>
            ),
          )}
        </div>
        {unreadCount > 0 && (
          <button className="rm-unread" onClick={scrollToLatest} type="button">
            {unreadCount} new {unreadCount === 1 ? "message" : "messages"}
          </button>
        )}
        {isChatClosed && (
          <p className="rm-closed">
            You cannot chat while you draw. It keeps the word secret.
          </p>
        )}
      </section>

      {!isChatClosed && (
        <form
          autoComplete="off"
          className={mode === "guess" ? "rm-bar is-guess" : "rm-bar"}
          data-flip="move"
          onSubmit={handleSubmit}
        >
          {canGuess && (
            <div aria-label="Message type" className="rm-mode" role="group">
              <i aria-hidden="true" />
              {(["guess", "chat"] as const).map((option) => (
                <button
                  key={option}
                  aria-pressed={mode === option}
                  onClick={() => choose(option)}
                  type="button"
                >
                  {option === "guess" ? "Guess" : "Chat"}
                </button>
              ))}
            </div>
          )}
          <input
            ref={inputRef}
            aria-describedby="chat-hint"
            aria-label={mode === "guess" ? "Your guess" : "Chat message"}
            autoComplete="off"
            className="input rm-input"
            disabled={!isConnected}
            enterKeyHint="send"
            maxLength={
              mode === "guess"
                ? MAX_MESSAGE_LENGTH - GUESS_COMMAND.length
                : MAX_MESSAGE_LENGTH
            }
            onChange={(event) => {
              setDraft(event.target.value);
              setIsMisplacedGuess(false);
            }}
            placeholder={
              !isConnected
                ? "Waiting for the connection"
                : mode === "guess"
                  ? "What is it?"
                  : isActiveRound
                    ? "Chat, but keep the word secret"
                    : "Say something to the room"
            }
            value={draft}
          />
          <button
            aria-label={mode === "guess" ? "Send guess" : "Send message"}
            className="rm-send"
            disabled={!canSend}
            type="submit"
          >
            {mode === "guess" ? "Guess" : "Send"}
          </button>
          <p
            className={isWarning ? "rm-note is-bad" : "rm-note"}
            id="chat-hint"
            role="status"
          >
            {note}
          </p>
        </form>
      )}
    </>
  );
}

function Line({ entryId, line }: { entryId: number; line: ChatLine }) {
  return (
    <p className={`rm-line rm-line-${line.kind}`} data-entry={entryId}>
      {line.kind !== "system" && (
        <>
          <b>
            {line.name}
            {line.kind === "whisper" ? " (only to you):" : ":"}
          </b>{" "}
        </>
      )}
      {line.text}
    </p>
  );
}

function shorten(text: string): string {
  return text.length > MAX_SHOWN_GUESS
    ? `${text.slice(0, MAX_SHOWN_GUESS)}…`
    : text;
}

/** Accepts guesses typed with or without the command, and returns "" if empty. */
function guessCommand(draft: string): string {
  const guess = draft.trim().replace(/^\/guess(\s+|$)/i, "");
  return guess === "" ? "" : GUESS_COMMAND + guess;
}

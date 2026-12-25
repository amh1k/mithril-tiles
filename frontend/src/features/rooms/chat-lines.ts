/** What the server sends as plain text, sorted by how the chat shows it. */
export type ChatLine =
  | { kind: "chat"; name: string; text: string }
  | { kind: "whisper"; name: string; text: string }
  | { kind: "system"; text: string };

/** Private answers of the server to a guess. */
export const WRONG_GUESS = "Wrong Guess";
export const CORRECT_GUESS = "Correct Guess! Congrats";

const HISTORY_HEADING = "Recent messages:";

/** Names cannot contain brackets: the server replaces them in chat lines. */
export function parseChatText(raw: string): ChatLine[] {
  const text = raw.trimEnd();
  if (text.startsWith(HISTORY_HEADING)) {
    return parseHistory(text.slice(HISTORY_HEADING.length));
  }
  return [parseLine(text)];
}

function parseHistory(history: string): ChatLine[] {
  return history
    .split("\n")
    .map((line) => line.trim().replace(/^\[system\]: /, ""))
    .filter((line) => line !== "")
    .map(parseLine);
}

function parseLine(line: string): ChatLine {
  const [, from, name, text] =
    /^\[(From )?([^[\]]+)\]: ([\s\S]*)$/.exec(line) ?? [];
  if (name !== undefined) {
    return { kind: from === undefined ? "chat" : "whisper", name, text };
  }

  return {
    kind: "system",
    text: line
      .replace(/^\*\*\* (.+) \*\*\*$/, "$1.")
      .replace(/^Round(\d+) has (started|ended)$/, "Round $1 has $2."),
  };
}

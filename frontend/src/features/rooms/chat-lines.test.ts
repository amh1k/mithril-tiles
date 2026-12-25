import { expect, it } from "vitest";

import { parseChatText } from "@/features/rooms/chat-lines";

it.each([
  ["[Sam]: hello\n", { kind: "chat", name: "Sam", text: "hello" }],
  ["[Sam]: [Merry]: hi\n", { kind: "chat", name: "Sam", text: "[Merry]: hi" }],
  ["[From Sam]: psst\n", { kind: "whisper", name: "Sam", text: "psst" }],
  ["*** Sam joined the room ***\n", { kind: "system", text: "Sam joined the room." }],
  ["Round2 has started", { kind: "system", text: "Round 2 has started." }],
  ["Welcome, Sam!\n", { kind: "system", text: "Welcome, Sam!" }],
])("reads %j", (raw, line) => {
  expect(parseChatText(raw)).toEqual([line]);
});

it("splits the history of a room into its lines", () => {
  const history =
    "Recent messages:\n [system]: *** Sam joined the room ***\n\n [system]: [Sam]: hello\n\n [system]: Round1 has ended\n";

  expect(parseChatText(history)).toEqual([
    { kind: "system", text: "Sam joined the room." },
    { kind: "chat", name: "Sam", text: "hello" },
    { kind: "system", text: "Round 1 has ended." },
  ]);
  expect(parseChatText("Recent messages:\n")).toEqual([]);
});

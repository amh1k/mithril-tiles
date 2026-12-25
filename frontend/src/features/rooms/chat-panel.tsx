"use client";

import { Send } from "lucide-react";
import {
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type UIEvent,
} from "react";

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

type ChatPanelProps = {
  guessResults: RoomGuessResult[];
  isConnected: boolean;
  isCurrentPlayerDrawer: boolean;
  messages: RoomChatMessage[];
  onSend: (message: string) => boolean;
  phase: RoomPhase;
};

export function ChatPanel({
  guessResults,
  isConnected,
  isCurrentPlayerDrawer,
  messages,
  onSend,
  phase,
}: ChatPanelProps) {
  const [chatMessage, setChatMessage] = useState("");
  const [unreadMessageCount, setUnreadMessageCount] = useState(0);
  const chatMessageListRef = useRef<HTMLDivElement | null>(null);
  const previousMessageCountRef = useRef(0);
  const shouldAutoScrollChatRef = useRef(true);

  useEffect(() => {
    const messageCount = messages.length;
    const previousMessageCount = previousMessageCountRef.current;
    previousMessageCountRef.current = messageCount;

    if (messageCount === 0 || messageCount === previousMessageCount) {
      return;
    }

    const animationFrame = window.requestAnimationFrame(() => {
      const messageList = chatMessageListRef.current;
      if (messageList === null) {
        return;
      }

      if (shouldAutoScrollChatRef.current || previousMessageCount === 0) {
        if (typeof messageList.scrollTo === "function") {
          messageList.scrollTo({ behavior: "smooth", top: messageList.scrollHeight });
        } else {
          messageList.scrollTop = messageList.scrollHeight;
        }
        setUnreadMessageCount(0);
        return;
      }

      setUnreadMessageCount(messageCount - previousMessageCount);
    });

    return () => window.cancelAnimationFrame(animationFrame);
  }, [messages.length]);

  function handleSendChatMessage(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (onSend(chatMessage)) {
      setChatMessage("");
    }
  }

  function handleChatListScroll(event: UIEvent<HTMLDivElement>) {
    const messageList = event.currentTarget;
    const distanceFromBottom =
      messageList.scrollHeight - messageList.scrollTop - messageList.clientHeight;

    shouldAutoScrollChatRef.current = distanceFromBottom < 36;

    if (shouldAutoScrollChatRef.current) {
      setUnreadMessageCount(0);
    }
  }

  function scrollChatToLatestMessage() {
    const messageList = chatMessageListRef.current;
    if (messageList === null) {
      return;
    }

    shouldAutoScrollChatRef.current = true;
    if (typeof messageList.scrollTo === "function") {
      messageList.scrollTo({ behavior: "smooth", top: messageList.scrollHeight });
    } else {
      messageList.scrollTop = messageList.scrollHeight;
    }
    setUnreadMessageCount(0);
  }

  return (
    <Card className="order-3 min-h-0 max-h-[36rem] gap-0 overflow-hidden border-[#9b7449]/70 bg-[#24170f] py-0 text-[#f8ecd8] shadow-[0_18px_46px_rgba(24,14,8,0.4)] lg:max-h-none">
      <CardHeader className="border-b border-[#9b7449]/45 bg-[#1b100a] py-4">
        <CardTitle className="text-[#fff7e7]">Chat & guesses</CardTitle>
        <CardDescription className="text-[#d8c7aa]">
          {phase === "active_round"
            ? "Share reactions or submit a guess."
            : "Chat with everyone in the room."}
        </CardDescription>
      </CardHeader>
      <CardContent className="flex min-h-0 flex-1 flex-col gap-3 py-4">
        <div
          ref={chatMessageListRef}
          data-testid="chat-message-list"
          className="flex min-h-[18rem] flex-1 flex-col gap-2 overflow-y-auto overscroll-contain rounded-xl border border-[#9b7449]/60 bg-[#352318] p-3 text-sm text-[#f6e8d0] shadow-[inset_0_2px_10px_rgba(16,8,4,0.35)] lg:min-h-0 dark:bg-[#352318] dark:text-[#f6e8d0]"
          aria-live="polite"
          onScroll={handleChatListScroll}
        >
          {guessResults.map(({ id, result }) => (
            <p
              key={`guess-result-${id}`}
              className="status-enter rounded-md border border-[#71845c]/45 bg-[#30402b] px-2 py-1.5 text-[#e8f0d5] dark:bg-[#30402b] dark:text-[#e8f0d5]"
            >
              <span className="font-medium">{result.display_name}</span>{" "}
              guessed correctly (+{result.points_awarded} pts)
            </p>
          ))}
          {messages.length === 0 && guessResults.length === 0 ? (
            <p className="text-[#c5b292]">
              {phase === "active_round"
                ? "Guesses and room activity will appear here."
                : "No chat messages yet."}
            </p>
          ) : (
            messages.map((message) => (
              <p
                key={message.id}
                className="status-enter break-words whitespace-pre-wrap"
              >
                {message.text}
              </p>
            ))
          )}
        </div>

        {unreadMessageCount > 0 && (
          <Button
            className="status-enter self-center border-[#9b7449]/65 bg-[#3a281b] text-[#f6e8d0] hover:bg-[#4a3322] dark:border-[#9b7449]/65 dark:bg-[#3a281b] dark:text-[#f6e8d0] dark:hover:bg-[#4a3322]"
            onClick={scrollChatToLatestMessage}
            size="sm"
            type="button"
            variant="outline"
          >
            {unreadMessageCount} new {unreadMessageCount === 1 ? "message" : "messages"}
          </Button>
        )}

        <form className="flex gap-2" onSubmit={handleSendChatMessage}>
          <Input
            aria-label="Chat message"
            autoComplete="off"
            className="border-[#9b7449]/65 bg-[#352318] text-[#f6e8d0] placeholder:text-[#b9a689] focus-visible:border-[#d3b878] focus-visible:ring-[#d3b878]/35 disabled:bg-[#2a1d15] disabled:text-[#9d8c73] dark:bg-[#352318] dark:text-[#f6e8d0] dark:disabled:bg-[#2a1d15]"
            disabled={!isConnected}
            onChange={(event) => setChatMessage(event.target.value)}
            placeholder={
              isConnected
                ? phase === "active_round" &&
                  !isCurrentPlayerDrawer
                  ? "Type /guess followed by your answer"
                  : "Send a message..."
                : "Waiting for connection..."
            }
            value={chatMessage}
          />
          <Button
            className="border border-[#f1d59a]/55 bg-[#c89b52] text-[#21160e] hover:bg-[#e0b66f]"
            disabled={
              !isConnected || chatMessage.trim() === ""
            }
            size="icon"
            type="submit"
          >
            <Send className="size-4" aria-hidden="true" />
            <span className="sr-only">Send message</span>
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}

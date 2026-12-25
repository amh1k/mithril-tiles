"use client";

import { useEffect, useRef, useState, type UIEvent } from "react";

/** How close to the end still counts as reading the latest message. */
const NEAR_BOTTOM_PX = 36;

/**
 * Follows new entries unless the reader scrolled up, and counts what they miss.
 * The ids must increase: the list is bounded, so its length says nothing.
 */
export function useChatScroll(entryIds: number[]) {
  const listRef = useRef<HTMLDivElement | null>(null);
  const followsRef = useRef(true);
  const lastEntryId = entryIds.at(-1) ?? 0;
  const [lastReadId, setLastReadId] = useState(0);

  useEffect(() => {
    if (followsRef.current && listRef.current !== null) {
      // Not smooth: positions passed on the way would look like scrolling up.
      listRef.current.scrollTop = listRef.current.scrollHeight;
    }
  }, [lastEntryId]);

  function onScroll(event: UIEvent<HTMLDivElement>) {
    const { clientHeight, scrollHeight, scrollTop } = event.currentTarget;
    const follows = scrollHeight - scrollTop - clientHeight < NEAR_BOTTOM_PX;

    // Scrolling up starts the count, scrolling back down ends it.
    if (follows !== followsRef.current) {
      followsRef.current = follows;
      setLastReadId(follows ? 0 : lastEntryId);
    }
  }

  function scrollToLatest() {
    followsRef.current = true;
    setLastReadId(0);
    if (listRef.current !== null) {
      listRef.current.scrollTop = listRef.current.scrollHeight;
    }
  }

  return {
    listRef,
    onScroll,
    scrollToLatest,
    /** Zero while the reader follows the list. */
    unreadCount:
      lastReadId === 0
        ? 0
        : entryIds.filter((entryId) => entryId > lastReadId).length,
  };
}

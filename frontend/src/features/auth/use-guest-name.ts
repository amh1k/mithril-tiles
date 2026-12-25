"use client";

import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";

import {
  authSessionQueryKey,
  AuthRequestError,
  createGuestSession,
} from "./api-client";
import { guestRequestSchema } from "./schemas";

/** The name field that turns a visitor into a guest player. */
export function useGuestName() {
  const queryClient = useQueryClient();
  const inputRef = useRef<HTMLInputElement>(null);
  const [name, setName] = useState("");
  const [error, setError] = useState<string>();

  useEffect(() => {
    // On touch screens the keyboard would cover half of the page.
    if (window.matchMedia?.("(pointer: fine)").matches) {
      inputRef.current?.focus({ preventScroll: true });
    }
  }, []);

  function reject(message: string) {
    setError(message);
    inputRef.current?.focus();
    return false;
  }

  /** Creates the guest session. False when the player has to try again. */
  async function createGuest(): Promise<boolean> {
    const parsed = guestRequestSchema.safeParse({ display_name: name });
    if (!parsed.success) {
      return reject(
        name.trim().length > 20
          ? "That name is too long."
          : "Enter a name with at least 3 letters.",
      );
    }

    try {
      const principal = await createGuestSession(parsed.data);
      queryClient.setQueryData(authSessionQueryKey, principal);
      return true;
    } catch (cause) {
      return reject(
        cause instanceof AuthRequestError
          ? (cause.detail.fieldErrors?.display_name ?? cause.message)
          : "Unable to connect to the game. Check your connection and try again.",
      );
    }
  }

  return {
    createGuest,
    fieldProps: {
      autoComplete: "nickname",
      error,
      label: "Your name",
      onChange: (event: React.ChangeEvent<HTMLInputElement>) => {
        setName(event.target.value);
        setError(undefined);
      },
      placeholder: "What should we call you?",
      ref: inputRef,
      spellCheck: false,
      value: name,
    },
  };
}

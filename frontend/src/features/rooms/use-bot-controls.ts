"use client";

import { useEffect, useState } from "react";

import {
  addBotToRoom,
  fetchActiveBotProfiles,
  removeBotFromRoom,
  type BotProfile,
} from "@/features/rooms/bot-profiles";
import type { RoomCode } from "@/features/rooms/room-code";

type UseBotControlsOptions = {
  enabled: boolean;
  roomCode: RoomCode;
};

/** Loads the bots a host may add and changes the bots in the room. */
export function useBotControls({ enabled, roomCode }: UseBotControlsOptions) {
  const [botProfiles, setBotProfiles] = useState<BotProfile[]>([]);
  const [botProfilesStatus, setBotProfilesStatus] = useState<
    "idle" | "loading" | "ready" | "failed"
  >("idle");
  const [selectedBotProfileId, setSelectedBotProfileId] = useState("");
  const [pendingBotProfileId, setPendingBotProfileId] = useState<string | null>(null);
  const [botControlError, setBotControlError] = useState<string | null>(null);

  useEffect(() => {
    if (!enabled) {
      return;
    }

    const controller = new AbortController();

    async function loadBotProfiles() {
      setBotProfilesStatus("loading");
      try {
        const profiles = await fetchActiveBotProfiles(controller.signal);
        setBotProfiles(profiles);
        setSelectedBotProfileId((currentID) => currentID || profiles[0]?.id || "");
        setBotProfilesStatus("ready");
      } catch (error) {
        if (controller.signal.aborted) {
          return;
        }
        setBotControlError(
          error instanceof Error ? error.message : "Bot profiles could not be loaded.",
        );
        setBotProfilesStatus("failed");
      }
    }

    void loadBotProfiles();

    return () => controller.abort();
  }, [enabled]);

  async function handleAddBot(botProfileId: string) {
    if (botProfileId === "") {
      return;
    }
    setBotControlError(null);
    setPendingBotProfileId(botProfileId);
    try {
      await addBotToRoom(roomCode, botProfileId);
    } catch (error) {
      setBotControlError(error instanceof Error ? error.message : "Bot could not be added.");
    } finally {
      setPendingBotProfileId(null);
    }
  }

  async function handleRemoveBot(botProfileId: string) {
    setBotControlError(null);
    setPendingBotProfileId(botProfileId);
    try {
      await removeBotFromRoom(roomCode, botProfileId);
    } catch (error) {
      setBotControlError(error instanceof Error ? error.message : "Bot could not be removed.");
    } finally {
      setPendingBotProfileId(null);
    }
  }

  return {
    addBot: handleAddBot,
    botProfiles,
    errorMessage: botControlError,
    pendingBotProfileId,
    removeBot: handleRemoveBot,
    selectBotProfile: setSelectedBotProfileId,
    selectedBotProfileId,
    status: botProfilesStatus,
  };
}

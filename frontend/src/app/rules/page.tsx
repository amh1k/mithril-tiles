import type { Metadata } from "next";
import Link from "next/link";
import type { CSSProperties } from "react";

import { MapPlaceMarker } from "@/components/map/use-map-place";
import { Banner } from "@/components/ui/banner";
import { CloseLink } from "@/components/ui/close-link";
import { SealLink } from "@/components/ui/seal-button";
import {
  entryPath,
  readRoomParam,
  type RoomSearchParams,
} from "@/features/auth/room-return";

export const metadata: Metadata = {
  title: "How to play | Mithril Tiles",
  description: "Learn how to play Mithril Tiles.",
};

// The numbers are the server's: see internal/realtime/settings.go and room.go.
const rules = [
  {
    title: "Fill the room",
    description:
      "Share the room code. You need at least 2 players, and a room holds 5. The host can add bots to make up the numbers.",
  },
  {
    title: "The host picks a word pack",
    description: "All the words in the game come from that pack.",
  },
  {
    title: "Draw when it is your turn",
    description: "Only you see the word. You have 60 seconds to draw it.",
  },
  {
    title: "Guess when it is not",
    description:
      "Type what you see. Letters of the word appear after 10, 30 and 50 seconds. A correct guess scores 5 points before the first letter, then 3, 2 and 1.",
  },
  {
    title: "Draw well and you score too",
    description:
      "The drawer gets 2 points for each player who guesses the word.",
  },
  {
    title: "Highest total wins",
    description:
      "Points add up over the rounds. The final standings show who won.",
  },
];

export default async function RulesPage({
  searchParams,
}: {
  searchParams: RoomSearchParams;
}) {
  const returnPath = entryPath(await readRoomParam(searchParams));

  return (
    <main className="screen">
      <MapPlaceMarker place="hobbiton" />
      <Banner wide>
        <CloseLink href={returnPath} label="Close the rules" />
        <h1 className="banner__title display">How to play</h1>
        <ol className="trail">
          {rules.map(({ title, description }, step) => (
            <li key={title} style={{ "--step": step } as CSSProperties}>
              <h2>{title}</h2>
              <p>{description}</p>
            </li>
          ))}
        </ol>
        <div className="banner__actions">
          <SealLink href={returnPath}>Play now</SealLink>
          <Link className="text-link" href="/about">
            About the game
          </Link>
        </div>
      </Banner>
    </main>
  );
}

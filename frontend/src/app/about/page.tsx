import type { Metadata } from "next";
import Link from "next/link";

import { MapPlaceMarker } from "@/components/map/use-map-place";
import { Banner } from "@/components/ui/banner";
import { CloseLink } from "@/components/ui/close-link";
import { SealLink } from "@/components/ui/seal-button";

export const metadata: Metadata = {
  title: "About | Mithril Tiles",
  description: "What Mithril Tiles is and how it is made.",
};

export default function AboutPage() {
  return (
    <main className="screen">
      <MapPlaceMarker place="hobbiton" />
      <Banner wide>
        <CloseLink href="/" label="Close this page" />
        <h1 className="banner__title display">About the game</h1>
        <div className="prose">
          <p>
            Mithril Tiles began as a simple room around a canvas: one player
            with a secret word, a circle of friends guessing, and a clock that
            waits for nobody.
          </p>
          <p>
            Rooms are private. Share the code with friends, or add bots when
            the company is small. Everybody sees each stroke as it is drawn.
          </p>
          <p>
            You can play as a guest with nothing but a name. An account keeps
            your name and handle for the next time.
          </p>
          <p>
            It is a playable alpha, made with Go, PostgreSQL, WebSockets and
            Next.js.
          </p>
        </div>
        <div className="banner__actions">
          <SealLink href="/">Play now</SealLink>
          <Link className="text-link" href="/rules">
            How to play
          </Link>
        </div>
      </Banner>
    </main>
  );
}

import type { Metadata } from "next";
import Link from "next/link";

import { MapPlaceMarker } from "@/components/map/use-map-place";
import { Banner } from "@/components/ui/banner";
import { LoginForm } from "@/features/auth/login-form";
import {
  entryPath,
  readRoomParam,
  withRoom,
  type RoomSearchParams,
} from "@/features/auth/room-return";
import { redirectAuthenticatedPrincipal } from "@/features/auth/server/session";

export const metadata: Metadata = {
  title: "Sign in | Mithril Tiles",
};

export default async function LoginPage({
  searchParams,
}: {
  searchParams: RoomSearchParams;
}) {
  const roomCode = await readRoomParam(searchParams);
  await redirectAuthenticatedPrincipal(entryPath(roomCode));

  return (
    <main className="screen">
      <MapPlaceMarker place="bree" />
      <Banner className="banner--form" logo>
        <h1 className="banner__title display">Welcome back</h1>
        <LoginForm roomCode={roomCode} />
        <nav aria-label="Other ways" className="banner__links">
          <Link className="text-link" href={withRoom("/register", roomCode)}>
            Create an account
          </Link>
          <Link className="text-link" href={entryPath(roomCode)}>
            Play as a guest
          </Link>
        </nav>
      </Banner>
    </main>
  );
}

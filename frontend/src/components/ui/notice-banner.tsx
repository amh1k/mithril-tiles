"use client";

import { useRouter } from "next/navigation";
import { useTransition, type ReactNode } from "react";

import { Banner } from "./banner";
import { SealButton } from "./seal-button";

type NoticeBannerProps = {
  title: string;
  children: ReactNode;
};

/** Something the server could not do just now, with a way to try again. */
export function NoticeBanner({ children, title }: NoticeBannerProps) {
  const router = useRouter();
  const [pending, startRefresh] = useTransition();

  return (
    <main className="screen">
      <Banner logo>
        <h1 className="banner__title display">{title}</h1>
        <p className="banner__text" role="status">
          {children}
        </p>
        <SealButton
          onClick={() => startRefresh(() => router.refresh())}
          pending={pending}
        >
          {pending ? "Trying again…" : "Try again"}
        </SealButton>
      </Banner>
    </main>
  );
}

export function SessionUnavailable() {
  return (
    <NoticeBanner title="We could not check who you are">
      The game service is not answering right now. Your session is safe.
    </NoticeBanner>
  );
}

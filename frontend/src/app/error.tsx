"use client";

import { useEffect } from "react";

import { useMapPlace } from "@/components/map/use-map-place";
import { Banner } from "@/components/ui/banner";
import { SealButton } from "@/components/ui/seal-button";

type ErrorPageProps = {
  error: unknown;
  retry: () => void;
};

export default function ErrorPage({ error, retry }: ErrorPageProps) {
  useMapPlace("erebor");

  useEffect(() => {
    console.error(error);
  }, [error]);

  return (
    <main className="screen">
      <Banner logo>
        <h1 className="banner__title display">This page broke</h1>
        <p className="banner__text" role="alert">
          Something went wrong on our side. Trying again often helps.
        </p>
        <SealButton onClick={() => retry()}>Try again</SealButton>
      </Banner>
    </main>
  );
}

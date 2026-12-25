"use client";

import { LoaderCircle, Palette } from "lucide-react";

import { Button } from "@/components/ui/button";
import type { WordPackLoadStatus } from "@/features/rooms/use-word-packs";
import type { WordPack } from "@/features/rooms/word-pack";

type WordPackStatusProps = {
  onRetry: () => void;
  status: WordPackLoadStatus;
  wordPack: WordPack | null;
};

export function WordPackStatus({
  onRetry,
  status,
  wordPack,
}: WordPackStatusProps) {
  if (status === "ready" && wordPack !== null) {
    return (
      <div className="status-enter rounded-xl border border-[#9b7449]/60 bg-[#352318] p-3 text-[#f6e8d0] shadow-sm dark:bg-[#352318] dark:text-[#f6e8d0]">
        <div className="flex items-start gap-3">
          <div className="flex size-9 shrink-0 items-center justify-center rounded-full border border-[#946440]/40 bg-[#2b1e12] text-[#e4d4bc]">
            <Palette className="size-4" aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <p className="text-[0.62rem] font-bold uppercase tracking-[0.16em] text-[#d7bd89]">
              Sealed word pack
            </p>
            <p className="mt-0.5 truncate text-sm font-bold text-[#fff1d6]">
              {wordPack.name}
            </p>
            {wordPack.description && (
              <p className="mt-1 line-clamp-2 text-xs text-[#cdbb9f]">
                {wordPack.description}
              </p>
            )}
          </div>
        </div>
      </div>
    );
  }

  if (status === "failed") {
    return (
      <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-700 dark:text-amber-300">
        <p>Word packs could not be loaded.</p>
        <Button
          className="mt-2"
          onClick={onRetry}
          size="xs"
          type="button"
          variant="outline"
        >
          Try again
        </Button>
      </div>
    );
  }

  return (
    <div className="rounded-xl border border-dashed border-[#9b7449]/60 bg-[#352318] p-3 text-xs font-medium text-[#d8c7aa] dark:bg-[#352318] dark:text-[#d8c7aa]">
      {status === "ready"
        ? "The host chooses the word pack for this game."
        : "Loading word packs…"}
    </div>
  );
}

type WordPackSelectionPanelProps = {
  isHost: boolean;
  onConfirm: () => void;
  onRetry: () => void;
  onSelect: (wordPackId: string) => void;
  selectedWordPackId: string;
  status: WordPackLoadStatus;
  wordPacks: WordPack[];
};

export function WordPackSelectionPanel({
  isHost,
  onConfirm,
  onRetry,
  onSelect,
  selectedWordPackId,
  status,
  wordPacks,
}: WordPackSelectionPanelProps) {
  if (status === "preparing" || status === "idle") {
    return (
      <section className="panel-enter flex h-[calc(100vh-8rem)] min-h-[30rem] items-center justify-center rounded-[2rem] border border-[#946440]/60 bg-[#2b1e12] p-6 text-center text-[#f4ead7] shadow-[0_24px_70px_rgba(43,30,18,0.35)]">
        <div>
          <LoaderCircle className="parchment-spinner mx-auto size-8 text-[#bba88d]" aria-hidden="true" />
          <p className="mt-5 text-xs font-bold uppercase tracking-[0.22em] text-[#a98d63]">
            Consulting the archive
          </p>
          <h2 className="mt-2 font-heading text-3xl font-semibold tracking-tight">
            Preparing the lobby
          </h2>
        </div>
      </section>
    );
  }

  if (status === "failed" || wordPacks.length === 0) {
    return (
      <section className="panel-enter flex h-[calc(100vh-8rem)] min-h-[30rem] flex-col items-center justify-center gap-4 rounded-3xl border border-amber-500/30 bg-amber-500/10 p-6 text-center text-amber-700 shadow-sm dark:text-amber-300">
        <p role="alert">
          {status === "failed"
            ? "Word packs could not be loaded."
            : "No active word packs are available."}
        </p>
        <Button onClick={onRetry} type="button" variant="outline">
          Try again
        </Button>
      </section>
    );
  }

  if (!isHost) {
    return (
      <section className="panel-enter flex h-[calc(100vh-8rem)] min-h-[30rem] items-center justify-center rounded-[2rem] border border-[#946440]/60 bg-[#2b1e12] p-6 text-center text-[#f4ead7] shadow-[0_24px_70px_rgba(43,30,18,0.35)]">
        <div className="max-w-md">
          <p className="text-xs font-bold uppercase tracking-[0.24em] text-[#a98d63]">
            Awaiting the host
          </p>
          <h2 className="mt-3 font-heading text-3xl font-semibold tracking-tight">
            The host is choosing a word pack
          </h2>
          <p className="mt-3 text-sm leading-6 text-[#cdbb9f]/75">
            You will enter the room once the host locks the pack for this game.
          </p>
        </div>
      </section>
    );
  }

  return (
    <section className="panel-enter flex h-[calc(100vh-8rem)] min-h-[30rem] items-center justify-center overflow-hidden rounded-[2rem] border border-[#946440]/60 bg-[#2b1e12] p-4 text-[#f4ead7] shadow-[0_24px_70px_rgba(43,30,18,0.35)] sm:p-6">
      <div className="flex max-h-full w-full max-w-2xl flex-col">
        <div className="text-center">
          <p className="text-xs font-bold uppercase tracking-[0.24em] text-[#a98d63]">
            The host’s first decree
          </p>
          <h2 className="mt-3 font-heading text-3xl font-semibold tracking-tight sm:text-4xl">
            Pick the theme for this room
          </h2>
          <p className="mt-3 text-sm text-[#cdbb9f]/75">
            Once sealed, this collection remains bound to the game.
          </p>
        </div>

        <div className="mt-7 grid min-h-0 gap-3 overflow-y-auto rounded-2xl border border-[#bba88d]/15 bg-[#bba88d]/5 p-3 pr-2">
          {wordPacks.map((pack, index) => (
            <button
              className="panel-enter rounded-xl border border-[#946440]/45 bg-[#d0bda1] p-4 text-left text-[#2b1e12] transition-[border-color,background-color,box-shadow] duration-200 hover:border-[#e4d4bc] hover:bg-[#ddccb2] hover:shadow-md aria-pressed:border-[#e4d4bc] aria-pressed:bg-[#bba88d] aria-pressed:shadow-[0_0_0_2px_rgba(228,212,188,0.28)]"
              key={pack.id}
              onClick={() => onSelect(pack.id)}
              type="button"
              aria-pressed={selectedWordPackId === pack.id}
              style={{ animationDelay: `${80 + index * 55}ms` }}
            >
              <div className="flex items-start justify-between gap-4">
                <div>
                  <p className="font-heading font-semibold">{pack.name}</p>
                  <p className="mt-1 text-xs text-[#5d542b]">
                    {pack.description || pack.slug}
                  </p>
                </div>
                <span className="rounded-full border border-[#946440]/45 bg-[#f4ead7]/30 px-2 py-1 text-xs font-semibold text-[#5d542b]">
                  {selectedWordPackId === pack.id ? "Chosen" : pack.slug}
                </span>
              </div>
            </button>
          ))}
        </div>

        <Button
          className="mt-6 h-12 w-full border border-[#d0bda1]/35 bg-[#75683a] text-[#fff7e7] transition-transform hover:bg-[#827442] active:translate-y-px"
          disabled={selectedWordPackId === ""}
          onClick={onConfirm}
          type="button"
        >
          Lock word pack
        </Button>
      </div>
    </section>
  );
}

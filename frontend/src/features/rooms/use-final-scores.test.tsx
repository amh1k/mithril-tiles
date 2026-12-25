import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

import { useFinalScores } from "@/features/rooms/use-final-scores";

const gameId = "550e8400-e29b-41d4-a716-446655440010";

afterEach(() => vi.unstubAllGlobals());

it("loads only for a completed game and again after a failure", async () => {
  const fetchMock = vi
    .fn()
    .mockResolvedValueOnce(new Response(null, { status: 502 }))
    .mockResolvedValueOnce(Response.json({ game_final_scores: [] }));
  vi.stubGlobal("fetch", fetchMock);
  const { rerender, result } = renderHook(
    ({ id }: { id: string | null }) => useFinalScores(id),
    { initialProps: { id: null as string | null } },
  );
  expect(result.current.status).toBe("idle");
  expect(fetchMock).not.toHaveBeenCalled();

  rerender({ id: gameId });
  expect(result.current.status).toBe("loading");
  await waitFor(() => expect(result.current.status).toBe("failed"));

  act(() => result.current.retry());
  expect(result.current.status).toBe("loading");
  await waitFor(() => expect(result.current.status).toBe("ready"));
  expect(fetchMock).toHaveBeenCalledTimes(2);
});

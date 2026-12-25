"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { useForm } from "react-hook-form";

import { SealButton } from "@/components/ui/seal-button";
import { TextField } from "@/components/ui/text-field";
import type { RoomCode } from "@/features/rooms/room-code";
import { authSessionQueryKey, login } from "./api-client";
import { showAuthError } from "./auth-errors";
import { entryPath } from "./room-return";
import { loginRequestSchema, type LoginRequest } from "./schemas";

/** `roomCode` is the room the player was invited to. */
export function LoginForm({ roomCode = null }: { roomCode?: RoomCode | null }) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const {
    formState: { errors, isSubmitting },
    handleSubmit,
    register,
    setError,
  } = useForm<LoginRequest>({
    resolver: zodResolver(loginRequestSchema),
    defaultValues: { email: "", password: "" },
  });

  const onSubmit = handleSubmit(async (values) => {
    try {
      const principal = await login(values);
      queryClient.setQueryData(authSessionQueryKey, principal);
      router.replace(entryPath(roomCode));
    } catch (error) {
      showAuthError(error, ["email", "password"], setError);
    }
  });

  return (
    <form className="stack" noValidate onSubmit={onSubmit}>
      <TextField
        autoComplete="email"
        error={errors.email?.message}
        label="Email"
        readOnly={isSubmitting}
        type="email"
        {...register("email")}
      />
      <TextField
        autoComplete="current-password"
        error={errors.password?.message}
        label="Password"
        readOnly={isSubmitting}
        type="password"
        {...register("password")}
      />
      {errors.root?.server && (
        <p className="field__error" role="alert">
          {errors.root.server.message}
        </p>
      )}
      <SealButton pending={isSubmitting} type="submit">
        {isSubmitting ? "Signing in…" : "Sign in"}
      </SealButton>
    </form>
  );
}

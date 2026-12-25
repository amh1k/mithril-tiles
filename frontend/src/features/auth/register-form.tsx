"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { useForm } from "react-hook-form";

import { SealButton } from "@/components/ui/seal-button";
import { TextField } from "@/components/ui/text-field";
import type { RoomCode } from "@/features/rooms/room-code";
import { authSessionQueryKey, registerUser } from "./api-client";
import { showAuthError } from "./auth-errors";
import { entryPath } from "./room-return";
import { registerFormSchema, type RegisterFormValues } from "./schemas";

const fields = [
  { name: "display_name", label: "Display name", type: "text", autoComplete: "nickname" },
  { name: "handle", label: "Handle", type: "text", autoComplete: "username" },
  { name: "email", label: "Email", type: "email", autoComplete: "email" },
  { name: "password", label: "Password", type: "password", autoComplete: "new-password" },
  { name: "password_confirmation", label: "Confirm password", type: "password", autoComplete: "new-password" },
] as const;

/** `roomCode` is the room the player was invited to. */
export function RegisterForm({
  roomCode = null,
}: {
  roomCode?: RoomCode | null;
}) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const {
    formState: { errors, isSubmitting },
    handleSubmit,
    register,
    setError,
  } = useForm<RegisterFormValues>({
    resolver: zodResolver(registerFormSchema),
    defaultValues: {
      display_name: "",
      handle: "",
      email: "",
      password: "",
      password_confirmation: "",
    },
  });

  const onSubmit = handleSubmit(async (values) => {
    try {
      const principal = await registerUser({
        display_name: values.display_name,
        handle: values.handle,
        email: values.email,
        password: values.password,
        avatar_url: "",
      });
      queryClient.setQueryData(authSessionQueryKey, principal);
      router.replace(entryPath(roomCode));
    } catch (error) {
      showAuthError(
        error,
        ["display_name", "handle", "email", "password"],
        setError,
      );
    }
  });

  return (
    <form className="stack" noValidate onSubmit={onSubmit}>
      {fields.map(({ name, ...field }) => (
        <TextField
          error={errors[name]?.message}
          key={name}
          readOnly={isSubmitting}
          {...field}
          {...register(name)}
        />
      ))}
      {errors.root?.server && (
        <p className="field__error" role="alert">
          {errors.root.server.message}
        </p>
      )}
      <SealButton pending={isSubmitting} type="submit">
        {isSubmitting ? "Creating account…" : "Create account"}
      </SealButton>
    </form>
  );
}

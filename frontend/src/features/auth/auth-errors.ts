import type { FieldValues, Path, UseFormSetError } from "react-hook-form";

import { AuthRequestError } from "./api-client";

/** Shows a refused request at the fields it names and above the button. */
export function showAuthError<TValues extends FieldValues>(
  error: unknown,
  fields: readonly Path<TValues>[],
  setError: UseFormSetError<TValues>,
) {
  if (!(error instanceof AuthRequestError)) {
    setError("root.server", {
      type: "server",
      message: "Unable to connect to the authentication service.",
    });
    return;
  }

  for (const field of fields) {
    const message = error.detail.fieldErrors?.[field];
    if (message) {
      setError(field, { type: "server", message });
    }
  }
  setError("root.server", { type: "server", message: error.detail.message });
}

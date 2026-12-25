import type { ComponentProps } from "react";

import { cn } from "@/lib/utils";

/** Use TextField when the input needs a visible label and an error. */
export function Input({ className, ...props }: ComponentProps<"input">) {
  return <input className={cn("input", className)} {...props} />;
}

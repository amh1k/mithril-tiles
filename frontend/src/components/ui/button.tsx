import { cva, type VariantProps } from "class-variance-authority";
import type { ComponentProps } from "react";

import { cn } from "@/lib/utils";

const buttonVariants = cva("btn", {
  variants: {
    variant: {
      default: "btn--vellum",
      secondary: "",
      outline: "",
      ghost: "btn--quiet",
      destructive: "btn--danger",
    },
    size: {
      default: "",
      xs: "btn--small",
      sm: "btn--small",
      lg: "",
      icon: "btn--icon",
      "icon-sm": "btn--icon",
    },
  },
  defaultVariants: {
    variant: "default",
    size: "default",
  },
});

/** Every action except the primary one, which is a SealButton. */
function Button({
  className,
  variant,
  size,
  type = "button",
  ...props
}: ComponentProps<"button"> & VariantProps<typeof buttonVariants>) {
  return (
    <button
      className={cn(buttonVariants({ variant, size, className }))}
      type={type}
      {...props}
    />
  );
}

export { Button, buttonVariants };

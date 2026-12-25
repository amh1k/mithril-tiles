"use client";

import { Dialog } from "@base-ui/react/dialog";
import { useEffect, useRef, type ReactNode } from "react";

import { cn } from "@/lib/utils";

type ModalDialogProps = {
  backdropClassName?: string;
  children: ReactNode;
  className?: string;
};

/**
 * A dialog that the player can only leave through its own buttons and links.
 * It takes the focus, keeps it inside and gives it back when it goes away.
 * Its content needs a `Dialog.Title`, which names it for screen readers.
 */
export function ModalDialog({
  backdropClassName,
  children,
  className,
}: ModalDialogProps) {
  const popupRef = useRef<HTMLDivElement | null>(null);

  // New content may have removed the focused button, which leaves no focus.
  useEffect(() => {
    if (document.activeElement === document.body) {
      popupRef.current?.focus();
    }
  }, [children]);

  return (
    <Dialog.Root disablePointerDismissal open>
      <Dialog.Portal>
        <Dialog.Backdrop
          className={cn(
            "fixed inset-0 z-50 bg-background/85 backdrop-blur-sm animate-in fade-in duration-300",
            backdropClassName,
          )}
        />
        <Dialog.Viewport className="fixed inset-0 z-50 flex items-center justify-center px-4 py-6">
          <Dialog.Popup
            ref={popupRef}
            className={cn(
              "panel-enter w-full max-w-md rounded-3xl border bg-card p-6 text-center shadow-2xl outline-none",
              className,
            )}
            initialFocus={popupRef}
          >
            {children}
          </Dialog.Popup>
        </Dialog.Viewport>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

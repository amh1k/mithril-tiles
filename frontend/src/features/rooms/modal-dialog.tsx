"use client";

import { Dialog } from "@base-ui/react/dialog";
import { useEffect, useRef, type ReactNode } from "react";

type ModalDialogProps = {
  children: ReactNode;
  className?: string;
};

/**
 * A dialog that the player can only leave through its own buttons and links.
 * It takes the focus, keeps it inside and gives it back when it goes away.
 * Its content needs a `Dialog.Title`, which names it for screen readers.
 */
export function ModalDialog({
  children,
  className = "rm-ending",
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
        <Dialog.Viewport className="rm-stage">
          <Dialog.Popup
            ref={popupRef}
            className={className}
            initialFocus={popupRef}
          >
            {children}
          </Dialog.Popup>
        </Dialog.Viewport>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

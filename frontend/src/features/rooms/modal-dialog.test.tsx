import { Dialog } from "@base-ui/react/dialog";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it } from "vitest";

import { ModalDialog } from "@/features/rooms/modal-dialog";

function Page({
  isOpen,
  showRetry = true,
}: {
  isOpen: boolean;
  showRetry?: boolean;
}) {
  return (
    <>
      <button type="button">Outside</button>
      {isOpen && (
        <ModalDialog>
          <Dialog.Title>Game over</Dialog.Title>
          {showRetry && <button type="button">Try again</button>}
          <button type="button">Leave</button>
        </ModalDialog>
      )}
    </>
  );
}

it("takes the focus, keeps it and gives it back", async () => {
  const user = userEvent.setup();
  const { rerender } = render(<Page isOpen={false} />);
  const outside = screen.getByRole("button", { name: "Outside" });
  outside.focus();

  rerender(<Page isOpen />);
  const dialog = screen.getByRole("dialog", { name: "Game over" });
  await waitFor(() => expect(dialog).toHaveFocus());

  for (let press = 0; press < 5; press++) {
    await user.tab();
    await waitFor(() => expect(dialog).toContainElement(focused()));
  }

  await user.keyboard("{Escape}");
  expect(dialog).toBeInTheDocument();

  rerender(<Page isOpen={false} />);
  await waitFor(() => expect(outside).toHaveFocus());
});

it("keeps the focus when the focused button goes away", async () => {
  const user = userEvent.setup();
  const { rerender } = render(<Page isOpen />);
  const dialog = screen.getByRole("dialog");
  await user.click(screen.getByRole("button", { name: "Try again" }));

  rerender(<Page isOpen showRetry={false} />);

  await waitFor(() => expect(dialog).toContainElement(focused()));
});

function focused() {
  return document.activeElement as HTMLElement | null;
}

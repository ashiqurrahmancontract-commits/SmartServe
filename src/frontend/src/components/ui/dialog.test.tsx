import { describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";

import { Dialog } from "./dialog";
import { Button, TextInput } from "./primitives";

/**
 * Modal dialog behaviour.
 *
 * The dialog owns the interaction rules that used to be duplicated in every
 * modal: Escape closes, the scrim closes, the body scroll is locked while it
 * is open, and focus moves into the panel and returns to the trigger on
 * close (NFR-A11Y-3).
 */

describe("Dialog", () => {
  it("renders nothing when it is closed", () => {
    render(
      <Dialog open={false} onClose={() => {}} title="Hidden">
        <p>Body</p>
      </Dialog>,
    );

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("is a labelled modal dialog", () => {
    render(
      <Dialog open onClose={() => {}} title="New user" description="Add a team member.">
        <p>Body</p>
      </Dialog>,
    );

    const dialog = screen.getByRole("dialog");
    expect(dialog).toHaveAttribute("aria-modal", "true");
    expect(dialog).toHaveAccessibleName("New user");
    expect(screen.getByText("Add a team member.")).toBeInTheDocument();
  });

  it("closes on Escape", async () => {
    const onClose = vi.fn();
    render(
      <Dialog open onClose={onClose} title="New user">
        <p>Body</p>
      </Dialog>,
    );

    await userEvent.keyboard("{Escape}");

    expect(onClose).toHaveBeenCalledOnce();
  });

  it("closes when the scrim is clicked", async () => {
    const onClose = vi.fn();
    render(
      <Dialog open onClose={onClose} title="New user">
        <p>Body</p>
      </Dialog>,
    );

    await userEvent.click(screen.getAllByRole("button", { name: /close dialog/i })[0]);

    expect(onClose).toHaveBeenCalled();
  });

  it("locks the body scroll while it is open and restores it on close", () => {
    const { unmount } = render(
      <Dialog open onClose={() => {}} title="New user">
        <p>Body</p>
      </Dialog>,
    );

    expect(document.body.style.overflow).toBe("hidden");

    unmount();

    expect(document.body.style.overflow).not.toBe("hidden");
  });

  it("moves focus into the first field, not the dismiss button", async () => {
    // Regression: the close button precedes the body in DOM order, so a
    // naive "first focusable" query put the cursor on the control that
    // throws the form away.
    render(
      <Dialog open onClose={() => {}} title="New user">
        <TextInput label="Full name" />
      </Dialog>,
    );

    await waitFor(() => {
      expect(document.activeElement).toBe(screen.getByLabelText(/full name/i));
    });
  });

  it("falls back to the close button when the dialog holds no field", async () => {
    // A read-only dialog has nothing to type into, so focus lands on the
    // control that can dismiss it rather than on an inert container.
    render(
      <Dialog open onClose={() => {}} title="Confirm">
        <p>Body</p>
      </Dialog>,
    );

    await waitFor(() => {
      const active = document.activeElement as HTMLElement;
      expect(active.getAttribute("aria-label")).toBe("Close dialog");
    });
  });

  it("returns focus to the trigger when it closes", async () => {
    function Harness() {
      const [open, setOpen] = useState(false);
      return (
        <>
          <button type="button" onClick={() => setOpen(true)}>
            Open
          </button>
          <Dialog open={open} onClose={() => setOpen(false)} title="New user">
            <TextInput label="Full name" />
          </Dialog>
        </>
      );
    }

    render(<Harness />);

    const trigger = screen.getByRole("button", { name: "Open" });
    await userEvent.click(trigger);

    await waitFor(() => {
      expect(document.activeElement).toBe(screen.getByLabelText(/full name/i));
    });

    await userEvent.keyboard("{Escape}");

    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
    expect(document.activeElement).toBe(trigger);
  });

  it("renders the footer actions", () => {
    render(
      <Dialog
        open
        onClose={() => {}}
        title="New user"
        footer={
          <>
            <Button>Cancel</Button>
            <Button variant="primary">Create user</Button>
          </>
        }
      >
        <p>Body</p>
      </Dialog>,
    );

    expect(screen.getByRole("button", { name: "Cancel" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Create user" })).toBeInTheDocument();
  });
});

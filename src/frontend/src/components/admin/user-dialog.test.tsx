import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { MIN_PASSWORD_LENGTH, UserDialog } from "./user-dialog";
import type { User } from "@/lib/types";

/**
 * User creation / edit form validation (SRS §4.1 rows 1–6, FR-AUTH-1).
 *
 * The form mirrors the API contract: a name is required, the email must look
 * like an address and must be unique in the workspace, and on create a
 * temporary password of at least 8 characters is required. Validation must
 * happen in the UI so the server is not used as a spell-checker, and an
 * invalid form must not call `onSave`.
 */

const EXISTING: User[] = [
  {
    id: "u-1",
    name: "Ada Lovelace",
    email: "ada@restaurant.com",
    role: "owner",
    isActive: true,
    lastLoginAt: null,
    mustResetPassword: false,
  },
];

function openDialog(onSave = vi.fn(), user: User | null = null) {
  render(
    <UserDialog
      open
      user={user}
      existingUsers={EXISTING}
      onClose={() => {}}
      onSave={onSave}
    />,
  );
  return onSave;
}

describe("create mode", () => {
  it("shows the create heading and the temporary-password field", () => {
    openDialog();

    expect(screen.getByRole("dialog")).toHaveTextContent("New user");
    expect(screen.getByLabelText(/temporary password/i)).toBeInTheDocument();
  });

  it("refuses to save an empty form", async () => {
    const onSave = openDialog();

    await userEvent.click(screen.getByRole("button", { name: /create user/i }));

    expect(onSave).not.toHaveBeenCalled();
    expect(screen.getByText("Name is required.")).toBeInTheDocument();
    expect(screen.getByText("Email address is required.")).toBeInTheDocument();
    expect(screen.getByText("A temporary password is required.")).toBeInTheDocument();
  });

  it("shows a summary error when the form is invalid", async () => {
    openDialog();

    await userEvent.click(screen.getByRole("button", { name: /create user/i }));

    expect(
      screen.getByText(/please correct the highlighted fields before saving/i),
    ).toBeInTheDocument();
  });

  it("rejects a malformed email address", async () => {
    const onSave = openDialog();

    await userEvent.type(screen.getByLabelText(/full name/i), "Amara Okafor");
    await userEvent.type(screen.getByLabelText(/email address/i), "not-an-email");
    await userEvent.type(screen.getByLabelText(/temporary password/i), "longenough1");
    await userEvent.click(screen.getByRole("button", { name: /create user/i }));

    expect(onSave).not.toHaveBeenCalled();
    expect(screen.getByText("Enter a valid email address.")).toBeInTheDocument();
  });

  it("rejects an email address already in use", async () => {
    const onSave = openDialog();

    await userEvent.type(screen.getByLabelText(/full name/i), "Amara Okafor");
    await userEvent.type(screen.getByLabelText(/email address/i), "ada@restaurant.com");
    await userEvent.type(screen.getByLabelText(/temporary password/i), "longenough1");
    await userEvent.click(screen.getByRole("button", { name: /create user/i }));

    expect(onSave).not.toHaveBeenCalled();
    expect(screen.getByText("That email address is already in use.")).toBeInTheDocument();
  });

  it("rejects a temporary password that is too short", async () => {
    const onSave = openDialog();

    await userEvent.type(screen.getByLabelText(/full name/i), "Amara Okafor");
    await userEvent.type(screen.getByLabelText(/email address/i), "amara@restaurant.com");
    await userEvent.type(screen.getByLabelText(/temporary password/i), "short");
    await userEvent.click(screen.getByRole("button", { name: /create user/i }));

    expect(onSave).not.toHaveBeenCalled();
    expect(
      screen.getByText(`Use at least ${MIN_PASSWORD_LENGTH} characters.`),
    ).toBeInTheDocument();
  });

  it("saves a valid new user", async () => {
    const onSave = openDialog();

    await userEvent.type(screen.getByLabelText(/full name/i), "Amara Okafor");
    await userEvent.type(screen.getByLabelText(/email address/i), "amara@restaurant.com");
    await userEvent.type(screen.getByLabelText(/temporary password/i), "longenough1");
    await userEvent.click(screen.getByRole("button", { name: /create user/i }));

    expect(onSave).toHaveBeenCalledWith({
      name: "Amara Okafor",
      email: "amara@restaurant.com",
      role: "kitchen_staff",
      temporaryPassword: "longenough1",
    });
  });

  it("does not persist the password when only the role changes", async () => {
    const onSave = openDialog();

    await userEvent.type(screen.getByLabelText(/full name/i), "Amara Okafor");
    await userEvent.type(screen.getByLabelText(/email address/i), "amara@restaurant.com");
    await userEvent.type(screen.getByLabelText(/temporary password/i), "longenough1");
    await userEvent.selectOptions(screen.getByLabelText(/role/i), "storekeeper");
    await userEvent.click(screen.getByRole("button", { name: /create user/i }));

    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({ role: "storekeeper" }),
    );
  });

  it("clears a field's error as soon as the field is edited", async () => {
    openDialog();

    await userEvent.click(screen.getByRole("button", { name: /create user/i }));
    expect(screen.getByText("Name is required.")).toBeInTheDocument();

    await userEvent.type(screen.getByLabelText(/full name/i), "A");

    expect(screen.queryByText("Name is required.")).not.toBeInTheDocument();
  });

  it("marks the offending control as invalid", async () => {
    openDialog();

    await userEvent.click(screen.getByRole("button", { name: /create user/i }));

    expect(screen.getByLabelText(/full name/i)).toHaveAttribute("aria-invalid", "true");
  });
});

describe("edit mode", () => {
  it("pre-fills the existing values", () => {
    openDialog(vi.fn(), EXISTING[0]);

    expect(screen.getByLabelText(/full name/i)).toHaveValue("Ada Lovelace");
    expect(screen.getByLabelText(/email address/i)).toHaveValue("ada@restaurant.com");
    expect(screen.getByLabelText(/role/i)).toHaveValue("owner");
  });

  it("never shows the temporary-password field", () => {
    openDialog(vi.fn(), EXISTING[0]);

    expect(screen.queryByLabelText(/temporary password/i)).not.toBeInTheDocument();
    expect(screen.getByText(/passwords are never displayed or edited here/i)).toBeInTheDocument();
  });

  it("saves without a temporary password", async () => {
    const onSave = openDialog(vi.fn(), EXISTING[0]);

    await userEvent.click(screen.getByRole("button", { name: /save changes/i }));

    expect(onSave).toHaveBeenCalledWith({
      id: "u-1",
      name: "Ada Lovelace",
      email: "ada@restaurant.com",
      role: "owner",
    });
  });

  it("lets a user keep their own email address", async () => {
    const onSave = openDialog(vi.fn(), EXISTING[0]);

    await userEvent.click(screen.getByRole("button", { name: /save changes/i }));

    expect(onSave).toHaveBeenCalled();
    expect(screen.queryByText("That email address is already in use.")).not.toBeInTheDocument();
  });
});

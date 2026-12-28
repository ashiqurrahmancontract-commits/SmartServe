"use client";

/**
 * Create / edit user dialog (SRS §4.1 rows 1–6, FR-AUTH-1).
 *
 * Validation mirrors the API contract:
 *  - `name` is required.
 *  - `email` must match a simple address pattern and be unique in the workspace.
 *  - On create, a temporary password of at least 8 characters is required
 *    (the user is flagged `mustResetPassword`).
 */

import { useMemo, useState } from "react";

import { ROLES, ROLE_LABELS, type Role, type User } from "@/lib/types";
import {
  Button,
  ErrorBanner,
  SelectInput,
  TextInput,
} from "@/components/ui/primitives";
import { IconInfo, IconLock } from "@/components/ui/icons";
import { Dialog } from "@/components/ui/dialog";

interface FormState {
  name: string;
  email: string;
  role: Role;
  temporaryPassword: string;
}

type Errors = Partial<Record<keyof FormState, string>>;

const EMPTY: FormState = {
  name: "",
  email: "",
  role: "kitchen_staff",
  temporaryPassword: "",
};

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export const MIN_PASSWORD_LENGTH = 8;

export function UserDialog({
  open,
  user,
  existingUsers,
  onClose,
  onSave,
}: {
  open: boolean;
  /** null = create mode */
  user: User | null;
  existingUsers: User[];
  onClose: () => void;
  onSave: (data: {
    id?: string;
    name: string;
    email: string;
    role: Role;
    temporaryPassword?: string;
  }) => void;
}) {
  const isEdit = user !== null;

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={isEdit ? "Edit user" : "New user"}
      description={
        isEdit
          ? "Update this user's name, email address, or role."
          : "Add a team member and give them a temporary password to sign in with."
      }
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="primary" form="user-dialog-form">
            {isEdit ? "Save changes" : "Create user"}
          </Button>
        </>
      }
    >
      {/* The form lives in its own component so that closing the dialog
          unmounts it. Re-opening therefore starts from a clean slate without
          an effect that has to reset the state. */}
      <UserForm user={user} existingUsers={existingUsers} onSave={onSave} />
    </Dialog>
  );
}

function UserForm({
  user,
  existingUsers,
  onSave,
}: {
  user: User | null;
  existingUsers: User[];
  onSave: (data: {
    id?: string;
    name: string;
    email: string;
    role: Role;
    temporaryPassword?: string;
  }) => void;
}) {
  const isEdit = user !== null;

  const [form, setForm] = useState<FormState>(() =>
    user
      ? { name: user.name, email: user.email, role: user.role, temporaryPassword: "" }
      : EMPTY,
  );
  const [errors, setErrors] = useState<Errors>({});
  const [formError, setFormError] = useState<string | null>(null);

  // Escape handling, body-scroll locking and focus management live in the
  // shared `Dialog` component so every modal behaves identically.

  const takenEmails = useMemo(
    () => new Set(existingUsers.filter((u) => u.id !== user?.id).map((u) => u.email.toLowerCase())),
    [existingUsers, user],
  );

  function set<K extends keyof FormState>(key: K, value: FormState[K]) {
    setForm((prev) => ({ ...prev, [key]: value }));
    setErrors((prev) => ({ ...prev, [key]: undefined }));
  }

  function validate(): Errors {
    const next: Errors = {};

    if (!form.name.trim()) {
      next.name = "Name is required.";
    }

    const email = form.email.trim();
    if (!email) {
      next.email = "Email address is required.";
    } else if (!EMAIL_PATTERN.test(email)) {
      next.email = "Enter a valid email address.";
    } else if (takenEmails.has(email.toLowerCase())) {
      next.email = "That email address is already in use.";
    }

    if (!isEdit) {
      if (!form.temporaryPassword) {
        next.temporaryPassword = "A temporary password is required.";
      } else if (form.temporaryPassword.length < MIN_PASSWORD_LENGTH) {
        next.temporaryPassword = `Use at least ${MIN_PASSWORD_LENGTH} characters.`;
      }
    }

    return next;
  }

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const found = validate();
    setErrors(found);

    if (Object.keys(found).length > 0) {
      setFormError("Please correct the highlighted fields before saving.");
      return;
    }

    onSave({
      ...(user?.id ? { id: user.id } : {}),
      name: form.name.trim(),
      email: form.email.trim(),
      role: form.role,
      ...(isEdit ? {} : { temporaryPassword: form.temporaryPassword }),
    });
  }

  return (
    <form id="user-dialog-form" onSubmit={handleSubmit} className="space-y-5" noValidate>
      {formError ? <ErrorBanner>{formError}</ErrorBanner> : null}

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <TextInput
          label="Full name"
          required
          value={form.name}
          onChange={(e) => set("name", e.target.value)}
          error={errors.name}
          placeholder="e.g. Amara Okafor"
          autoComplete="off"
        />
        <TextInput
          label="Email address"
          required
          type="email"
          value={form.email}
          onChange={(e) => set("email", e.target.value)}
          error={errors.email}
          placeholder="name@restaurant.com"
          autoComplete="off"
        />
      </div>

      <SelectInput
        label="Role"
        required
        value={form.role}
        onChange={(e) => set("role", e.target.value as Role)}
        hint="Role decides which actions this user may perform (SRS §4.1)."
      >
        {ROLES.map((r) => (
          <option key={r} value={r}>
            {ROLE_LABELS[r]}
          </option>
        ))}
      </SelectInput>

      {!isEdit ? (
        <TextInput
          label="Temporary password"
          required
          type="text"
          value={form.temporaryPassword}
          onChange={(e) => set("temporaryPassword", e.target.value)}
          error={errors.temporaryPassword}
          hint={`At least ${MIN_PASSWORD_LENGTH} characters. The user must change it at first sign-in.`}
          leadingIcon={<IconLock className="h-4 w-4" />}
          autoComplete="new-password"
        />
      ) : (
        <p className="flex items-start gap-2 rounded-lg bg-surface-muted px-3.5 py-2.5 text-xs leading-relaxed text-ink-muted">
          <IconInfo className="mt-px h-4 w-4 shrink-0" />
          Passwords are never displayed or edited here. Use the reset-password action to
          issue a new temporary password.
        </p>
      )}
    </form>
  );
}
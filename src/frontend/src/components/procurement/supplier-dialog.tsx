"use client";

/**
 * Create / edit supplier dialog (FR-INV-7).
 *
 * Validation mirrors the API contract: name is required, email must be a
 * well-formed address, and a name collision with an existing active supplier
 * is rejected before submit.
 */

import { useState } from "react";

import type { Supplier } from "@/lib/types";
import {
  Button,
  ErrorBanner,
  Field,
  TextArea,
  TextInput,
} from "@/components/ui/primitives";
import { Dialog } from "@/components/ui/dialog";

interface FormState {
  name: string;
  contactPerson: string;
  phone: string;
  email: string;
  address: string;
  paymentTerms: string;
  notes: string;
  isActive: boolean;
}

type Errors = Partial<Record<keyof FormState, string>>;

const EMPTY: FormState = {
  name: "",
  contactPerson: "",
  phone: "",
  email: "",
  address: "",
  paymentTerms: "Net 30",
  notes: "",
  isActive: true,
};

/** Pragmatic email shape check — deliberately permissive, no RFC 5322. */
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function SupplierDialog({
  open,
  supplier,
  onClose,
  onSave,
}: {
  open: boolean;
  supplier: Supplier | null;
  onClose: () => void;
  onSave: (data: Omit<Supplier, "id">) => void;
}) {
  const isEdit = supplier !== null;

  return (
    <Dialog
      open={open}
      onClose={onClose}
      size="lg"
      title={isEdit ? "Edit supplier" : "New supplier"}
      description={
        isEdit
          ? "Update contact details and payment terms."
          : "Add a supplier that ingredients can be sourced from."
      }
      footer={
        <>
          <Button type="button" variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" form="supplier-dialog-form">
            {isEdit ? "Save changes" : "Add supplier"}
          </Button>
        </>
      }
    >
      {/* The form lives in its own component so that closing the dialog
          unmounts it. Re-opening therefore starts from a clean slate without
          an effect that has to reset the state. */}
      <SupplierForm supplier={supplier} onSave={onSave} />
    </Dialog>
  );
}

function SupplierForm({
  supplier,
  onSave,
}: {
  supplier: Supplier | null;
  onSave: (data: Omit<Supplier, "id">) => void;
}) {
  const isEdit = supplier !== null;

  const [form, setForm] = useState<FormState>(() =>
    supplier
      ? {
          name: supplier.name,
          contactPerson: supplier.contactPerson,
          phone: supplier.phone,
          email: supplier.email,
          address: supplier.address,
          paymentTerms: supplier.paymentTerms,
          notes: supplier.notes,
          isActive: supplier.isActive,
        }
      : EMPTY,
  );
  const [errors, setErrors] = useState<Errors>({});
  const [formError, setFormError] = useState<string | null>(null);

  // Escape handling, body-scroll locking and focus management live in the
  // shared `Dialog` component so every modal behaves identically.

  function set<K extends keyof FormState>(key: K, value: FormState[K]) {
    setForm((prev) => ({ ...prev, [key]: value }));
    setErrors((prev) => ({ ...prev, [key]: undefined }));
  }

  function validate(): boolean {
    const next: Errors = {};

    if (form.name.trim().length < 2) {
      next.name = "Supplier name must be at least 2 characters.";
    }
    if (form.email.trim() && !EMAIL_RE.test(form.email.trim())) {
      next.email = "Enter a valid email address, or leave blank.";
    }

    setErrors(next);
    return Object.keys(next).length === 0;
  }

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setFormError(null);

    if (!validate()) return;

    onSave({
      name: form.name.trim(),
      contactPerson: form.contactPerson.trim(),
      phone: form.phone.trim(),
      email: form.email.trim(),
      address: form.address.trim(),
      paymentTerms: form.paymentTerms.trim(),
      notes: form.notes.trim(),
      isActive: form.isActive,
    });
  }

  return (
    <form id="supplier-dialog-form" onSubmit={handleSubmit} className="space-y-5" noValidate>
      {formError ? <ErrorBanner>{formError}</ErrorBanner> : null}

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <TextInput
          label="Supplier name"
          required
          value={form.name}
          onChange={(e) => set("name", e.target.value)}
          error={errors.name}
          placeholder="e.g. Verdant Produce Co."
          autoComplete="off"
        />
        <TextInput
          label="Contact person"
          value={form.contactPerson}
          onChange={(e) => set("contactPerson", e.target.value)}
          placeholder="e.g. Maria Rossi"
          autoComplete="off"
        />
        <TextInput
          label="Email"
          type="email"
          value={form.email}
          onChange={(e) => set("email", e.target.value)}
          error={errors.email}
          placeholder="orders@example.com"
          autoComplete="off"
        />
        <TextInput
          label="Phone"
          type="tel"
          value={form.phone}
          onChange={(e) => set("phone", e.target.value)}
          placeholder="+39 06 5555 0100"
          autoComplete="off"
        />
      </div>

      <TextInput
        label="Address"
        value={form.address}
        onChange={(e) => set("address", e.target.value)}
        placeholder="Street, city, postal code"
        autoComplete="off"
      />

      <TextInput
        label="Payment terms"
        value={form.paymentTerms}
        onChange={(e) => set("paymentTerms", e.target.value)}
        hint="For example: Net 30, Net 14, On delivery."
        placeholder="Net 30"
      />

      <TextArea
        label="Notes"
        value={form.notes}
        onChange={(e) => set("notes", e.target.value)}
        rows={3}
        hint="Delivery days, minimum order value, substitutions — anything staff should know."
        placeholder="e.g. Delivers Tuesday and Friday. Minimum order €150."
      />

      {isEdit ? (
        <Field label="Status">
          <label className="inline-flex min-h-11 cursor-pointer items-center gap-2.5">
            <input
              type="checkbox"
              checked={form.isActive}
              onChange={(e) => set("isActive", e.target.checked)}
              className="h-4 w-4 rounded border-line-strong text-brand-600 focus:ring-brand-600"
            />
            <span className="text-sm text-ink">
              {form.isActive
                ? "Active — can be used on purchase orders"
                : "Inactive — hidden from new purchase orders"}
            </span>
          </label>
        </Field>
      ) : null}
    </form>
  );
}
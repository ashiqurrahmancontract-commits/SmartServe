"use client";

/**
 * Create / edit storage-location dialog.
 *
 * StorageLocation has only `name` and `type` (used as a short label like
 * "dry", "cold", "frozen", "bar") plus `isActive`. We expose the type as a
 * `details / notes` field for richer descriptions in v1 demo data.
 */

import { useState } from "react";

import type { StorageLocation } from "@/lib/types";
import { Button, ErrorBanner, TextArea, TextInput } from "@/components/ui/primitives";
import { Dialog } from "@/components/ui/dialog";

interface FormState {
  name: string;
  type: string;
  details: string;
  isActive: boolean;
}

type Errors = Partial<Record<keyof FormState, string>>;

const EMPTY: FormState = {
  name: "",
  type: "",
  details: "",
  isActive: true,
};

/** Builds the initial form state for a location (or a blank one). */
function initialForm(location: StorageLocation | null): FormState {
  return location
    ? {
        name: location.name,
        type: location.type,
        details: "",
        isActive: location.isActive,
      }
    : EMPTY;
}

export function LocationDialog({
  open,
  location,
  onClose,
  onSave,
}: {
  open: boolean;
  location: StorageLocation | null;
  onClose: () => void;
  onSave: (data: { id?: string; name: string; type: string; details?: string; isActive: boolean }) => void;
}) {
  const isEdit = location !== null;

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={isEdit ? "Edit location" : "New location"}
      description={
        isEdit
          ? "Update the location's name, type or active status."
          : "Add a place to store ingredients — dry store, cold room, freezer, bar."
      }
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="primary" form="location-dialog-form">
            {isEdit ? "Save changes" : "Create location"}
          </Button>
        </>
      }
    >
      {/* The form lives in its own component so that closing the dialog
          unmounts it. Re-opening therefore starts from a clean slate without
          an effect that has to reset the state. */}
      <LocationForm location={location} onSave={onSave} />
    </Dialog>
  );
}

function LocationForm({
  location,
  onSave,
}: {
  location: StorageLocation | null;
  onSave: (data: { id?: string; name: string; type: string; details?: string; isActive: boolean }) => void;
}) {
  const [form, setForm] = useState<FormState>(() => initialForm(location));
  const [errors, setErrors] = useState<Errors>({});
  const [formError, setFormError] = useState<string | null>(null);

  // Escape handling, body-scroll locking and focus management live in the
  // shared `Dialog` component so every modal behaves identically.

  function set<K extends keyof FormState>(key: K, value: FormState[K]) {
    setForm((prev) => ({ ...prev, [key]: value }));
    setErrors((prev) => ({ ...prev, [key]: undefined }));
  }

  function validate(): Errors {
    const next: Errors = {};
    if (!form.name.trim()) {
      next.name = "Location name is required.";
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

    const type = form.type.trim() || form.name.trim();
    onSave({
      ...(location?.id ? { id: location.id } : {}),
      name: form.name.trim(),
      type,
      details: form.details.trim() || undefined,
      isActive: form.isActive,
    });
  }

  return (
    <form id="location-dialog-form" onSubmit={handleSubmit} className="space-y-5" noValidate>
      {formError ? <ErrorBanner>{formError}</ErrorBanner> : null}

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <TextInput
          label="Name"
          required
          value={form.name}
          onChange={(e) => set("name", e.target.value)}
          error={errors.name}
          placeholder="e.g. Walk-in fridge"
          autoComplete="off"
        />
        <TextInput
          label="Type"
          value={form.type}
          onChange={(e) => set("type", e.target.value)}
          placeholder="e.g. cold"
          hint="Short label such as dry, cold, frozen, bar."
          autoComplete="off"
        />
      </div>

      <TextArea
        label="Details"
        value={form.details}
        onChange={(e) => set("details", e.target.value)}
        placeholder="Optional notes — temperature, capacity, layout."
        rows={3}
      />

      <label className="flex min-h-11 cursor-pointer items-center gap-2.5 text-sm text-ink">
        <input
          type="checkbox"
          checked={form.isActive}
          onChange={(e) => set("isActive", e.target.checked)}
          className="h-5 w-5 rounded border-line-strong text-brand-700 focus:ring-brand-600"
        />
        <span>Active</span>
        <span className="text-xs text-ink-muted">
          Inactive locations stay in history but cannot receive new stock.
        </span>
      </label>
    </form>
  );
}
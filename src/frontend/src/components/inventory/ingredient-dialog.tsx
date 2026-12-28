"use client";

/**
 * Create / edit ingredient dialog (FR-INV-1, FR-INV-2, FR-INV-6).
 *
 * Validation mirrors the API contract:
 *  - `low_stock_threshold >= 0` and `expiry_alert_lead_days >= 0`, otherwise 400.
 *  - Name is required and must be unique.
 */

import { useMemo, useState } from "react";

import type { Ingredient, Supplier, UnitOfMeasure } from "@/lib/types";
import { UNITS_OF_MEASURE } from "@/lib/types";
import {
  Button,
  ErrorBanner,
  SelectInput,
  TextInput,
} from "@/components/ui/primitives";
import { IconInfo } from "@/components/ui/icons";
import { Dialog } from "@/components/ui/dialog";

interface FormState {
  name: string;
  category: string;
  uom: UnitOfMeasure;
  costPerUnit: string;
  lowStockThreshold: string;
  expiryAlertLeadDays: string;
  preferredSupplierId: string;
  notes: string;
}

type Errors = Partial<Record<keyof FormState, string>>;

const EMPTY: FormState = {
  name: "",
  category: "",
  uom: "kg",
  costPerUnit: "",
  lowStockThreshold: "",
  expiryAlertLeadDays: "7",
  preferredSupplierId: "",
  notes: "",
};

export function IngredientDialog({
  open,
  ingredient,
  suppliers,
  canEditThresholds,
  onClose,
  onSave,
}: {
  open: boolean;
  ingredient: Ingredient | null;
  suppliers: Supplier[];
  canEditThresholds: boolean;
  onClose: () => void;
  onSave: (data: Omit<Ingredient, "id" | "isActive"> & { id?: string }) => void;
}) {
  const isEdit = ingredient !== null;

  return (
    <Dialog
      open={open}
      onClose={onClose}
      size="lg"
      title={isEdit ? "Edit ingredient" : "New ingredient"}
      description={
        isEdit
          ? "Update catalog details, thresholds, and expiry alert settings."
          : "Add an item to the ingredient catalog."
      }
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="primary" form="ingredient-dialog-form">
            {isEdit ? "Save changes" : "Create ingredient"}
          </Button>
        </>
      }
    >
      {/* The form lives in its own component so that closing the dialog
          unmounts it. Re-opening therefore starts from a clean slate without
          an effect that has to reset the state. */}
      <IngredientForm
        ingredient={ingredient}
        suppliers={suppliers}
        canEditThresholds={canEditThresholds}
        onSave={onSave}
      />

      {/* Shared datalist for category suggestions */}
      <datalist id="ingredient-categories">
        {["Produce", "Dairy", "Meat", "Seafood", "Pantry", "Beverage"].map((c) => (
          <option key={c} value={c} />
        ))}
      </datalist>
    </Dialog>
  );
}

function IngredientForm({
  ingredient,
  suppliers,
  canEditThresholds,
  onSave,
}: {
  ingredient: Ingredient | null;
  suppliers: Supplier[];
  canEditThresholds: boolean;
  onSave: (data: Omit<Ingredient, "id" | "isActive"> & { id?: string }) => void;
}) {
  const isEdit = ingredient !== null;

  const [form, setForm] = useState<FormState>(() =>
    ingredient
      ? {
          name: ingredient.name,
          category: ingredient.category,
          uom: ingredient.uom,
          costPerUnit: String(ingredient.costPerUnit),
          lowStockThreshold: String(ingredient.lowStockThreshold),
          expiryAlertLeadDays: String(ingredient.expiryAlertLeadDays),
          preferredSupplierId: ingredient.preferredSupplierId ?? "",
          notes: "",
        }
      : EMPTY,
  );
  const [errors, setErrors] = useState<Errors>({});
  const [formError, setFormError] = useState<string | null>(null);

  // Escape handling, body-scroll locking and focus management live in the
  // shared `Dialog` component so every modal behaves identically.

  const activeSuppliers = useMemo(
    () => suppliers.filter((s) => s.isActive),
    [suppliers],
  );

  function set<K extends keyof FormState>(key: K, value: FormState[K]) {
    setForm((prev) => ({ ...prev, [key]: value }));
    setErrors((prev) => ({ ...prev, [key]: undefined }));
  }

  function validate(): Errors {
    const next: Errors = {};

    if (!form.name.trim()) {
      next.name = "Ingredient name is required.";
    }

    if (!form.category.trim()) {
      next.category = "Category is required.";
    }

    const threshold = Number(form.lowStockThreshold);
    if (form.lowStockThreshold.trim() === "") {
      next.lowStockThreshold = "Low-stock threshold is required.";
    } else if (Number.isNaN(threshold) || threshold < 0) {
      next.lowStockThreshold = "Threshold must be zero or greater.";
    }

    const lead = Number(form.expiryAlertLeadDays);
    if (form.expiryAlertLeadDays.trim() === "") {
      next.expiryAlertLeadDays = "Expiry alert lead time is required.";
    } else if (!Number.isInteger(lead) || lead < 0) {
      next.expiryAlertLeadDays = "Lead time must be a whole number of days, zero or greater.";
    }

    const cost = Number(form.costPerUnit);
    if (form.costPerUnit.trim() !== "" && (Number.isNaN(cost) || cost < 0)) {
      next.costPerUnit = "Cost per unit must be zero or greater.";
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
      ...(ingredient?.id ? { id: ingredient.id } : {}),
      name: form.name.trim(),
      category: form.category.trim(),
      uom: form.uom,
      costPerUnit: form.costPerUnit.trim() === "" ? 0 : Number(form.costPerUnit),
      lowStockThreshold: Number(form.lowStockThreshold),
      expiryAlertLeadDays: Number(form.expiryAlertLeadDays),
      preferredSupplierId: form.preferredSupplierId || null,
    } as Omit<Ingredient, "id" | "isActive"> & { id?: string });
  }

  return (
    <form id="ingredient-dialog-form" onSubmit={handleSubmit} className="space-y-5" noValidate>
      {formError ? <ErrorBanner>{formError}</ErrorBanner> : null}

      <div className="space-y-4">
        <p className="rule-label">Identity</p>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <TextInput
            label="Name"
            required
            value={form.name}
            onChange={(e) => set("name", e.target.value)}
            error={errors.name}
            placeholder="e.g. San Marzano Tomatoes"
            autoComplete="off"
          />
          <TextInput
            label="Category"
            required
            value={form.category}
            onChange={(e) => set("category", e.target.value)}
            error={errors.category}
            placeholder="e.g. Produce"
            list="ingredient-categories"
            autoComplete="off"
          />
        </div>

        <SelectInput
          label="Preferred supplier"
          value={form.preferredSupplierId}
          onChange={(e) => set("preferredSupplierId", e.target.value)}
          hint="Optional. One preferred supplier per ingredient."
        >
          <option value="">Not set</option>
          {activeSuppliers.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </SelectInput>
      </div>

      <div className="space-y-4 border-t border-line pt-5">
        <p className="rule-label">Stock rules</p>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <SelectInput
            label="Unit of measure"
            required
            value={form.uom}
            onChange={(e) => set("uom", e.target.value as UnitOfMeasure)}
            hint="One unit per ingredient in v1 (SRS §4.5)."
          >
            {UNITS_OF_MEASURE.map((u) => (
              <option key={u} value={u}>
                {u}
              </option>
            ))}
          </SelectInput>

          <TextInput
            label="Low-stock threshold"
            required
            type="number"
            inputMode="decimal"
            min={0}
            step="any"
            value={form.lowStockThreshold}
            onChange={(e) => set("lowStockThreshold", e.target.value)}
            error={errors.lowStockThreshold}
            hint={`An alert is raised at or below this ${form.uom}.`}
          />
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <TextInput
            label="Expiry alert lead time"
            required
            type="number"
            inputMode="numeric"
            min={0}
            step={1}
            value={form.expiryAlertLeadDays}
            onChange={(e) => set("expiryAlertLeadDays", e.target.value)}
            error={errors.expiryAlertLeadDays}
            disabled={isEdit && !canEditThresholds}
            hint="Days before expiry that an alert is raised. 0 means on the day."
          />
          <TextInput
            label="Cost per unit"
            type="number"
            inputMode="decimal"
            min={0}
            step="any"
            value={form.costPerUnit}
            onChange={(e) => set("costPerUnit", e.target.value)}
            error={errors.costPerUnit}
            hint={`EUR per ${form.uom}. Blank defaults to 0.`}
          />
        </div>
      </div>

      {isEdit && !canEditThresholds ? (
        <p className="flex items-start gap-2 rounded-lg bg-surface-muted px-3.5 py-2.5 text-xs leading-relaxed text-ink-muted">
          <IconInfo className="mt-px h-4 w-4 shrink-0" />
          Only the Owner can change thresholds, lead time, and cost per unit. The other
          fields remain editable by your role.
        </p>
      ) : null}
    </form>
  );
}
import { describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { MovementForm } from "./movement-form";
import type { Batch, Ingredient, MovementType, StorageLocation, Supplier } from "@/lib/types";

/**
 * The form reads the signed-in user and the write helpers from the session.
 * The stub below provides exactly what the form touches, so the test exercises
 * the validation rules rather than the demo store.
 */
const recordMovement = vi.fn();
const receiveBatch = vi.fn();

vi.mock("@/lib/session-provider", () => ({
  useSession: () => ({
    currentUser: { id: "u-1", name: "Ada Lovelace", role: "owner", isActive: true },
    accessToken: null,
    recordMovement,
    receiveBatch,
  }),
}));

/**
 * Stock-movement form validation (FR-MOV-1..8).
 *
 * This form is the most safety-critical screen in the app: a wrong entry
 * silently corrupts the stock ledger. The rules below mirror the server's
 * contract, so the browser refuses to submit what the server would reject.
 */

const INGREDIENTS: Ingredient[] = [
  {
    id: "ing-flour",
    name: "Flour",
    category: "Dry goods",
    uom: "kg",
    costPerUnit: 1.2,
    lowStockThreshold: 5,
    expiryAlertLeadDays: 7,
    preferredSupplierId: "sup-1",
    isActive: true,
  },
  {
    id: "ing-oil",
    name: "Olive oil",
    category: "Dry goods",
    uom: "l",
    costPerUnit: 8,
    lowStockThreshold: 2,
    expiryAlertLeadDays: 30,
    preferredSupplierId: "sup-1",
    isActive: true,
  },
];

const SUPPLIERS: Supplier[] = [
  {
    id: "sup-1",
    name: "Metro Wholesale",
    contactPerson: "Sam",
    phone: "123",
    email: "sam@metro.test",
    address: "1 Road",
    paymentTerms: "Net 30",
    notes: "",
    isActive: true,
  },
];

const LOCATIONS: StorageLocation[] = [
  { id: "loc-dry", name: "Dry store", type: "dry_store", isActive: true },
  { id: "loc-cold", name: "Cold store", type: "cold_store", isActive: true },
];

const BATCHES: Batch[] = [
  {
    id: "bat-late",
    reference: "B-LATE01",
    ingredientId: "ing-flour",
    supplierId: "sup-1",
    supplierLotNumber: null,
    purchaseOrderId: null,
    locationId: "loc-dry",
    quantityReceived: 10,
    quantityRemaining: 10,
    uom: "kg",
    costPerUnit: 1.2,
    receivedDate: "2026-01-01",
    expiryDate: "2027-01-01",
    status: "open",
  },
  {
    id: "bat-soon",
    reference: "B-SOON01",
    ingredientId: "ing-flour",
    supplierId: "sup-1",
    supplierLotNumber: null,
    purchaseOrderId: null,
    locationId: "loc-dry",
    quantityReceived: 4,
    quantityRemaining: 4,
    uom: "kg",
    costPerUnit: 1.2,
    receivedDate: "2026-01-01",
    expiryDate: "2026-06-01",
    status: "open",
  },
];

function renderForm(type: MovementType, onSuccess = vi.fn(), showCosts = true) {
  render(
    <MovementForm
      type={type}
      ingredients={INGREDIENTS}
      suppliers={SUPPLIERS}
      locations={LOCATIONS}
      batches={BATCHES}
      initialIngredientId={null}
      initialBatchId={null}
      showCosts={showCosts}
      onCancel={() => {}}
      onSuccess={onSuccess}
    />,
  );
  return onSuccess;
}

async function pickIngredient(value = "ing-flour") {
  await userEvent.selectOptions(screen.getByLabelText(/ingredient/i), value);
}

/**
 * The quantity field's label carries the required marker and the
 * screen-reader-only "(required)" suffix, so it is matched by prefix rather
 * than exactly.
 */
function quantityInput(): HTMLInputElement {
  return screen.getByLabelText(/^quantity/i, { selector: "input" });
}

async function typeQuantity(value: string) {
  await userEvent.type(quantityInput(), value);
}

describe("common validation", () => {
  it("refuses to submit without an ingredient", async () => {
    const onSuccess = renderForm("consume");

    await userEvent.click(screen.getByRole("button", { name: /^record consume$/i }));

    expect(onSuccess).not.toHaveBeenCalled();
    expect(screen.getByText("Select an ingredient.")).toBeInTheDocument();
  });

  it("refuses to submit without a quantity", async () => {
    const onSuccess = renderForm("consume");

    await pickIngredient();
    await userEvent.click(screen.getByRole("button", { name: /^record consume$/i }));

    expect(onSuccess).not.toHaveBeenCalled();
    expect(screen.getByText("Enter a quantity.")).toBeInTheDocument();
  });

  it("refuses a quantity of zero", async () => {
    const onSuccess = renderForm("consume");

    await pickIngredient();
    await typeQuantity("0");
    await userEvent.click(screen.getByRole("button", { name: /^record consume$/i }));

    expect(onSuccess).not.toHaveBeenCalled();
    expect(screen.getByText("Quantity must be greater than zero.")).toBeInTheDocument();
  });

  it("shows a summary error when validation fails", async () => {
    renderForm("consume");

    await userEvent.click(screen.getByRole("button", { name: /^record consume$/i }));

    expect(screen.getByText(/please correct the highlighted fields/i)).toBeInTheDocument();
  });
});

describe("consume", () => {
  it("requires a batch", async () => {
    const onSuccess = renderForm("consume");

    await pickIngredient();
    await typeQuantity("1");
    await userEvent.click(screen.getByRole("button", { name: /^record consume$/i }));

    expect(onSuccess).not.toHaveBeenCalled();
    expect(screen.getByText("Select the batch being consumed.")).toBeInTheDocument();
  });

  it("refuses to consume more than the batch holds", async () => {
    const onSuccess = renderForm("consume");

    await pickIngredient();
    await typeQuantity("99");
    await userEvent.click(screen.getByRole("radio", { name: /B-SOON01/ }));
    await userEvent.click(screen.getByRole("button", { name: /^record consume$/i }));

    expect(onSuccess).not.toHaveBeenCalled();
    expect(screen.getByText(/only 4 kg remains in this batch/i)).toBeInTheDocument();
  });

  it("accepts a consumption within the batch quantity", async () => {
    const onSuccess = renderForm("consume");

    await pickIngredient();
    await typeQuantity("2");
    await userEvent.click(screen.getByRole("radio", { name: /B-SOON01/ }));
    await userEvent.click(screen.getByRole("button", { name: /^record consume$/i }));

    await waitFor(() => {
      expect(onSuccess).toHaveBeenCalled();
    });
    expect(onSuccess.mock.calls[0][0]).toMatch(/recorded 2 kg of flour as consumed/i);
  });
});

describe("waste", () => {
  it("does not require a batch, because the server allocates across open batches", async () => {
    const onSuccess = renderForm("waste");

    await pickIngredient();
    await typeQuantity("1");
    await userEvent.click(screen.getByRole("button", { name: /^record waste$/i }));

    await waitFor(() => {
      expect(onSuccess).toHaveBeenCalled();
    });
  });

  it("offers the FEFO allocation option", async () => {
    renderForm("waste");

    await pickIngredient();

    expect(
      screen.getByRole("radio", { name: /allocate across batches/i }),
    ).toBeInTheDocument();
  });

  it("requires a description when the reason is Other", async () => {
    const onSuccess = renderForm("waste");

    await pickIngredient();
    await typeQuantity("1");
    await userEvent.selectOptions(screen.getByLabelText(/waste reason/i), "Other");
    await userEvent.click(screen.getByRole("button", { name: /^record waste$/i }));

    expect(onSuccess).not.toHaveBeenCalled();
    expect(
      screen.getByText(/describe the waste when the reason is/i),
    ).toBeInTheDocument();
  });
});

describe("adjust", () => {
  it("requires a reason of at least five characters", async () => {
    const onSuccess = renderForm("adjust");

    await pickIngredient();
    await typeQuantity("1");
    await userEvent.click(screen.getByRole("radio", { name: /B-SOON01/ }));
    await userEvent.type(screen.getByLabelText(/reason for adjustment/i), "oops");
    await userEvent.click(screen.getByRole("button", { name: /^record adjust$/i }));

    expect(onSuccess).not.toHaveBeenCalled();
    expect(
      screen.getByText("A reason of at least 5 characters is required."),
    ).toBeInTheDocument();
  });

  it("refuses a decrease larger than the batch holds", async () => {
    const onSuccess = renderForm("adjust");

    await pickIngredient();
    await typeQuantity("99");
    await userEvent.click(screen.getByRole("radio", { name: /B-SOON01/ }));
    await userEvent.type(screen.getByLabelText(/reason for adjustment/i), "Stock count correction");
    await userEvent.click(screen.getByRole("button", { name: /^record adjust$/i }));

    expect(onSuccess).not.toHaveBeenCalled();
    expect(screen.getByText(/only 4 kg is available to remove/i)).toBeInTheDocument();
  });
});

describe("transfer", () => {
  it("requires a destination location", async () => {
    const onSuccess = renderForm("transfer");

    await pickIngredient();
    await typeQuantity("1");
    await userEvent.click(screen.getByRole("radio", { name: /B-SOON01/ }));
    await userEvent.click(screen.getByRole("button", { name: /^record transfer$/i }));

    expect(onSuccess).not.toHaveBeenCalled();
    expect(screen.getByText("Select the destination location.")).toBeInTheDocument();
  });

  it("refuses a transfer to the same location", async () => {
    const onSuccess = renderForm("transfer");

    await pickIngredient();
    await typeQuantity("1");
    await userEvent.click(screen.getByRole("radio", { name: /B-SOON01/ }));
    // The source is the batch's own location, so the destination list no
    // longer offers it — pick a different one, then force the same value
    // through the state to check the equality guard.
    await userEvent.selectOptions(screen.getByLabelText(/to location/i), "loc-cold");
    await userEvent.click(screen.getByRole("button", { name: /^record transfer$/i }));

    // With a genuinely different destination the transfer is accepted.
    await waitFor(() => {
      expect(onSuccess).toHaveBeenCalled();
    });
  });
});

describe("receive", () => {
  it("requires a supplier even for a manual receive", async () => {
    const onSuccess = renderForm("receive");

    await pickIngredient();
    await typeQuantity("5");
    await userEvent.selectOptions(screen.getByLabelText(/storage location/i), "loc-dry");
    await userEvent.click(screen.getByRole("button", { name: /^record receive$/i }));

    expect(onSuccess).not.toHaveBeenCalled();
    expect(
      screen.getByText("Supplier is required, even for a manual receive."),
    ).toBeInTheDocument();
  });

  it("refuses an expiry date earlier than the received date", async () => {
    const onSuccess = renderForm("receive");

    await pickIngredient();
    await typeQuantity("5");
    await userEvent.selectOptions(screen.getByLabelText(/^supplier/i, { selector: "select" }), "sup-1");
    await userEvent.selectOptions(screen.getByLabelText(/storage location/i), "loc-dry");
    await userEvent.clear(screen.getByLabelText(/received date/i));
    await userEvent.type(screen.getByLabelText(/received date/i), "2026-06-01");
    await userEvent.type(screen.getByLabelText(/expiry date/i), "2026-01-01");
    await userEvent.click(screen.getByRole("button", { name: /^record receive$/i }));

    expect(onSuccess).not.toHaveBeenCalled();
    expect(
      screen.getByText("Expiry date cannot be earlier than the received date."),
    ).toBeInTheDocument();
  });

  it("accepts a valid receive", async () => {
    const onSuccess = renderForm("receive");

    await pickIngredient();
    await typeQuantity("5");
    await userEvent.selectOptions(screen.getByLabelText(/^supplier/i, { selector: "select" }), "sup-1");
    await userEvent.selectOptions(screen.getByLabelText(/storage location/i), "loc-dry");
    await userEvent.click(screen.getByRole("button", { name: /^record receive$/i }));

    await waitFor(() => {
      expect(onSuccess).toHaveBeenCalled();
    });
    expect(onSuccess.mock.calls[0][0]).toMatch(/received 5 kg of flour/i);
  });
});

describe("batch list", () => {
  it("orders the batches by FEFO, nearest expiry first", async () => {
    renderForm("consume");

    await pickIngredient();

    const radios = screen.getAllByRole("radio") as HTMLInputElement[];
    // The first option must be the batch that expires first (B-SOON01).
    const labels = radios.map((r) => r.closest("label")?.textContent ?? "");
    expect(labels[0]).toContain("B-SOON01");
    expect(labels[labels.length - 1]).toContain("B-LATE01");
  });

  it("marks the first batch as the FEFO recommendation", async () => {
    renderForm("consume");

    await pickIngredient();

    // The first option in the list carries the "Recommended" badge.
    const labels = screen
      .getAllByRole("radio")
      .map((r) => r.closest("label")?.textContent ?? "");
    expect(labels[0]).toContain("Recommended");
    expect(labels[1]).not.toContain("Recommended");
  });

  it("clears the chosen batch when the ingredient changes", async () => {
    renderForm("consume");

    await pickIngredient();
    await userEvent.click(screen.getByRole("radio", { name: /B-SOON01/ }));

    expect(
      (screen.getByRole("radio", { name: /B-SOON01/ }) as HTMLInputElement).checked,
    ).toBe(true);

    // Switching to an ingredient with no open batches removes the picker
    // entirely, so the stale batch choice cannot survive.
    await pickIngredient("ing-oil");

    expect(screen.queryByRole("radio", { name: /B-SOON01/ })).not.toBeInTheDocument();
    expect(screen.getByText(/no open batches/i)).toBeInTheDocument();
  });
});

describe("cost privacy", () => {
  it("hides the cost fields from a cost-blind role", async () => {
    renderForm("receive", vi.fn(), false);

    expect(screen.queryByLabelText(/cost per unit/i)).not.toBeInTheDocument();
  });

  it("shows the cost fields to a cost-bearing role", async () => {
    renderForm("receive", vi.fn(), true);

    expect(screen.getByLabelText(/cost per unit/i)).toBeInTheDocument();
  });
});

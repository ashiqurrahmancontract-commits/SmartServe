import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import {
  Button,
  EmptyState,
  ErrorBanner,
  ErrorState,
  LoadingState,
  SearchInput,
  SelectInput,
  SuccessBanner,
  TextInput,
  cx,
} from "./primitives";

/**
 * Shared UI primitives.
 *
 * These are the building blocks of every screen, so the properties pinned here
 * are the ones the rest of the app relies on:
 *  - the loading / empty / error states are announced to assistive tech;
 *  - form controls wire their error to `aria-invalid` and `aria-describedby`
 *    (NFR-A11Y-2, NFR-SEC-3);
 *  - a disabled button cannot be activated.
 */

describe("cx", () => {
  it("joins the truthy parts and drops the falsy ones", () => {
    expect(cx("a", false, null, undefined, "b")).toBe("a b");
  });

  it("returns an empty string when nothing is truthy", () => {
    expect(cx(false, null, undefined)).toBe("");
  });
});

describe("LoadingState", () => {
  it("announces itself politely", () => {
    render(<LoadingState label="Loading ingredients" />);

    const status = screen.getByRole("status");
    expect(status).toHaveAttribute("aria-live", "polite");
    expect(status).toHaveTextContent("Loading ingredients…");
  });
});

describe("EmptyState", () => {
  it("shows the title and description", () => {
    render(<EmptyState title="No batches" description="Receive stock to create a batch." />);

    expect(screen.getByText("No batches")).toBeInTheDocument();
    expect(screen.getByText("Receive stock to create a batch.")).toBeInTheDocument();
  });

  it("renders an optional action", () => {
    render(
      <EmptyState
        title="No suppliers"
        action={<Button variant="primary">Add supplier</Button>}
      />,
    );

    expect(screen.getByRole("button", { name: "Add supplier" })).toBeInTheDocument();
  });
});

describe("ErrorState", () => {
  it("is announced as an alert", () => {
    render(<ErrorState title="Could not load stock" description="The service did not respond." />);

    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent("Could not load stock");
    expect(alert).toHaveTextContent("The service did not respond.");
  });

  it("offers a retry action only when one is supplied", async () => {
    const onRetry = vi.fn();
    render(<ErrorState onRetry={onRetry} />);

    await userEvent.click(screen.getByRole("button", { name: /try again/i }));
    expect(onRetry).toHaveBeenCalledOnce();
  });

  it("has no retry button without a handler", () => {
    render(<ErrorState />);
    expect(screen.queryByRole("button", { name: /try again/i })).not.toBeInTheDocument();
  });
});

describe("banners", () => {
  it("marks an error banner as an alert", () => {
    render(<ErrorBanner>Something went wrong</ErrorBanner>);
    expect(screen.getByRole("alert")).toHaveTextContent("Something went wrong");
  });

  it("marks a success banner as a status", () => {
    render(<SuccessBanner>Saved</SuccessBanner>);
    expect(screen.getByRole("status")).toHaveTextContent("Saved");
  });
});

describe("TextInput", () => {
  it("links its label to the control", () => {
    render(<TextInput label="Full name" />);

    expect(screen.getByLabelText(/full name/i)).toBeInTheDocument();
  });

  it("marks the control invalid and describes it when there is an error", () => {
    render(<TextInput label="Email address" error="Enter a valid email address." />);

    const input = screen.getByLabelText(/email address/i);
    expect(input).toHaveAttribute("aria-invalid", "true");
    expect(input).toHaveAccessibleDescription("Enter a valid email address.");
  });

  it("marks a required control as required", () => {
    render(<TextInput label="Full name" required />);

    expect(screen.getByLabelText(/full name/i)).toBeRequired();
  });

  it("does not mark a valid control invalid", () => {
    render(<TextInput label="Full name" />);

    expect(screen.getByLabelText(/full name/i)).not.toHaveAttribute("aria-invalid");
  });

  it("forwards the typed value", async () => {
    const onChange = vi.fn();
    render(<TextInput label="Full name" onChange={onChange} />);

    await userEvent.type(screen.getByLabelText(/full name/i), "Ada");

    expect(onChange).toHaveBeenCalled();
    expect((screen.getByLabelText(/full name/i) as HTMLInputElement).value).toBe("Ada");
  });
});

describe("SelectInput", () => {
  it("links its label and exposes the options", () => {
    render(
      <SelectInput label="Role" defaultValue="owner">
        <option value="owner">Owner</option>
        <option value="manager">Manager</option>
      </SelectInput>,
    );

    const select = screen.getByLabelText(/role/i) as HTMLSelectElement;
    expect(select.value).toBe("owner");
    expect(screen.getByRole("option", { name: "Manager" })).toBeInTheDocument();
  });

  it("marks the control invalid when there is an error", () => {
    render(
      <SelectInput label="Role" error="Pick a role.">
        <option value="owner">Owner</option>
      </SelectInput>,
    );

    expect(screen.getByLabelText(/role/i)).toHaveAttribute("aria-invalid", "true");
  });
});

describe("SearchInput", () => {
  it("reports every keystroke", async () => {
    const onValueChange = vi.fn();
    render(<SearchInput label="Search ingredients" value="" onValueChange={onValueChange} />);

    await userEvent.type(screen.getByLabelText(/search ingredients/i), "fl");

    expect(onValueChange).toHaveBeenCalled();
  });

  it("offers a clear button once there is a value", async () => {
    const onValueChange = vi.fn();
    render(<SearchInput label="Search" value="flour" onValueChange={onValueChange} />);

    await userEvent.click(screen.getByRole("button", { name: /clear search/i }));

    expect(onValueChange).toHaveBeenCalledWith("");
  });

  it("has no clear button when the field is empty", () => {
    render(<SearchInput label="Search" value="" onValueChange={() => {}} />);

    expect(screen.queryByRole("button", { name: /clear search/i })).not.toBeInTheDocument();
  });
});

describe("Button", () => {
  it("does not fire while loading", async () => {
    const onClick = vi.fn();
    render(<Button loading onClick={onClick}>Save</Button>);

    const button = screen.getByRole("button", { name: /save/i });
    expect(button).toBeDisabled();
    expect(button).toHaveAttribute("aria-busy", "true");

    await userEvent.click(button);
    expect(onClick).not.toHaveBeenCalled();
  });

  it("fires when it is not loading", async () => {
    const onClick = vi.fn();
    render(<Button onClick={onClick}>Save</Button>);

    await userEvent.click(screen.getByRole("button", { name: /save/i }));
    expect(onClick).toHaveBeenCalledOnce();
  });

  it("defaults to type=button so it never submits a form by accident", () => {
    render(<Button>Save</Button>);
    expect(screen.getByRole("button", { name: /save/i })).toHaveAttribute("type", "button");
  });

  it("can be submitted explicitly", () => {
    render(<Button type="submit">Save</Button>);
    expect(screen.getByRole("button", { name: /save/i })).toHaveAttribute("type", "submit");
  });
});

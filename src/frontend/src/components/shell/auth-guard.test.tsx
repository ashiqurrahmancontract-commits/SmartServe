import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";

import { AuthGuard } from "./auth-guard";
import type { Role } from "@/lib/types";

/**
 * Route guard behaviour (FE-2).
 *
 * Two rules are security-relevant and are pinned here:
 *   1. an unauthenticated visitor is redirected to the login form;
 *   2. an authenticated user whose role lacks the page's permission sees an
 *      access-denied screen rather than the page content.
 *
 * The guard is a UX affordance only — the API remains the real boundary — but
 * it must not be more permissive than the server, and it must not leak the
 * protected content into the DOM before denying it.
 */

const replace = vi.fn();
const push = vi.fn();
let currentPathname = "/dashboard";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace, push }),
  usePathname: () => currentPathname,
}));

type SessionStub = {
  isAuthenticated: boolean;
  role: Role | null;
  currentUser: { name: string } | null;
  accessToken: string | null;
  signOut: () => void;
};

let session: SessionStub;

vi.mock("@/lib/session-provider", () => ({
  useSession: () => session,
}));

// `isLiveMode` is a build-time constant; the live-mode branch is exercised
// separately below by toggling the mocked module.
let liveMode = false;
vi.mock("@/lib/api-client", () => ({
  get isLiveMode() {
    return liveMode;
  },
}));

beforeEach(() => {
  replace.mockClear();
  push.mockClear();
  liveMode = false;
  currentPathname = "/dashboard";
  session = {
    isAuthenticated: true,
    role: "owner",
    currentUser: { name: "Ada Lovelace" },
    accessToken: "token",
    signOut: vi.fn(),
  };
});

afterEach(() => {
  vi.clearAllMocks();
});

function renderGuard(permission?: Parameters<typeof AuthGuard>[0]["permission"]) {
  return render(
    <AuthGuard permission={permission}>
      <p>Protected content</p>
    </AuthGuard>,
  );
}

describe("unauthenticated access", () => {
  it("redirects to the login form with a return path", async () => {
    session.isAuthenticated = false;
    session.role = null;
    session.currentUser = null;

    renderGuard();

    await waitFor(() => {
      expect(replace).toHaveBeenCalledWith("/login?next=%2Fdashboard");
    });
  });

  it("does not render the protected content", () => {
    session.isAuthenticated = false;
    session.role = null;
    session.currentUser = null;

    renderGuard();

    expect(screen.queryByText("Protected content")).not.toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent(/checking your session/i);
  });

  it("encodes the current pathname so a deep link survives the round trip", async () => {
    currentPathname = "/purchase-orders/po-42";
    session.isAuthenticated = false;
    session.role = null;
    session.currentUser = null;

    renderGuard();

    await waitFor(() => {
      expect(replace).toHaveBeenCalledWith(
        "/login?next=%2Fpurchase-orders%2Fpo-42",
      );
    });
  });
});

describe("permission enforcement", () => {
  it("renders the content when the role holds the permission", () => {
    session.role = "owner";

    renderGuard("invite_user");

    expect(screen.getByText("Protected content")).toBeInTheDocument();
    expect(screen.queryByText(/don't have access/i)).not.toBeInTheDocument();
  });

  it("denies the page when the role lacks the permission", () => {
    session.role = "manager";

    renderGuard("invite_user");

    expect(screen.getByText(/don't have access to this page/i)).toBeInTheDocument();
    expect(screen.queryByText("Protected content")).not.toBeInTheDocument();
  });

  it("names the signed-in account in the denial message", () => {
    session.role = "kitchen_staff";
    session.currentUser = { name: "Grace Hopper" };

    renderGuard("invite_user");

    expect(screen.getByText(/Grace Hopper/)).toBeInTheDocument();
  });

  it("offers a way back to the dashboard", () => {
    session.role = "kitchen_staff";

    renderGuard("invite_user");

    expect(screen.getByRole("button", { name: /back to dashboard/i })).toBeInTheDocument();
  });

  it("renders the content when no permission is required", () => {
    session.role = "kitchen_staff";

    renderGuard();

    expect(screen.getByText("Protected content")).toBeInTheDocument();
  });

  it("keeps cost-bearing screens away from the cost-blind roles", () => {
    // SRS §4.1 rows 27–28 / FE-6.
    session.role = "kitchen_staff";
    renderGuard("view_waste_costs");
    expect(screen.getByText(/don't have access/i)).toBeInTheDocument();
  });
});

describe("live-mode session", () => {
  it("signs the user out when the in-memory token is missing", async () => {
    liveMode = true;
    session.accessToken = null;

    renderGuard();

    await waitFor(() => {
      expect(session.signOut).toHaveBeenCalled();
    });
    expect(replace).toHaveBeenCalledWith("/login?next=%2Fdashboard");
  });

  it("does not render protected content without a token", () => {
    liveMode = true;
    session.accessToken = null;

    renderGuard();

    expect(screen.queryByText("Protected content")).not.toBeInTheDocument();
  });
});

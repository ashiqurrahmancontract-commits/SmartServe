"use client";

/**
 * Login screen (FE-2, FE-3, FR-AUTH-1).
 *
 * Two modes, chosen by NEXT_PUBLIC_DATA_SOURCE:
 *
 *  - `live`  — posts real credentials to AuthService `/api/auth/login` and
 *              stores the returned JWT (FE-3). Wrong password and deactivated
 *              accounts are reported without revealing which accounts exist.
 *  - `demo`  — the account picker below. No credentials are checked and no
 *              password is transmitted; any active seeded account may be
 *              selected to explore the role-gated interface.
 *
 * The banner states which mode is active, so demo access is never mistaken for
 * a real authenticated session.
 *
 * DESIGN
 * ------
 * A split-screen composition: a deep brand panel carrying the product
 * story on the left, and the sign-in form on the right. The brand panel is a
 * single flat field of the existing SmartServe teal with one soft light
 * source and a barely-there grid — it reads as a considered surface rather
 * than a decorative gradient.
 *
 * The form column deliberately carries very few elements: the lockup, the
 * heading, the fields, the button. Everything else that would normally
 * clutter an auth screen is either removed or moved into the brand panel,
 * where it supports the narrative instead of competing with the task.
 *
 * Nothing about the authentication contract changed: the same `authApi.login`
 * call, the same error semantics, and the same demo picker.
 */

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";

import { useSession } from "@/lib/session-provider";
import { ApiError, authApi, isLiveMode } from "@/lib/api-client";
import { ROLE_DESCRIPTIONS, ROLE_LABELS, canViewCosts, type User } from "@/lib/types";
import { roleMonogram } from "@/lib/format";
import {
  Button,
  DemoDataNotice,
  ErrorBanner,
  TextInput,
  cx,
} from "@/components/ui/primitives";
import {
  IconArrowRight,
  IconCheck,
  IconEye,
  IconEyeOff,
  IconLock,
  IconLogo,
  IconMail,
  IconShield,
} from "@/components/ui/icons";

export default function LoginPage() {
  const { users, settings, isAuthenticated, signIn, signInLive } = useSession();
  const router = useRouter();

  const [selectedId, setSelectedId] = useState<string>("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  // FE-2: unauthenticated users never stay on a protected route.
  useEffect(() => {
    if (isAuthenticated) router.replace("/dashboard");
  }, [isAuthenticated, router]);

  const activeUsers = users.filter((u) => u.isActive);
  const selected = activeUsers.find((u) => u.id === selectedId) ?? null;

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);

    if (isLiveMode) {
      if (!email.trim() || !password) {
        setError("Enter your email address and password.");
        return;
      }

      setSubmitting(true);
      try {
        const result = await authApi.login(email.trim(), password);
        signInLive(result);
        router.push("/dashboard");
      } catch (caught) {
        if (caught instanceof ApiError) {
          // FR-AUTH-5: deactivated accounts get an actionable message; every
          // other failure stays generic so account existence isn't disclosed.
          setError(
            caught.code === "account_deactivated"
              ? "This account has been deactivated. Contact an owner."
              : caught.isForbidden
                ? "Your role is not permitted to sign in."
                : caught.message,
          );
        } else {
          setError("Sign-in failed. Please try again.");
        }
        setSubmitting(false);
      }
      return;
    }

    // ---- Demo path -------------------------------------------------
    if (!selectedId) {
      setError("Choose a staff account to continue.");
      return;
    }
    const user = activeUsers.find((u) => u.id === selectedId);
    if (!user) {
      setError("That account is not available. Pick another one.");
      return;
    }

    setSubmitting(true);
    // Simulates the round-trip to /auth/login so the button's pending state is real.
    window.setTimeout(() => {
      signIn(user.id);
      router.push("/dashboard");
    }, 350);
  }

  return (
    <div className="grid min-h-dvh lg:grid-cols-[minmax(0,1.05fr)_minmax(30rem,0.95fr)] xl:grid-cols-[minmax(0,1.15fr)_minmax(32rem,0.85fr)]">
      {/* ---------------------------------------------- Brand / context */}
      <section className="brand-panel brand-grid hidden flex-col justify-between overflow-hidden px-10 py-12 text-brand-100 lg:flex xl:px-16 xl:py-14">
        {/* Brand lockup */}
        <div className="relative flex items-center gap-3">
          <IconLogo className="h-10 w-10 text-brand-100" />
          <div className="leading-tight">
            <p className="text-[15px] font-semibold tracking-tight text-brand-50">SmartServe</p>
            <p className="text-[13px] text-brand-200/90">{settings.restaurantName}</p>
          </div>
        </div>

        {/* The headline and the four things the product does */}
        <div className="relative my-12 max-w-xl">
          <p className="text-[11px] font-semibold tracking-[0.14em] text-brand-300 uppercase">
            Operations workspace
          </p>
          <h1 className="mt-4 text-[2.125rem] leading-[1.15] font-semibold tracking-tight text-brand-50 text-balance xl:text-[2.5rem]">
            Every batch, expiry, and order in one place.
          </h1>
          <p className="mt-5 max-w-lg text-[15px] leading-relaxed text-brand-100/75 text-pretty">
            SmartServe replaces the paper and spreadsheet tracking of ingredients, batches, waste,
            and supplier orders with a single source of truth — so the owner, manager, kitchen
            staff, and storekeeper all work from the same numbers.
          </p>

          <dl className="mt-10 grid grid-cols-2 gap-x-10 gap-y-7">
            <Feature title="Batch & expiry tracking">
              FEFO-ordered batches with per-ingredient expiry lead times.
            </Feature>
            <Feature title="Food waste logging">
              Reason-coded waste events with calculated cost impact.
            </Feature>
            <Feature title="Purchase orders">
              Draft → approved → submitted → received, with approval records.
            </Feature>
            <Feature title="Role-based access">
              Four staff roles, least-privilege by default.
            </Feature>
          </dl>
        </div>

        {/* Footer note */}
        <div className="relative flex items-center gap-2 text-[11px] text-brand-200/70">
          <IconShield className="h-3.5 w-3.5 shrink-0" />
          <span>Staff-only system · Single restaurant · EUR / English</span>
        </div>
      </section>

      {/* --------------------------------------------------- Sign-in form */}
      <section className="flex flex-col justify-center bg-canvas px-5 py-10 sm:px-10 lg:px-12 xl:px-16">
        <div className="mx-auto w-full max-w-[26rem]">
          {/* Compact brand lockup for small screens */}
          <div className="mb-10 flex items-center gap-3 lg:hidden">
            <span className="text-brand-700">
              <IconLogo className="h-10 w-10" />
            </span>
            <div className="leading-tight">
              <p className="text-[15px] font-semibold tracking-tight text-ink">SmartServe</p>
              <p className="text-[13px] text-ink-muted">{settings.restaurantName}</p>
            </div>
          </div>

          {/* Heading block */}
          <div className="enter-panel">
            <p className="text-[11px] font-semibold tracking-[0.14em] text-brand-700 uppercase">
              {isLiveMode ? "Staff sign in" : "Demo workspace"}
            </p>
            <h2 className="mt-3 text-[1.75rem] leading-tight font-semibold tracking-tight text-balance text-ink">
              {isLiveMode ? "Welcome back" : "Choose an account"}
            </h2>
            <p className="mt-2 text-sm leading-relaxed text-ink-muted text-pretty">
              {isLiveMode
                ? "Sign in with your work account to open the workspace."
                : "Select a staff account to explore the role-gated interface."}
            </p>
          </div>

          <form onSubmit={handleSubmit} className="mt-8 space-y-5" noValidate>
            {error ? (
              <div className="enter-rise">
                <ErrorBanner>{error}</ErrorBanner>
              </div>
            ) : null}

            {isLiveMode ? (
              /* ---------------- Live: real credentials (FE-3) ---------------- */
              <div className="space-y-4">
                <TextInput
                  label="Email address"
                  type="email"
                  required
                  autoComplete="username"
                  autoFocus
                  controlSize="lg"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="name@restaurant.com"
                  leadingIcon={<IconMail className="h-4 w-4" />}
                />

                <TextInput
                  label="Password"
                  type={showPassword ? "text" : "password"}
                  required
                  autoComplete="current-password"
                  controlSize="lg"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Enter your password"
                  leadingIcon={<IconLock className="h-4 w-4" />}
                  trailingSlot={
                    <button
                      type="button"
                      onClick={() => setShowPassword((v) => !v)}
                      aria-label={showPassword ? "Hide password" : "Show password"}
                      aria-pressed={showPassword}
                      title={showPassword ? "Hide password" : "Show password"}
                      className="flex h-9 w-9 items-center justify-center rounded-lg text-ink-muted transition-colors hover:bg-surface-sunken hover:text-ink"
                    >
                      {showPassword ? (
                        <IconEyeOff className="h-4.5 w-4.5" />
                      ) : (
                        <IconEye className="h-4.5 w-4.5" />
                      )}
                    </button>
                  }
                />
              </div>
            ) : (
              /* ---------------- Demo: seeded account picker ---------------- */
              <fieldset>
                <legend className="mb-2.5 text-sm font-medium text-ink">
                  Staff account
                  <span className="ml-1 text-danger-600" aria-hidden="true">
                    *
                  </span>
                </legend>

                <div className="space-y-2" role="radiogroup" aria-label="Staff account">
                  {activeUsers.map((user, index) => (
                    <AccountOption
                      key={user.id}
                      user={user}
                      checked={selectedId === user.id}
                      onSelect={() => {
                        setSelectedId(user.id);
                        setError(null);
                      }}
                      delay={index * 40}
                    />
                  ))}
                </div>

                {activeUsers.length === 0 ? (
                  <p className="mt-3 rounded-lg bg-warning-50 px-3.5 py-3 text-[13px] text-warning-800 ring-1 ring-inset ring-warning-100">
                    No active accounts are available. Use “Reset demo data” in the sidebar to
                    restore the seeded staff list.
                  </p>
                ) : null}
              </fieldset>
            )}

            <Button
              type="submit"
              variant="primary"
              size="lg"
              block
              loading={submitting}
              className="mt-1 h-12"
              iconRight={submitting ? undefined : <IconArrowRight className="h-4 w-4" />}
              // In live mode there is no demo account selection — the button is
              // gated on the typed credentials instead.
              disabled={isLiveMode ? !email.trim() || !password : !selected}
            >
              {submitting ? "Signing in" : "Sign in"}
            </Button>

            {isLiveMode ? null : <DemoDataNotice />}
          </form>

          {selected ? <SelectedSummary user={selected} /> : null}

          {/* Footer note — a quiet anchor at the bottom of the column. */}
          <p className="mt-10 flex items-center gap-2 text-[11px] leading-relaxed text-ink-faint">
            <IconLock className="h-3.5 w-3.5 shrink-0" />
            <span>
              Your session is protected by role-based access. Contact an owner if you need
              access to a module.
            </span>
          </p>
        </div>
      </section>
    </div>
  );
}

/* ---------------------------------------------------------- sub-parts */

function AccountOption({
  user,
  checked,
  onSelect,
  delay,
}: {
  user: User;
  checked: boolean;
  onSelect: () => void;
  delay: number;
}) {
  return (
    <label
      style={{ ["--stagger-delay" as string]: `${delay}ms` }}
      className={cx(
        "enter-stagger flex min-h-14 cursor-pointer items-center gap-3 rounded-xl px-3 py-2.5 ring-1 transition-colors",
        checked
          ? "bg-brand-50 ring-brand-300"
          : "bg-surface ring-line-strong hover:bg-surface-muted",
      )}
    >
      <input
        type="radio"
        name="staff-account"
        value={user.id}
        checked={checked}
        onChange={onSelect}
        className="h-4 w-4 shrink-0 accent-brand-700"
      />
      <span
        aria-hidden="true"
        className={cx(
          "flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-xs font-bold",
          checked ? "bg-brand-700 text-white" : "bg-brand-50 text-brand-800",
        )}
      >
        {roleMonogram(user.role)}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-medium text-ink">{user.name}</span>
        <span className="block truncate text-xs text-ink-muted">{user.email}</span>
      </span>
      <span
        className={cx(
          "pill shrink-0",
          checked
            ? "bg-brand-700 text-white ring-brand-700"
            : "pill-neutral",
        )}
      >
        {ROLE_LABELS[user.role]}
      </span>
    </label>
  );
}

function SelectedSummary({ user }: { user: User }) {
  const seesCosts = canViewCosts(user.role);
  return (
    <div className="card enter-rise mt-6 p-4">
      <div className="flex items-start gap-3">
        <span className="icon-chip">
          <IconShield className="h-4.5 w-4.5" />
        </span>
        <div className="min-w-0">
          <p className="text-sm font-semibold text-ink">{ROLE_LABELS[user.role]} access</p>
          <p className="mt-0.5 text-[13px] leading-relaxed text-ink-muted">
            {ROLE_DESCRIPTIONS[user.role]}
          </p>
          <p className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-ink-muted">
            <span className="inline-flex items-center gap-1.5">
              <IconLock className="h-3.5 w-3.5" />
              {seesCosts ? "Can view costs" : "Costs hidden"}
            </span>
            <span>
              {user.mustResetPassword
                ? "Password reset required on first sign-in"
                : "Password up to date"}
            </span>
          </p>
        </div>
      </div>
    </div>
  );
}

function Feature({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div>
      <dt className="flex items-center gap-2 text-[13px] font-medium text-brand-100">
        <span
          aria-hidden="true"
          className="flex h-4.5 w-4.5 shrink-0 items-center justify-center rounded-full bg-brand-400/20 text-brand-200"
        >
          <IconCheck className="h-3 w-3" />
        </span>
        {title}
      </dt>
      <dd className="mt-1.5 text-[12.5px] leading-relaxed text-brand-100/60">{children}</dd>
    </div>
  );
}

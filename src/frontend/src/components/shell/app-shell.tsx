"use client";

/**
 * Authenticated application shell: sidebar navigation, top header with the
 * alerts bell, and the routed content area.
 *
 * Responsive strategy (tablet-first, PRD §5.1):
 *  - `< md`  : sidebar becomes an off-canvas drawer behind a hamburger.
 *  - `md`    : persistent icon+label rail.
 *  - `xl`    : wider labels and larger content gutters.
 *
 * The rail can also be collapsed to icons-only on `lg` and above. That is a
 * display preference only: it changes no route, no label, and no permission
 * gate — the navigation model in `nav-config.ts` is the single source of
 * truth for what is reachable.
 */

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState, type ReactNode } from "react";

import { useSession } from "@/lib/session-provider";
import { requestLiveRefresh, useLiveHydration } from "@/lib/use-live-hydration";
import { inventoryApi, isLiveMode } from "@/lib/api-client";
import { can } from "@/lib/permissions";
import { ROLE_LABELS } from "@/lib/types";
import { formatDateTime, roleMonogram } from "@/lib/format";
import { ALERT_TYPE_LABELS, type AlertType } from "@/lib/types";

import { NavIcon } from "./nav-icons";
import { NAV_SECTIONS, visibleSections } from "./nav-config";
import {
  IconBell,
  IconCheck,
  IconClose,
  IconLogo,
  IconLogout,
  IconMenu,
  IconRefresh,
  IconUser,
  IconWarning,
} from "@/components/ui/icons";
import { Badge, Button, ErrorBanner, cx } from "@/components/ui/primitives";
import { ThemeToggle } from "@/components/ui/theme-toggle";

/** Key under which the collapsed-rail preference is remembered. */
const RAIL_STORAGE_KEY = "smartserve:rail-collapsed";

export function AppShell({ children }: { children: ReactNode }) {
  const { role, settings, alerts, acknowledgeAlert, currentUser, accessToken } = useSession();
  const pathname = usePathname();

  // Live mode only: replaces the seeded demo rows with what the services
  // report. It is a no-op in demo mode. The AppShell is the right place for it
  // because this component only mounts on authenticated routes, so the data is
  // fetched once the caller holds a token.
  //
  // The result is captured so a hydration failure is surfaced in the shell. If
  // it were discarded, the store would silently keep the seeded demo rows and
  // the user would see demo data on an authenticated session with no
  // indication that the backend was unreachable.
  const hydration = useLiveHydration();

  const [drawerOpen, setDrawerOpen] = useState(false);
  const [bellOpen, setBellOpen] = useState(false);

  // Rail collapse is a display preference, persisted so the choice survives
  // a reload. It is read in a lazy initialiser rather than in an effect:
  // the server-rendered markup and the first client render then agree
  // (a mismatch here would be visible as a flicker of the sidebar), and no
  // state is written during the effect phase.
  const [railCollapsed, setRailCollapsed] = useState(() => {
    if (typeof window === "undefined") return false;
    try {
      return window.localStorage.getItem(RAIL_STORAGE_KEY) === "1";
    } catch {
      // A blocked or full storage is not a reason to fail the shell.
      return false;
    }
  });

  const bellRef = useRef<HTMLDivElement>(null);
  const drawerRef = useRef<HTMLElement>(null);

  function toggleRail() {
    setRailCollapsed((collapsed) => {
      const next = !collapsed;
      try {
        window.localStorage.setItem(RAIL_STORAGE_KEY, next ? "1" : "0");
      } catch {
        // Preference is best-effort.
      }
      return next;
    });
  }

  // Close transient UI on route change.
  //
  // React's documented pattern for "reset state when an input changes" is to
  // adjust the state DURING render rather than in an effect: keep the
  // previous input value in state, compare it with the current one, and
  // reset when they differ. React re-runs the component immediately, before
  // committing to the DOM, so the drawer and the alerts popover never flash
  // open on the new route.
  const [lastPathname, setLastPathname] = useState(pathname);
  if (lastPathname !== pathname) {
    setLastPathname(pathname);
    setDrawerOpen(false);
    setBellOpen(false);
  }

  // Dismiss the alerts popover on outside click or Escape.
  useEffect(() => {
    if (!bellOpen) return;
    function onPointerDown(e: MouseEvent) {
      if (bellRef.current && !bellRef.current.contains(e.target as Node)) setBellOpen(false);
    }
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") setBellOpen(false);
    }
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [bellOpen]);

  // Lock body scroll while the mobile drawer is open.
  useEffect(() => {
    if (!drawerOpen) return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = previous;
    };
  }, [drawerOpen]);

  if (!role) return null;

  const sections = visibleSections(NAV_SECTIONS, role, can);
  const unacknowledged = alerts.filter((a) => a.acknowledgedAt === null);

  return (
    <div className="flex min-h-dvh bg-canvas">
      {/* ------------------------------------------------------ Sidebar */}
      <Sidebar
        sections={sections}
        pathname={pathname}
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        ref={drawerRef}
        restaurantName={settings.restaurantName}
        collapsed={railCollapsed}
        onToggleCollapse={toggleRail}
      />

      <div className="flex min-w-0 flex-1 flex-col">
        {/* ------------------------------------------------------ Header */}
        <header className="header-surface sticky top-0 z-30">
          <div className="flex h-16 items-center gap-3 px-4 sm:px-6">
            <button
              type="button"
              onClick={() => setDrawerOpen(true)}
              aria-label="Open navigation menu"
              aria-expanded={drawerOpen}
              className="-ml-2 flex h-11 w-11 items-center justify-center rounded-lg text-ink-soft transition-colors hover:bg-surface-muted md:hidden"
            >
              <IconMenu className="h-5 w-5" />
            </button>

            <Link
              href="/dashboard"
              className="flex items-center gap-2.5 md:hidden"
              aria-label={`${settings.restaurantName} — SmartServe home`}
            >
              <span className="text-brand-700">
                <IconLogo className="h-8 w-8" />
              </span>
              <span className="text-sm font-semibold tracking-tight">SmartServe</span>
            </Link>

            <div className="hidden min-w-0 flex-1 md:block">
              <p className="truncate text-sm font-medium text-ink">{settings.restaurantName}</p>
              <p className="truncate text-xs text-ink-muted">
                {ROLE_LABELS[role]} workspace
              </p>
            </div>

            <div className="ml-auto flex items-center gap-1.5 sm:gap-2">
              {/* Theme switch — desktop only; the user menu carries it on
                  narrow screens where the header has no room. */}
              <ThemeToggle className="hidden lg:inline-flex" />

              {/* Alerts bell (US-X2 / FR-ALERT-7) */}
              <div className="relative" ref={bellRef}>
                <button
                  type="button"
                  onClick={() => setBellOpen((open) => !open)}
                  aria-label={
                    unacknowledged.length > 0
                      ? `Alerts: ${unacknowledged.length} unacknowledged`
                      : "Alerts: none unacknowledged"
                  }
                  aria-expanded={bellOpen}
                  aria-haspopup="true"
                  className={cx(
                    "relative flex h-11 w-11 items-center justify-center rounded-lg transition-colors",
                    bellOpen
                      ? "bg-surface-muted text-ink"
                      : "text-ink-soft hover:bg-surface-muted",
                  )}
                >
                  <IconBell className="h-5 w-5" />
                  {unacknowledged.length > 0 ? (
                    <span className="tabular absolute top-1.5 right-1 flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-danger-600 px-1 text-[10px] font-bold text-white ring-2 ring-surface">
                      {unacknowledged.length > 9 ? "9+" : unacknowledged.length}
                    </span>
                  ) : null}
                </button>

                {bellOpen ? (
                  <AlertsPopover
                    alerts={unacknowledged.slice(0, 8)}
                    total={unacknowledged.length}
                    onAcknowledge={(id) => {
                      // In live mode the server owns the acknowledgement, so the
                      // call goes through the API; demo mode uses the store.
                      if (isLiveMode && accessToken) {
                        void inventoryApi
                          .acknowledgeAlert(accessToken, id)
                          .then(() => requestLiveRefresh())
                          .catch(() => {
                            /* The badge simply does not move; the alerts screen
                               surfaces the error in full. */
                          });
                        return;
                      }
                      if (currentUser) acknowledgeAlert(id, currentUser.id);
                    }}
                  />
                ) : null}
              </div>

              <UserMenu />
            </div>
          </div>
        </header>

        {/* ------------------------------------------------------ Content */}
        <main className="min-w-0 flex-1 px-4 py-6 sm:px-6 sm:py-7 lg:px-8">
          <div className="page-shell">
            {/* A live-mode hydration failure means the screens below are
                showing whatever was last in the store — which, on a fresh
                session, is the seeded demo data. Say so explicitly instead of
                letting it pass for real data. */}
            {hydration.error ? (
              <div className="mb-5">
                <ErrorBanner>
                  <strong className="font-semibold">Could not load data from the backend.</strong>{" "}
                  {hydration.error} The pages below may be showing sample data rather than live
                  records. Check that the services are running and try again.
                </ErrorBanner>
              </div>
            ) : null}
            {children}
          </div>
        </main>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------- Sidebar */

interface SidebarProps {
  sections: ReturnType<typeof visibleSections>;
  pathname: string;
  open: boolean;
  onClose: () => void;
  restaurantName: string;
  collapsed: boolean;
  onToggleCollapse: () => void;
  ref?: React.Ref<HTMLElement>;
}

function Sidebar({
  sections,
  pathname,
  open,
  onClose,
  restaurantName,
  collapsed,
  onToggleCollapse,
  ref,
}: SidebarProps) {
  return (
    <>
      {/* Scrim — mobile only */}
      {open ? (
        <button
          type="button"
          onClick={onClose}
          aria-label="Close navigation menu"
          className="dialog-scrim fixed inset-0 z-40 md:hidden"
        />
      ) : null}

      <nav
        ref={ref}
        aria-label="Main navigation"
        className={cx(
          "sidebar-surface flex flex-col",
          // The mobile drawer slides in from the edge; from `md` up the rail
          // is part of the page flow and collapses in place.
          "fixed inset-y-0 left-0 z-50 w-[17rem] transition-[width,transform] duration-200 ease-out",
          "md:static md:z-auto md:translate-x-0 md:shrink-0",
          collapsed ? "md:w-[4.5rem] xl:w-[4.75rem]" : "md:w-60 xl:w-64",
          open ? "translate-x-0 shadow-pop" : "-translate-x-full",
        )}
      >
        {/* Brand */}
        <div
          className={cx(
            "flex h-16 shrink-0 items-center gap-2.5 border-b border-line px-4",
            collapsed && "md:justify-center md:px-2",
          )}
        >
          <Link
            href="/dashboard"
            className="text-brand-700 transition-opacity hover:opacity-80"
            aria-label="SmartServe home"
          >
            <IconLogo className="h-9 w-9" />
          </Link>
          {!collapsed ? (
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-semibold tracking-tight text-ink">SmartServe</p>
              <p className="truncate text-xs text-ink-muted">{restaurantName}</p>
            </div>
          ) : null}
          <button
            type="button"
            onClick={onClose}
            aria-label="Close navigation menu"
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-ink-soft transition-colors hover:bg-surface-muted md:hidden"
          >
            <IconClose className="h-5 w-5" />
          </button>
        </div>

        {/* Links */}
        <div className="scroll-slim min-h-0 flex-1 overflow-y-auto px-3 py-4">
          {sections.map((section) => (
            <div key={section.id} className={cx("mb-5 last:mb-0", collapsed && "md:mb-4")}>
              {collapsed ? (
                <div className="nav-section-rule mx-auto mb-2.5 w-6" aria-hidden="true" />
              ) : (
                <p className="nav-section-label mb-2">{section.label}</p>
              )}
              <ul className="space-y-0.5">
                {section.items.map((item) => {
                  const active =
                    pathname === item.href || pathname.startsWith(`${item.href}/`);
                  return (
                    <li key={item.href}>
                      <Link
                        href={item.href}
                        aria-current={active ? "page" : undefined}
                        title={collapsed ? item.label : item.description}
                        className={cx(
                          "nav-link",
                          active && "nav-link-active",
                          collapsed && "nav-link-collapsed",
                        )}
                      >
                        <span
                          className={cx(
                            "flex h-7 w-7 shrink-0 items-center justify-center rounded-md transition-colors",
                            active ? "text-brand-700" : "text-ink-muted",
                          )}
                          aria-hidden="true"
                        >
                          <NavIcon name={item.icon} />
                        </span>
                        {!collapsed ? <span className="truncate">{item.label}</span> : null}
                        {collapsed ? (
                          <span className="sr-only">{item.label}</span>
                        ) : null}
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </div>

        {/* Collapse toggle — desktop only. The mobile drawer is dismissed
            instead, so the control would have nothing to do there. */}
        <div className="hidden shrink-0 border-t border-line px-3 py-2 md:block">
          <button
            type="button"
            onClick={onToggleCollapse}
            aria-label={collapsed ? "Expand navigation" : "Collapse navigation"}
            aria-pressed={collapsed}
            title={collapsed ? "Expand navigation" : "Collapse navigation"}
            className={cx(
              "flex min-h-10 w-full items-center gap-2.5 rounded-lg px-2.5 text-[13px] font-medium text-ink-muted transition-colors hover:bg-surface-muted hover:text-ink",
              collapsed && "justify-center px-0",
            )}
          >
            <svg
              viewBox="0 0 24 24"
              className={cx(
                "h-4 w-4 shrink-0 transition-transform duration-200",
                collapsed && "rotate-180",
              )}
              fill="none"
              stroke="currentColor"
              strokeWidth="1.75"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M15 6l-6 6 6 6" />
            </svg>
            {!collapsed ? <span>Collapse</span> : null}
          </button>
        </div>

        {isLiveMode ? <LiveFooter /> : <DemoFooter />}
      </nav>
    </>
  );
}

/* --------------------------------------------------------- Alerts popover */

function AlertsPopover({
  alerts,
  total,
  onAcknowledge,
}: {
  alerts: Array<{
    id: string;
    alertType: AlertType;
    message: string;
    createdAt: string;
    severity: "info" | "warning" | "critical";
  }>;
  total: number;
  onAcknowledge: (id: string) => void;
}) {
  return (
    <div
      role="dialog"
      aria-label="Alerts"
      className="enter-pop absolute right-0 z-50 mt-1.5 w-[min(23rem,calc(100vw-2rem))] overflow-hidden rounded-xl border border-line bg-surface shadow-elev-4"
    >
      <div className="flex items-center justify-between border-b border-line px-4 py-3">
        <p className="text-sm font-semibold text-ink">Alerts</p>
        <Badge tone={total > 0 ? "danger" : "success"}>
          {total > 0 ? `${total} unacknowledged` : "All clear"}
        </Badge>
      </div>

      {alerts.length === 0 ? (
        <p className="px-4 py-8 text-center text-[13px] text-ink-muted">
          No unacknowledged alerts.
        </p>
      ) : (
        <ul className="scroll-slim max-h-[22rem] divide-y divide-line overflow-y-auto">
          {alerts.map((alert) => (
            <li key={alert.id} className="flex gap-3 px-4 py-3">
              <span
                className={cx(
                  "mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-xs",
                  alert.severity === "critical"
                    ? "bg-danger-50 text-danger-600"
                    : alert.severity === "warning"
                      ? "bg-warning-50 text-warning-600"
                      : "bg-info-50 text-info-600",
                )}
                aria-hidden="true"
              >
                <IconWarning className="h-3.5 w-3.5" />
              </span>
              <div className="min-w-0 flex-1">
                <p className="text-label">
                  {ALERT_TYPE_LABELS[alert.alertType]}
                </p>
                <p className="mt-0.5 text-[13px] leading-snug text-ink">{alert.message}</p>
                <p className="mt-1 text-[11px] text-ink-muted">
                  {formatDateTime(alert.createdAt)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => onAcknowledge(alert.id)}
                aria-label={`Acknowledge alert: ${alert.message}`}
                title="Acknowledge"
                className="flex h-9 w-9 shrink-0 items-center justify-center self-center rounded-lg text-ink-muted transition-colors hover:bg-success-50 hover:text-success-700"
              >
                <IconCheck className="h-4 w-4" />
              </button>
            </li>
          ))}
        </ul>
      )}

      <div className="border-t border-line bg-surface-muted px-4 py-2.5">
        <Link
          href="/alerts"
          className="text-[13px] font-medium text-brand-700 transition-colors hover:text-brand-800 hover:underline"
        >
          View all alerts
        </Link>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------ User menu */

function UserMenu() {
  const { currentUser, signOut, resetDemo } = useSession();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    function onPointerDown(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    }
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") setOpen(false);
    }
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  if (!currentUser) return null;

  return (
    <div className="relative" ref={ref}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="true"
        aria-expanded={open}
        aria-label={`Account menu for ${currentUser.name}`}
        className={cx(
          "flex h-11 items-center gap-2 rounded-lg pl-1 pr-1.5 transition-colors sm:pr-2.5",
          open ? "bg-surface-muted" : "hover:bg-surface-muted",
        )}
      >
        <span
          aria-hidden="true"
          className="flex h-9 w-9 items-center justify-center rounded-full bg-brand-50 text-xs font-bold text-brand-800"
        >
          {roleMonogram(currentUser.role)}
        </span>
        <span className="hidden min-w-0 text-left sm:block">
          <span className="block truncate text-[13px] leading-tight font-medium text-ink">
            {currentUser.name}
          </span>
          <span className="block truncate text-[11px] leading-tight text-ink-muted">
            {ROLE_LABELS[currentUser.role]}
          </span>
        </span>
      </button>

      {open ? (
        <div
          role="menu"
          className="enter-pop absolute right-0 z-50 mt-1.5 w-64 overflow-hidden rounded-xl border border-line bg-surface shadow-elev-4"
        >
          <div className="border-b border-line px-4 py-3">
            <p className="truncate text-sm font-semibold text-ink">{currentUser.name}</p>
            <p className="truncate text-xs text-ink-muted">{currentUser.email}</p>
            <p className="mt-1.5 text-[11px] text-ink-muted">
              Last login: {formatDateTime(currentUser.lastLoginAt)}
            </p>
          </div>

          <div className="p-1.5">
            <Link
              href="/profile"
              role="menuitem"
              onClick={() => setOpen(false)}
              className="flex min-h-11 items-center gap-2.5 rounded-lg px-2.5 text-sm text-ink-soft transition-colors hover:bg-surface-muted hover:text-ink"
            >
              <IconUser className="h-4 w-4" />
              My profile
            </Link>
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                resetDemo();
                setOpen(false);
              }}
              className="flex min-h-11 w-full items-center gap-2.5 rounded-lg px-2.5 text-sm text-ink-soft transition-colors hover:bg-surface-muted hover:text-ink"
            >
              <IconRefresh className="h-4 w-4" />
              Reset demo data
            </button>
            <button
              type="button"
              role="menuitem"
              onClick={signOut}
              className="flex min-h-11 w-full items-center gap-2.5 rounded-lg px-2.5 text-sm text-danger-600 transition-colors hover:bg-danger-50"
            >
              <IconLogout className="h-4 w-4" />
              Sign out
            </button>
          </div>

          {/* Theme switch for narrow screens, where the header has no room. */}
          <div className="border-t border-line px-3 py-2.5 lg:hidden">
            <p className="text-label mb-1.5">Appearance</p>
            <ThemeToggle className="w-full justify-between" />
          </div>
        </div>
      ) : null}
    </div>
  );
}

/* ----------------------------------------------------------- Demo footer */

function DemoFooter() {
  const { resetDemo } = useSession();
  return (
    <div className="shrink-0 border-t border-line px-4 py-3">
      <p className="text-[11px] leading-relaxed text-ink-muted">
        <span className="font-semibold text-ink-soft">Demo mode.</span> Sample data held in this
        browser. Not connected to a live database.
      </p>
      <Button
        size="sm"
        variant="ghost"
        className="mt-1.5 -ml-1.5 text-xs"
        icon={<IconRefresh className="h-3.5 w-3.5" />}
        onClick={resetDemo}
      >
        Reset
      </Button>
    </div>
  );
}

/**
 * The live-mode counterpart of {@link DemoFooter}. A live session is backed by
 * the services and the real database, so it must not carry the "Demo mode …
 * Not connected to a live database" wording — and it must not offer a
 * "Reset" button, which would only throw away the browser's cached demo seed.
 */
function LiveFooter() {
  return (
    <div className="shrink-0 border-t border-line px-4 py-3">
      <p className="text-[11px] leading-relaxed text-ink-muted">
        <span className="font-semibold text-ink-soft">Live mode.</span> Data is read from the
        SmartServe services and the connected database.
      </p>
    </div>
  );
}

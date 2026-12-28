/**
 * Navigation model.
 *
 * Each entry declares the permission that gates it, so the sidebar renders
 * only what the signed-in role can reach (SRS §4.1 / FE-2). The guard is a UX
 * affordance; the API enforces the same matrix server-side.
 */

import type { Permission } from "@/lib/permissions";
import type { Role } from "@/lib/types";

export interface NavItem {
  href: string;
  label: string;
  /** Icon key resolved in `nav-icons.tsx`. */
  icon: string;
  permission: Permission;
  /** Short description used in the mobile drawer. */
  description?: string;
}

export interface NavSection {
  id: string;
  label: string;
  items: NavItem[];
}

export const NAV_SECTIONS: NavSection[] = [
  {
    id: "overview",
    label: "Overview",
    items: [
      {
        href: "/dashboard",
        label: "Dashboard",
        icon: "dashboard",
        permission: "view_dashboard",
        description: "Stock, expiry, waste and purchasing at a glance",
      },
      {
        href: "/alerts",
        label: "Alerts",
        icon: "bell",
        permission: "acknowledge_alert",
        description: "Low stock, expiry and purchasing alerts",
      },
    ],
  },
  {
    id: "stock",
    label: "Stock",
    items: [
      {
        href: "/inventory",
        label: "Ingredients",
        icon: "box",
        permission: "view_dashboard",
        description: "Catalog, stock levels and thresholds",
      },
      {
        href: "/batches",
        label: "Batches",
        icon: "layers",
        permission: "view_dashboard",
        description: "Batch and expiry tracking, FEFO order",
      },
      {
        href: "/movements",
        label: "Stock movements",
        icon: "arrowLeftRight",
        permission: "view_dashboard",
        description: "Receive, consume, transfer and adjust",
      },
      {
        href: "/waste",
        label: "Waste log",
        icon: "flame",
        permission: "view_dashboard",
        description: "Food waste events and cost impact",
      },
    ],
  },
  {
    id: "procurement",
    label: "Procurement",
    items: [
      {
        href: "/purchase-orders",
        label: "Purchase orders",
        icon: "document",
        permission: "view_dashboard",
        description: "Draft, approve, submit and receive",
      },
      {
        href: "/suppliers",
        label: "Suppliers",
        icon: "building",
        permission: "create_supplier",
        description: "Supplier records and payment terms",
      },
    ],
  },
  {
    id: "insight",
    label: "Insight",
    items: [
      {
        href: "/reports",
        label: "Reports",
        icon: "chart",
        permission: "view_dashboard",
        description: "Waste, stock and expiry reporting",
      },
    ],
  },
  {
    id: "admin",
    label: "Administration",
    items: [
      {
        href: "/users",
        label: "Users & roles",
        icon: "users",
        permission: "invite_user",
        description: "Invite, deactivate and manage staff",
      },
      {
        href: "/locations",
        label: "Storage locations",
        icon: "mapPin",
        permission: "create_location",
        description: "Dry store, cold store, freezer, bar",
      },
      {
        href: "/settings",
        label: "Settings",
        icon: "settings",
        permission: "configure_smtp",
        description: "Thresholds, alerts and system preferences",
      },
    ],
  },
];

/** Flat list of every href, used by the quick-jump command palette. */
export const ALL_NAV_HREFS: string[] = NAV_SECTIONS.flatMap((s) =>
  s.items.map((i) => i.href),
);

/** Human title for a route, used by the page header and document title. */
export const ROUTE_TITLES: Record<string, string> = Object.fromEntries(
  NAV_SECTIONS.flatMap((s) => s.items.map((i) => [i.href, i.label])),
);

export function isNavItemVisible(item: NavItem, allowed: (p: Permission) => boolean): boolean {
  return allowed(item.permission);
}

export function visibleSections(
  sections: NavSection[],
  role: Role,
  can: (role: Role, permission: Permission) => boolean,
): NavSection[] {
  return sections
    .map((section) => ({
      ...section,
      items: section.items.filter((item) => can(role, item.permission)),
    }))
    .filter((section) => section.items.length > 0);
}
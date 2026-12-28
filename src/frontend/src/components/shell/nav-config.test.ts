import { describe, expect, it } from "vitest";

import { can, PERMISSIONS, type Permission } from "@/lib/permissions";
import type { Role } from "@/lib/types";
import {
  ALL_NAV_HREFS,
  NAV_SECTIONS,
  ROUTE_TITLES,
  isNavItemVisible,
  visibleSections,
} from "./nav-config";

/**
 * Role-based navigation (FE-2).
 *
 * The sidebar must not offer a destination the signed-in role cannot reach,
 * so the nav model is filtered through the same SRS §4.1 matrix the API
 * enforces. These tests pin that mapping.
 */

const ALL_ROLES: Role[] = ["owner", "manager", "kitchen_staff", "storekeeper"];

function hrefsFor(role: Role): string[] {
  return visibleSections(NAV_SECTIONS, role, can).flatMap((s) => s.items.map((i) => i.href));
}

describe("nav model", () => {
  it("declares a permission for every nav item", () => {
    for (const section of NAV_SECTIONS) {
      for (const item of section.items) {
        expect(PERMISSIONS).toContain(item.permission);
      }
    }
  });

  it("uses a unique href per nav item", () => {
    expect(new Set(ALL_NAV_HREFS).size).toBe(ALL_NAV_HREFS.length);
  });

  it("has a route title for every nav href", () => {
    for (const href of ALL_NAV_HREFS) {
      expect(ROUTE_TITLES[href]).toBeTruthy();
    }
  });

  it("gives every nav item a label and an icon", () => {
    for (const section of NAV_SECTIONS) {
      for (const item of section.items) {
        expect(item.label).toBeTruthy();
        expect(item.icon).toBeTruthy();
      }
    }
  });
});

describe("visibleSections", () => {
  it("shows the owner every destination", () => {
    expect(hrefsFor("owner").sort()).toEqual([...ALL_NAV_HREFS].sort());
  });

  it("hides owner-only administration from the manager", () => {
    const hrefs = hrefsFor("manager");

    expect(hrefs).not.toContain("/users");
    expect(hrefs).not.toContain("/settings");
  });

  it("still shows the manager the destinations it may reach", () => {
    const hrefs = hrefsFor("manager");

    expect(hrefs).toContain("/dashboard");
    expect(hrefs).toContain("/suppliers");
    expect(hrefs).toContain("/locations");
    expect(hrefs).toContain("/purchase-orders");
  });

  it("hides supplier and location administration from kitchen staff", () => {
    const hrefs = hrefsFor("kitchen_staff");

    expect(hrefs).not.toContain("/suppliers");
    expect(hrefs).not.toContain("/locations");
    expect(hrefs).not.toContain("/users");
    expect(hrefs).not.toContain("/settings");
  });

  it("still shows kitchen staff the operational destinations", () => {
    const hrefs = hrefsFor("kitchen_staff");

    expect(hrefs).toContain("/dashboard");
    expect(hrefs).toContain("/inventory");
    expect(hrefs).toContain("/batches");
    expect(hrefs).toContain("/movements");
    expect(hrefs).toContain("/waste");
  });

  it("hides the user and settings screens from the storekeeper", () => {
    const hrefs = hrefsFor("storekeeper");

    expect(hrefs).not.toContain("/users");
    expect(hrefs).not.toContain("/settings");
  });

  it("shows the storekeeper the supplier and purchase-order screens", () => {
    const hrefs = hrefsFor("storekeeper");

    expect(hrefs).toContain("/suppliers");
    expect(hrefs).toContain("/purchase-orders");
  });

  it("drops a section entirely once all of its items are filtered out", () => {
    const sections = visibleSections(NAV_SECTIONS, "kitchen_staff", can);

    expect(sections.every((s) => s.items.length > 0)).toBe(true);
    expect(sections.find((s) => s.id === "admin")).toBeUndefined();
  });

  it("never returns a destination the role may not reach", () => {
    for (const role of ALL_ROLES) {
      for (const section of visibleSections(NAV_SECTIONS, role, can)) {
        for (const item of section.items) {
          expect(can(role, item.permission)).toBe(true);
        }
      }
    }
  });

  it("does not mutate the source sections", () => {
    const before = JSON.stringify(NAV_SECTIONS);
    visibleSections(NAV_SECTIONS, "kitchen_staff", can);
    expect(JSON.stringify(NAV_SECTIONS)).toBe(before);
  });
});

describe("isNavItemVisible", () => {
  it("delegates to the permission check", () => {
    const usersItem = NAV_SECTIONS.flatMap((s) => s.items).find((i) => i.href === "/users");

    expect(usersItem).toBeDefined();
    expect(isNavItemVisible(usersItem!, (p: Permission) => can("owner", p))).toBe(true);
    expect(isNavItemVisible(usersItem!, (p: Permission) => can("manager", p))).toBe(false);
  });
});

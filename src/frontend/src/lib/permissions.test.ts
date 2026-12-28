import { describe, expect, it } from "vitest";

import { PERMISSIONS, PERMISSION_LABELS, ROLE_PERMISSIONS, can } from "./permissions";
import type { Role } from "./types";

/**
 * The frontend permission map must mirror SRS v2 §4.1 exactly.
 *
 * The API enforces the same matrix server-side and answers 403 for anything
 * outside it, so a divergence here shows up as a control the UI offers that
 * the server then refuses. These tests pin the map so a change to one side
 * without the other is caught.
 */

const ALL_ROLES: Role[] = ["owner", "manager", "kitchen_staff", "storekeeper"];

describe("permission matrix", () => {
  it("declares every SRS permission exactly once", () => {
    expect(new Set(PERMISSIONS).size).toBe(PERMISSIONS.length);
    expect(PERMISSIONS).toHaveLength(32);
  });

  it("has a human label for every permission", () => {
    for (const permission of PERMISSIONS) {
      expect(PERMISSION_LABELS[permission]).toBeTruthy();
    }
  });

  it("grants the owner every permission except export_reports", () => {
    const granted = ROLE_PERMISSIONS.owner;

    for (const permission of PERMISSIONS) {
      if (permission === "export_reports") {
        expect(granted.has(permission)).toBe(false);
      } else {
        expect(granted.has(permission), `owner should hold ${permission}`).toBe(true);
      }
    }
  });

  it("grants export_reports to no role", () => {
    // SRS §4.1 row 30 is a v2 parking-lot item.
    for (const role of ALL_ROLES) {
      expect(ROLE_PERMISSIONS[role].has("export_reports")).toBe(false);
    }
  });

  it("keeps the owner-only permissions away from the manager", () => {
    for (const permission of [
      "invite_user",
      "deactivate_user",
      "reset_user_password",
      "edit_ingredient_thresholds",
      "configure_smtp",
    ] as const) {
      expect(ROLE_PERMISSIONS.manager.has(permission)).toBe(false);
    }
  });

  it("gives the manager the operational permissions", () => {
    for (const permission of [
      "create_ingredient",
      "approve_po",
      "view_waste_costs",
      "record_waste",
    ] as const) {
      expect(ROLE_PERMISSIONS.manager.has(permission)).toBe(true);
    }
  });

  it("restricts kitchen staff to its permitted actions", () => {
    const expected = [
      "edit_own_profile",
      "request_own_erasure",
      "record_consumption",
      "record_waste",
      "view_dashboard",
      "acknowledge_alert",
    ];

    expect([...ROLE_PERMISSIONS.kitchen_staff].sort()).toEqual([...expected].sort());
  });

  it("denies kitchen staff every cost-bearing and administrative action", () => {
    for (const permission of [
      "view_waste_costs",
      "view_audit_log",
      "create_ingredient",
      "create_supplier",
      "create_location",
      "approve_po",
      "configure_smtp",
      "invite_user",
    ] as const) {
      expect(ROLE_PERMISSIONS.kitchen_staff.has(permission)).toBe(false);
    }
  });

  it("denies the storekeeper consumption and approval", () => {
    for (const permission of [
      "record_consumption",
      "approve_po",
      "create_location",
      "view_waste_costs",
      "view_audit_log",
      "invite_user",
    ] as const) {
      expect(ROLE_PERMISSIONS.storekeeper.has(permission)).toBe(false);
    }
  });

  it("gives every role the self-service profile permissions", () => {
    for (const role of ALL_ROLES) {
      expect(ROLE_PERMISSIONS[role].has("edit_own_profile")).toBe(true);
      expect(ROLE_PERMISSIONS[role].has("request_own_erasure")).toBe(true);
    }
  });

  it("grants only declared permissions", () => {
    for (const role of ALL_ROLES) {
      for (const permission of ROLE_PERMISSIONS[role]) {
        expect(PERMISSIONS).toContain(permission);
      }
    }
  });

  it("answers the can() helper consistently with the sets", () => {
    for (const role of ALL_ROLES) {
      for (const permission of PERMISSIONS) {
        expect(can(role, permission)).toBe(ROLE_PERMISSIONS[role].has(permission));
      }
    }
  });

  it("denies the cost-bearing permissions to the cost-blind roles", () => {
    // FE-6: Kitchen Staff and Storekeeper must never be offered cost data.
    expect(can("owner", "view_waste_costs")).toBe(true);
    expect(can("manager", "view_waste_costs")).toBe(true);
    expect(can("kitchen_staff", "view_waste_costs")).toBe(false);
    expect(can("storekeeper", "view_waste_costs")).toBe(false);
  });
});

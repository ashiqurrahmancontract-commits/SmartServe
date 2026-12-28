/**
 * Action-level permission map.
 *
 * Transcribed verbatim from SmartServe SRS v2 §4.1 — the source of truth for
 * all authorization decisions in the product. `null` means the role is not
 * permitted. "Any action not listed defaults to denied" (SRS §4.1).
 *
 * The API independently enforces the same matrix and returns HTTP 403 for
 * unauthorized calls (US-K4). This map exists so the UI can hide what a role
 * cannot do — it is a UX affordance, not a security boundary.
 */

import type { Role } from "./types";

export const PERMISSIONS = [
  "invite_user",
  "deactivate_user",
  "reset_user_password",
  "edit_own_profile",
  "request_own_erasure",
  "create_ingredient",
  "edit_ingredient",
  "deactivate_ingredient",
  "edit_ingredient_thresholds",
  "create_supplier",
  "edit_supplier",
  "deactivate_supplier",
  "set_preferred_supplier",
  "create_location",
  "edit_location",
  "deactivate_location",
  "receive_against_po",
  "receive_manual",
  "record_consumption",
  "record_waste",
  "manual_adjustment",
  "transfer_stock",
  "create_po",
  "approve_po",
  "submit_po",
  "cancel_po",
  "view_dashboard",
  "view_waste_costs",
  "view_audit_log",
  "export_reports",
  "acknowledge_alert",
  "configure_smtp",
] as const;

// Note: `export_reports` (SRS §4.1 row 30) is granted to no role in v1 — it is
// a v2 parking-lot item. The constant stays declared so the API contract is
// complete, but it never appears in a role set below.

export type Permission = (typeof PERMISSIONS)[number];

type RolePermissions = Record<Role, ReadonlySet<Permission>>;

const OWNER: Permission[] = [
  "invite_user",
  "deactivate_user",
  "reset_user_password",
  "edit_own_profile",
  "request_own_erasure",
  "create_ingredient",
  "edit_ingredient",
  "deactivate_ingredient",
  "edit_ingredient_thresholds",
  "create_supplier",
  "edit_supplier",
  "deactivate_supplier",
  "set_preferred_supplier",
  "create_location",
  "edit_location",
  "deactivate_location",
  "receive_against_po",
  "receive_manual",
  "record_consumption",
  "record_waste",
  "manual_adjustment",
  "transfer_stock",
  "create_po",
  "approve_po",
  "submit_po",
  "cancel_po",
  "view_dashboard",
  "view_waste_costs",
  "view_audit_log",
  "acknowledge_alert",
  "configure_smtp",
];

const MANAGER: Permission[] = [
  "edit_own_profile",
  "request_own_erasure",
  "create_ingredient",
  "edit_ingredient",
  "deactivate_ingredient",
  "create_supplier",
  "edit_supplier",
  "deactivate_supplier",
  "set_preferred_supplier",
  "create_location",
  "edit_location",
  "deactivate_location",
  "receive_against_po",
  "receive_manual",
  "record_consumption",
  "record_waste",
  "manual_adjustment",
  "transfer_stock",
  "create_po",
  "approve_po",
  "submit_po",
  "cancel_po",
  "view_dashboard",
  "view_waste_costs",
  "view_audit_log",
  "acknowledge_alert",
];

const KITCHEN_STAFF: Permission[] = [
  "edit_own_profile",
  "request_own_erasure",
  "record_consumption",
  "record_waste",
  "view_dashboard",
  "acknowledge_alert",
];

const STOREKEEPER: Permission[] = [
  "edit_own_profile",
  "request_own_erasure",
  "create_supplier",
  "edit_supplier",
  "deactivate_supplier",
  "receive_against_po",
  "receive_manual",
  "record_waste",
  "manual_adjustment",
  "transfer_stock",
  "create_po",
  "submit_po",
  "view_dashboard",
  "acknowledge_alert",
];

export const ROLE_PERMISSIONS: RolePermissions = {
  owner: new Set(OWNER),
  manager: new Set(MANAGER),
  kitchen_staff: new Set(KITCHEN_STAFF),
  storekeeper: new Set(STOREKEEPER),
};

export function can(role: Role, permission: Permission): boolean {
  return ROLE_PERMISSIONS[role].has(permission);
}

/** Human labels for the admin permission-matrix view. */
export const PERMISSION_LABELS: Record<Permission, string> = {
  invite_user: "Invite user",
  deactivate_user: "Deactivate / re-activate user",
  reset_user_password: "Reset another user's password",
  edit_own_profile: "Edit own profile / change own password",
  request_own_erasure: "Request own account erasure",
  create_ingredient: "Create ingredient",
  edit_ingredient: "Edit ingredient",
  deactivate_ingredient: "Deactivate ingredient",
  edit_ingredient_thresholds: "Edit threshold / lead time / cost",
  create_supplier: "Create supplier",
  edit_supplier: "Edit supplier",
  deactivate_supplier: "Deactivate supplier",
  set_preferred_supplier: "Set preferred supplier",
  create_location: "Create storage location",
  edit_location: "Edit storage location",
  deactivate_location: "Deactivate storage location",
  receive_against_po: "Receive stock against PO",
  receive_manual: "Receive stock without PO",
  record_consumption: "Record consumption",
  record_waste: "Record food waste",
  manual_adjustment: "Manual stock adjustment",
  transfer_stock: "Transfer between locations",
  create_po: "Create PO (draft)",
  approve_po: "Approve PO",
  submit_po: "Mark PO as submitted",
  cancel_po: "Cancel PO",
  view_dashboard: "View dashboard",
  view_waste_costs: "View waste cost impact",
  view_audit_log: "View audit log",
  export_reports: "Export reports",
  acknowledge_alert: "Acknowledge in-app alert",
  configure_smtp: "Configure SMTP provider",
};
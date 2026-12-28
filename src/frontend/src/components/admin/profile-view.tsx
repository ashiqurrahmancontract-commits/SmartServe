"use client";

/**
 * Personal profile (SRS §4.1 rows 4–5, FR-AUTH-1, FR-ERS-2, FR-AUTH-9).
 *
 * Every role may edit its own name/email (`edit_own_profile`) and request
 * erasure of its own data (`request_own_erasure`). The Owner is excluded from
 * erasure because the single Owner account cannot be deleted (FR-AUTH-9) —
 * the requestErasure mutation already refuses it, and the button is disabled
 * with an explanation rather than silently failing.
 */

import { useMemo, useState } from "react";
import { useMounted } from "@/lib/use-mounted";

import { useSession } from "@/lib/session-provider";
import {
  can,
  PERMISSION_LABELS,
  PERMISSIONS,
  ROLE_PERMISSIONS,
  type Permission,
} from "@/lib/permissions";
import {
  ROLE_DESCRIPTIONS,
  ROLE_LABELS,
} from "@/lib/types";
import { formatDateTime, roleMonogram } from "@/lib/format";
import { isLiveMode } from "@/lib/api-client";
import {
  Badge,
  Button,
  Card,
  CardHeader,
  DemoDataNotice,
  LiveNotice,
  PageHeader,
  SuccessBanner,
  TableSkeleton,
  TextInput,
} from "@/components/ui/primitives";
import {
  IconCheck,
  IconClock,
  IconEdit,
  IconLock,
  IconShield,
  IconTrash,
  IconWarning,
} from "@/components/ui/icons";

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Permissions surfaced in the "Your access" card — the ones a user can feel. */
const HIGHLIGHT_PERMISSIONS: Permission[] = [
  "edit_own_profile",
  "request_own_erasure",
  "view_dashboard",
  "acknowledge_alert",
];

export function ProfileView() {
  const { currentUser, role, users, updateUser, requestErasure } = useSession();

  const mounted = useMounted();

  const [editing, setEditing] = useState(false);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [errors, setErrors] = useState<{ name?: string; email?: string }>({});
  const [saved, setSaved] = useState<string | null>(null);
  const [confirmErasure, setConfirmErasure] = useState(false);
  const [erasureSent, setErasureSent] = useState(false);

  /**
   * Seeds the edit form from the current account and switches into edit mode.
   *
   * The form is populated HERE, at the point the user asks to edit, rather
   * than in an effect that watches `editing`. React's guidance is to reset
   * state in the event handler that caused the change; an effect that
   * mirrors props into state does it one render too late and forces a
   * cascading render.
   */
  function startEditing() {
    if (!currentUser) return;
    setName(currentUser.name);
    setEmail(currentUser.email);
    setErrors({});
    setSaved(null);
    setEditing(true);
  }

  const permissionCount = useMemo(
    () => (role ? ROLE_PERMISSIONS[role].size : 0),
    [role],
  );

  const highlights = useMemo(
    () =>
      role
        ? HIGHLIGHT_PERMISSIONS.filter((p) => can(role, p))
        : ([] as Permission[]),
    [role],
  );

  const otherUserEmails = useMemo(
    () =>
      new Set(
        users.filter((u) => u.id !== currentUser?.id).map((u) => u.email.toLowerCase()),
      ),
    [users, currentUser],
  );

  if (!mounted || !role || !currentUser) {
    return (
      <Card>
        <TableSkeleton rows={4} cols={2} />
      </Card>
    );
  }

  const canEditProfile = can(role, "edit_own_profile");
  const canRequestErasure = can(role, "request_own_erasure");
  // Bind the narrowed user to a local so the closures below keep the non-null type.
  const me = currentUser;
  const isOwner = me.role === "owner";
  const erasureBlocked = isOwner
    ? "The Owner account cannot be erased — it is the single account that administers the workspace (FR-AUTH-9)."
    : !canRequestErasure
      ? "Your role cannot request erasure of its own data."
      : null;

  function handleSave(e: React.FormEvent) {
    e.preventDefault();

    const next: typeof errors = {};
    if (!name.trim()) next.name = "Name is required.";

    const trimmedEmail = email.trim();
    if (!trimmedEmail) {
      next.email = "Email address is required.";
    } else if (!EMAIL_PATTERN.test(trimmedEmail)) {
      next.email = "Enter a valid email address.";
    } else if (otherUserEmails.has(trimmedEmail.toLowerCase())) {
      next.email = "That email address is already in use by another user.";
    }

    setErrors(next);
    if (Object.keys(next).length > 0) return;

    updateUser(me.id, { name: name.trim(), email: trimmedEmail });
    setEditing(false);
    setSaved("Your profile has been updated.");
  }

  function handleErasure() {
    requestErasure(me.id);
    setConfirmErasure(false);
    setErasureSent(true);
  }

  return (
    <div className="space-y-5">
      <PageHeader
        title="My profile"
        description="Your account details and what your role allows you to do."
        actions={
          canEditProfile && !editing ? (
            <Button
              icon={<IconEdit className="h-4 w-4" />}
              onClick={startEditing}
            >
              Edit profile
            </Button>
          ) : null
        }
      />

      {isLiveMode ? <LiveNotice status="idle" /> : <DemoDataNotice />}

      {saved ? <SuccessBanner>{saved}</SuccessBanner> : null}

      {erasureSent ? (
        <SuccessBanner>
          Your erasure request has been recorded. Sign-in for your account is disabled
          immediately and an Owner must action it.
        </SuccessBanner>
      ) : null}

      {/* -------------------------------------------- Identity banner */}
      <div className="panel flex flex-wrap items-center gap-4 px-5 py-4 sm:px-6">
        <span
          aria-hidden="true"
          className="flex h-14 w-14 shrink-0 items-center justify-center rounded-xl bg-brand-700 text-base font-semibold text-white"
        >
          {roleMonogram(currentUser.role)}
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-lg leading-tight font-semibold tracking-tight text-ink">
            {currentUser.name}
          </p>
          <p className="mt-0.5 truncate text-sm text-ink-soft">{currentUser.email}</p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <Badge tone="brand">{ROLE_LABELS[currentUser.role]}</Badge>
          {currentUser.isActive ? (
            <Badge tone="success" icon={<IconCheck className="h-3 w-3" />}>
              Active
            </Badge>
          ) : (
            <Badge tone="neutral">Deactivated</Badge>
          )}
        </div>
      </div>

      {/* ---------------------------------------------------- Profile card */}
      <Card>
        <CardHeader
          title="Account"
          description="Name, email address, role, and last sign-in."
          icon={
            <span
              aria-hidden="true"
              className="flex h-8 w-8 items-center justify-center rounded-lg text-[11px] font-semibold"
            >
              {roleMonogram(currentUser.role)}
            </span>
          }
        />

        {editing && canEditProfile ? (
          <form onSubmit={handleSave} className="space-y-4 px-4 py-5 sm:px-5" noValidate>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <TextInput
                label="Full name"
                required
                value={name}
                onChange={(e) => {
                  setName(e.target.value);
                  setErrors((p) => ({ ...p, name: undefined }));
                }}
                error={errors.name}
                autoComplete="name"
              />
              <TextInput
                label="Email address"
                required
                type="email"
                value={email}
                onChange={(e) => {
                  setEmail(e.target.value);
                  setErrors((p) => ({ ...p, email: undefined }));
                }}
                error={errors.email}
                autoComplete="email"
              />
            </div>
            <p className="text-xs leading-relaxed text-ink-muted">
              Your role and sign-in credentials are not editable here. Changing your role is an
              Owner action on the Users &amp; roles screen.
            </p>
            <div className="flex items-center justify-end gap-2">
              <Button
                onClick={() => {
                  setEditing(false);
                  setErrors({});
                }}
              >
                Cancel
              </Button>
              <Button type="submit" variant="primary">
                Save changes
              </Button>
            </div>
          </form>
        ) : (
          <dl className="grid grid-cols-1 gap-x-6 gap-y-5 px-4 py-5 sm:grid-cols-2 sm:px-5">
            <div className="min-w-0">
              <dt className="text-label">Name</dt>
              <dd className="mt-1 truncate text-sm font-medium text-ink">{currentUser.name}</dd>
            </div>
            <div className="min-w-0">
              <dt className="text-label">Email</dt>
              <dd className="mt-1 truncate text-sm text-ink-soft">{currentUser.email}</dd>
            </div>
            <div className="min-w-0">
              <dt className="text-label">Role</dt>
              <dd className="mt-1">
                <Badge tone="brand">{ROLE_LABELS[currentUser.role]}</Badge>
                <p className="mt-1 text-[13px] leading-relaxed text-ink-muted">
                  {ROLE_DESCRIPTIONS[currentUser.role]}
                </p>
              </dd>
            </div>
            <div className="min-w-0">
              <dt className="text-label">Last login</dt>
              <dd className="tabular mt-1 text-sm text-ink-soft">
                {currentUser.lastLoginAt ? (
                  <span className="inline-flex items-center gap-1.5">
                    <IconClock className="h-4 w-4 text-ink-muted" aria-hidden="true" />
                    {formatDateTime(currentUser.lastLoginAt)}
                  </span>
                ) : (
                  <span className="text-ink-muted">This session</span>
                )}
              </dd>
            </div>
          </dl>
        )}
      </Card>

      {/* --------------------------------------------------- Access card */}
      <Card>
        <CardHeader
          title="Your access"
          description={`${ROLE_LABELS[currentUser.role]} · ${permissionCount} of ${PERMISSIONS.length} permissions (SRS §4.1).`}
          icon={<IconShield className="h-4 w-4" />}
        />
        <div className="px-4 py-5 sm:px-5">
          {highlights.length === 0 ? (
            <p className="text-[13px] text-ink-muted">
              Your role holds no permissions from the highlighted set.
            </p>
          ) : (
            <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {highlights.map((permission) => (
                <li
                  key={permission}
                  className="flex items-start gap-2 rounded-lg bg-surface-muted px-3 py-2 text-[13px] text-ink-soft"
                >
                  <IconCheck className="mt-0.5 h-4 w-4 shrink-0 text-success-600" aria-hidden="true" />
                  <span>
                    {PERMISSION_LABELS[permission] ?? permission}
                  </span>
                </li>
              ))}
            </ul>
          )}
          <p className="mt-4 flex items-start gap-2 border-t border-line pt-3 text-xs leading-relaxed text-ink-muted">
            <IconLock className="mt-px h-4 w-4 shrink-0" />
            <span>
              Anything not listed here is hidden from your navigation. The API enforces the same
              matrix independently and returns 403 for unauthorized requests.
            </span>
          </p>
        </div>
      </Card>

      {/* ----------------------------------------------- Erasure request */}
      <Card className="ring-danger-200">
        <CardHeader
          title="Request erasure of my data"
          description="Under the right-to-erasure flow, you can ask for your personal data to be deleted."
          icon={<IconTrash className="h-4 w-4 text-danger-600" />}
        />
        <div className="space-y-3 px-4 py-5 sm:px-5">
          {erasureBlocked ? (
            <>
              <p className="flex items-start gap-2.5 rounded-lg bg-surface-muted px-3.5 py-3 text-[13px] leading-relaxed text-ink-soft">
                <IconWarning className="mt-px h-4 w-4 shrink-0 text-warning-600" />
                {erasureBlocked}
              </p>
              <span title={erasureBlocked} className="inline-block cursor-not-allowed">
                <Button
                  variant="secondary"
                  icon={<IconTrash className="h-4 w-4" />}
                  disabled
                >
                  Request erasure of my data
                </Button>
              </span>
            </>
          ) : confirmErasure ? (
            <>
              <p className="flex items-start gap-2.5 rounded-lg bg-warning-50 px-3.5 py-3 text-[13px] leading-relaxed text-warning-800 ring-1 ring-inset ring-warning-100">
                <IconWarning className="mt-px h-4 w-4 shrink-0" />
                <span>
                  This disables your sign-in <strong className="font-semibold">immediately</strong>{" "}
                  (FR-ERS-2) and creates a request that an Owner must action. Your stock and
                  purchase-order records are kept so the audit trail stays intact.
                </span>
              </p>
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  variant="danger"
                  icon={<IconTrash className="h-4 w-4" />}
                  onClick={handleErasure}
                >
                  Yes, submit erasure request
                </Button>
                <Button onClick={() => setConfirmErasure(false)}>Cancel</Button>
              </div>
            </>
          ) : (
            <>
              <p className="text-[13px] leading-relaxed text-ink-soft">
                Submitting records a pending erasure request against your account and signs you out
                of future sessions until an Owner processes it.
              </p>
              <Button
                variant="secondary"
                icon={<IconTrash className="h-4 w-4" />}
                onClick={() => setConfirmErasure(true)}
              >
                Request erasure of my data
              </Button>
            </>
          )}
        </div>
      </Card>
    </div>
  );
}
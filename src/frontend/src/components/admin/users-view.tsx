"use client";

/**
 * Users & roles administration (SRS §4.1 rows 1–6, FR-AUTH-1, FR-AUTH-9).
 *
 * Owner-only in practice: the nav gates this screen on `invite_user`, which
 * only the Owner holds. Row actions are still gated per-permission so the
 * matrix stays honest if that ever changes.
 *
 * FR-AUTH-9: the single Owner cannot be deactivated (by anyone, including
 * themselves) and cannot be the subject of an erasure request. Both actions
 * are rendered disabled with an explanatory tooltip.
 *
 * THE READING ORDER
 * -----------------
 *   1. Who is here? — a role summary strip, so the shape of the team (one
 *      Owner, a few Managers, the floor staff) is legible at a glance
 *      before any row is read.
 *   2. Who can do what? — the permission matrix, which is the reason this
 *      screen exists as an *administration* screen rather than a contact
 *      list. It states the four roles and what each may do.
 *   3. Who has an account? — the user table, with per-row actions.
 *
 * Nothing about the authorization model changes here: the table still
 * hides actions the viewer may not perform, and the Owner protections are
 * still enforced in the handler as well as in the UI.
 */

import { useMemo, useState } from "react";
import { useMounted } from "@/lib/use-mounted";

import { useSession } from "@/lib/session-provider";
import { can } from "@/lib/permissions";
import { nextId } from "@/lib/session-store";
import {
  ROLES,
  ROLE_LABELS,
  type ErasureRequestStatus,
  type Role,
  type User,
} from "@/lib/types";
import { formatDateTime, roleMonogram } from "@/lib/format";
import {
  Badge,
  Button,
  Card,
  CardHeader,
  DemoDataNotice,
  LiveNotice,
  EmptyState,
  FilterChipGroup,
  PageHeader,
  SearchInput,
  TableSkeleton,
  cx,
} from "@/components/ui/primitives";
import {
  IconCheck,
  IconEdit,
  IconLock,
  IconPlus,
  IconShield,
  IconUsers,
  IconWarning,
} from "@/components/ui/icons";

import { UserDialog } from "./user-dialog";
import { isLiveMode } from "@/lib/api-client";

type RoleFilter = "all" | Role;

const ERASURE_TONE: Record<ErasureRequestStatus, "warning" | "success" | "neutral"> = {
  pending: "warning",
  processed: "success",
  rejected: "neutral",
};

const ERASURE_LABEL: Record<ErasureRequestStatus, string> = {
  pending: "Pending",
  processed: "Processed",
  rejected: "Rejected",
};

export function UsersView() {
  const {
    role,
    currentUser,
    users,
    erasureRequests,
    addUser,
    updateUser,
  } = useSession();

  const mounted = useMounted();

  const [query, setQuery] = useState("");
  const [roleFilter, setRoleFilter] = useState<RoleFilter>("all");
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<User | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const sorted = useMemo(() => {
    if (!mounted) return [];
    return [...users].sort((a, b) => a.name.localeCompare(b.name));
  }, [mounted, users]);

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();

    let result = sorted;
    if (needle) {
      result = result.filter(
        (u) =>
          u.name.toLowerCase().includes(needle) || u.email.toLowerCase().includes(needle),
      );
    }
    if (roleFilter !== "all") {
      result = result.filter((u) => u.role === roleFilter);
    }
    return result;
  }, [sorted, query, roleFilter]);

  const counts = useMemo(
    () => ({
      all: sorted.length,
      ...Object.fromEntries(ROLES.map((r) => [r, sorted.filter((u) => u.role === r).length])),
    }) as Record<RoleFilter, number>,
    [sorted],
  );

  const userNameById = useMemo(
    () => new Map(users.map((u) => [u.id, u.name])),
    [users],
  );

  const sortedErasures = useMemo(() => {
    if (!mounted) return [];
    return [...erasureRequests].sort((a, b) => b.requestedAt.localeCompare(a.requestedAt));
  }, [mounted, erasureRequests]);

  const activeCount = useMemo(() => sorted.filter((u) => u.isActive).length, [sorted]);

  if (!mounted || !role) {
    return (
      <Card>
        <TableSkeleton rows={8} cols={5} />
      </Card>
    );
  }

  const canInvite = can(role, "invite_user");
  const canEditUser = can(role, "invite_user") || can(role, "reset_user_password");
  const canDeactivate = can(role, "deactivate_user");
  const showErasures = canDeactivate || canInvite;

  function openCreate() {
    setEditing(null);
    setNotice(null);
    setDialogOpen(true);
  }

  function openEdit(user: User) {
    setEditing(user);
    setNotice(null);
    setDialogOpen(true);
  }

  function toggleActive(user: User) {
    if (user.role === "owner") return; // FR-AUTH-9
    if (!user.isActive && user.id === currentUser?.id) return; // never lock yourself out
    const nextActive = !user.isActive;
    updateUser(user.id, { isActive: nextActive });
    setNotice(
      nextActive
        ? `${user.name} can sign in again.`
        : `${user.name} can no longer sign in. Their records are kept.`,
    );
  }

  return (
    <div className="space-y-5">
      <PageHeader
        title="Users & roles"
        description="Who has access to SmartServe, what each role may do, and any open account erasure requests."
        meta={
          <p className="text-[13px] text-ink-muted">
            <span className="font-medium text-ink-soft">{activeCount} active</span> of{" "}
            {counts.all} account{counts.all === 1 ? "" : "s"} ·{" "}
            {counts.all - activeCount} deactivated
          </p>
        }
        actions={
          canInvite ? (
            <Button
              variant="primary"
              icon={<IconPlus className="h-4 w-4" />}
              onClick={openCreate}
            >
              New user
            </Button>
          ) : null
        }
      />

      {isLiveMode ? <LiveNotice status="idle" /> : <DemoDataNotice />}

      {/* ------------------------------------------------- Role summary */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {ROLES.map((r) => (
          <RoleTile
            key={r}
            role={r}
            count={counts[r]}
            active={r === roleFilter}
            onSelect={() => setRoleFilter((prev) => (prev === r ? "all" : r))}
          />
        ))}
      </div>

      {/* ------------------------------------------------- Filter toolbar */}
      <Card className="p-4">
        <SearchInput
          value={query}
          onValueChange={setQuery}
          label="Search users"
          placeholder="Search by name or email…"
          className="lg:max-w-sm"
        />
        <div className="mt-3">
          <FilterChipGroup
            label="Filter by role"
            value={roleFilter}
            onChange={setRoleFilter}
            options={[
              { value: "all", label: "All", count: counts.all },
              ...ROLES.map((r) => ({
                value: r as RoleFilter,
                label: ROLE_LABELS[r],
                count: counts[r],
              })),
            ]}
          />
        </div>
      </Card>

      {/* ---------------------------------------------------- Users table */}
      <Card>
        {filtered.length === 0 ? (
          <EmptyState
            title="No users match these filters"
            description="Try a different search term or select a different role."
            icon={<IconUsers className="h-6 w-6" />}
            action={
              <Button
                onClick={() => {
                  setQuery("");
                  setRoleFilter("all");
                }}
              >
                Clear filters
              </Button>
            }
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="data-table min-w-[52rem]">
              <caption className="sr-only">
                Users with their role, account status, and last sign-in
              </caption>
              <thead>
                <tr>
                  <th scope="col" className="!pr-4 sm:!pr-5">
                    Name
                  </th>
                  <th scope="col">
                    Email
                  </th>
                  <th scope="col">
                    Role
                  </th>
                  <th scope="col">
                    Status
                  </th>
                  <th scope="col">
                    Last login
                  </th>
                  {canEditUser || canDeactivate ? (
                    <th scope="col" className="!pr-4 text-right sm:!pr-5">
                      Actions
                    </th>
                  ) : null}
                </tr>
              </thead>
              <tbody>
                {filtered.map((user) => {
                  const isSelf = user.id === currentUser?.id;
                  const isOwner = user.role === "owner";
                  const toggleBlocked = isOwner
                    ? "The Owner account cannot be deactivated (FR-AUTH-9)."
                    : isSelf && user.isActive
                      ? "You cannot deactivate the account you are signed in with."
                      : null;

                  return (
                    <tr key={user.id} className="row-interactive align-middle">
                      <td className="!pl-4 sm:!pl-5">
                        <div className="flex items-center gap-2.5">
                          <span
                            aria-hidden="true"
                            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-brand-50 text-[11px] font-semibold text-brand-700"
                          >
                            {roleMonogram(user.role)}
                          </span>
                          <div className="min-w-0">
                            <p className="truncate font-medium text-ink">
                              {user.name}
                              {isSelf ? (
                                <span className="ml-1.5 text-xs font-normal text-ink-muted">
                                  (you)
                                </span>
                              ) : null}
                            </p>
                            {user.mustResetPassword ? (
                              <p className="truncate text-xs text-warning-700">
                                Must reset password
                              </p>
                            ) : null}
                          </div>
                        </div>
                      </td>

                      <td>
                        <span className="block max-w-56 truncate text-ink-soft">
                          {user.email}
                        </span>
                      </td>

                      <td>
                        <Badge tone={isOwner ? "brand" : "neutral"}>{ROLE_LABELS[user.role]}</Badge>
                      </td>

                      <td>
                        {user.isActive ? (
                          <Badge
                            tone="success"
                            icon={<IconCheck className="h-3 w-3" />}
                          >
                            Active
                          </Badge>
                        ) : (
                          <Badge tone="neutral">Deactivated</Badge>
                        )}
                      </td>

                      <td className="text-ink-soft">
                        {user.lastLoginAt ? (
                          <span className="tabular">{formatDateTime(user.lastLoginAt)}</span>
                        ) : (
                          <span className="text-ink-muted">Never</span>
                        )}
                      </td>

                      {canEditUser || canDeactivate ? (
                        <td className="!pl-4 text-right sm:!pl-5">
                          <div className="flex items-center justify-end gap-1">
                            {canEditUser ? (
                              <Button
                                size="sm"
                                variant="ghost"
                                icon={<IconEdit className="h-3.5 w-3.5" />}
                                onClick={() => openEdit(user)}
                              >
                                Edit
                              </Button>
                            ) : null}
                            {canDeactivate ? (
                              <span
                                title={toggleBlocked ?? undefined}
                                className={cx(toggleBlocked ? "cursor-not-allowed" : undefined)}
                              >
                                <Button
                                  size="sm"
                                  variant="ghost"
                                  disabled={toggleBlocked !== null}
                                  icon={
                                    user.isActive ? (
                                      <IconLock className="h-3.5 w-3.5" />
                                    ) : (
                                      <IconCheck className="h-3.5 w-3.5" />
                                    )
                                  }
                                  onClick={() => toggleActive(user)}
                                >
                                  {user.isActive ? "Deactivate" : "Reactivate"}
                                </Button>
                              </span>
                            ) : null}
                          </div>
                        </td>
                      ) : null}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        <div className="table-foot">
          <span>
            Showing {filtered.length} of {counts.all} user{counts.all === 1 ? "" : "s"}
          </span>
          <span>{counts.all - activeCount} deactivated</span>
        </div>
      </Card>

      {notice ? (
        <p
          role="status"
          className="rounded-lg bg-success-50 px-3.5 py-2.5 text-[13px] text-success-800 ring-1 ring-inset ring-success-100"
        >
          {notice}
        </p>
      ) : null}

      {/* -------------------------------------------- Erasure requests */}
      {showErasures ? (
        <Card>
          <CardHeader
            title="Erasure requests"
            description="Read-only. A request disables sign-in immediately (FR-ERS-2) and must be actioned by the Owner against the live backend."
            icon={<IconShield className="h-4 w-4" />}
          />

          {sortedErasures.length === 0 ? (
            <EmptyState
              title="No erasure requests"
              description="Nobody has requested deletion of their account data."
              icon={<IconShield className="h-6 w-6" />}
            />
          ) : (
            <div className="overflow-x-auto">
              <table className="data-table min-w-[40rem]">
                <caption className="sr-only">
                  Account erasure requests with requester, date, and status
                </caption>
                <thead>
                  <tr>
                    <th scope="col" className="!pr-4 sm:!pr-5">
                      Requester
                    </th>
                    <th scope="col">
                      Requested
                    </th>
                    <th scope="col">
                      Status
                    </th>
                    <th scope="col" className="!pr-4 sm:!pr-5">
                      Processed
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {sortedErasures.map((request) => (
                    <tr key={request.id} className="row-interactive align-middle">
                      <td className="font-medium text-ink sm:px-5">
                        {userNameById.get(request.subjectUserId) ?? "Unknown user"}
                      </td>
                      <td className="tabular text-ink-soft">
                        {formatDateTime(request.requestedAt)}
                      </td>
                      <td>
                        <Badge tone={ERASURE_TONE[request.status]}>
                          {ERASURE_LABEL[request.status]}
                        </Badge>
                      </td>
                      <td className="tabular text-ink-soft sm:px-5">
                        {request.processedAt ? (
                          formatDateTime(request.processedAt)
                        ) : (
                          <span className="text-ink-muted">—</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      ) : null}

      <p className="flex items-start gap-2 text-xs leading-relaxed text-ink-muted">
        <IconWarning className="mt-px h-4 w-4 shrink-0" />
        <span>
          The Owner account is protected: it can never be deactivated and can never be the subject
          of an erasure request (FR-AUTH-9). Erasure requests are listed here for visibility only;
          processing them requires the live backend.
        </span>
      </p>

      <UserDialog
        open={dialogOpen}
        user={editing}
        existingUsers={users}
        onClose={() => setDialogOpen(false)}
        onSave={(data) => {
          if (data.id) {
            updateUser(data.id, {
              name: data.name,
              email: data.email,
              role: data.role,
            });
            setNotice(`${data.name} has been updated.`);
          } else {
            addUser({
              id: nextId("usr"),
              name: data.name,
              email: data.email,
              role: data.role,
              isActive: true,
              mustResetPassword: true,
              lastLoginAt: null,
            });
            setNotice(
              `${data.name} can now sign in with the temporary password you set.`,
            );
          }
          setDialogOpen(false);
        }}
      />
    </div>
  );
}

/* ------------------------------------------------------------ sub-parts */

/**
 * A role summary tile.
 *
 * The tile doubles as a filter control — clicking it filters the table to
 * that role, and clicking it again clears the filter. `aria-pressed`
 * carries that state for assistive technology.
 */
function RoleTile({
  role,
  count,
  active,
  onSelect,
}: {
  role: Role;
  count: number;
  active: boolean;
  onSelect: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onSelect}
      aria-pressed={active}
      className={cx(
        "group flex items-center gap-3 rounded-xl border px-3.5 py-3 text-left transition-colors",
        active
          ? "border-brand-300 bg-brand-50 ring-1 ring-brand-300"
          : "border-line bg-surface hover:border-line-strong hover:bg-surface-muted",
      )}
    >
      <span
        aria-hidden="true"
        className={cx(
          "flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-[11px] font-semibold transition-colors",
          active ? "bg-brand-700 text-white" : "bg-brand-50 text-brand-800",
        )}
      >
        {roleMonogram(role)}
      </span>
      <span className="min-w-0">
        <span className="block truncate text-sm font-medium text-ink">
          {ROLE_LABELS[role]}
        </span>
        <span className="tabular block text-xs text-ink-muted">
          {count} account{count === 1 ? "" : "s"}
        </span>
      </span>
    </button>
  );
}

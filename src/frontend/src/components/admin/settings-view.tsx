"use client";

/**
 * System settings (SRS §4.1 row 34 — `configure_smtp`, Owner only).
 *
 * SystemSettings currently carries only `restaurantName` and the weekly waste
 * cost threshold (FR-ALERT-5). SMTP fields are held in local component state
 * and clearly labelled as a v2 item: this build never sends email, so there is
 * nothing to persist server-side.
 *
 * "Reset demo data" is a two-step inline confirm (never `window.confirm`) and
 * clears only browser-local storage.
 */

import { useState } from "react";
import { useMounted } from "@/lib/use-mounted";

import { useSession } from "@/lib/session-provider";
import type { SystemSettings } from "@/lib/types";
import { can } from "@/lib/permissions";
import { formatCurrency } from "@/lib/format";
import { isLiveMode } from "@/lib/api-client";
import {
  Badge,
  Button,
  Card,
  CardHeader,
  DemoDataNotice,
  LiveNotice,
  EmptyState,
  PageHeader,
  SuccessBanner,
  TableSkeleton,
  TextInput,
} from "@/components/ui/primitives";
import {
  IconBuilding,
  IconCurrency,
  IconEye,
  IconEyeOff,
  IconInfo,
  IconSettings,
  IconTrash,
  IconWarning,
} from "@/components/ui/icons";

interface SmtpDraft {
  host: string;
  port: string;
  username: string;
  password: string;
  senderAddress: string;
}

const EMPTY_SMTP: SmtpDraft = {
  host: "",
  port: "587",
  username: "",
  password: "",
  senderAddress: "",
};

export function SettingsView() {
  const { role, settings, updateSettings, resetDemo } = useSession();

  const mounted = useMounted();

  const [smtp, setSmtp] = useState<SmtpDraft>(EMPTY_SMTP);
  const [showPassword, setShowPassword] = useState(false);
  const [saved, setSaved] = useState<string | null>(null);
  const [confirmReset, setConfirmReset] = useState(false);

  if (!mounted || !role) {
    return (
      <Card>
        <TableSkeleton rows={5} cols={2} />
      </Card>
    );
  }

  const allowed = can(role, "configure_smtp");

  if (!allowed) {
    return (
      <div className="space-y-5">
        <PageHeader
          title="Settings"
          description="Restaurant details, alert thresholds, and system preferences."
        />
        <Card>
          <EmptyState
            title="You do not have access to settings"
            description="System settings are restricted to the Owner (SRS §4.1). Ask your Owner if something here needs to change."
            icon={<IconSettings className="h-6 w-6" />}
          />
        </Card>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <PageHeader
        title="Settings"
        description="Restaurant details and the weekly waste-cost threshold that drives waste-trend alerts."
      />

      {isLiveMode ? <LiveNotice status="idle" /> : <DemoDataNotice />}

      {/* --------------------------------------------- General settings */}
      <Card>
        <CardHeader
          title="General"
          description="Shown in the sidebar and used in exported report headers."
          icon={<IconBuilding className="h-4 w-4" />}
        />
        <GeneralSettingsForm
          key={`${settings.restaurantName}:${settings.wasteTrendThresholdEur}`}
          settings={settings}
          onSave={(next) => {
            updateSettings(next);
            setSaved("Settings saved.");
          }}
        />
      </Card>

      {/* ----------------------------------------------------- SMTP (v2) */}
      <Card>
        <CardHeader
          title="Email (SMTP)"
          description="Alerts and purchase-order notifications will be delivered from this provider."
          icon={<IconInfo className="h-4 w-4" />}
          actions={<Badge tone="warning">Planned for v2</Badge>}
        />

        <div className="space-y-4 px-4 py-5 sm:px-5">
          <p className="flex items-start gap-2.5 rounded-lg bg-info-50 px-3.5 py-2.5 text-xs leading-relaxed text-info-800 ring-1 ring-inset ring-info-100">
            <IconInfo className="mt-px h-4 w-4 shrink-0" />
            <span>
              <strong className="font-semibold">No email is sent in this build.</strong> These
              fields are collected so the configuration is ready when the mail service lands —
              nothing leaves your browser, and nothing is stored.
            </span>
          </p>

          <fieldset disabled className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <TextInput
              label="SMTP host"
              value={smtp.host}
              onChange={(e) => setSmtp((p) => ({ ...p, host: e.target.value }))}
              placeholder="smtp.example.com"
              autoComplete="off"
            />
            <TextInput
              label="Port"
              type="number"
              inputMode="numeric"
              min={1}
              step={1}
              value={smtp.port}
              onChange={(e) => setSmtp((p) => ({ ...p, port: e.target.value }))}
              autoComplete="off"
            />
            <TextInput
              label="Username"
              value={smtp.username}
              onChange={(e) => setSmtp((p) => ({ ...p, username: e.target.value }))}
              autoComplete="off"
            />
            <TextInput
              label="Password"
              type={showPassword ? "text" : "password"}
              value={smtp.password}
              onChange={(e) => setSmtp((p) => ({ ...p, password: e.target.value }))}
              autoComplete="new-password"
              trailingSlot={
                <button
                  type="button"
                  onClick={() => setShowPassword((v) => !v)}
                  aria-label={showPassword ? "Hide SMTP password" : "Show SMTP password"}
                  className="flex h-8 w-8 items-center justify-center rounded-md text-ink-muted transition-colors hover:bg-surface-sunken hover:text-ink"
                >
                  {showPassword ? (
                    <IconEyeOff className="h-4 w-4" />
                  ) : (
                    <IconEye className="h-4 w-4" />
                  )}
                </button>
              }
            />
            <TextInput
              label="Sender address"
              value={smtp.senderAddress}
              onChange={(e) => setSmtp((p) => ({ ...p, senderAddress: e.target.value }))}
              placeholder="alerts@restaurant.com"
              containerClassName="sm:col-span-2"
              autoComplete="off"
            />
          </fieldset>
        </div>
      </Card>

      {/* ------------------------------------------ Settings at a glance */}
      <Card>
        <CardHeader
          title="Current values"
          description="What the services are using right now."
          icon={<IconBuilding className="h-4 w-4" />}
        />
        <dl className="grid grid-cols-1 gap-x-6 gap-y-4 px-4 py-5 sm:grid-cols-2 sm:px-5">
          <div className="min-w-0">
            <dt className="text-label">Restaurant name</dt>
            <dd className="mt-1 truncate text-sm font-medium text-ink">
              {settings.restaurantName}
            </dd>
          </div>
          <div className="min-w-0">
            <dt className="text-label">Waste-trend threshold</dt>
            <dd className="tabular mt-1 text-sm font-medium text-ink">
              {formatCurrency(settings.wasteTrendThresholdEur)}
              <span className="ml-1 text-xs font-normal text-ink-muted">per week</span>
            </dd>
          </div>
        </dl>
      </Card>

      {saved ? (
        <SuccessBanner>
          <span className="flex items-center gap-2">
            <IconCurrency className="h-4 w-4" aria-hidden="true" />
            {saved}
          </span>
        </SuccessBanner>
      ) : null}

      {/* ---------------------------------------------------- Danger zone */}
      <Card className="ring-danger-200">
        <CardHeader
          title="Danger zone"
          description="Destructive actions. These cannot be undone."
          icon={<IconWarning className="h-4 w-4 text-danger-600" />}
        />
        <div className="space-y-3 px-4 py-5 sm:px-5">
          <p className="text-[13px] leading-relaxed text-ink-soft">
            <strong className="font-semibold text-ink">Reset demo data.</strong> Restores every
            ingredient, batch, purchase order, user, and setting to its original sample value. This
            only clears data held in this browser&rsquo;s local storage &mdash; no server, database,
            or other device is affected. It cannot be reversed.
          </p>

          {confirmReset ? (
            <div className="rounded-lg bg-danger-50 px-3.5 py-3 ring-1 ring-inset ring-danger-100">
              <p className="flex items-start gap-2 text-[13px] leading-relaxed text-danger-800">
                <IconWarning className="mt-px h-4 w-4 shrink-0" />
                <span>
                  <strong className="font-semibold">This cannot be reversed.</strong> Every local
                  change you have made in this browser will be discarded and the original sample
                  records restored.
                </span>
              </p>
              <div className="mt-3 flex flex-wrap items-center gap-2">
                <Button
                  variant="danger"
                  icon={<IconTrash className="h-4 w-4" />}
                  onClick={() => {
                    resetDemo();
                    setConfirmReset(false);
                    setSaved(null);
                    setSmtp(EMPTY_SMTP);
                  }}
                >
                  Yes, reset everything
                </Button>
                <Button onClick={() => setConfirmReset(false)}>Cancel</Button>
              </div>
            </div>
          ) : (
            <Button
              variant="secondary"
              icon={<IconTrash className="h-4 w-4" />}
              onClick={() => setConfirmReset(true)}
            >
              Reset demo data
            </Button>
          )}
        </div>
      </Card>
    </div>
  );
}

/**
 * The editable copy of the general settings.
 *
 * The inputs are seeded from the store ONCE, when this component mounts.
 * React's guidance is that a form's initial values belong in a lazy
 * `useState` initialiser rather than in an effect that mirrors props into
 * state — an effect does the work one render too late and forces a
 * cascading render.
 *
 * If the store's settings change underneath (for example another tab saved
 * them), the parent re-keys this component, so React remounts it and the
 * form picks up the new values. `Discard changes` resets the draft locally
 * in exactly the same way.
 */
function GeneralSettingsForm({
  settings,
  onSave,
}: {
  settings: SystemSettings;
  onSave: (next: { restaurantName: string; wasteTrendThresholdEur: number }) => void;
}) {
  const [restaurantName, setRestaurantName] = useState(() => settings.restaurantName);
  const [threshold, setThreshold] = useState(() => String(settings.wasteTrendThresholdEur));
  const [errors, setErrors] = useState<{ restaurantName?: string; threshold?: string }>({});

  function handleSave(e: React.FormEvent) {
    e.preventDefault();

    const next: { restaurantName?: string; threshold?: string } = {};
    if (!restaurantName.trim()) next.restaurantName = "Restaurant name is required.";

    const parsed = Number(threshold);
    if (threshold.trim() === "") {
      next.threshold = "Waste threshold is required.";
    } else if (Number.isNaN(parsed) || parsed <= 0) {
      next.threshold = "Threshold must be greater than zero.";
    }

    setErrors(next);
    if (Object.keys(next).length > 0) return;

    onSave({
      restaurantName: restaurantName.trim(),
      wasteTrendThresholdEur: parsed,
    });
  }

  return (
    <form onSubmit={handleSave} className="space-y-4 px-4 py-5 sm:px-5" noValidate>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <TextInput
          label="Restaurant name"
          required
          value={restaurantName}
          onChange={(e) => {
            setRestaurantName(e.target.value);
            setErrors((p) => ({ ...p, restaurantName: undefined }));
          }}
          error={errors.restaurantName}
          placeholder="e.g. Osteria Bianca"
          autoComplete="organization"
        />
        <TextInput
          label="Waste cost threshold (EUR / week)"
          required
          type="number"
          inputMode="decimal"
          min={0}
          step="any"
          value={threshold}
          onChange={(e) => {
            setThreshold(e.target.value);
            setErrors((p) => ({ ...p, threshold: undefined }));
          }}
          error={errors.threshold}
          hint={`A waste-trend alert is raised above ${formatCurrency(Number(threshold) || 0)} in a 7-day window (FR-ALERT-5).`}
        />
      </div>

      <div className="flex flex-wrap items-center justify-end gap-2 border-t border-line pt-4">
        <Button
          onClick={() => {
            setRestaurantName(settings.restaurantName);
            setThreshold(String(settings.wasteTrendThresholdEur));
            setErrors({});
          }}
        >
          Discard changes
        </Button>
        <Button type="submit" variant="primary">
          Save settings
        </Button>
      </div>
    </form>
  );
}
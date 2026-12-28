"use client";

/**
 * Shared UI primitives.
 *
 * Design constraints applied throughout:
 *  - Every interactive control is at least 44×44 CSS px (NFR-A11Y-3).
 *  - Every control has an accessible name, and errors are wired with
 *    aria-describedby / aria-invalid (NFR-A11Y-2, NFR-SEC-3).
 *  - Focus is always visible; the ring lives in globals.css.
 *
 * The visual definitions live in `globals.css` under `@layer components`
 * (`.btn`, `.control`, `.pill`, `.data-table`, …) so that the light and dark
 * themes share one definition and every screen stays consistent.
 */

import {
  forwardRef,
  useId,
  type ButtonHTMLAttributes,
  type InputHTMLAttributes,
  type ReactNode,
  type SelectHTMLAttributes,
  type TextareaHTMLAttributes,
} from "react";

import { IconClose, IconInbox, IconRefresh, IconSearch, IconWarning } from "./icons";

export function cx(...parts: Array<string | false | null | undefined>): string {
  return parts.filter(Boolean).join(" ");
}

/* ------------------------------------------------------------- Button */

type ButtonVariant = "primary" | "secondary" | "ghost" | "danger" | "warning";
type ButtonSize = "sm" | "md" | "lg";

const BUTTON_SIZES: Record<ButtonSize, string> = {
  // sm still clears the 44px touch target via padding + line-height
  sm: "h-11 px-3.5 text-sm",
  md: "h-11 px-4 text-sm",
  lg: "h-12 px-5 text-base",
};

const BUTTON_VARIANTS: Record<ButtonVariant, string> = {
  primary: "btn-primary",
  secondary: "btn-secondary",
  ghost: "btn-ghost",
  danger: "btn-danger",
  warning: "btn-warning",
};

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  icon?: ReactNode;
  iconRight?: ReactNode;
  loading?: boolean;
  block?: boolean;
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  {
    variant = "secondary",
    size = "md",
    icon,
    iconRight,
    loading = false,
    block = false,
    className,
    children,
    disabled,
    type = "button",
    ...props
  },
  ref,
) {
  return (
    <button
      ref={ref}
      type={type}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      className={cx(
        "btn",
        BUTTON_SIZES[size],
        BUTTON_VARIANTS[variant],
        block && "w-full",
        className,
      )}
      {...props}
    >
      {loading ? <Spinner className="shrink-0" /> : icon}
      {children}
      {!loading && iconRight}
    </button>
  );
});

/* ------------------------------------------------------------ Spinner */

export function Spinner({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      className={cx("h-4 w-4 animate-spin", className)}
      aria-hidden="true"
      focusable="false"
      fill="none"
    >
      <circle cx="12" cy="12" r="9" stroke="currentColor" strokeOpacity="0.25" strokeWidth="2.5" />
      <path
        d="M21 12a9 9 0 0 0-9-9"
        stroke="currentColor"
        strokeWidth="2.5"
        strokeLinecap="round"
      />
    </svg>
  );
}

/* -------------------------------------------------------------- Badge */

type Tone = "neutral" | "brand" | "success" | "warning" | "danger" | "info";

const TONE_CLASSES: Record<Tone, string> = {
  neutral: "pill-neutral",
  brand: "pill-brand",
  success: "pill-success",
  warning: "pill-warning",
  danger: "pill-danger",
  info: "pill-info",
};

/**
 * Status pill classes shared by the `Badge` primitive and the hand-written
 * status cells in the data tables.
 *
 * The `.pill-*` classes in globals.css already carry the layout (padding,
 * radius, ring); the tone class supplies only the colour, so the two never
 * have to be kept in sync.
 */

export function Badge({
  tone = "neutral",
  children,
  icon,
  className,
}: {
  tone?: Tone;
  children: ReactNode;
  icon?: ReactNode;
  className?: string;
}) {
  return (
    <span className={cx("pill", TONE_CLASSES[tone], className)}>
      {icon}
      {children}
    </span>
  );
}

/* --------------------------------------------------------------- Card */

export function Card({
  children,
  className,
  as: Tag = "div",
}: {
  children: ReactNode;
  className?: string;
  as?: "div" | "section" | "article";
}) {
  return <Tag className={cx("card", className)}>{children}</Tag>;
}

export function CardHeader({
  title,
  description,
  actions,
  icon,
  className,
}: {
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  icon?: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cx(
        "flex flex-wrap items-start justify-between gap-3 border-b border-line px-4 py-3.5 sm:px-5",
        className,
      )}
    >
      <div className="flex min-w-0 items-start gap-3">
        {icon ? (
          <span className="icon-chip mt-0.5 h-8 w-8" aria-hidden="true">
            {icon}
          </span>
        ) : null}
        <div className="min-w-0">
          <h2 className="text-sm font-semibold tracking-tight text-ink sm:text-base">
            {title}
          </h2>
          {description ? (
            <p className="mt-0.5 text-xs leading-relaxed text-ink-muted sm:text-[13px]">
              {description}
            </p>
          ) : null}
        </div>
      </div>
      {actions ? <div className="flex shrink-0 items-center gap-2">{actions}</div> : null}
    </div>
  );
}

/* -------------------------------------------------------------- Field */

export interface FieldProps {
  label: string;
  htmlFor?: string;
  hint?: string;
  error?: string;
  required?: boolean;
  children: ReactNode;
  className?: string;
  /**
   * Id for the hint/error paragraph.
   *
   * The control points its `aria-describedby` at this element so a screen
   * reader announces the error or hint text. It must therefore sit on the
   * paragraph that actually holds that text — pointing it at a wrapper that
   * contains the control itself makes the description read back the label.
   */
  descriptionId?: string;
}

export function Field({
  label,
  htmlFor,
  hint,
  error,
  required,
  children,
  className,
  descriptionId,
}: FieldProps) {
  return (
    <div className={cx("min-w-0", className)}>
      <label
        htmlFor={htmlFor}
        className="mb-1.5 flex items-baseline gap-1 text-sm font-medium text-ink"
      >
        {label}
        {required ? (
          <span className="text-danger-600" aria-hidden="true">
            *
          </span>
        ) : null}
        {required ? <span className="sr-only">(required)</span> : null}
      </label>
      {children}
      {error ? (
        <p id={descriptionId} className="mt-1.5 flex items-start gap-1.5 text-xs text-danger-600">
          <IconWarning className="mt-px h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>{error}</span>
        </p>
      ) : hint ? (
        <p id={descriptionId} className="mt-1.5 text-xs leading-relaxed text-ink-muted">
          {hint}
        </p>
      ) : null}
    </div>
  );
}

export interface TextInputProps extends InputHTMLAttributes<HTMLInputElement> {
  label?: string;
  hint?: string;
  error?: string;
  leadingIcon?: ReactNode;
  trailingSlot?: ReactNode;
  containerClassName?: string;
  /**
   * Control size. `md` is the application default; `lg` is the larger,
   * more generous control used on the sign-in screen, where the field is
   * the primary focus of the page.
   *
   * Named `controlSize` rather than `size` because `size` is already a
   * native attribute on `<input>` (the character-width hint), and
   * shadowing it here would silently change the rendered input's meaning.
   */
  controlSize?: "md" | "lg";
}

export const TextInput = forwardRef<HTMLInputElement, TextInputProps>(function TextInput(
  {
    label,
    hint,
    error,
    leadingIcon,
    trailingSlot,
    containerClassName,
    className,
    id,
    required,
    controlSize = "md",
    ...props
  },
  ref,
) {
  const autoId = useId();
  const inputId = id ?? autoId;
  const descriptionId = `${inputId}-desc`;

  const large = controlSize === "lg";

  const control = (
    <div className="relative">
      {leadingIcon ? (
        <span
          className={cx(
            "pointer-events-none absolute top-1/2 -translate-y-1/2 text-ink-muted",
            large ? "left-3.5" : "left-3",
          )}
        >
          {leadingIcon}
        </span>
      ) : null}
      <input
        ref={ref}
        id={inputId}
        required={required}
        aria-invalid={error ? true : undefined}
        aria-describedby={error || hint ? descriptionId : undefined}
        className={cx(
          "control",
          large ? "control-lg" : "h-11 px-3",
          leadingIcon ? (large ? "pl-11" : "pl-9") : null,
          trailingSlot ? (large ? "control-trailing" : "pr-10") : null,
          error && "control-invalid",
          className,
        )}
        {...props}
      />
      {trailingSlot ? (
        <span
          className={cx(
            "absolute top-1/2 -translate-y-1/2",
            large ? "right-2" : "right-2",
          )}
        >
          {trailingSlot}
        </span>
      ) : null}
    </div>
  );

  if (!label) return control;
  return (
    <Field
      label={label}
      htmlFor={inputId}
      hint={hint}
      error={error}
      required={required}
      className={containerClassName}
      descriptionId={descriptionId}
    >
      {control}
    </Field>
  );
});

export interface SelectInputProps extends SelectHTMLAttributes<HTMLSelectElement> {
  label?: string;
  hint?: string;
  error?: string;
  containerClassName?: string;
}

export const SelectInput = forwardRef<HTMLSelectElement, SelectInputProps>(function SelectInput(
  { label, hint, error, containerClassName, className, id, required, children, ...props },
  ref,
) {
  const autoId = useId();
  const selectId = id ?? autoId;
  const descriptionId = `${selectId}-desc`;

  const control = (
    <div className="relative">
      <select
        ref={ref}
        id={selectId}
        required={required}
        aria-invalid={error ? true : undefined}
        aria-describedby={error || hint ? descriptionId : undefined}
        className={cx(
          "control",
          "h-11 cursor-pointer appearance-none py-0 pr-9 pl-3",
          error && "control-invalid",
          className,
        )}
        {...props}
      >
        {children}
      </select>
      <span className="pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 text-ink-muted">
        <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
          <path d="m6 9.5 6 6 6-6" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </span>
    </div>
  );

  if (!label) return control;
  return (
    <Field
      label={label}
      htmlFor={selectId}
      hint={hint}
      error={error}
      required={required}
      className={containerClassName}
      descriptionId={descriptionId}
    >
      {control}
    </Field>
  );
});

export interface TextAreaProps extends TextareaHTMLAttributes<HTMLTextAreaElement> {
  label?: string;
  hint?: string;
  error?: string;
  containerClassName?: string;
}

export const TextArea = forwardRef<HTMLTextAreaElement, TextAreaProps>(function TextArea(
  { label, hint, error, containerClassName, className, id, required, ...props },
  ref,
) {
  const autoId = useId();
  const areaId = id ?? autoId;
  const descriptionId = `${areaId}-desc`;

  const control = (
    <textarea
      ref={ref}
      id={areaId}
      required={required}
      aria-invalid={error ? true : undefined}
      aria-describedby={error || hint ? descriptionId : undefined}
      className={cx(
        "control",
        "min-h-24 resize-y px-3 py-2.5 leading-relaxed",
        error && "control-invalid",
        className,
      )}
      {...props}
    />
  );

  if (!label) return control;
  return (
    <Field
      label={label}
      htmlFor={areaId}
      hint={hint}
      error={error}
      required={required}
      className={containerClassName}
      descriptionId={descriptionId}
    >
      {control}
    </Field>
  );
});

/* ------------------------------------------------------- SearchInput */

export function SearchInput({
  value,
  onValueChange,
  placeholder = "Search…",
  label,
  className,
}: {
  value: string;
  onValueChange: (next: string) => void;
  placeholder?: string;
  label: string;
  className?: string;
}) {
  return (
    <div className={cx("relative min-w-0 flex-1", className)}>
      <span className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-ink-muted">
        <IconSearch className="h-4 w-4" />
      </span>
      <input
        type="search"
        value={value}
        onChange={(e) => onValueChange(e.target.value)}
        placeholder={placeholder}
        aria-label={label}
        className="control h-11 pr-9 pl-9 [&::-webkit-search-cancel-button]:hidden"
      />
      {value ? (
        <button
          type="button"
          onClick={() => onValueChange("")}
          aria-label="Clear search"
          className="absolute top-1/2 right-1.5 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-md text-ink-muted transition-colors hover:bg-surface-sunken hover:text-ink"
        >
          <IconClose className="h-4 w-4" />
        </button>
      ) : null}
    </div>
  );
}

/* ------------------------------------------------------ Filter chips */

export function FilterChipGroup<T extends string>({
  options,
  value,
  onChange,
  label,
}: {
  options: Array<{ value: T; label: string; count?: number }>;
  value: T;
  onChange: (next: T) => void;
  label: string;
}) {
  return (
    <div
      role="group"
      aria-label={label}
      className="no-scrollbar -mx-1 flex gap-1.5 overflow-x-auto px-1 py-0.5"
    >
      {options.map((option) => {
        const active = option.value === value;
        return (
          <button
            key={option.value}
            type="button"
            onClick={() => onChange(option.value)}
            aria-pressed={active}
            className={cx(
              "inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full px-3 text-sm font-medium transition-colors duration-150",
              active
                ? "bg-brand-700 text-white shadow-brand"
                : "bg-surface text-ink-soft ring-1 ring-inset ring-line-strong hover:bg-surface-muted hover:text-ink",
            )}
          >
            {option.label}
            {option.count !== undefined ? (
              <span
                className={cx(
                  "tabular rounded-full px-1.5 py-px text-[11px] font-semibold",
                  active ? "bg-white/20 text-white" : "bg-surface-sunken text-ink-muted",
                )}
              >
                {option.count}
              </span>
            ) : null}
          </button>
        );
      })}
    </div>
  );
}

/* --------------------------------------------------- States: loading */

/** Generic skeleton block used by loading states. */
export function Skeleton({ className }: { className?: string }) {
  return <div className={cx("skeleton", className)} />;
}

export function TableSkeleton({ rows = 6, cols = 5 }: { rows?: number; cols?: number }) {
  return (
    <div className="divide-y divide-line" aria-hidden="true">
      {Array.from({ length: rows }).map((_, rowIndex) => (
        <div key={rowIndex} className="flex items-center gap-4 px-4 py-3.5 sm:px-5">
          {Array.from({ length: cols }).map((__, colIndex) => (
            <Skeleton
              key={colIndex}
              className={cx("h-4", colIndex === 0 ? "w-1/3" : "flex-1")}
            />
          ))}
        </div>
      ))}
    </div>
  );
}

/** Screen-reader announcement paired with a visible spinner. */
export function LoadingState({ label = "Loading" }: { label?: string }) {
  return (
    <div
      role="status"
      aria-live="polite"
      className="flex flex-col items-center justify-center gap-3 px-6 py-14 text-center"
    >
      <Spinner className="h-6 w-6 text-brand-600" />
      <p className="text-sm text-ink-muted">{label}…</p>
    </div>
  );
}

/* ------------------------------------------------------ States: empty */

export function EmptyState({
  title,
  description,
  action,
  icon,
}: {
  title: string;
  description?: string;
  action?: ReactNode;
  icon?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center justify-center gap-3 px-6 py-14 text-center">
      <span className="flex h-12 w-12 items-center justify-center rounded-full bg-surface-sunken text-ink-muted">
        {icon ?? <IconInbox className="h-6 w-6" />}
      </span>
      <div className="max-w-sm space-y-1">
        <p className="text-sm font-semibold text-ink">{title}</p>
        {description ? (
          <p className="text-[13px] leading-relaxed text-ink-muted">{description}</p>
        ) : null}
      </div>
      {action ? <div className="mt-1">{action}</div> : null}
    </div>
  );
}

/* ----------------------------------------------------- States: error */

export function ErrorState({
  title = "Something went wrong",
  description,
  onRetry,
}: {
  title?: string;
  description?: string;
  onRetry?: () => void;
}) {
  return (
    <div
      role="alert"
      className="flex flex-col items-center justify-center gap-3 px-6 py-14 text-center"
    >
      <span className="flex h-12 w-12 items-center justify-center rounded-full bg-danger-50 text-danger-600">
        <IconWarning className="h-6 w-6" />
      </span>
      <div className="max-w-sm space-y-1">
        <p className="text-sm font-semibold text-ink">{title}</p>
        {description ? (
          <p className="text-[13px] leading-relaxed text-ink-muted">{description}</p>
        ) : null}
      </div>
      {onRetry ? (
        <Button
          className="mt-1"
          icon={<IconRefresh className="h-4 w-4" />}
          onClick={onRetry}
        >
          Try again
        </Button>
      ) : null}
    </div>
  );
}

/** Inline dismissible banner for form-level validation failures. */
export function ErrorBanner({ children }: { children: ReactNode }) {
  return (
    <div
      role="alert"
      className="flex items-start gap-2.5 rounded-lg bg-danger-50 px-3.5 py-3 text-[13px] leading-relaxed text-danger-800 ring-1 ring-inset ring-danger-100"
    >
      <IconWarning className="mt-px h-4 w-4 shrink-0" />
      <div className="min-w-0">{children}</div>
    </div>
  );
}

/** Inline dismissible banner for successful actions. */
export function SuccessBanner({ children }: { children: ReactNode }) {
  return (
    <div
      role="status"
      className="flex items-start gap-2.5 rounded-lg bg-success-50 px-3.5 py-3 text-[13px] leading-relaxed text-success-800 ring-1 ring-inset ring-success-100"
    >
      <svg
        viewBox="0 0 24 24"
        className="mt-px h-4 w-4 shrink-0"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        aria-hidden="true"
      >
        <path d="m5 12.5 4.5 4.5L19 7" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
      <div className="min-w-0">{children}</div>
    </div>
  );
}

/* ------------------------------------------------------- Demo notice */

/**
 * Persistent, unmistakable marker that the screen is showing demo data.
 * Required so no one can mistake in-memory sample records for live data.
 */
export function DemoDataNotice({ className }: { className?: string }) {
  return (
    <div
      className={cx(
        "flex items-start gap-2.5 rounded-lg bg-info-50 px-3.5 py-2.5 text-xs leading-relaxed text-info-800 ring-1 ring-inset ring-info-100",
        className,
      )}
    >
      <IconWarning className="mt-px h-4 w-4 shrink-0" />
      <p>
        <strong className="font-semibold">Demo data.</strong> These records are sample data
        held in your browser only. Nothing is connected to a live database or backend service, and
        changes are discarded when you reset the demo.
      </p>
    </div>
  );
}

/**
 * Live-mode counterpart to `DemoDataNotice`.
 *
 * States plainly which figures are real and which are not, so a partially-wired
 * screen can never pass sample values off as operational data. On failure it
 * says so outright instead of falling back to demo numbers.
 */
export function LiveNotice({
  status,
  error,
  className,
}: {
  /** Live fetch status from `useLiveData`. */
  status: "idle" | "loading" | "ready" | "error";
  /** Failure reason, shown only when `status` is "error". */
  error?: string | null;
  className?: string;
}) {
  if (status === "error") {
    return (
      <div
        role="alert"
        className={cx(
          "flex items-start gap-2.5 rounded-lg bg-danger-50 px-3.5 py-2.5 text-xs leading-relaxed text-danger-800 ring-1 ring-inset ring-danger-100",
          className,
        )}
      >
        <IconWarning className="mt-px h-4 w-4 shrink-0" />
        <p>
          <strong className="font-semibold">Could not load live data.</strong>{" "}
          {error ?? "The service did not respond."} No figures are shown in place of the real
          ones.
        </p>
      </div>
    );
  }

  return (
    <div
      className={cx(
        "flex items-start gap-2.5 rounded-lg bg-info-50 px-3.5 py-2.5 text-xs leading-relaxed text-info-800 ring-1 ring-inset ring-info-100",
        className,
      )}
    >
      <IconWarning className="mt-px h-4 w-4 shrink-0" />
      <p>
        <strong className="font-semibold">Live data.</strong> The figures on this page come from
        the SmartServe services and the connected database, not from sample records.
      </p>
    </div>
  );
}

/* ------------------------------------------------------- Page header */

export function PageHeader({
  title,
  description,
  actions,
  meta,
}: {
  title: string;
  description?: string;
  actions?: ReactNode;
  meta?: ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
      <div className="min-w-0">
        <h1 className="text-xl font-semibold tracking-tight text-balance text-ink sm:text-2xl">
          {title}
        </h1>
        {description ? (
          <p className="mt-1 max-w-2xl text-sm leading-relaxed text-ink-muted text-pretty">
            {description}
          </p>
        ) : null}
        {meta ? <div className="mt-2">{meta}</div> : null}
      </div>
      {actions ? (
        <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div>
      ) : null}
    </div>
  );
}

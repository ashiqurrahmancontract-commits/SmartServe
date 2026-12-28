"use client";

/**
 * Modal dialog primitive.
 *
 * Every modal in SmartServe used to hand-roll its own scrim, panel, Escape
 * handling and body-scroll lock, which meant four slightly different
 * behaviours for the same interaction. This component owns that behaviour
 * once:
 *
 *  - the scrim and panel are the same in every dialog,
 *  - the panel enters with one short, quiet animation,
 *  - Escape and the scrim both close the dialog,
 *  - the body scroll is locked while it is open and restored on close,
 *  - focus moves into the dialog on open and returns to the trigger on close.
 *
 * On small screens the panel is a bottom sheet (thumb-reachable); from `sm`
 * up it is a centred card.
 */

import { useEffect, useId, useRef, type ReactNode } from "react";

import { IconClose } from "./icons";
import { cx } from "./primitives";

export interface DialogProps {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  description?: ReactNode;
  /** Extra affordances rendered beside the title, e.g. a status pill. */
  badge?: ReactNode;
  /** Panel width. `md` suits forms, `lg` suits wide tables. */
  size?: "md" | "lg" | "xl";
  children: ReactNode;
  /** Sticky footer, typically the Cancel / Save action pair. */
  footer?: ReactNode;
}

const SIZES: Record<NonNullable<DialogProps["size"]>, string> = {
  md: "sm:max-w-xl",
  lg: "sm:max-w-2xl",
  xl: "sm:max-w-4xl",
};

export function Dialog({
  open,
  onClose,
  title,
  description,
  badge,
  size = "md",
  children,
  footer,
}: DialogProps) {
  const titleId = useId();
  const panelRef = useRef<HTMLDivElement>(null);
  const previouslyFocused = useRef<HTMLElement | null>(null);

  // Escape closes, body scroll is locked, and focus is moved into the panel
  // on open and restored to the trigger on close.
  useEffect(() => {
    if (!open) return;

    previouslyFocused.current = document.activeElement as HTMLElement | null;

    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") onClose();
    }
    document.addEventListener("keydown", onKeyDown);

    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    // Focus the first focusable control so keyboard users start inside the
    // dialog rather than behind it.
    //
    // The panel's DOM order puts the header's close button before the body,
    // so a plain "first focusable" query lands on the dismiss control. That
    // is the wrong place to start: a keyboard user opening a form expects
    // the cursor in the first field, not on the button that throws the form
    // away. So the body's own fields are preferred, and the close button is
    // only used when the dialog holds no field to type into.
    const focusTimer = window.setTimeout(() => {
      const panel = panelRef.current;
      if (!panel) return;

      const body = panel.querySelector<HTMLElement>("[data-dialog-body]");
      const field = body?.querySelector<HTMLElement>(
        "input:not([type=hidden]):not([disabled]), select:not([disabled]), textarea:not([disabled])",
      );
      const fallback = panel.querySelector<HTMLElement>(
        "input:not([type=hidden]):not([disabled]), select:not([disabled]), textarea:not([disabled]), button:not([disabled])",
      );

      (field ?? fallback ?? panel).focus();
    }, 20);

    return () => {
      document.removeEventListener("keydown", onKeyDown);
      document.body.style.overflow = previous;
      window.clearTimeout(focusTimer);
      previouslyFocused.current?.focus?.();
    };
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center sm:p-6">
      <button
        type="button"
        onClick={onClose}
        aria-label="Close dialog"
        className="dialog-scrim"
      />

      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        className={cx(
          "dialog-panel enter-rise rounded-t-2xl sm:rounded-2xl",
          SIZES[size],
        )}
      >
        <div className="relative flex items-start justify-between gap-4 border-b border-line px-5 py-4">
          {/* A hairline of brand colour anchors the panel and separates the
              title from the body without adding another border. */}
          <span
            aria-hidden="true"
            className="absolute inset-x-0 top-0 h-0.5 bg-gradient-to-r from-brand-500 via-brand-400 to-transparent"
          />
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2.5">
              <h2 id={titleId} className="text-base font-semibold text-ink">
                {title}
              </h2>
              {badge}
            </div>
            {description ? (
              <p className="mt-0.5 text-[13px] leading-relaxed text-ink-muted">{description}</p>
            ) : null}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close dialog"
            className="-mt-1 -mr-2 flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-ink-muted transition-colors hover:bg-surface-muted hover:text-ink"
          >
            <IconClose className="h-5 w-5" />
          </button>
        </div>

        <div
          data-dialog-body
          className="scroll-slim min-h-0 flex-1 overflow-y-auto px-5 py-5"
        >
          {children}
        </div>

        {footer ? (
          <div className="flex items-center justify-end gap-2 border-t border-line bg-surface-muted px-5 py-3.5">
            {footer}
          </div>
        ) : null}
      </div>
    </div>
  );
}

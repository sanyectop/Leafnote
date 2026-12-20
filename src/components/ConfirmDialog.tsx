import { useEffect, useRef } from "react";
import type { ReactNode } from "react";
import { createPortal } from "react-dom";
import { cx } from "../lib/utils";

interface ConfirmDialogProps {
  open: boolean;
  title: string;
  description?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  tone?: "danger" | "primary";
  icon?: ReactNode;
  onConfirm: () => void;
  onCancel: () => void;
}

export function ConfirmDialog({
  open,
  title,
  description,
  confirmLabel = "确认",
  cancelLabel = "取消",
  tone = "danger",
  icon,
  onConfirm,
  onCancel,
}: ConfirmDialogProps) {
  const cancelRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onCancel();
      }
      if (event.key === "Enter") {
        event.preventDefault();
        onConfirm();
      }
    };
    window.addEventListener("keydown", handleKey);
    const focusTimer = window.setTimeout(() => cancelRef.current?.focus(), 30);
    return () => {
      window.removeEventListener("keydown", handleKey);
      window.clearTimeout(focusTimer);
    };
  }, [open, onCancel, onConfirm]);

  if (!open) return null;
  const host = document.getElementById("overlay-root");
  if (!host) return null;

  return createPortal(
    <div
      className="dialog-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onCancel();
      }}
    >
      <div className="dialog" role="alertdialog" aria-modal="true" aria-label={title}>
        <div className={cx("dialog-icon", `tone-${tone}`)} aria-hidden="true">
          {icon}
        </div>
        <h2 className="dialog-title">{title}</h2>
        {description && <p className="dialog-desc">{description}</p>}
        <div className="dialog-actions">
          <button type="button" ref={cancelRef} className="dlg-btn ghost" onClick={onCancel}>
            {cancelLabel}
          </button>
          <button type="button" className={cx("dlg-btn", tone)} onClick={onConfirm}>
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>,
    host,
  );
}

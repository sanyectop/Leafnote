import { AlertCircle, CheckCircle2, Info } from "lucide-react";
import type { ToastTone } from "../lib/types";
import { cx } from "../lib/utils";

export interface ToastData {
  id: number;
  title: string;
  detail?: string;
  tone: ToastTone;
}

export function Toast({ toast }: { toast: ToastData | null }) {
  return (
    <div className="toast-region" aria-live="polite" aria-atomic="true">
      {toast && (
        <div key={toast.id} className={cx("toast", `tone-${toast.tone}`)} role="status">
          <span className="toast-icon" aria-hidden="true">
            {toast.tone === "success" ? (
              <CheckCircle2 size={14} strokeWidth={2.2} />
            ) : toast.tone === "danger" ? (
              <AlertCircle size={14} strokeWidth={2.2} />
            ) : (
              <Info size={14} strokeWidth={2.2} />
            )}
          </span>
          <span className="toast-text">
            <span className="toast-title">{toast.title}</span>
            {toast.detail && <span className="toast-detail">{toast.detail}</span>}
          </span>
        </div>
      )}
    </div>
  );
}

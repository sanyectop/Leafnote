import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Leaf, Minimize2, Power, X } from "lucide-react";

interface ClosePromptDialogProps {
  onStay: (remember: boolean) => void;
  onQuit: (remember: boolean) => void;
  onCancel: () => void;
}

/** 点击关闭按钮（或系统关闭）时的询问弹窗：常驻任务栏或直接退出。 */
export function ClosePromptDialog({ onStay, onQuit, onCancel }: ClosePromptDialogProps) {
  const [remember, setRemember] = useState(false);
  const dialogRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const timer = window.setTimeout(() => dialogRef.current?.focus({ preventScroll: true }), 40);
    return () => window.clearTimeout(timer);
  }, []);

  useEffect(() => {
    const handleKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      onCancel();
    };
    window.addEventListener("keydown", handleKey, true);
    return () => window.removeEventListener("keydown", handleKey, true);
  }, [onCancel]);

  const host = document.getElementById("overlay-root");
  if (!host) return null;

  return createPortal(
    <div
      className="dialog-backdrop close-prompt-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onCancel();
      }}
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        className="close-prompt"
        role="dialog"
        aria-modal="true"
        aria-label="关闭 Leafnote"
      >
        <div className="close-prompt-head">
          <span className="close-prompt-glyph" aria-hidden="true">
            <Leaf size={16} strokeWidth={2} />
          </span>
          <div className="close-prompt-heading">
            <h2 className="close-prompt-title">是否常驻任务栏？</h2>
            <p className="close-prompt-sub">关闭窗口前，请选择 Leafnote 的去向</p>
          </div>
          <button
            type="button"
            className="close-prompt-close"
            onClick={onCancel}
            aria-label="取消并返回应用"
            title="取消"
          >
            <X size={14} strokeWidth={2.1} />
          </button>
        </div>

        <p className="close-prompt-desc">
          选择「常驻任务栏」后，窗口会隐藏到系统托盘并在后台继续运行，可通过托盘图标或全局快捷键随时唤出；选择「直接退出」会保存内容并结束后台进程。
        </p>

        <label className="close-prompt-remember">
          <input
            type="checkbox"
            checked={remember}
            onChange={(event) => setRemember(event.target.checked)}
          />
          <span>记住我的选择（可在设置中修改）</span>
        </label>

        <div className="close-prompt-actions">
          <button type="button" className="cp-btn ghost" onClick={() => onQuit(remember)}>
            <Power size={13} strokeWidth={2.1} />
            直接退出
          </button>
          <button type="button" className="cp-btn tray" onClick={() => onStay(remember)}>
            <Minimize2 size={13.5} strokeWidth={2.2} />
            常驻任务栏
          </button>
        </div>
      </div>
    </div>,
    host,
  );
}

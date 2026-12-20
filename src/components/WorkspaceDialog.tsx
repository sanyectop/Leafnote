import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { LayoutGrid } from "lucide-react";
import type { WorkspaceType } from "../lib/types";
import { WORKSPACE_TYPES } from "../lib/workspaces";
import { cx } from "../lib/utils";

interface WorkspaceDialogProps {
  open: boolean;
  mode: "create" | "edit";
  initialTitle: string;
  initialType: WorkspaceType;
  initialDescription: string;
  saving?: boolean;
  onSave: (title: string, type: WorkspaceType, description: string) => void;
  onCancel: () => void;
}

export function WorkspaceDialog({
  open,
  mode,
  initialTitle,
  initialType,
  initialDescription,
  saving = false,
  onSave,
  onCancel,
}: WorkspaceDialogProps) {
  const [title, setTitle] = useState(initialTitle);
  const [type, setType] = useState<WorkspaceType>(initialType);
  const [description, setDescription] = useState(initialDescription);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    setTitle(initialTitle);
    setType(initialType);
    setDescription(initialDescription);
    const timer = window.setTimeout(() => {
      inputRef.current?.focus();
      inputRef.current?.select();
    }, 40);
    return () => window.clearTimeout(timer);
  }, [open, initialTitle, initialType, initialDescription]);

  useEffect(() => {
    if (!open) return;
    const handleKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || saving) return;
      event.preventDefault();
      onCancel();
    };
    window.addEventListener("keydown", handleKey);
    return () => window.removeEventListener("keydown", handleKey);
  }, [open, saving, onCancel]);

  if (!open) return null;
  const host = document.getElementById("overlay-root");
  if (!host) return null;
  const isCreate = mode === "create";

  return createPortal(
    <div
      className="dialog-backdrop workspace-dialog-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !saving) onCancel();
      }}
    >
      <form
        className="workspace-dialog"
        role="dialog"
        aria-modal="true"
        aria-label={isCreate ? "新建工作区" : "编辑工作区"}
        onSubmit={(event) => {
          event.preventDefault();
          if (!saving) onSave(title, type, description);
        }}
      >
        <div className="workspace-dialog-head">
          <span className="workspace-dialog-icon" aria-hidden="true">
            <LayoutGrid size={15} strokeWidth={1.9} />
          </span>
          <div className="workspace-dialog-heading">
            <h2 className="workspace-dialog-title">{isCreate ? "新建工作区" : "编辑工作区"}</h2>
            <p className="workspace-dialog-sub">
              {isCreate ? "每个工作区对应文档目录下的一个独立文件夹" : "修改标题、项目类型与简介"}
            </p>
          </div>
        </div>

        <label className="workspace-field">
          <span className="workspace-field-label">标题</span>
          <input
            ref={inputRef}
            className="workspace-dialog-input"
            value={title}
            onChange={(event) => setTitle(event.target.value)}
            placeholder="给工作区起个名字"
            maxLength={36}
            aria-label="工作区标题"
            spellCheck={false}
            disabled={saving}
          />
        </label>

        <div className="workspace-field">
          <span className="workspace-field-label">项目类型</span>
          <div className="workspace-type-grid" role="radiogroup" aria-label="项目类型">
            {WORKSPACE_TYPES.map((option) => {
              const selected = type === option.value;
              return (
                <button
                  key={option.value}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  className={cx("ws-tag", "ws-type-option", selected && "is-selected")}
                  data-type={option.value}
                  onClick={() => setType(option.value)}
                  disabled={saving}
                >
                  <span className="ws-tag-dot" aria-hidden="true" />
                  {option.label}
                </button>
              );
            })}
          </div>
        </div>

        <label className="workspace-field">
          <span className="workspace-field-label">简介</span>
          <textarea
            className="workspace-dialog-textarea"
            value={description}
            onChange={(event) => setDescription(event.target.value)}
            placeholder="一句话介绍这个工作区…"
            maxLength={160}
            rows={3}
            aria-label="工作区简介"
            disabled={saving}
          />
        </label>

        <div className="workspace-dialog-actions">
          <button type="button" className="dlg-btn ghost" onClick={onCancel} disabled={saving}>
            取消
          </button>
          <button type="submit" className="dlg-btn primary" disabled={saving}>
            {saving ? "保存中…" : isCreate ? "创建工作区" : "保存"}
          </button>
        </div>
      </form>
    </div>,
    host,
  );
}

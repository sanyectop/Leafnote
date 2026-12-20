import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { FolderKanban, Trash2 } from "lucide-react";

interface ProjectDialogProps {
  open: boolean;
  mode: "create" | "edit";
  initialTitle: string;
  milestoneCount: number;
  onSave: (title: string) => void;
  onDelete?: () => void;
  onCancel: () => void;
}

export function ProjectDialog({
  open,
  mode,
  initialTitle,
  milestoneCount,
  onSave,
  onDelete,
  onCancel,
}: ProjectDialogProps) {
  const [title, setTitle] = useState(initialTitle);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    setTitle(initialTitle);
    const timer = window.setTimeout(() => {
      inputRef.current?.focus();
      inputRef.current?.select();
    }, 40);
    return () => window.clearTimeout(timer);
  }, [open, initialTitle]);

  useEffect(() => {
    if (!open) return;
    const handleKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      onCancel();
    };
    window.addEventListener("keydown", handleKey);
    return () => window.removeEventListener("keydown", handleKey);
  }, [open, onCancel]);

  if (!open) return null;
  const host = document.getElementById("overlay-root");
  if (!host) return null;

  const isCreate = mode === "create";

  return createPortal(
    <div
      className="dialog-backdrop project-dialog-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onCancel();
      }}
    >
      <form
        className="project-dialog"
        role="dialog"
        aria-modal="true"
        aria-label={isCreate ? "新建项目" : "编辑项目"}
        onSubmit={(event) => {
          event.preventDefault();
          onSave(title);
        }}
      >
        <div className="project-dialog-head">
          <span className="project-dialog-icon" aria-hidden="true">
            <FolderKanban size={15} strokeWidth={1.9} />
          </span>
          <div className="project-dialog-heading">
            <h2 className="project-dialog-title">{isCreate ? "新建项目" : "编辑项目"}</h2>
            <p className="project-dialog-sub">
              {isCreate ? "给路线图起一个项目名，再为它定里程碑" : `包含 ${milestoneCount} 个里程碑`}
            </p>
          </div>
          {!isCreate && onDelete && (
            <button
              type="button"
              className="icon-btn ghost-danger"
              title="删除项目"
              aria-label="删除项目"
              onClick={onDelete}
            >
              <Trash2 size={13} strokeWidth={1.9} />
            </button>
          )}
        </div>
        <input
          ref={inputRef}
          className="project-dialog-input"
          value={title}
          onChange={(event) => setTitle(event.target.value)}
          placeholder="给项目起个名字"
          maxLength={24}
          aria-label="项目名称"
          spellCheck={false}
        />
        <div className="project-dialog-actions">
          <button type="button" className="dlg-btn ghost" onClick={onCancel}>
            取消
          </button>
          <button type="submit" className="dlg-btn primary">
            {isCreate ? "创建项目" : "保存"}
          </button>
        </div>
      </form>
    </div>,
    host,
  );
}

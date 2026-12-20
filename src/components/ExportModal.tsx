import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  AlertCircle,
  Archive,
  ChevronLeft,
  ChevronRight,
  Download,
  FolderDown,
  LoaderCircle,
  NotebookPen,
  X,
} from "lucide-react";
import { markdownExcerpt } from "../lib/markdown";
import type { Note } from "../lib/types";
import { cx } from "../lib/utils";

interface ExportModalProps {
  notes: Note[];
  onClose: () => void;
  onExportAll: () => Promise<void>;
  onExportNote: (note: Note) => Promise<void>;
}

type ExportStep = "choose" | "notes";

function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === "string") return error;
  return "导出失败，请稍后重试";
}

export function ExportModal({ notes, onClose, onExportAll, onExportNote }: ExportModalProps) {
  const [step, setStep] = useState<ExportStep>("choose");
  const [busy, setBusy] = useState<"all" | string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const dialogRef = useRef<HTMLDivElement>(null);

  const sortedNotes = [...notes].sort(
    (a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime(),
  );

  useEffect(() => {
    const timer = window.setTimeout(() => dialogRef.current?.focus({ preventScroll: true }), 40);
    return () => window.clearTimeout(timer);
  }, [step]);

  useEffect(() => {
    const handleKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || busy) return;
      event.preventDefault();
      event.stopPropagation();
      onClose();
    };
    window.addEventListener("keydown", handleKey, true);
    return () => window.removeEventListener("keydown", handleKey, true);
  }, [busy, onClose]);

  const handleExportAll = async () => {
    if (busy) return;
    setError(null);
    setBusy("all");
    try {
      await onExportAll();
      onClose();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(null);
    }
  };

  const handleExportNote = async (note: Note) => {
    if (busy) return;
    setError(null);
    setBusy(note.id);
    try {
      await onExportNote(note);
      onClose();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(null);
    }
  };

  const goToNotes = () => {
    if (busy) return;
    setError(null);
    setStep("notes");
  };

  const goBack = () => {
    if (busy) return;
    setError(null);
    setStep("choose");
  };

  const host = document.getElementById("overlay-root");
  if (!host) return null;

  return createPortal(
    <div
      className="dialog-backdrop export-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !busy) onClose();
      }}
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        className="export-dialog"
        role="dialog"
        aria-modal="true"
        aria-label="导出备份"
      >
        {step === "choose" ? (
          <>
            <div className="export-head">
              <span className="export-glyph" aria-hidden="true">
                <Download size={15} strokeWidth={2} />
              </span>
              <div className="export-head-text">
                <h2 className="export-title">导出备份</h2>
                <p className="export-sub">选择要导出的内容</p>
              </div>
              <button
                type="button"
                className="export-close"
                onClick={onClose}
                disabled={Boolean(busy)}
                aria-label="关闭"
                title="关闭"
              >
                <X size={14} strokeWidth={2.1} />
              </button>
            </div>

            <div className="export-body" key="choose">
              <button
                type="button"
                className="export-option"
                onClick={() => {
                  void handleExportAll();
                }}
                disabled={Boolean(busy)}
              >
                <span className="export-option-icon all" aria-hidden="true">
                  <Archive size={15.5} strokeWidth={1.9} />
                </span>
                <span className="export-option-text">
                  <span className="export-option-title">全部数据</span>
                  <span className="export-option-desc">全部工作区、手记、路线图、图表与设置 · JSON</span>
                </span>
                <span className="export-option-arrow" aria-hidden="true">
                  {busy === "all" ? (
                    <LoaderCircle className="spin" size={14} strokeWidth={2} />
                  ) : (
                    <ChevronRight size={14} strokeWidth={2} />
                  )}
                </span>
              </button>

              <button
                type="button"
                className="export-option"
                onClick={goToNotes}
                disabled={Boolean(busy)}
              >
                <span className="export-option-icon note" aria-hidden="true">
                  <NotebookPen size={15.5} strokeWidth={1.9} />
                </span>
                <span className="export-option-text">
                  <span className="export-option-title">单个笔记</span>
                  <span className="export-option-desc">选择一篇手记，导出为 Markdown</span>
                </span>
                <span className="export-option-arrow" aria-hidden="true">
                  <ChevronRight size={14} strokeWidth={2} />
                </span>
              </button>

              {error && (
                <p className="export-error" role="alert">
                  <AlertCircle size={12} strokeWidth={2} />
                  <span>{error}</span>
                </p>
              )}
            </div>

            <div className="export-foot">
              <FolderDown size={11} strokeWidth={2} aria-hidden="true" />
              导出文件将保存到系统「下载」文件夹
            </div>
          </>
        ) : (
          <>
            <div className="export-head">
              <button
                type="button"
                className="export-back"
                onClick={goBack}
                disabled={Boolean(busy)}
                aria-label="返回上一步"
                title="返回"
              >
                <ChevronLeft size={16} strokeWidth={2.1} />
              </button>
              <div className="export-head-text">
                <h2 className="export-title">选择笔记</h2>
                <p className="export-sub">
                  {sortedNotes.length > 0
                    ? `共 ${sortedNotes.length} 篇 · 导出为 Markdown 文件`
                    : "导出为 Markdown 文件"}
                </p>
              </div>
              <button
                type="button"
                className="export-close"
                onClick={onClose}
                disabled={Boolean(busy)}
                aria-label="关闭"
                title="关闭"
              >
                <X size={14} strokeWidth={2.1} />
              </button>
            </div>

            <div className="export-body" key="notes">
              {sortedNotes.length === 0 ? (
                <div className="export-empty">
                  <span className="export-empty-icon" aria-hidden="true">
                    <NotebookPen size={16} strokeWidth={1.8} />
                  </span>
                  <span className="export-empty-title">还没有可导出的笔记</span>
                  <span className="export-empty-desc">
                    回到随手记写下第一篇手记后，再来这里导出。
                  </span>
                </div>
              ) : (
                <div className="export-note-list" role="list" aria-label="选择要导出的笔记">
                  {sortedNotes.map((note, index) => {
                    const title = note.title.trim() || "无题手记";
                    const excerpt = markdownExcerpt(note.content, 36);
                    const isBusy = busy === note.id;
                    return (
                      <button
                        key={note.id}
                        type="button"
                        role="listitem"
                        className="export-note-row"
                        onClick={() => {
                          void handleExportNote(note);
                        }}
                        disabled={Boolean(busy)}
                        title={`导出「${title}」为 Markdown`}
                      >
                        <span className="export-note-index" aria-hidden="true">
                          {String(index + 1).padStart(2, "0")}
                        </span>
                        <span className="export-note-text">
                          <span className="export-note-title">{title}</span>
                          <span className={cx("export-note-excerpt", !excerpt && "is-empty")}>
                            {excerpt || "空白笔记"}
                          </span>
                        </span>
                        <span className="export-note-arrow" aria-hidden="true">
                          {isBusy ? (
                            <LoaderCircle className="spin" size={13} strokeWidth={2} />
                          ) : (
                            <ChevronRight size={13} strokeWidth={2} />
                          )}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}

              {error && (
                <p className="export-error" role="alert">
                  <AlertCircle size={12} strokeWidth={2} />
                  <span>{error}</span>
                </p>
              )}
            </div>

            <div className="export-foot">
              <FolderDown size={11} strokeWidth={2} aria-hidden="true" />
              导出文件将保存到系统「下载」文件夹
            </div>
          </>
        )}
      </div>
    </div>,
    host,
  );
}

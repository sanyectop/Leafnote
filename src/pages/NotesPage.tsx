import { useEffect, useRef, useState } from "react";
import { Plus, Sprout, Trash2 } from "lucide-react";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { MarkdownEditor } from "../components/MarkdownEditor";
import type { Note, PageProps } from "../lib/types";
import { cx, formatIsoDay, formatTodayLabel, nowIso, uid } from "../lib/utils";

export function NotesPage({ state, update, notify, flush, saveStatus }: PageProps) {
  const notes = state.notes;
  const activeNote = notes.find((note) => note.id === state.activeNoteId) ?? notes[0] ?? null;
  const [pendingDelete, setPendingDelete] = useState<Note | null>(null);
  const railRef = useRef<HTMLDivElement>(null);
  const titleRef = useRef<HTMLInputElement>(null);
  const focusTitleRef = useRef(false);

  useEffect(() => {
    const active = railRef.current?.querySelector<HTMLElement>('[data-active="true"]');
    active?.scrollIntoView({ behavior: "smooth", block: "nearest", inline: "nearest" });
  }, [activeNote?.id, notes.length]);

  // 鼠标滚轮上下滚动时，将纵向滚轮转换成顶部手记栏的横向左右滚动（触控板横向手势保持原生）。
  useEffect(() => {
    const rail = railRef.current;
    if (!rail) return;
    const handleWheel = (event: WheelEvent) => {
      if (Math.abs(event.deltaY) <= Math.abs(event.deltaX)) return;
      if (rail.scrollWidth <= rail.clientWidth + 1) return;
      event.preventDefault();
      const unit =
        event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? rail.clientWidth : 1;
      rail.scrollLeft += event.deltaY * unit;
    };
    rail.addEventListener("wheel", handleWheel, { passive: false });
    return () => rail.removeEventListener("wheel", handleWheel);
  }, [notes.length]);

  useEffect(() => {
    if (focusTitleRef.current && titleRef.current) {
      focusTitleRef.current = false;
      titleRef.current.focus();
      titleRef.current.select();
    }
  }, [activeNote?.id]);

  const selectNote = (id: string) => {
    if (id === activeNote?.id) return;
    update((prev) => (prev.activeNoteId === id ? prev : { ...prev, activeNoteId: id }));
  };

  const createNote = () => {
    const id = uid("note");
    const now = nowIso();
    const newNote: Note = {
      id,
      title: "",
      content: "",
      createdAt: now,
      updatedAt: now,
    };
    focusTitleRef.current = true;
    update((prev) => ({
      ...prev,
      notes: [...prev.notes, newNote],
      activeNoteId: id,
    }));
  };

  const patchActive = (patch: Partial<Note>) => {
    if (!activeNote) return;
    const id = activeNote.id;
    update((prev) => ({
      ...prev,
      notes: prev.notes.map((note) =>
        note.id === id ? { ...note, ...patch, updatedAt: nowIso() } : note,
      ),
    }));
  };

  const confirmDelete = () => {
    if (!pendingDelete) return;
    const target = pendingDelete;
    const index = notes.findIndex((note) => note.id === target.id);
    const remaining = notes.filter((note) => note.id !== target.id);
    const nextActive =
      remaining[Math.min(index, remaining.length - 1)]?.id ?? remaining[0]?.id ?? null;
    update((prev) => ({
      ...prev,
      notes: prev.notes.filter((note) => note.id !== target.id),
      activeNoteId: prev.activeNoteId === target.id ? nextActive : prev.activeNoteId,
    }));
    setPendingDelete(null);
    notify({
      title: "手记已移除",
      detail: target.title.trim() ? `「${target.title.trim()}」已离开花园` : "空白手记已清理",
      tone: "default",
    });
  };

  const saveLabel =
    saveStatus === "saving" ? "保存中" : saveStatus === "error" ? "未保存" : "已保存";

  return (
    <section className="page notes-page" aria-label="随手记">
      <header className="page-head">
        <div className="page-head-text">
          <div className="page-title-line">
            <h1 className="page-title">随手记</h1>
            <span className="page-index">01</span>
          </div>
          <p className="page-sub">{formatTodayLabel()}</p>
        </div>
        <button
          type="button"
          className="add-btn"
          onClick={createNote}
          title="新建手记"
          aria-label="新建手记"
        >
          <Plus size={15} strokeWidth={2.6} />
        </button>
      </header>

      <div className="notes-body">
        {notes.length > 0 && (
          <div className="note-rail" ref={railRef} role="tablist" aria-label="手记列表">
            {notes.map((note, index) => {
              const isActive = note.id === activeNote?.id;
              return (
                <button
                  key={note.id}
                  type="button"
                  role="tab"
                  aria-selected={isActive}
                  data-active={isActive}
                  className={cx("note-pill", isActive && "is-active")}
                  onClick={() => selectNote(note.id)}
                  title={note.title.trim() || "无题手记"}
                >
                  <span className="note-pill-index">{String(index + 1).padStart(2, "0")}</span>
                  <span className="note-pill-title">{note.title.trim() || "无题手记"}</span>
                </button>
              );
            })}
          </div>
        )}

        {activeNote ? (
          <article className="note-card" key={activeNote.id}>
            <div className="note-head">
              <input
                ref={titleRef}
                className="note-title-input"
                value={activeNote.title}
                onChange={(event) => patchActive({ title: event.target.value })}
                onBlur={() => {
                  void flush();
                }}
                placeholder="无题手记"
                maxLength={48}
                aria-label="手记标题"
                spellCheck={false}
              />
              <span
                className={cx("save-state", `is-${saveStatus}`)}
                title={`上次编辑：${formatIsoDay(activeNote.updatedAt)}`}
              >
                <span className="save-dot" />
                {saveLabel}
              </span>
              <button
                type="button"
                className="icon-btn ghost-danger"
                title="删除手记"
                aria-label="删除这篇手记"
                onClick={() => setPendingDelete(activeNote)}
              >
                <Trash2 size={13} strokeWidth={1.9} />
              </button>
            </div>
            <MarkdownEditor
              key={activeNote.id}
              initialContent={activeNote.content}
              placeholder="写下一句此刻的念头… 试试输入 ## 或 **加粗**"
              onChange={(content) => patchActive({ content })}
              onBlur={() => {
                void flush();
              }}
            />
          </article>
        ) : (
          <div className="empty-card">
            <div className="empty-art">
              <Sprout size={22} strokeWidth={1.7} />
            </div>
            <h2 className="empty-title">花园还是空的</h2>
            <p className="empty-desc">种下第一篇手记，让念头有一个落脚的地方。</p>
            <button type="button" className="btn-primary" onClick={createNote}>
              <Plus size={13} strokeWidth={2.4} />
              写第一篇手记
            </button>
          </div>
        )}
      </div>

      <ConfirmDialog
        open={Boolean(pendingDelete)}
        title="删除这篇手记？"
        description={
          pendingDelete
            ? `「${pendingDelete.title.trim() || "无题手记"}」将被永久移除，无法找回。`
            : undefined
        }
        confirmLabel="删除"
        tone="danger"
        icon={<Trash2 size={16} strokeWidth={1.9} />}
        onConfirm={confirmDelete}
        onCancel={() => setPendingDelete(null)}
      />
    </section>
  );
}

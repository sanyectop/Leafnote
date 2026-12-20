import { useState } from "react";
import { FolderOpen, LayoutGrid, Pencil, Plus, Trash2 } from "lucide-react";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { WorkspaceDialog } from "../components/WorkspaceDialog";
import { api } from "../lib/api";
import { normalizeState } from "../lib/seed";
import type { PageId, PageProps, WorkspaceContent, WorkspaceMeta, WorkspaceType } from "../lib/types";
import { cx, uid } from "../lib/utils";
import {
  DEFAULT_WORKSPACE_TITLE,
  workspaceDisplayTitle,
  workspaceTypeLabel,
} from "../lib/workspaces";

interface WorkspacesPageProps extends PageProps {
  onNavigate: (page: PageId) => void;
}

type WorkspaceDialogState = { mode: "create" } | { mode: "edit"; id: string };

function errorText(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === "string") return error;
  return "请稍后重试";
}

export function WorkspacesPage({ state, update, notify, flush, onNavigate }: WorkspacesPageProps) {
  const workspaces = state.workspaces;
  const activeId = state.activeWorkspaceId;
  const [dialog, setDialog] = useState<WorkspaceDialogState | null>(null);
  const [dialogSaving, setDialogSaving] = useState(false);
  const [pendingDelete, setPendingDelete] = useState<WorkspaceMeta | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const editingWorkspace =
    dialog?.mode === "edit"
      ? workspaces.find((workspace) => workspace.id === dialog.id) ?? null
      : null;

  const openCreate = () => {
    if (busyId) return;
    setDialog({ mode: "create" });
  };

  const openEdit = (workspace: WorkspaceMeta) => {
    if (busyId) return;
    setDialog({ mode: "edit", id: workspace.id });
  };

  const handleSave = async (title: string, type: WorkspaceType, description: string) => {
    if (!dialog || dialogSaving) return;
    const cleanTitle = title.trim() || DEFAULT_WORKSPACE_TITLE;
    setDialogSaving(true);
    try {
      if (dialog.mode === "create") {
        const meta = await api.createWorkspace(uid("ws"), cleanTitle, type, description);
        update((prev) => ({ ...prev, workspaces: [...prev.workspaces, meta] }));
        await flush();
        setDialog(null);
        notify({
          title: "工作区已创建",
          detail: `「${workspaceDisplayTitle(meta)}」· ${workspaceTypeLabel(meta.type)}`,
          tone: "success",
        });
      } else {
        const target = state.workspaces.find((workspace) => workspace.id === dialog.id);
        if (!target) {
          setDialog(null);
          return;
        }
        const updated = await api.updateWorkspace(target, cleanTitle, type, description);
        update((prev) => ({
          ...prev,
          workspaces: prev.workspaces.map((workspace) =>
            workspace.id === updated.id ? updated : workspace,
          ),
        }));
        await flush();
        setDialog(null);
        notify({
          title: "工作区已更新",
          detail: `「${workspaceDisplayTitle(updated)}」`,
          tone: "success",
        });
      }
    } catch (error) {
      notify({
        title: dialog.mode === "create" ? "创建工作区失败" : "保存工作区失败",
        detail: errorText(error),
        tone: "danger",
      });
    } finally {
      setDialogSaving(false);
    }
  };

  const handleSwitch = async (workspace: WorkspaceMeta) => {
    if (busyId) return;
    const title = workspaceDisplayTitle(workspace);
    if (workspace.id === activeId) {
      notify({
        title: `已切换到「${title}」`,
        detail: "当前已经是这个工作区",
        tone: "success",
      });
      onNavigate("notes");
      return;
    }
    setBusyId(workspace.id);
    try {
      await flush();
      const content = await api.loadWorkspace(workspace.id, workspace.folder);
      setBusyId(null);
      update((prev) =>
        normalizeState({
          ...prev,
          notes: content.notes,
          activeNoteId: content.activeNoteId,
          roadmapProjects: content.roadmapProjects,
          activeProjectId: content.activeProjectId,
          graph: content.graph,
          activeWorkspaceId: workspace.id,
        }),
      );
      await flush();
      notify({
        title: `已切换到「${title}」`,
        detail: "已载入该工作区的手记、路线图与图表",
        tone: "success",
      });
      onNavigate("notes");
    } catch (error) {
      setBusyId(null);
      notify({
        title: "切换工作区失败",
        detail: errorText(error),
        tone: "danger",
      });
    }
  };

  const requestDelete = (workspace: WorkspaceMeta) => {
    if (busyId) return;
    if (workspaces.length <= 1) {
      notify({
        title: "至少保留一个工作区",
        detail: "请先新建另一个工作区后再删除",
        tone: "default",
      });
      return;
    }
    setPendingDelete(workspace);
  };

  const confirmDelete = async () => {
    const target = pendingDelete;
    if (!target || busyId) return;
    setPendingDelete(null);
    setBusyId(target.id);
    const title = workspaceDisplayTitle(target);
    const wasActive = target.id === activeId;
    const index = workspaces.findIndex((workspace) => workspace.id === target.id);
    const remaining = workspaces.filter((workspace) => workspace.id !== target.id);
    try {
      await flush();
      let nextActive: WorkspaceMeta | null = null;
      let nextContent: WorkspaceContent | null = null;
      if (wasActive) {
        nextActive = remaining[Math.min(index, remaining.length - 1)] ?? remaining[0] ?? null;
        if (nextActive) nextContent = await api.loadWorkspace(nextActive.id, nextActive.folder);
      }
      await api.deleteWorkspace(target.id, target.folder);
      if (wasActive && nextActive && nextContent) {
        const activeTarget = nextActive;
        const activeContent = nextContent;
        update((prev) =>
          normalizeState({
            ...prev,
            notes: activeContent.notes,
            activeNoteId: activeContent.activeNoteId,
            roadmapProjects: activeContent.roadmapProjects,
            activeProjectId: activeContent.activeProjectId,
            graph: activeContent.graph,
            workspaces: remaining,
            activeWorkspaceId: activeTarget.id,
          }),
        );
      } else {
        update((prev) => ({
          ...prev,
          workspaces: prev.workspaces.filter((workspace) => workspace.id !== target.id),
        }));
      }
      await flush();
      setBusyId(null);
      notify({
        title: "工作区已删除",
        detail:
          wasActive && nextActive
            ? `「${title}」及其文件夹已移除，已切换到「${workspaceDisplayTitle(nextActive)}」`
            : `「${title}」及其文件夹已移除`,
        tone: "default",
      });
    } catch (error) {
      setBusyId(null);
      notify({
        title: "删除工作区失败",
        detail: errorText(error),
        tone: "danger",
      });
    }
  };

  return (
    <section className="page workspaces-page" aria-label="工作区">
      <header className="page-head">
        <div className="page-head-text">
          <div className="page-title-line">
            <h1 className="page-title">工作区</h1>
            <span className="page-index">04</span>
          </div>
          <p className="page-sub">
            {workspaces.length === 0
              ? "创建第一个项目工作区"
              : `共 ${workspaces.length} 个工作区 · 文档目录存储`}
          </p>
        </div>
        <button
          type="button"
          className="add-btn"
          onClick={openCreate}
          title="新建工作区"
          aria-label="新建工作区"
        >
          <Plus size={15} strokeWidth={2.6} />
        </button>
      </header>

      <div className="workspaces-body">
        {workspaces.length === 0 ? (
          <div className="empty-card workspace-empty">
            <div className="empty-art">
              <LayoutGrid size={22} strokeWidth={1.7} />
            </div>
            <h2 className="empty-title">还没有工作区</h2>
            <p className="empty-desc">新建一个工作区，把不同项目的手记分开存放。</p>
            <button type="button" className="btn-primary" onClick={openCreate}>
              <Plus size={13} strokeWidth={2.4} />
              新建工作区
            </button>
          </div>
        ) : (
          <div className="workspace-list" role="list" aria-label="工作区列表">
            {workspaces.map((workspace, index) => {
              const title = workspaceDisplayTitle(workspace);
              const active = workspace.id === activeId;
              const busy = busyId === workspace.id;
              const disabled = busyId !== null;
              const description = workspace.description.trim();
              return (
                <article
                  key={workspace.id}
                  role="listitem"
                  data-type={workspace.type}
                  className={cx("workspace-card", active && "is-active", busy && "is-busy")}
                >
                  <button
                    type="button"
                    className="workspace-card-main"
                    onClick={() => void handleSwitch(workspace)}
                    disabled={disabled}
                    title={active ? `当前工作区：${title}` : `切换到「${title}」`}
                  >
                    <div className="workspace-card-top">
                      <span className="ws-tag" data-type={workspace.type}>
                        <span className="ws-tag-dot" aria-hidden="true" />
                        {workspaceTypeLabel(workspace.type)}
                      </span>
                      {active && (
                        <span className="ws-current-badge">
                          <span className="ws-current-dot" aria-hidden="true" />
                          当前
                        </span>
                      )}
                      <span className="workspace-card-index">
                        {String(index + 1).padStart(2, "0")}
                      </span>
                    </div>
                    <h2 className="workspace-card-title">{title}</h2>
                    <p className={cx("workspace-card-desc", !description && "is-empty")}>
                      {description || "暂无简介"}
                    </p>
                  </button>
                  <div className="workspace-card-actions">
                    <button
                      type="button"
                      className="ws-icon-btn"
                      title="编辑工作区"
                      aria-label={`编辑工作区 ${title}`}
                      disabled={disabled}
                      onClick={() => openEdit(workspace)}
                    >
                      <Pencil size={12.5} strokeWidth={1.9} />
                    </button>
                    <button
                      type="button"
                      className="ws-icon-btn danger"
                      title="删除工作区"
                      aria-label={`删除工作区 ${title}`}
                      disabled={disabled}
                      onClick={() => requestDelete(workspace)}
                    >
                      <Trash2 size={12.5} strokeWidth={1.9} />
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
        )}
        <p className="workspaces-hint">
          <FolderOpen size={10} strokeWidth={2} aria-hidden="true" />
          文件夹：文档 / Leafnote Workspaces
        </p>
      </div>

      <WorkspaceDialog
        open={Boolean(dialog)}
        mode={dialog?.mode === "edit" ? "edit" : "create"}
        initialTitle={editingWorkspace?.title ?? ""}
        initialType={editingWorkspace?.type ?? "software"}
        initialDescription={editingWorkspace?.description ?? ""}
        saving={dialogSaving}
        onSave={(title, type, description) => void handleSave(title, type, description)}
        onCancel={() => {
          if (!dialogSaving) setDialog(null);
        }}
      />

      <ConfirmDialog
        open={Boolean(pendingDelete)}
        title="删除工作区？"
        description={
          pendingDelete
            ? `「${workspaceDisplayTitle(pendingDelete)}」及其文件夹中的全部手记、路线图与图表将被永久删除，无法找回。${
                pendingDelete.id === activeId ? " 删除后会自动切换到相邻工作区。" : ""
              }`
            : undefined
        }
        confirmLabel="删除"
        cancelLabel="取消"
        tone="danger"
        icon={<Trash2 size={16} strokeWidth={1.9} />}
        onConfirm={() => void confirmDelete()}
        onCancel={() => setPendingDelete(null)}
      />
    </section>
  );
}

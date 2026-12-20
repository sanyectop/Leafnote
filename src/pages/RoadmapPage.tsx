import { useEffect, useRef, useState } from "react";
import {
  ArrowLeft,
  CalendarDays,
  Check,
  FolderKanban,
  ListChecks,
  Pencil,
  Plus,
  Route,
  Sprout,
  Trash2,
} from "lucide-react";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { MarkdownEditor } from "../components/MarkdownEditor";
import { ProjectDialog } from "../components/ProjectDialog";
import { STATUS_META, STATUS_ORDER } from "../lib/meta";
import { countTasks, markdownExcerpt } from "../lib/markdown";
import type {
  Milestone,
  MilestoneStatus,
  PageProps,
  RoadmapProject,
} from "../lib/types";
import { cx, dateOffset, formatTargetDate, nowIso, uid } from "../lib/utils";

type ProjectDialogState = { mode: "create" } | { mode: "edit"; id: string };

export function RoadmapPage({ state, update, notify, flush }: PageProps) {
  const projects = state.roadmapProjects;
  const activeProject =
    projects.find((project) => project.id === state.activeProjectId) ?? projects[0] ?? null;
  const milestones = activeProject?.milestones ?? [];

  const [editingId, setEditingId] = useState<string | null>(null);
  const [pendingDelete, setPendingDelete] = useState<{ id: string; title: string } | null>(null);
  const [projectDialog, setProjectDialog] = useState<ProjectDialogState | null>(null);
  const [pendingDeleteProject, setPendingDeleteProject] = useState<RoadmapProject | null>(null);
  const editTitleRef = useRef<HTMLInputElement>(null);
  const railRef = useRef<HTMLDivElement>(null);

  const editing = milestones.find((item) => item.id === editingId) ?? null;
  const editingIndex = editing ? milestones.findIndex((item) => item.id === editing.id) : -1;

  const doneCount = milestones.filter((item) => item.status === "done").length;
  const doingCount = milestones.filter((item) => item.status === "doing").length;
  const percent = milestones.length === 0 ? 0 : Math.round((doneCount / milestones.length) * 100);

  const projectDialogProject =
    projectDialog?.mode === "edit"
      ? projects.find((project) => project.id === projectDialog.id) ?? null
      : null;

  useEffect(() => {
    const active = railRef.current?.querySelector<HTMLElement>('[data-active="true"]');
    active?.scrollIntoView({ behavior: "smooth", block: "nearest", inline: "nearest" });
  }, [activeProject?.id, projects.length]);

  useEffect(() => {
    if (!editingId) return;
    const timer = window.setTimeout(() => {
      const input = editTitleRef.current;
      if (input && input.value.trim() === "") input.focus();
    }, 80);
    return () => window.clearTimeout(timer);
  }, [editingId]);

  useEffect(() => {
    if (!editingId) return;
    const handleKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || pendingDelete) return;
      event.preventDefault();
      setEditingId(null);
    };
    window.addEventListener("keydown", handleKey);
    return () => window.removeEventListener("keydown", handleKey);
  }, [editingId, pendingDelete]);

  const updateProject = (projectId: string, updater: (project: RoadmapProject) => RoadmapProject) => {
    update((prev) => ({
      ...prev,
      roadmapProjects: prev.roadmapProjects.map((project) =>
        project.id === projectId ? updater(project) : project,
      ),
    }));
  };

  const patchMilestone = (id: string, patch: Partial<Milestone>) => {
    if (!activeProject) return;
    const projectId = activeProject.id;
    const stamp = nowIso();
    updateProject(projectId, (project) => ({
      ...project,
      updatedAt: stamp,
      milestones: project.milestones.map((item) =>
        item.id === id ? { ...item, ...patch, updatedAt: stamp } : item,
      ),
    }));
  };

  const addMilestone = () => {
    if (!activeProject) {
      openCreateProject();
      return;
    }
    const projectId = activeProject.id;
    const id = uid("mile");
    const stamp = nowIso();
    const next: Milestone = {
      id,
      title: "",
      content: "",
      status: "todo",
      targetDate: dateOffset(14),
      createdAt: stamp,
      updatedAt: stamp,
    };
    updateProject(projectId, (project) => ({
      ...project,
      milestones: [...project.milestones, next],
      updatedAt: stamp,
    }));
    setEditingId(id);
  };

  const setStatus = (milestone: Milestone, status: MilestoneStatus) => {
    if (milestone.status === status) return;
    patchMilestone(milestone.id, { status });
  };

  const confirmDelete = () => {
    if (!pendingDelete) return;
    const target = pendingDelete;
    const projectId = activeProject?.id;
    setPendingDelete(null);
    if (editingId === target.id) setEditingId(null);
    if (!projectId) return;
    updateProject(projectId, (project) => ({
      ...project,
      milestones: project.milestones.filter((item) => item.id !== target.id),
      updatedAt: nowIso(),
    }));
    notify({
      title: "里程碑已移除",
      detail: target.title.trim() ? `「${target.title.trim()}」已从项目中移除` : "空白里程碑已清理",
      tone: "default",
    });
  };

  const selectProject = (id: string) => {
    if (id === activeProject?.id) return;
    setEditingId(null);
    update((prev) => (prev.activeProjectId === id ? prev : { ...prev, activeProjectId: id }));
  };

  const openCreateProject = () => {
    setEditingId(null);
    setProjectDialog({ mode: "create" });
  };

  const openEditProject = (project: RoadmapProject) => {
    setEditingId(null);
    setProjectDialog({ mode: "edit", id: project.id });
  };

  const saveProjectDialog = (rawTitle: string) => {
    if (!projectDialog) return;
    const title = rawTitle.trim();
    if (projectDialog.mode === "create") {
      const id = uid("project");
      const stamp = nowIso();
      const next: RoadmapProject = {
        id,
        title,
        milestones: [],
        createdAt: stamp,
        updatedAt: stamp,
      };
      setProjectDialog(null);
      setEditingId(null);
      update((prev) => ({
        ...prev,
        roadmapProjects: [...prev.roadmapProjects, next],
        activeProjectId: id,
      }));
      notify({
        title: "已创建项目",
        detail: title ? `「${title}」已加入路线图` : "空白项目已创建，可随时重命名",
        tone: "success",
      });
      return;
    }

    const targetId = projectDialog.id;
    setProjectDialog(null);
    update((prev) => ({
      ...prev,
      roadmapProjects: prev.roadmapProjects.map((project) =>
        project.id === targetId ? { ...project, title, updatedAt: nowIso() } : project,
      ),
    }));
    void flush();
  };

  const requestDeleteProject = (project: RoadmapProject) => {
    setProjectDialog(null);
    setPendingDeleteProject(project);
  };

  const confirmDeleteProject = () => {
    if (!pendingDeleteProject) return;
    const target = pendingDeleteProject;
    const index = projects.findIndex((project) => project.id === target.id);
    const remaining = projects.filter((project) => project.id !== target.id);
    const nextActive =
      remaining[Math.min(index, remaining.length - 1)]?.id ?? remaining[0]?.id ?? null;
    setPendingDeleteProject(null);
    setEditingId(null);
    update((prev) => ({
      ...prev,
      roadmapProjects: prev.roadmapProjects.filter((project) => project.id !== target.id),
      activeProjectId:
        prev.activeProjectId === target.id ? nextActive : prev.activeProjectId ?? nextActive,
    }));
    notify({
      title: "项目已移除",
      detail: target.title.trim()
        ? `「${target.title.trim()}」及其 ${target.milestones.length} 个里程碑已移除`
        : "空白项目已清理",
      tone: "default",
    });
  };

  const handleAdd = () => {
    if (activeProject) addMilestone();
    else openCreateProject();
  };

  const preview = (milestone: Milestone) => {
    const excerpt = markdownExcerpt(milestone.content, 46);
    return excerpt || "还没有写下计划，点开补充一些细节…";
  };

  return (
    <section className="page roadmap-page" aria-label="路线图">
      <header className="page-head">
        <div className="page-head-text">
          <div className="page-title-line">
            <h1 className="page-title">路线图</h1>
            <span className="page-index">02</span>
          </div>
          <p className="page-sub">
            {!activeProject
              ? "创建项目，把想做的事装进去"
              : milestones.length === 0
                ? "为这个项目定下第一个里程碑"
                : `${doingCount} 个进行中 · ${milestones.length} 个里程碑`}
          </p>
        </div>
        <button
          type="button"
          className="add-btn"
          onClick={handleAdd}
          title={activeProject ? "新建里程碑" : "新建项目"}
          aria-label={activeProject ? "新建里程碑" : "新建项目"}
        >
          <Plus size={15} strokeWidth={2.6} />
        </button>
      </header>

      <div className="roadmap-body">
        {activeProject ? (
          <>
            <div className="progress-card">
              <div className="progress-main">
                <div className="progress-label">
                  <Sprout size={12} strokeWidth={2.1} />
                  <span className="progress-label-text">
                    <span>生长进度</span>
                    <span className="progress-label-en">GROWTH</span>
                  </span>
                </div>
                <div className="progress-number">
                  <span className="progress-value">{percent}</span>
                  <span className="progress-unit">%</span>
                </div>
              </div>
              <div className="progress-stats">
                <div className="progress-stat">
                  <strong className="progress-done">{doneCount}</strong>
                  <span>/ {milestones.length} 达成</span>
                </div>
                <div className="progress-stat">
                  <strong className="progress-doing">{doingCount}</strong>
                  <span>进行中</span>
                </div>
              </div>
              <div className="progress-track-row">
                <div
                  className="progress-bar"
                  role="progressbar"
                  aria-label="当前项目完成度"
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={percent}
                >
                  <span className="progress-fill" style={{ width: `${percent}%` }} />
                </div>
              </div>
            </div>

            <div className="project-rail-row">
              <div
                className="note-rail project-rail"
                ref={railRef}
                role="tablist"
                aria-label="项目列表"
              >
                {projects.map((project, index) => {
                  const isActive = project.id === activeProject.id;
                  const title = project.title.trim() || "未命名项目";
                  return (
                    <button
                      key={project.id}
                      type="button"
                      role="tab"
                      aria-selected={isActive}
                      data-active={isActive}
                      className={cx("note-pill project-pill", isActive && "is-active")}
                      onClick={() => selectProject(project.id)}
                      onDoubleClick={() => openEditProject(project)}
                      title={`${title} · 双击编辑项目`}
                    >
                      <span className="note-pill-index">
                        {String(index + 1).padStart(2, "0")}
                      </span>
                      <span className="note-pill-title">{title}</span>
                    </button>
                  );
                })}
              </div>
              <button
                type="button"
                className="note-pill project-tool-pill"
                onClick={openCreateProject}
                title="新建项目"
                aria-label="新建项目"
              >
                <Plus size={12} strokeWidth={2.4} />
              </button>
              <button
                type="button"
                className="note-pill project-tool-pill"
                onClick={() => openEditProject(activeProject)}
                title="编辑当前项目"
                aria-label="编辑当前项目"
              >
                <Pencil size={11.5} strokeWidth={2} />
              </button>
            </div>

            {milestones.length > 0 ? (
              <div className="timeline" role="list">
                {milestones.map((milestone, index) => {
                  const tasks = countTasks(milestone.content);
                  const statusMeta = STATUS_META[milestone.status];
                  return (
                    <div
                      key={milestone.id}
                      className={cx("timeline-item", `status-${milestone.status}`)}
                      role="listitem"
                    >
                      <span
                        className={cx("timeline-marker", `status-${milestone.status}`)}
                        aria-hidden="true"
                      >
                        {milestone.status === "done" ? (
                          <Check size={10.5} strokeWidth={3} />
                        ) : milestone.status === "doing" ? (
                          <span className="marker-pulse" />
                        ) : (
                          <span className="marker-num">
                            {String(index + 1).padStart(2, "0")}
                          </span>
                        )}
                      </span>
                      <button
                        type="button"
                        className={cx("milestone-card", `status-${milestone.status}`)}
                        onClick={() => setEditingId(milestone.id)}
                        aria-label={`编辑里程碑：${milestone.title.trim() || "未命名里程碑"}`}
                      >
                        <div className="milestone-top">
                          <span className="milestone-title">
                            {milestone.title.trim() || "未命名里程碑"}
                          </span>
                          <span className={cx("status-chip", `status-${milestone.status}`)}>
                            <span className="chip-dot" />
                            {statusMeta.label}
                          </span>
                        </div>
                        <p
                          className={cx(
                            "milestone-preview",
                            !milestone.content.trim() && "is-empty",
                          )}
                        >
                          {preview(milestone)}
                        </p>
                        <div className="milestone-meta">
                          <span className="meta-item mono">
                            M{String(index + 1).padStart(2, "0")}
                          </span>
                          {milestone.targetDate && (
                            <span className="meta-item">
                              <CalendarDays size={9.5} strokeWidth={2} />
                              {formatTargetDate(milestone.targetDate)}
                            </span>
                          )}
                          {tasks.total > 0 && (
                            <span className="meta-item">
                              <ListChecks size={9.5} strokeWidth={2} />
                              {tasks.done}/{tasks.total}
                            </span>
                          )}
                        </div>
                      </button>
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className="empty-card compact">
                <div className="empty-art">
                  <Route size={22} strokeWidth={1.7} />
                </div>
                <h2 className="empty-title">这个项目还没有里程碑</h2>
                <p className="empty-desc">为它定下第一个里程碑，一步一步把它种出来。</p>
                <button type="button" className="btn-primary" onClick={addMilestone}>
                  <Plus size={13} strokeWidth={2.4} />
                  定第一个里程碑
                </button>
              </div>
            )}
          </>
        ) : (
          <div className="empty-card">
            <div className="empty-art">
              <FolderKanban size={22} strokeWidth={1.7} />
            </div>
            <h2 className="empty-title">还没有项目</h2>
            <p className="empty-desc">先创建一个项目，再为它定下一个个里程碑。</p>
            <button type="button" className="btn-primary" onClick={openCreateProject}>
              <Plus size={13} strokeWidth={2.4} />
              创建第一个项目
            </button>
          </div>
        )}
      </div>

      {editing && (
        <div className="focus-overlay" role="dialog" aria-modal="true" aria-label="编辑里程碑">
          <div className="focus-bar">
            <button
              type="button"
              className="icon-btn soft"
              onClick={() => {
                setEditingId(null);
                void flush();
              }}
              title="返回路线图"
              aria-label="返回路线图"
            >
              <ArrowLeft size={15} strokeWidth={2.1} />
            </button>
            <div className="focus-bar-title">
              <span className="focus-bar-en">MILESTONE</span>
              <span className="focus-bar-index">
                M{String(editingIndex + 1).padStart(2, "0")}
              </span>
            </div>
            <button
              type="button"
              className="icon-btn ghost-danger"
              onClick={() => setPendingDelete({ id: editing.id, title: editing.title })}
              title="删除里程碑"
              aria-label="删除里程碑"
            >
              <Trash2 size={13.5} strokeWidth={1.9} />
            </button>
          </div>

          <div className="detail-card">
            <div className="detail-title-row">
              <span className={cx("detail-kind-dot", `status-${editing.status}`)} aria-hidden="true" />
              <input
                ref={editTitleRef}
                className="detail-title-input"
                value={editing.title}
                onChange={(event) => patchMilestone(editing.id, { title: event.target.value })}
                onBlur={() => {
                  void flush();
                }}
                placeholder="这个阶段想完成什么？"
                maxLength={48}
                aria-label="里程碑标题"
                spellCheck={false}
              />
            </div>
            <div className="detail-meta-row">
              <div className="segmented status-seg" role="group" aria-label="里程碑状态">
                {STATUS_ORDER.map((status) => (
                  <button
                    key={status}
                    type="button"
                    className={cx("seg-btn", `status-${status}`, editing.status === status && "is-active")}
                    aria-pressed={editing.status === status}
                    onClick={() => setStatus(editing, status)}
                  >
                    <span className="seg-dot" />
                    {STATUS_META[status].label}
                  </button>
                ))}
              </div>
              <label className="date-field" title="目标日期">
                <CalendarDays size={11} strokeWidth={2} />
                <input
                  type="date"
                  value={editing.targetDate}
                  onChange={(event) =>
                    patchMilestone(editing.id, { targetDate: event.target.value })
                  }
                  aria-label="目标日期"
                />
              </label>
            </div>
            <MarkdownEditor
              key={editing.id}
              initialContent={editing.content}
              placeholder="写下计划、拆解步骤，或列一份可以勾选的清单…"
              onChange={(content) => patchMilestone(editing.id, { content })}
              onBlur={() => {
                void flush();
              }}
            />
          </div>
        </div>
      )}

      <ProjectDialog
        open={Boolean(projectDialog)}
        mode={projectDialog?.mode ?? "create"}
        initialTitle={projectDialogProject?.title ?? ""}
        milestoneCount={projectDialogProject?.milestones.length ?? 0}
        onSave={saveProjectDialog}
        onDelete={
          projectDialogProject ? () => requestDeleteProject(projectDialogProject) : undefined
        }
        onCancel={() => setProjectDialog(null)}
      />

      <ConfirmDialog
        open={Boolean(pendingDelete)}
        title="删除这个里程碑？"
        description={
          pendingDelete
            ? `「${pendingDelete.title.trim() || "未命名里程碑"}」及其计划将被永久移除。`
            : undefined
        }
        confirmLabel="删除"
        tone="danger"
        icon={<Trash2 size={16} strokeWidth={1.9} />}
        onConfirm={confirmDelete}
        onCancel={() => setPendingDelete(null)}
      />

      <ConfirmDialog
        open={Boolean(pendingDeleteProject)}
        title="删除这个项目？"
        description={
          pendingDeleteProject
            ? `「${pendingDeleteProject.title.trim() || "未命名项目"}」及其 ${pendingDeleteProject.milestones.length} 个里程碑将被永久移除。`
            : undefined
        }
        confirmLabel="删除"
        tone="danger"
        icon={<Trash2 size={16} strokeWidth={1.9} />}
        onConfirm={confirmDeleteProject}
        onCancel={() => setPendingDeleteProject(null)}
      />
    </section>
  );
}

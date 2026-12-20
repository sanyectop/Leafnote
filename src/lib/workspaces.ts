import type { WorkspaceContent, WorkspaceMeta, WorkspaceType } from "./types";
import { nowIso } from "./utils";

export interface WorkspaceTypeOption {
  value: WorkspaceType;
  label: string;
}

export const WORKSPACE_TYPES: WorkspaceTypeOption[] = [
  { value: "software", label: "软件" },
  { value: "article", label: "文章" },
  { value: "video", label: "视频" },
  { value: "game", label: "游戏" },
  { value: "design", label: "设计" },
  { value: "study", label: "学习" },
  { value: "life", label: "生活" },
  { value: "other", label: "其他" },
];

export const WORKSPACE_TYPE_VALUES: WorkspaceType[] = WORKSPACE_TYPES.map((item) => item.value);

export const DEFAULT_WORKSPACE_TITLE = "未命名工作区";

export function isWorkspaceType(value: unknown): value is WorkspaceType {
  return typeof value === "string" && (WORKSPACE_TYPE_VALUES as string[]).includes(value);
}

export function workspaceTypeLabel(type: WorkspaceType | string | null | undefined): string {
  const found = WORKSPACE_TYPES.find((item) => item.value === type);
  return found?.label ?? "其他";
}

export function workspaceDisplayTitle(meta: Pick<WorkspaceMeta, "title"> | null | undefined): string {
  const title = meta?.title?.trim() ?? "";
  return title || DEFAULT_WORKSPACE_TITLE;
}

/** 将标题转为适合 Windows 文件夹的名称（仅用于浏览器预览兜底，原生端由 Rust 分配唯一文件夹）。 */
export function browserWorkspaceFolder(title: string): string {
  const cleaned = title
    .trim()
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, " ")
    .replace(/\s+/g, " ")
    .replace(/^[.\s]+|[.\s]+$/g, "")
    .slice(0, 40)
    .trim();
  return cleaned || DEFAULT_WORKSPACE_TITLE;
}

export function normalizeWorkspaceMeta(raw: Partial<WorkspaceMeta> | null | undefined): WorkspaceMeta | null {
  if (!raw || typeof raw.id !== "string" || !raw.id.trim()) return null;
  const now = nowIso();
  const title = typeof raw.title === "string" ? raw.title : "";
  const createdAt = typeof raw.createdAt === "string" && raw.createdAt ? raw.createdAt : now;
  const updatedAt = typeof raw.updatedAt === "string" && raw.updatedAt ? raw.updatedAt : createdAt;
  const folder =
    typeof raw.folder === "string" && raw.folder.trim()
      ? raw.folder.trim()
      : browserWorkspaceFolder(title);
  return {
    id: raw.id,
    folder,
    title,
    type: isWorkspaceType(raw.type) ? raw.type : "other",
    description: typeof raw.description === "string" ? raw.description : "",
    createdAt,
    updatedAt,
  };
}

export function createEmptyWorkspaceContent(): WorkspaceContent {
  return {
    version: 1,
    notes: [],
    activeNoteId: null,
    roadmapProjects: [],
    activeProjectId: null,
    graph: {
      nodes: [],
      edges: [],
      panX: 0,
      panY: 0,
      slotOrientation: "vertical",
    },
  };
}

export function pickWorkspaceContent(
  source: Partial<WorkspaceContent> | null | undefined,
): WorkspaceContent {
  const empty = createEmptyWorkspaceContent();
  if (!source) return empty;
  return {
    version: 1,
    notes: Array.isArray(source.notes) ? source.notes : [],
    activeNoteId: source.activeNoteId ?? null,
    roadmapProjects: Array.isArray(source.roadmapProjects) ? source.roadmapProjects : [],
    activeProjectId: source.activeProjectId ?? null,
    graph: source.graph ?? empty.graph,
  };
}

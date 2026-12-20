export type PageId = "notes" | "roadmap" | "graph" | "workspaces" | "settings";

export type WorkspaceType =
  | "software"
  | "article"
  | "video"
  | "game"
  | "design"
  | "study"
  | "life"
  | "other";

export interface WorkspaceMeta {
  id: string;
  /** 对应「文档\Leafnote Workspaces」下的工作区文件夹名。 */
  folder: string;
  title: string;
  type: WorkspaceType;
  description: string;
  createdAt: string;
  updatedAt: string;
}

export type ThemeMode = "light" | "dark" | "auto";
export type EditorSize = "sm" | "md" | "lg";
export type CloseAction = "ask" | "tray" | "quit";
export type SlotOrientation = "vertical" | "horizontal";
export type MilestoneStatus = "todo" | "doing" | "done";
export type NodeKind = "idea" | "action" | "resource" | "question";

export interface Note {
  id: string;
  title: string;
  content: string;
  createdAt: string;
  updatedAt: string;
}

export interface Milestone {
  id: string;
  title: string;
  content: string;
  status: MilestoneStatus;
  targetDate: string;
  createdAt: string;
  updatedAt: string;
}

export interface RoadmapProject {
  id: string;
  title: string;
  milestones: Milestone[];
  createdAt: string;
  updatedAt: string;
}

export interface GraphNode {
  id: string;
  title: string;
  content: string;
  kind: NodeKind;
  x: number;
  y: number;
  createdAt: string;
  updatedAt: string;
}

export interface GraphEdge {
  id: string;
  from: string;
  to: string;
  createdAt: string;
}

export interface GraphData {
  nodes: GraphNode[];
  edges: GraphEdge[];
  /** 无限画布视角偏移（世界坐标 → 视口坐标）。 */
  panX: number;
  panY: number;
  /** 连线槽位布局：vertical = 上进下出（默认）；horizontal = 左进右出。 */
  slotOrientation: SlotOrientation;
}

export interface Settings {
  theme: ThemeMode;
  editorSize: EditorSize;
  alwaysOnTop: boolean;
  /** 全局显示 / 隐藏快捷键，例如 "Ctrl+Alt+R"。 */
  shortcut: string;
  /** 点击关闭按钮（或系统关闭）时的处理方式。 */
  closeAction: CloseAction;
  /** 静默启动：启动时不显示主窗口，仅在托盘后台运行。 */
  silentStart: boolean;
  /** 开机启动：登录 Windows 后自动启动。 */
  autoStart: boolean;
}

/** 单个工作区文件夹内保存的内容（沿用原有存储结构，不含全局设置）。 */
export interface WorkspaceContent {
  version: number;
  notes: Note[];
  activeNoteId: string | null;
  /** 路线图项目：每个项目都有独立的里程碑列表与生长进度。 */
  roadmapProjects: RoadmapProject[];
  activeProjectId: string | null;
  graph: GraphData;
}

export interface AppState extends WorkspaceContent {
  settings: Settings;
  workspaces: WorkspaceMeta[];
  activeWorkspaceId: string;
}

export type WebDavMode = "standard" | "zotero";

export interface WebDavConfig {
  url: string;
  username: string;
  password: string;
  lastSyncAt: string | null;
  lastMode: WebDavMode | null;
  localHash: string | null;
  remoteHash: string | null;
  lastError: string | null;
}

export interface WebDavTestResult {
  mode: WebDavMode;
  endpoint: string;
}

export interface SyncSummary {
  workspaces: number;
  notes: number;
  projects: number;
  milestones: number;
  nodes: number;
  latestUpdatedAt: string | null;
}

/** 云端同步中的单个完整工作区（元数据 + 内容）。 */
export interface SyncWorkspacePayload extends WorkspaceContent {
  id: string;
  title: string;
  type: WorkspaceType;
  description: string;
  createdAt: string;
  updatedAt: string;
}

/** 参与 WebDAV 云同步的内容：全部工作区（不含本机设置与 WebDAV 凭据）。 */
export interface SyncPayload {
  activeWorkspaceId: string | null;
  workspaces: SyncWorkspacePayload[];
}

export type WebDavSyncAction = "uploaded" | "downloaded" | "up_to_date" | "conflict";

export interface WebDavSyncResult {
  action: WebDavSyncAction;
  mode: WebDavMode;
  syncedAt: string | null;
  payload: SyncPayload | null;
  local: SyncSummary | null;
  remote: SyncSummary | null;
  remoteUpdatedAt: string | null;
}

export type SaveStatus = "idle" | "saving" | "saved" | "error";

export type ToastTone = "default" | "success" | "danger";

export interface NotifyOptions {
  title: string;
  detail?: string;
  tone?: ToastTone;
}

export type Notify = (options: NotifyOptions) => void;

export type UpdateState = (updater: (prev: AppState) => AppState) => void;

export interface PageProps {
  state: AppState;
  update: UpdateState;
  notify: Notify;
  flush: () => Promise<void>;
  saveStatus: SaveStatus;
}

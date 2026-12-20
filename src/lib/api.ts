import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { createSeedState, normalizeState } from "./seed";
import type {
  AppState,
  Note,
  SyncPayload,
  WebDavConfig,
  WebDavSyncResult,
  WebDavTestResult,
  WorkspaceContent,
  WorkspaceMeta,
  WorkspaceType,
} from "./types";
import {
  browserWorkspaceFolder,
  createEmptyWorkspaceContent,
  normalizeWorkspaceMeta,
  pickWorkspaceContent,
} from "./workspaces";

const STORAGE_KEY = "leafnote.state.v1";
const WEBDAV_STORAGE_KEY = "leafnote.webdav.v1";
const WORKSPACE_STORAGE_PREFIX = "leafnote.workspace.v1.";
let browserShortcut: string | null = null;

function browserReadJson<T>(key: string): T | null {
  try {
    const raw = window.localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

function browserWriteWorkspaceContent(workspaceId: string, content: WorkspaceContent): void {
  window.localStorage.setItem(
    `${WORKSPACE_STORAGE_PREFIX}${workspaceId}`,
    JSON.stringify(pickWorkspaceContent(content)),
  );
}

function browserReadWorkspaceContent(workspaceId: string): WorkspaceContent | null {
  const raw = browserReadJson<Partial<WorkspaceContent>>(`${WORKSPACE_STORAGE_PREFIX}${workspaceId}`);
  if (!raw) return null;
  return pickWorkspaceContent(raw);
}

function browserWorkspaceContentFor(state: AppState, meta: WorkspaceMeta): WorkspaceContent {
  if (meta.id === state.activeWorkspaceId) return pickWorkspaceContent(state);
  return browserReadWorkspaceContent(meta.id) ?? createEmptyWorkspaceContent();
}

function browserBuildBackup(state: AppState) {
  const workspaces = state.workspaces.map((meta) => ({
    id: meta.id,
    folder: meta.folder,
    title: meta.title,
    type: meta.type,
    description: meta.description,
    createdAt: meta.createdAt,
    updatedAt: meta.updatedAt,
    content: browserWorkspaceContentFor(state, meta),
  }));
  return {
    format: "leafnote-backup",
    version: 2,
    exportedAt: Date.now(),
    settings: state.settings,
    activeWorkspaceId: state.activeWorkspaceId,
    workspaces,
  };
}

function browserBuildSyncPayload(state: AppState): SyncPayload {
  const workspaces = state.workspaces.map((meta) => ({
    id: meta.id,
    title: meta.title,
    type: meta.type,
    description: meta.description,
    createdAt: meta.createdAt,
    updatedAt: meta.updatedAt,
    ...browserWorkspaceContentFor(state, meta),
  }));
  const activeWorkspaceId = workspaces.some((item) => item.id === state.activeWorkspaceId)
    ? state.activeWorkspaceId
    : workspaces[0]?.id ?? null;
  return { activeWorkspaceId, workspaces };
}

function browserNormalizeWebdavUrl(input: string): string {
  const trimmed = input.trim();
  if (!trimmed) throw new Error("请填写 WebDAV 服务器地址");
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    throw new Error("服务器地址格式无效，请输入完整的 http(s):// 地址");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error("服务器地址需以 http:// 或 https:// 开头");
  }
  if (!url.hostname) throw new Error("服务器地址缺少主机名");
  url.username = "";
  url.password = "";
  url.search = "";
  url.hash = "";
  if (!url.pathname.endsWith("/")) url.pathname += "/";
  return url.toString();
}

function browserLoadWebdavConfig(): WebDavConfig | null {
  try {
    const raw = window.localStorage.getItem(WEBDAV_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<WebDavConfig>;
    if (!parsed || typeof parsed.url !== "string" || !parsed.url) return null;
    return {
      url: parsed.url,
      username: parsed.username ?? "",
      password: parsed.password ?? "",
      lastSyncAt: parsed.lastSyncAt ?? null,
      lastMode: parsed.lastMode === "zotero" ? "zotero" : parsed.lastMode === "standard" ? "standard" : null,
      localHash: parsed.localHash ?? null,
      remoteHash: parsed.remoteHash ?? null,
      lastError: parsed.lastError ?? null,
    };
  } catch {
    return null;
  }
}

function browserDownload(filename: string, content: string, mime: string): void {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}

function buildNoteMarkdown(title: string, content: string): string {
  const displayTitle = title.trim();
  const body = content.trimEnd();
  let markdown = "";
  if (displayTitle) {
    markdown += `# ${displayTitle}\n`;
    if (body) markdown += "\n";
  }
  markdown += body;
  if (!markdown.endsWith("\n")) markdown += "\n";
  return markdown;
}

function browserNoteFilename(title: string): string {
  const safe = title
    .trim()
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, " ")
    .replace(/\s+/g, " ")
    .replace(/^[.\s]+|[.\s]+$/g, "")
    .slice(0, 36)
    .trim();
  return safe || "未命名笔记";
}

/** 浏览器预览时使用 localStorage 兜底，Tauri 运行时走 Rust 本地存档。 */
export function isTauri(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

export const api = {
  async loadState(): Promise<AppState | null> {
    if (!isTauri()) {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      return raw ? (JSON.parse(raw) as AppState) : null;
    }
    return invoke<AppState | null>("load_state");
  },

  async saveState(state: AppState): Promise<void> {
    if (!isTauri()) {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
      if (state.activeWorkspaceId) {
        browserWriteWorkspaceContent(state.activeWorkspaceId, pickWorkspaceContent(state));
      }
      return;
    }
    await invoke("save_state", { state });
  },

  async loadWorkspace(workspaceId: string, folder: string): Promise<WorkspaceContent> {
    if (!isTauri()) {
      return browserReadWorkspaceContent(workspaceId) ?? createEmptyWorkspaceContent();
    }
    return invoke<WorkspaceContent>("load_workspace", { folder });
  },

  async createWorkspace(
    id: string,
    title: string,
    type: WorkspaceType,
    description: string,
  ): Promise<WorkspaceMeta> {
    const cleanTitle = title.trim() || "未命名工作区";
    const cleanDescription = description.trim();
    if (!isTauri()) {
      const now = new Date().toISOString();
      const meta: WorkspaceMeta = {
        id,
        folder: browserWorkspaceFolder(cleanTitle),
        title: cleanTitle,
        type,
        description: cleanDescription,
        createdAt: now,
        updatedAt: now,
      };
      browserWriteWorkspaceContent(id, createEmptyWorkspaceContent());
      return meta;
    }
    return invoke<WorkspaceMeta>("create_workspace", {
      id,
      title: cleanTitle,
      workspaceType: type,
      description: cleanDescription,
    });
  },

  async updateWorkspace(
    workspace: WorkspaceMeta,
    title: string,
    type: WorkspaceType,
    description: string,
  ): Promise<WorkspaceMeta> {
    const cleanTitle = title.trim() || "未命名工作区";
    const cleanDescription = description.trim();
    if (!isTauri()) {
      return {
        ...workspace,
        folder: browserWorkspaceFolder(cleanTitle),
        title: cleanTitle,
        type,
        description: cleanDescription,
        updatedAt: new Date().toISOString(),
      };
    }
    return invoke<WorkspaceMeta>("update_workspace", {
      id: workspace.id,
      title: cleanTitle,
      workspaceType: type,
      description: cleanDescription,
      folder: workspace.folder,
    });
  },

  async deleteWorkspace(workspaceId: string, folder: string): Promise<void> {
    if (!isTauri()) {
      window.localStorage.removeItem(`${WORKSPACE_STORAGE_PREFIX}${workspaceId}`);
      return;
    }
    await invoke("delete_workspace", { folder });
  },

  async collectSyncPayload(state: AppState): Promise<SyncPayload> {
    if (!isTauri()) return browserBuildSyncPayload(state);
    return invoke<SyncPayload>("collect_sync_payload", { state });
  },

  async applySyncPayload(payload: SyncPayload): Promise<AppState> {
    if (!isTauri()) {
      const previous = browserReadJson<Partial<AppState>>(STORAGE_KEY);
      const settings = previous ? normalizeState(previous).settings : createSeedState().settings;
      const entries = payload.workspaces
        .map((item) => {
          const meta = normalizeWorkspaceMeta({
            id: item.id,
            folder: browserWorkspaceFolder(item.title),
            title: item.title,
            type: item.type,
            description: item.description,
            createdAt: item.createdAt,
            updatedAt: item.updatedAt,
          });
          if (!meta) return null;
          return { meta, content: pickWorkspaceContent(item) };
        })
        .filter((item): item is { meta: WorkspaceMeta; content: WorkspaceContent } => Boolean(item));
      if (entries.length === 0) throw new Error("云端同步数据不包含任何工作区");
      for (const entry of entries) browserWriteWorkspaceContent(entry.meta.id, entry.content);
      const activeWorkspaceId =
        payload.activeWorkspaceId && entries.some((entry) => entry.meta.id === payload.activeWorkspaceId)
          ? payload.activeWorkspaceId
          : entries[0].meta.id;
      const activeEntry = entries.find((entry) => entry.meta.id === activeWorkspaceId) ?? entries[0];
      const next = normalizeState({
        ...activeEntry.content,
        settings,
        workspaces: entries.map((entry) => entry.meta),
        activeWorkspaceId: activeEntry.meta.id,
      });
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
      return next;
    }
    return invoke<AppState>("apply_sync_payload", { payload });
  },

  async exportBackup(state: AppState): Promise<string> {
    if (!isTauri()) {
      browserDownload(
        `leafnote-backup-${Date.now()}.json`,
        JSON.stringify(browserBuildBackup(state), null, 2),
        "application/json",
      );
      return "浏览器下载目录";
    }
    return invoke<string>("export_backup", { state });
  },

  async exportNote(note: Note): Promise<string> {
    if (!isTauri()) {
      browserDownload(
        `leafnote-${browserNoteFilename(note.title)}-${Date.now()}.md`,
        buildNoteMarkdown(note.title, note.content),
        "text/markdown;charset=utf-8",
      );
      return "浏览器下载目录";
    }
    return invoke<string>("export_note", { title: note.title, content: note.content });
  },

  async hideToTray(): Promise<void> {
    if (!isTauri()) return;
    await invoke("hide_to_tray");
  },

  async setAutoStart(enabled: boolean): Promise<void> {
    if (!isTauri()) return;
    await invoke("set_auto_start", { enabled });
  },

  async quitApp(): Promise<void> {
    if (!isTauri()) return;
    await invoke("quit_app");
  },

  async windowMinimize(): Promise<void> {
    if (!isTauri()) return;
    await invoke("window_minimize");
  },

  async windowShow(): Promise<void> {
    if (!isTauri()) return;
    await invoke("window_show");
  },

  async setAlwaysOnTop(pinned: boolean): Promise<void> {
    if (!isTauri()) return;
    await invoke("set_always_on_top", { pinned });
  },

  async setShortcut(shortcut: string): Promise<void> {
    if (!isTauri()) {
      browserShortcut = shortcut;
      return;
    }
    await invoke("set_shortcut", { shortcut });
  },

  async shortcutStatus(): Promise<string | null> {
    if (!isTauri()) return browserShortcut;
    return invoke<string | null>("shortcut_status");
  },

  async onCloseRequested(handler: () => void): Promise<() => void> {
    if (!isTauri()) return () => undefined;
    return getCurrentWindow().onCloseRequested((event) => {
      event.preventDefault();
      handler();
    });
  },

  async onQuitRequested(handler: () => void): Promise<() => void> {
    if (!isTauri()) return () => undefined;
    return listen("leafnote://quit-requested", () => {
      handler();
    });
  },

  async onGreetingRequested(handler: () => void): Promise<() => void> {
    if (!isTauri()) return () => undefined;
    return listen("leafnote://greeting", () => {
      handler();
    });
  },

  async webdavGetConfig(): Promise<WebDavConfig | null> {
    if (!isTauri()) return browserLoadWebdavConfig();
    return invoke<WebDavConfig | null>("webdav_get_config");
  },

  async webdavSaveConfig(
    url: string,
    username: string,
    password: string,
  ): Promise<WebDavConfig> {
    if (!isTauri()) {
      const normalized = browserNormalizeWebdavUrl(url);
      const name = username.trim();
      if (!name) throw new Error("请填写 WebDAV 用户名");
      if (!password) throw new Error("请填写 WebDAV 密码");
      const old = browserLoadWebdavConfig();
      const changed =
        !old || old.url !== normalized || old.username !== name || old.password !== password;
      const next: WebDavConfig = {
        url: normalized,
        username: name,
        password,
        lastSyncAt: changed ? null : old?.lastSyncAt ?? null,
        lastMode: changed ? null : old?.lastMode ?? null,
        localHash: changed ? null : old?.localHash ?? null,
        remoteHash: changed ? null : old?.remoteHash ?? null,
        lastError: changed ? null : old?.lastError ?? null,
      };
      window.localStorage.setItem(WEBDAV_STORAGE_KEY, JSON.stringify(next));
      return next;
    }
    return invoke<WebDavConfig>("webdav_save_config", { url, username, password });
  },

  async webdavClearConfig(): Promise<void> {
    if (!isTauri()) {
      window.localStorage.removeItem(WEBDAV_STORAGE_KEY);
      return;
    }
    await invoke("webdav_clear_config");
  },

  async webdavTest(url: string, username: string, password: string): Promise<WebDavTestResult> {
    if (!isTauri()) {
      throw new Error("WebDAV 云同步仅支持桌面应用，请在 Leafnote 客户端中使用");
    }
    return invoke<WebDavTestResult>("webdav_test", { url, username, password });
  },

  async webdavSync(payload: SyncPayload, force?: "local" | "remote"): Promise<WebDavSyncResult> {
    if (!isTauri()) {
      throw new Error("WebDAV 云同步仅支持桌面应用，请在 Leafnote 客户端中使用");
    }
    return invoke<WebDavSyncResult>("webdav_sync", { payload, force: force ?? null });
  },
};

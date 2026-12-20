import type { SyncSummary, WebDavMode } from "./types";

export function webdavModeLabel(mode: WebDavMode | null | undefined): string {
  if (mode === "zotero") return "Zotero 8 兼容模式";
  if (mode === "standard") return "标准 WebDAV";
  return "WebDAV";
}

export function summaryText(summary: SyncSummary | null | undefined): string {
  if (!summary) return "暂无数据";
  const workspaces = summary.workspaces ?? 0;
  const base = `${summary.notes} 篇手记 · ${summary.projects} 个项目（${summary.milestones} 个里程碑）· ${summary.nodes} 个节点`;
  return workspaces > 0 ? `${workspaces} 个工作区 · ${base}` : base;
}

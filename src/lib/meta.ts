import type { CloseAction, EditorSize, MilestoneStatus, NodeKind, ThemeMode } from "./types";

export interface MilestoneStatusMeta {
  label: string;
  en: string;
}

export const STATUS_META: Record<MilestoneStatus, MilestoneStatusMeta> = {
  todo: { label: "未开始", en: "SEED" },
  doing: { label: "进行中", en: "GROW" },
  done: { label: "已完成", en: "BLOOM" },
};

export const STATUS_ORDER: MilestoneStatus[] = ["todo", "doing", "done"];

export interface NodeKindMeta {
  label: string;
  en: string;
}

export const NODE_KIND_META: Record<NodeKind, NodeKindMeta> = {
  idea: { label: "想法", en: "IDEA" },
  action: { label: "行动", en: "ACTION" },
  resource: { label: "资料", en: "NOTE" },
  question: { label: "问题", en: "ASK" },
};

export const NODE_KIND_ORDER: NodeKind[] = ["idea", "action", "resource", "question"];

export const THEME_OPTIONS: Array<{ value: ThemeMode; label: string }> = [
  { value: "light", label: "浅色" },
  { value: "dark", label: "深色" },
  { value: "auto", label: "跟随系统" },
];

export const EDITOR_SIZE_OPTIONS: Array<{ value: EditorSize; label: string }> = [
  { value: "sm", label: "小" },
  { value: "md", label: "标准" },
  { value: "lg", label: "大" },
];

export const CLOSE_ACTION_OPTIONS: Array<{ value: CloseAction; label: string }> = [
  { value: "ask", label: "每次询问" },
  { value: "tray", label: "常驻任务栏" },
  { value: "quit", label: "直接退出" },
];

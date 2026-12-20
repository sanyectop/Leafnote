export const DEFAULT_SHORTCUT = "Ctrl+Alt+R";

export const MODIFIER_KEYS = new Set(["Control", "Alt", "Shift", "Meta", "OS"]);

export type ShortcutParseResult =
  | { ok: true; value: string }
  | { ok: false; error: string };

/** 把 "Ctrl+Alt+R" 拆成展示用的按键序列 ["Ctrl", "Alt", "R"]。 */
export function shortcutKeys(shortcut: string): string[] {
  return shortcut
    .split("+")
    .map((part) => part.trim())
    .filter(Boolean);
}

export function prettyShortcut(shortcut: string): string {
  return shortcutKeys(shortcut).join(" + ");
}

export function isValidShortcut(shortcut: unknown): shortcut is string {
  if (typeof shortcut !== "string" || shortcut.trim() === "") return false;
  const parts = shortcutKeys(shortcut.toUpperCase());
  if (parts.length < 2) return false;
  const key = parts[parts.length - 1];
  const modifiers = new Set(parts.slice(0, -1));
  if (!modifiers.has("CTRL") && !modifiers.has("ALT")) return false;
  for (const modifier of modifiers) {
    if (modifier !== "CTRL" && modifier !== "ALT" && modifier !== "SHIFT") return false;
  }
  return /^([A-Z]|[0-9]|F([1-9]|1[0-2])|SPACE)$/.test(key);
}

/** 当前正被按住的修饰键（用于录制时的实时提示）。 */
export function heldModifierLabels(event: KeyboardEvent): string[] {
  const labels: string[] = [];
  if (event.ctrlKey) labels.push("Ctrl");
  if (event.altKey) labels.push("Alt");
  if (event.shiftKey) labels.push("Shift");
  return labels;
}

function mainKeyFromEvent(event: KeyboardEvent): string | null {
  const code = event.code ?? "";
  let match = /^Key([A-Z])$/.exec(code);
  if (match) return match[1];
  match = /^Digit([0-9])$/.exec(code);
  if (match) return match[1];
  match = /^(F([1-9]|1[0-2]))$/.exec(code);
  if (match) return match[1];
  if (code === "Space" || event.key === " ") return "Space";

  // 某些合成事件没有 code，退回到 key。
  const key = (event.key ?? "").toUpperCase();
  if (/^[A-Z]$/.test(key)) return key;
  if (/^[0-9]$/.test(key)) return key;
  if (/^F([1-9]|1[0-2])$/.test(key)) return key;
  if (event.key === " ") return "Space";
  return null;
}

/**
 * 将键盘事件转换为应用内规范快捷键字符串，例如 "Ctrl+Alt+Shift+E"、`"Ctrl+Alt+F2"`。
 * 仅按修饰键时返回 null，让界面继续显示“等待按键”状态。
 */
export function shortcutFromKeyboardEvent(event: KeyboardEvent): ShortcutParseResult | null {
  if (MODIFIER_KEYS.has(event.key)) return null;

  const key = mainKeyFromEvent(event);
  if (!key) {
    return { ok: false, error: "暂不支持该按键，请使用字母、数字、空格或 F1–F12" };
  }

  const ctrl = event.ctrlKey;
  const alt = event.altKey;
  const shift = event.shiftKey;

  if (!ctrl && !alt) {
    return { ok: false, error: "需同时按住 Ctrl 或 Alt 再加一个主键" };
  }

  const parts: string[] = [];
  if (ctrl) parts.push("Ctrl");
  if (alt) parts.push("Alt");
  if (shift) parts.push("Shift");
  parts.push(key);
  return { ok: true, value: parts.join("+") };
}

import { useCallback, useEffect, useState } from "react";
import {
  ChevronRight,
  Cloud,
  Download,
  Keyboard,
  Leaf,
  MonitorUp,
  Pencil,
  Pin,
  Power,
  Rocket,
  RotateCcw,
  Sun,
  Type,
} from "lucide-react";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { ExportModal } from "../components/ExportModal";
import { LogoMark, Wordmark } from "../components/Logo";
import { WebDavModal } from "../components/WebDavModal";
import { api } from "../lib/api";
import { CLOSE_ACTION_OPTIONS, EDITOR_SIZE_OPTIONS, THEME_OPTIONS } from "../lib/meta";
import { createSeedState, normalizeState } from "../lib/seed";
import {
  DEFAULT_SHORTCUT,
  MODIFIER_KEYS,
  heldModifierLabels,
  prettyShortcut,
  shortcutFromKeyboardEvent,
  shortcutKeys,
} from "../lib/shortcut";
import type { Note, PageProps, SyncPayload, WebDavConfig } from "../lib/types";
import { cx, formatIsoDay, shortenPath } from "../lib/utils";

interface SettingsPageProps extends PageProps {
  onTogglePin: () => void;
}

function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === "string") return error;
  return "发生未知错误";
}

function Toggle({
  checked,
  onChange,
  label,
}: {
  checked: boolean;
  onChange: () => void;
  label: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      className={cx("switch", checked && "is-on")}
      onClick={onChange}
    >
      <span className="switch-knob" />
    </button>
  );
}

export function SettingsPage({ state, update, notify, flush, onTogglePin }: SettingsPageProps) {
  const [confirmReset, setConfirmReset] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [syncOpen, setSyncOpen] = useState(false);
  const [syncPayload, setSyncPayload] = useState<SyncPayload | null>(null);
  const [webdavConfig, setWebdavConfig] = useState<WebDavConfig | null>(null);
  const [recording, setRecording] = useState(false);
  const [heldMods, setHeldMods] = useState<string[]>([]);
  const [captureMessage, setCaptureMessage] = useState<string | null>(null);
  const [activeShortcut, setActiveShortcut] = useState<string | null>(state.settings.shortcut);
  const [shortcutBusy, setShortcutBusy] = useState(false);
  const [autoStartBusy, setAutoStartBusy] = useState(false);
  const { settings } = state;

  const shortcutActive = activeShortcut === settings.shortcut;

  const refreshWebdav = useCallback(() => {
    api
      .webdavGetConfig()
      .then((config) => setWebdavConfig(config))
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    refreshWebdav();
  }, [refreshWebdav]);

  const webdavSummary = !webdavConfig?.url
    ? "同步全部工作区到自己的 WebDAV"
    : webdavConfig.lastError
      ? `同步失败：${webdavConfig.lastError}`
      : webdavConfig.lastSyncAt
        ? `已同步 ${formatIsoDay(webdavConfig.lastSyncAt)}${webdavConfig.lastMode === "zotero" ? " · Zotero 8 兼容" : ""}`
        : "已配置 · 点击测试连接或同步";

  useEffect(() => {
    let cancelled = false;
    api
      .shortcutStatus()
      .then((value) => {
        if (!cancelled) setActiveShortcut(value);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  const setTheme = (theme: typeof settings.theme) => {
    if (settings.theme === theme) return;
    update((prev) => ({ ...prev, settings: { ...prev.settings, theme } }));
  };

  const setEditorSize = (editorSize: typeof settings.editorSize) => {
    if (settings.editorSize === editorSize) return;
    update((prev) => ({ ...prev, settings: { ...prev.settings, editorSize } }));
  };

  const setCloseAction = (closeAction: typeof settings.closeAction) => {
    if (settings.closeAction === closeAction) return;
    update((prev) => ({ ...prev, settings: { ...prev.settings, closeAction } }));
  };

  const toggleSilentStart = () => {
    const next = !settings.silentStart;
    update((prev) => ({ ...prev, settings: { ...prev.settings, silentStart: next } }));
    notify({
      title: next ? "静默启动已开启" : "静默启动已关闭",
      detail: next ? "下次启动时仅驻留托盘，不显示主窗口" : "下次启动时会正常显示主窗口",
      tone: "default",
    });
  };

  const toggleAutoStart = async () => {
    if (autoStartBusy) return;
    const next = !settings.autoStart;
    setAutoStartBusy(true);
    try {
      await api.setAutoStart(next);
      update((prev) => ({ ...prev, settings: { ...prev.settings, autoStart: next } }));
      notify({
        title: next ? "已开启开机启动" : "已关闭开机启动",
        detail: next
          ? settings.silentStart
            ? "登录 Windows 后将自动静默驻留托盘"
            : "登录 Windows 后将自动启动 Leafnote"
          : "已从系统启动项中移除",
        tone: next ? "success" : "default",
      });
    } catch (error) {
      notify({
        title: "开机启动设置失败",
        detail: errorMessage(error),
        tone: "danger",
      });
    } finally {
      setAutoStartBusy(false);
    }
  };

  const applyShortcut = useCallback(
    async (next: string, source: "capture" | "reset" = "capture") => {
      const isSame = next === settings.shortcut;
      if (isSame && activeShortcut === next) {
        setRecording(false);
        setHeldMods([]);
        setCaptureMessage(null);
        return;
      }

      setShortcutBusy(true);
      try {
        await api.setShortcut(next);
        if (!isSame) {
          update((prev) => ({
            ...prev,
            settings: { ...prev.settings, shortcut: next },
          }));
        }
        setActiveShortcut(next);
        setRecording(false);
        setHeldMods([]);
        setCaptureMessage(null);
        notify({
          title: isSame ? "快捷键已启用" : "快捷键已更新",
          detail: `${prettyShortcut(next)} · 立即显示或隐藏到托盘`,
          tone: "success",
        });
      } catch (error) {
        // 注册失败时 Rust 已回滚原快捷键。
        if (source === "reset") {
          setCaptureMessage(null);
          notify({
            title: "无法恢复默认快捷键",
            detail: errorMessage(error),
            tone: "danger",
          });
        } else {
          // 保持录制状态，方便直接换一个组合键重试。
          setCaptureMessage(errorMessage(error));
        }
      } finally {
        setShortcutBusy(false);
      }
    },
    [activeShortcut, notify, settings.shortcut, update],
  );

  const beginRecording = () => {
    if (shortcutBusy) return;
    setHeldMods([]);
    setCaptureMessage(null);
    setRecording(true);
  };

  const cancelRecording = () => {
    if (shortcutBusy) return;
    setRecording(false);
    setHeldMods([]);
    setCaptureMessage(null);
  };

  const resetShortcut = () => {
    if (shortcutBusy) return;
    setCaptureMessage(null);
    void applyShortcut(DEFAULT_SHORTCUT, "reset");
  };

  useEffect(() => {
    if (!recording) return;

    const handleKeyDown = (event: KeyboardEvent) => {
      event.preventDefault();
      event.stopPropagation();
      if (event.repeat) return;

      if (event.key === "Escape") {
        if (shortcutBusy) return;
        setRecording(false);
        setHeldMods([]);
        setCaptureMessage(null);
        return;
      }

      if (MODIFIER_KEYS.has(event.key)) {
        setHeldMods(heldModifierLabels(event));
        return;
      }

      if (shortcutBusy) return;
      const result = shortcutFromKeyboardEvent(event);
      if (!result) return;
      if (!result.ok) {
        setCaptureMessage(result.error);
        return;
      }

      setCaptureMessage(null);
      void applyShortcut(result.value);
    };

    const handleKeyUp = (event: KeyboardEvent) => {
      if (MODIFIER_KEYS.has(event.key)) {
        setHeldMods(heldModifierLabels(event));
      }
    };

    window.addEventListener("keydown", handleKeyDown, true);
    window.addEventListener("keyup", handleKeyUp, true);
    return () => {
      window.removeEventListener("keydown", handleKeyDown, true);
      window.removeEventListener("keyup", handleKeyUp, true);
    };
  }, [recording, shortcutBusy, applyShortcut]);

  const handleExportAll = async () => {
    await flush();
    const path = await api.exportBackup(state);
    notify({
      title: "备份已导出",
      detail: shortenPath(path),
      tone: "success",
    });
  };

  const handleExportNote = async (note: Note) => {
    await flush();
    const path = await api.exportNote(note);
    notify({
      title: "笔记已导出",
      detail: `${note.title.trim() || "无题手记"} · ${shortenPath(path)}`,
      tone: "success",
    });
  };

  const handleReset = () => {
    update((prev) => ({
      ...createSeedState(),
      settings: prev.settings,
      workspaces: prev.workspaces,
      activeWorkspaceId: prev.activeWorkspaceId,
    }));
    setConfirmReset(false);
    notify({
      title: "已恢复示例档案",
      detail: "当前工作区的手记、路线图与图表已回到初始状态",
      tone: "success",
    });
  };

  const openSync = async () => {
    try {
      await flush();
      const payload = await api.collectSyncPayload(state);
      setSyncPayload(payload);
      setSyncOpen(true);
    } catch (error) {
      notify({
        title: "无法准备同步数据",
        detail: errorMessage(error),
        tone: "danger",
      });
    }
  };

  const closeSync = () => {
    setSyncOpen(false);
    setSyncPayload(null);
  };

  const captureText = shortcutBusy
    ? "正在注册…"
    : heldMods.length > 0
      ? `${heldMods.join(" + ")} + …`
      : "请按下新的组合键…";

  return (
    <section className="page settings-page" aria-label="设置">
      <header className="page-head">
        <div className="page-head-text">
          <div className="page-title-line">
            <h1 className="page-title">设置</h1>
            <span className="page-index">05</span>
          </div>
          <p className="page-sub">本地档案 · v1.0.0</p>
        </div>
        <span className="local-chip">
          <span className="local-dot" />
          LOCAL
        </span>
      </header>

      <div className="settings-body">
        <div className="settings-hero">
          <Leaf className="hero-watermark" size={92} strokeWidth={0.9} aria-hidden="true" />
          <LogoMark size={36} />
          <div className="hero-text">
            <div className="hero-title">
              <Wordmark />
              <span className="hero-tag">随手记</span>
            </div>
            <p className="hero-tagline">把念头种下来，让它们慢慢生长。</p>
            <p className="hero-meta">DIGITAL GARDEN · EST. 2026</p>
          </div>
        </div>

        <div className="settings-section">
          <div className="section-label">
            <span>外观</span>
            <span className="section-label-en">APPEARANCE</span>
          </div>
          <div className="settings-card">
            <div className="setting-row column">
              <div className="setting-line">
                <span className="row-icon">
                  <Sun size={13} strokeWidth={2} />
                </span>
                <div className="row-text">
                  <span className="row-title">主题模式</span>
                  <span className="row-desc">淡薰衣草蓝，或随夜色沉静下来</span>
                </div>
              </div>
              <div className="segmented theme-seg" role="group" aria-label="主题模式">
                {THEME_OPTIONS.map((option) => (
                  <button
                    key={option.value}
                    type="button"
                    className={cx("seg-btn", settings.theme === option.value && "is-active")}
                    aria-pressed={settings.theme === option.value}
                    onClick={() => setTheme(option.value)}
                  >
                    {option.label}
                  </button>
                ))}
              </div>
            </div>
            <div className="setting-divider" />
            <div className="setting-row column">
              <div className="setting-line">
                <span className="row-icon">
                  <Type size={13} strokeWidth={2} />
                </span>
                <div className="row-text">
                  <span className="row-title">编辑器字号</span>
                  <span className="row-desc">调整 Markdown 正文的字号</span>
                </div>
              </div>
              <div className="segmented size-seg" role="group" aria-label="编辑器字号">
                {EDITOR_SIZE_OPTIONS.map((option) => (
                  <button
                    key={option.value}
                    type="button"
                    className={cx("seg-btn", settings.editorSize === option.value && "is-active")}
                    aria-pressed={settings.editorSize === option.value}
                    onClick={() => setEditorSize(option.value)}
                  >
                    {option.label}
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>

        <div className="settings-section">
          <div className="section-label">
            <span>窗口</span>
            <span className="section-label-en">WINDOW</span>
          </div>
          <div className="settings-card">
            <div className="setting-row">
              <span className="row-icon">
                <Pin size={13} strokeWidth={2} />
              </span>
              <div className="row-text">
                <span className="row-title">窗口置顶</span>
                <span className="row-desc">始终显示在其他窗口之上</span>
              </div>
              <Toggle
                checked={settings.alwaysOnTop}
                onChange={onTogglePin}
                label="窗口置顶"
              />
            </div>
          </div>
        </div>

        <div className="settings-section">
          <div className="section-label">
            <span>后台与启动</span>
            <span className="section-label-en">BACKGROUND</span>
          </div>
          <div className="settings-card">
            <div className="setting-row column">
              <div className="setting-line">
                <span className="row-icon">
                  <Power size={13} strokeWidth={2} />
                </span>
                <div className="row-text">
                  <span className="row-title">关闭按钮行为</span>
                  <span className="row-desc">点击关闭时询问、常驻任务栏或直接退出</span>
                </div>
              </div>
              <div className="segmented close-action-seg" role="group" aria-label="关闭按钮行为">
                {CLOSE_ACTION_OPTIONS.map((option) => (
                  <button
                    key={option.value}
                    type="button"
                    className={cx("seg-btn", settings.closeAction === option.value && "is-active")}
                    aria-pressed={settings.closeAction === option.value}
                    onClick={() => setCloseAction(option.value)}
                  >
                    {option.label}
                  </button>
                ))}
              </div>
            </div>
            <div className="setting-divider" />
            <div className="setting-row">
              <span className="row-icon">
                <Rocket size={13} strokeWidth={2} />
              </span>
              <div className="row-text">
                <span className="row-title">静默启动</span>
                <span className="row-desc">启动时仅驻留托盘，不显示主窗口</span>
              </div>
              <Toggle
                checked={settings.silentStart}
                onChange={toggleSilentStart}
                label="静默启动"
              />
            </div>
            <div className="setting-divider" />
            <div className="setting-row">
              <span className="row-icon">
                <MonitorUp size={13} strokeWidth={2} />
              </span>
              <div className="row-text">
                <span className="row-title">开机启动</span>
                <span className="row-desc">登录 Windows 后自动启动</span>
              </div>
              <Toggle
                checked={settings.autoStart}
                onChange={() => {
                  void toggleAutoStart();
                }}
                label="开机启动"
              />
            </div>
          </div>
        </div>

        <div className="settings-section">
          <div className="section-label">
            <span>快捷键</span>
            <span className="section-label-en">SHORTCUT</span>
          </div>
          <div className="settings-card">
            <div className="setting-row column shortcut-item">
              <div className="setting-line">
                <span className="row-icon">
                  <Keyboard size={13} strokeWidth={2} />
                </span>
                <div className="row-text">
                  <span className="row-title">
                    全局显示 / 隐藏
                    <span
                      className={cx("shortcut-status", shortcutActive ? "is-on" : "is-off")}
                    >
                      <span className="shortcut-status-dot" />
                      {shortcutActive ? "生效中" : "未生效"}
                    </span>
                  </span>
                  <span className="row-desc">显示时立即隐藏到托盘，隐藏时立即显示</span>
                </div>
              </div>

              <div className="shortcut-editor">
                {recording ? (
                  <div
                    className={cx(
                      "shortcut-capture",
                      captureMessage && "has-error",
                      shortcutBusy && "is-busy",
                    )}
                    role="status"
                    aria-live="polite"
                  >
                    <span className={cx("rec-dot", !shortcutBusy && "is-live")} aria-hidden="true" />
                    <span className="capture-text">{captureText}</span>
                    <button
                      type="button"
                      className="capture-cancel"
                      onClick={cancelRecording}
                      disabled={shortcutBusy}
                    >
                      取消
                    </button>
                  </div>
                ) : (
                  <div className="shortcut-controls">
                    <button
                      type="button"
                      className="shortcut-display"
                      onClick={beginRecording}
                      title="点击修改全局快捷键"
                      aria-label={`修改快捷键，当前为 ${prettyShortcut(settings.shortcut)}`}
                    >
                      <span className="keycaps" aria-hidden="true">
                        {shortcutKeys(settings.shortcut).map((key, index) => (
                          <span key={`${key}-${index}`} className="keycap-group">
                            {index > 0 && <span className="keycap-plus">+</span>}
                            <kbd className="keycap">{key}</kbd>
                          </span>
                        ))}
                      </span>
                      <span className="shortcut-edit">
                        <Pencil size={10.5} strokeWidth={2.1} />
                        修改
                      </span>
                    </button>
                    {settings.shortcut !== DEFAULT_SHORTCUT && (
                      <button
                        type="button"
                        className="shortcut-reset"
                        onClick={resetShortcut}
                        disabled={shortcutBusy}
                        title={`恢复默认 ${prettyShortcut(DEFAULT_SHORTCUT)}`}
                      >
                        恢复默认
                      </button>
                    )}
                  </div>
                )}
              </div>

              {recording ? (
                <p className={cx("shortcut-hint", captureMessage && "is-error")}>
                  {captureMessage ?? "Ctrl 或 Alt + 字母 / 数字 / F1–F12 / 空格 · Esc 取消"}
                </p>
              ) : !shortcutActive ? (
                <p className="shortcut-hint is-error">
                  快捷键未生效，可能被其他应用占用，点击修改重新绑定。
                </p>
              ) : null}
            </div>
          </div>
        </div>

        <div className="settings-section">
          <div className="section-label">
            <span>数据</span>
            <span className="section-label-en">ARCHIVE</span>
          </div>
          <div className="settings-card">
            <button
              type="button"
              className="setting-row as-button"
              onClick={() => setExportOpen(true)}
            >
              <span className="row-icon mint">
                <Download size={13} strokeWidth={2} />
              </span>
              <div className="row-text">
                <span className="row-title">导出备份</span>
                <span className="row-desc">全部工作区或单篇笔记，保存到下载文件夹</span>
              </div>
              <span className="row-action">
                <ChevronRight size={13} strokeWidth={2} />
              </span>
            </button>
            <div className="setting-divider" />
            <button
              type="button"
              className="setting-row as-button"
              onClick={() => void openSync()}
            >
              <span className="row-icon">
                <Cloud size={13} strokeWidth={2} />
              </span>
              <div className="row-text">
                <span className="row-title">WebDAV 云同步</span>
                <span className="row-desc">{webdavSummary}</span>
              </div>
              <span className="row-action">
                <ChevronRight size={13} strokeWidth={2} />
              </span>
            </button>
            <div className="setting-divider" />
            <button
              type="button"
              className="setting-row as-button"
              onClick={() => setConfirmReset(true)}
            >
              <span className="row-icon rose">
                <RotateCcw size={13} strokeWidth={2} />
              </span>
              <div className="row-text">
                <span className="row-title">恢复示例数据</span>
                <span className="row-desc">重置当前工作区的手记、路线图与图表</span>
              </div>
              <span className="row-action">
                <ChevronRight size={13} strokeWidth={2} />
              </span>
            </button>
          </div>
        </div>

        <footer className="settings-footer">
          <span className="footer-rule" />
          <p className="footer-local">
            <Leaf size={10} strokeWidth={2.1} />
            在本地安静生长 · 云同步仅在手动操作时联网
          </p>
          <p className="footer-stack">RUST · TAURI 2 · TIPTAP</p>
        </footer>
      </div>

      <ConfirmDialog
        open={confirmReset}
        title="恢复示例数据？"
        description="将恢复当前工作区的初始示例内容，当前数据会被覆盖。外观、窗口、后台、快捷键与工作区列表保留。"
        confirmLabel="恢复示例"
        tone="danger"
        icon={<RotateCcw size={16} strokeWidth={1.9} />}
        onConfirm={handleReset}
        onCancel={() => setConfirmReset(false)}
      />

      {exportOpen && (
        <ExportModal
          notes={state.notes}
          onClose={() => setExportOpen(false)}
          onExportAll={handleExportAll}
          onExportNote={handleExportNote}
        />
      )}

      {syncOpen && syncPayload && (
        <WebDavModal
          initialConfig={webdavConfig}
          payload={syncPayload}
          onClose={closeSync}
          onChanged={refreshWebdav}
          notify={notify}
          onApplyRemote={async (remotePayload) => {
            const next = await api.applySyncPayload(remotePayload);
            update(() => normalizeState(next));
            await flush();
          }}
        />
      )}
    </section>
  );
}

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  AlertCircle,
  CheckCircle2,
  Cloud,
  LoaderCircle,
  ShieldCheck,
  Trash2,
  X,
} from "lucide-react";
import { api } from "../lib/api";
import type {
  Notify,
  SyncPayload,
  SyncSummary,
  WebDavConfig,
  WebDavMode,
  WebDavSyncResult,
} from "../lib/types";
import { formatIsoDay } from "../lib/utils";
import { summaryText, webdavModeLabel } from "../lib/webdav";

interface WebDavModalProps {
  initialConfig: WebDavConfig | null;
  payload: SyncPayload;
  onClose: () => void;
  onApplyRemote: (payload: SyncPayload) => Promise<void>;
  onChanged: () => void;
  notify: Notify;
}

interface ConflictState {
  local: SyncSummary | null;
  remote: SyncSummary | null;
  remoteUpdatedAt: string | null;
  mode: WebDavMode;
}

type BusyKind = "test" | "sync" | "remote" | "local" | "clear";

function errorText(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === "string") return error;
  return "同步失败，请稍后重试";
}

export function WebDavModal({
  initialConfig,
  payload,
  onClose,
  onApplyRemote,
  onChanged,
  notify,
}: WebDavModalProps) {
  const [url, setUrl] = useState(initialConfig?.url ?? "");
  const [username, setUsername] = useState(initialConfig?.username ?? "");
  const [password, setPassword] = useState(initialConfig?.password ?? "");
  const [busy, setBusy] = useState<BusyKind | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ text: string; endpoint?: string } | null>(null);
  const [conflict, setConflict] = useState<ConflictState | null>(null);
  const [saved, setSaved] = useState(Boolean(initialConfig?.url));
  const dialogRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const timer = window.setTimeout(() => dialogRef.current?.focus({ preventScroll: true }), 40);
    return () => window.clearTimeout(timer);
  }, []);

  useEffect(() => {
    const handleKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || busy) return;
      event.preventDefault();
      event.stopPropagation();
      onClose();
    };
    window.addEventListener("keydown", handleKey, true);
    return () => window.removeEventListener("keydown", handleKey, true);
  }, [busy, onClose]);

  const readFields = () => {
    const cleanUrl = url.trim();
    const cleanName = username.trim();
    if (!cleanUrl) {
      setError("请填写 WebDAV 服务器地址");
      return null;
    }
    if (!/^https?:\/\//i.test(cleanUrl)) {
      setError("服务器地址需以 http:// 或 https:// 开头");
      return null;
    }
    try {
      const parsed = new URL(cleanUrl);
      if (!parsed.hostname) throw new Error("missing host");
    } catch {
      setError("服务器地址格式无效，请输入完整的 http(s):// 地址");
      return null;
    }
    if (!cleanName) {
      setError("请填写 WebDAV 用户名");
      return null;
    }
    if (!password) {
      setError("请填写 WebDAV 密码");
      return null;
    }
    setError(null);
    return { url: cleanUrl, username: cleanName, password };
  };

  const handleTest = async () => {
    if (busy) return;
    setConflict(null);
    setNotice(null);
    const fields = readFields();
    if (!fields) return;
    setBusy("test");
    try {
      const result = await api.webdavTest(fields.url, fields.username, fields.password);
      setNotice({
        text: `连接成功 · ${webdavModeLabel(result.mode)}`,
        endpoint: result.endpoint,
      });
      setBusy(null);
    } catch (err) {
      setError(errorText(err));
      setBusy(null);
    }
  };

  const finishSuccess = async (result: WebDavSyncResult) => {
    const modeLabel = webdavModeLabel(result.mode);
    if (result.action === "uploaded") {
      notify({
        title: "已同步到云端",
        detail: `本地数据已上传 · ${modeLabel}`,
        tone: "success",
      });
      onChanged();
      onClose();
      return;
    }
    if (result.action === "downloaded") {
      if (result.payload) await onApplyRemote(result.payload);
      notify({
        title: "已从云端更新",
        detail: `已应用云端数据 · ${modeLabel}`,
        tone: "success",
      });
      onChanged();
      onClose();
      return;
    }
    notify({
      title: "云端已是最新",
      detail: "本地与云端数据一致",
      tone: "default",
    });
    onChanged();
    onClose();
  };

  const handleSaveAndSync = async () => {
    if (busy) return;
    setConflict(null);
    setNotice(null);
    const fields = readFields();
    if (!fields) return;
    setBusy("sync");
    try {
      await api.webdavSaveConfig(fields.url, fields.username, fields.password);
      setSaved(true);
      onChanged();
      const result = await api.webdavSync(payload);
      if (result.action === "conflict") {
        setConflict({
          local: result.local,
          remote: result.remote,
          remoteUpdatedAt: result.remoteUpdatedAt,
          mode: result.mode,
        });
        setBusy(null);
        return;
      }
      await finishSuccess(result);
    } catch (err) {
      setError(errorText(err));
      setBusy(null);
      onChanged();
    }
  };

  const handleResolve = async (choice: "local" | "remote") => {
    if (busy || !conflict) return;
    setError(null);
    setBusy(choice);
    try {
      const result = await api.webdavSync(payload, choice);
      if (choice === "remote") {
        if (result.payload) await onApplyRemote(result.payload);
        notify({
          title: "已采用云端数据",
          detail: `本地已更新为云端版本 · ${webdavModeLabel(result.mode)}`,
          tone: "success",
        });
      } else {
        notify({
          title: "已用本地覆盖云端",
          detail: `云端已更新为本地版本 · ${webdavModeLabel(result.mode)}`,
          tone: "success",
        });
      }
      setConflict(null);
      onChanged();
      onClose();
    } catch (err) {
      setError(errorText(err));
      setBusy(null);
      onChanged();
    }
  };

  const handleClear = async () => {
    if (busy) return;
    setError(null);
    setNotice(null);
    setConflict(null);
    setBusy("clear");
    try {
      await api.webdavClearConfig();
      setUrl("");
      setUsername("");
      setPassword("");
      setSaved(false);
      onChanged();
      notify({
        title: "已清除 WebDAV 配置",
        detail: "云端已有文件不会被删除",
        tone: "default",
      });
      onClose();
    } catch (err) {
      setError(errorText(err));
      setBusy(null);
    }
  };

  const host = document.getElementById("overlay-root");
  if (!host) return null;

  const modeHint = notice ? null : saved && initialConfig?.lastSyncAt ? (
    <p className="webdav-last">
      上次同步：{formatIsoDay(initialConfig.lastSyncAt)} · {webdavModeLabel(initialConfig.lastMode)}
    </p>
  ) : null;

  return createPortal(
    <div
      className="dialog-backdrop export-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !busy) onClose();
      }}
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        className="webdav-dialog"
        role="dialog"
        aria-modal="true"
        aria-label="WebDAV 云同步"
      >
        <div className="export-head">
          <span className="export-glyph" aria-hidden="true">
            <Cloud size={15} strokeWidth={2} />
          </span>
          <div className="export-head-text">
            <h2 className="export-title">WebDAV 云同步</h2>
            <p className="export-sub">手记 · 路线图 · 图表（不含设置）</p>
          </div>
          <button
            type="button"
            className="export-close"
            onClick={onClose}
            disabled={Boolean(busy)}
            aria-label="关闭"
            title="关闭"
          >
            <X size={14} strokeWidth={2.1} />
          </button>
        </div>

        <div className="webdav-body">
          {!conflict && (
            <>
          <label className="webdav-field">
            <span className="webdav-label">服务器地址</span>
            <input
              className="webdav-input is-url"
              value={url}
              onChange={(event) => setUrl(event.target.value)}
              placeholder="https://data.cstcloud.cn/dav"
              aria-label="WebDAV 服务器地址"
              spellCheck={false}
              autoComplete="off"
              autoCapitalize="off"
              disabled={Boolean(busy)}
            />
          </label>
          <div className="webdav-row">
            <label className="webdav-field">
              <span className="webdav-label">用户名</span>
              <input
                className="webdav-input"
                value={username}
                onChange={(event) => setUsername(event.target.value)}
                placeholder="WebDAV 账号"
                aria-label="WebDAV 用户名"
                spellCheck={false}
                autoComplete="off"
                autoCapitalize="off"
                disabled={Boolean(busy)}
              />
            </label>
            <label className="webdav-field">
              <span className="webdav-label">密码</span>
              <input
                className="webdav-input"
                type="password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                placeholder="应用专用密码"
                aria-label="WebDAV 密码"
                autoComplete="off"
                disabled={Boolean(busy)}
              />
            </label>
          </div>

          <div className="webdav-protocol">
            <ShieldCheck size={11.5} strokeWidth={2} aria-hidden="true" />
            <span>
              默认使用通用 WebDAV UA 与标准协议；遇到数据胶囊等 Zotero 8 客户端校验时自动回退 Zotero 8 兼容模式。
            </span>
          </div>

          {modeHint}

          {notice && (
            <div className="webdav-notice" role="status">
              <CheckCircle2 size={12.5} strokeWidth={2} aria-hidden="true" />
              <div className="webdav-notice-text">
                <span>{notice.text}</span>
                {notice.endpoint && <code className="webdav-endpoint">{notice.endpoint}</code>}
              </div>
            </div>
          )}
            </>
          )}

          {conflict && (
            <div className="webdav-conflict" role="alert">
              <div className="webdav-conflict-head">
                <AlertCircle size={12.5} strokeWidth={2} aria-hidden="true" />
                <span>本地与云端都有改动</span>
              </div>
              <p className="webdav-conflict-desc">请选择要保留的版本，另一份会被覆盖。</p>
              <div className="webdav-conflict-side">
                <span className="webdav-side-label">本地</span>
                <span>{summaryText(conflict.local)}</span>
              </div>
              <div className="webdav-conflict-side">
                <span className="webdav-side-label">云端</span>
                <span>{summaryText(conflict.remote)}</span>
              </div>
              {conflict.remoteUpdatedAt && (
                <p className="webdav-conflict-time">
                  云端更新于 {formatIsoDay(conflict.remoteUpdatedAt)} · {webdavModeLabel(conflict.mode)}
                </p>
              )}
              <div className="webdav-conflict-actions">
                <button
                  type="button"
                  className="dlg-btn ghost"
                  onClick={() => {
                    void handleResolve("remote");
                  }}
                  disabled={Boolean(busy)}
                >
                  {busy === "remote" ? <LoaderCircle className="spin" size={12} strokeWidth={2} /> : null}
                  采用云端
                </button>
                <button
                  type="button"
                  className="dlg-btn primary"
                  onClick={() => {
                    void handleResolve("local");
                  }}
                  disabled={Boolean(busy)}
                >
                  {busy === "local" ? <LoaderCircle className="spin" size={12} strokeWidth={2} /> : null}
                  本地覆盖云端
                </button>
              </div>
            </div>
          )}

          {error && (
            <p className="export-error" role="alert">
              <AlertCircle size={12} strokeWidth={2} />
              <span>{error}</span>
            </p>
          )}

          {saved && !conflict && (
            <button
              type="button"
              className="webdav-clear"
              onClick={() => {
                void handleClear();
              }}
              disabled={Boolean(busy)}
            >
              <Trash2 size={10.5} strokeWidth={2} />
              清除已保存配置
            </button>
          )}
        </div>

        <div className="webdav-actions">
          <button
            type="button"
            className="dlg-btn ghost"
            onClick={onClose}
            disabled={Boolean(busy)}
          >
            取消
          </button>
          {!conflict && (
            <>
              <button
                type="button"
                className="dlg-btn ghost"
                onClick={() => {
                  void handleTest();
                }}
                disabled={Boolean(busy)}
              >
                {busy === "test" ? <LoaderCircle className="spin" size={12} strokeWidth={2} /> : null}
                {busy === "test" ? "测试中…" : "测试连接"}
              </button>
              <button
                type="button"
                className="dlg-btn primary webdav-primary"
                onClick={() => {
                  void handleSaveAndSync();
                }}
                disabled={Boolean(busy)}
              >
                {busy === "sync" ? <LoaderCircle className="spin" size={12} strokeWidth={2} /> : null}
                {busy === "sync" ? "同步中…" : "保存并同步"}
              </button>
            </>
          )}
        </div>
      </div>
    </div>,
    host,
  );
}

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { CSSProperties, ReactNode } from "react";
import { ClosePromptDialog } from "./components/ClosePromptDialog";
import { LogoMark, Wordmark } from "./components/Logo";
import { TabBar, TABS } from "./components/TabBar";
import { TitleBar } from "./components/TitleBar";
import { Toast } from "./components/Toast";
import type { ToastData } from "./components/Toast";
import { api } from "./lib/api";
import { nextGreeting } from "./lib/greetings";
import type { GreetingPick } from "./lib/greetings";
import { createSeedState, normalizeState } from "./lib/seed";
import type { AppState, NotifyOptions, PageId, SaveStatus } from "./lib/types";
import { cx, uid } from "./lib/utils";
import { workspaceDisplayTitle } from "./lib/workspaces";
import { GraphPage } from "./pages/GraphPage";
import { NotesPage } from "./pages/NotesPage";
import { RoadmapPage } from "./pages/RoadmapPage";
import { SettingsPage } from "./pages/SettingsPage";
import { WorkspacesPage } from "./pages/WorkspacesPage";

const GREETING_FADE_IN_MS = 360;
/** 单程滚动时长（向左或向右各一次，4s ease-in-out，与 base.css 的 greetingBounce 对应）。 */
const GREETING_SCROLL_MS = 4000;
/** 单程滚到端点后等待 1 秒；「滚动 + 等待一次」= 半个往复。 */
const GREETING_EDGE_HOLD_MS = 1000;
const GREETING_HALF_CYCLE_MS = GREETING_SCROLL_MS + GREETING_EDGE_HOLD_MS;
/** 1 个完整往复 = 左滚 + 等待 + 右滚 + 等待（共 10s）；完成后淡出。 */
const GREETING_CYCLE_MS = GREETING_HALF_CYCLE_MS * 2;
const GREETING_FADE_OUT_MS = 400;
const GREETING_STATIC_MS = 4000;

export default function App() {
  const [state, setState] = useState<AppState | null>(null);
  const stateRef = useRef<AppState | null>(null);
  const [page, setPage] = useState<PageId>("notes");
  const [navDir, setNavDir] = useState<1 | -1>(1);
  const [navSeq, setNavSeq] = useState(0);
  const [saveStatus, setSaveStatus] = useState<SaveStatus>("saved");
  const [toast, setToast] = useState<ToastData | null>(null);
  const [bootNotice, setBootNotice] = useState<NotifyOptions | null>(null);
  const [closePromptOpen, setClosePromptOpen] = useState(false);
  const [greeting, setGreeting] = useState<(GreetingPick & { id: number }) | null>(null);
  const [greetingBox, setGreetingBox] = useState({ left: 106, right: 48, below: false });
  const [greetingMarquee, setGreetingMarquee] = useState({ id: -1, animate: false, shift: 0 });
  const [greetingLeavingId, setGreetingLeavingId] = useState<number | null>(null);
  const toastSeqRef = useRef(0);
  const greetingSeqRef = useRef(0);
  const greetingTextRef = useRef<HTMLSpanElement | null>(null);

  const pendingRef = useRef<AppState | null>(null);
  const timerRef = useRef<number | null>(null);
  const savingRef = useRef(false);
  const savingPromiseRef = useRef<Promise<void> | null>(null);
  const closingRef = useRef(false);

  const notify = useCallback((options: NotifyOptions) => {
    toastSeqRef.current += 1;
    setToast({
      id: toastSeqRef.current,
      title: options.title,
      detail: options.detail,
      tone: options.tone ?? "default",
    });
  }, []);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 2800);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const flushSave = useCallback(async (): Promise<void> => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    while (savingRef.current && savingPromiseRef.current) {
      try {
        await savingPromiseRef.current;
      } catch {
        // 上一轮失败时 pendingRef 已保留快照，这里继续重试。
      }
    }
    const snapshot = pendingRef.current;
    if (!snapshot) return;
    pendingRef.current = null;
    savingRef.current = true;
    setSaveStatus("saving");
    const run = (async () => {
      try {
        await api.saveState(snapshot);
        if (pendingRef.current === null) setSaveStatus("saved");
      } catch (error) {
        if (pendingRef.current === null) pendingRef.current = snapshot;
        setSaveStatus("error");
        throw error;
      } finally {
        savingRef.current = false;
      }
    })();
    savingPromiseRef.current = run;
    try {
      await run;
    } finally {
      savingPromiseRef.current = null;
    }
  }, []);

  const update = useCallback(
    (updater: (prev: AppState) => AppState) => {
      const prev = stateRef.current;
      if (!prev) return;
      const next = updater(prev);
      if (next === prev) return;
      stateRef.current = next;
      setState(next);
      pendingRef.current = next;
      setSaveStatus("saving");
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
      timerRef.current = window.setTimeout(() => {
        timerRef.current = null;
        void flushSave().catch(() => undefined);
      }, 320);
    },
    [flushSave],
  );

  const flush = useCallback(async () => {
    try {
      await flushSave();
    } catch {
      notify({
        title: "保存失败",
        detail: "请检查磁盘空间或数据目录权限",
        tone: "danger",
      });
    }
  }, [flushSave, notify]);

  const showGreeting = useCallback(() => {
    let pick: GreetingPick;
    try {
      pick = nextGreeting();
    } catch {
      return;
    }
    greetingSeqRef.current += 1;
    setGreetingLeavingId(null);
    setGreeting({ ...pick, id: greetingSeqRef.current });
  }, []);

  useEffect(() => {
    let cancelled = false;
    let dispose: (() => void) | null = null;
    void api
      .onGreetingRequested(() => showGreeting())
      .then((unlisten) => {
        if (cancelled) unlisten();
        else dispose = unlisten;
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
      dispose?.();
    };
  }, [showGreeting]);

  // 将单行问候语贴近页面标题右侧；若右侧操作按钮较多（如选中图表节点），则自动下移到标题栏下方避免遮挡。
  useLayoutEffect(() => {
    if (!greeting) return;
    const head = document.querySelector<HTMLElement>(".page-head");
    const area = document.querySelector<HTMLElement>(".page-area");
    if (!head || !area) return;
    const titleLine = head.querySelector<HTMLElement>(".page-title-line");
    const actions = head.children.length > 1 ? (head.children[1] as HTMLElement) : null;
    const titleEnd = (titleLine?.lastElementChild as HTMLElement | null) ?? titleLine;
    // 用布局坐标（offsetLeft/offsetWidth），避免页面切换位移动画（transform）让测量结果偏移。
    const titleRight = titleEnd ? titleEnd.offsetLeft + titleEnd.offsetWidth : 98;
    const hasActions = Boolean(actions && actions.getBoundingClientRect().width > 0);
    const actionsLeft = actions && hasActions ? actions.offsetLeft : area.offsetWidth - 14;
    const rightEdge = actionsLeft - 6;
    const left = Math.round(titleRight + 7);
    const available = rightEdge - left;
    const box =
      available >= 92
        ? { left, right: Math.max(10, Math.round(area.offsetWidth - rightEdge)), below: false }
        : { left: 14, right: 14, below: true };
    setGreetingBox(box);

    // 单行显示：文字超出可用宽度时启用左右滚动（首趟滚到末尾，随后在倒计时内往返滚动）。
    const textWidth = greetingTextRef.current?.offsetWidth ?? 0;
    const viewportWidth = area.offsetWidth - box.left - box.right - 22;
    const shouldScroll = textWidth > viewportWidth + 1;
    // 参考往复式跑马灯：滚动轨道左右各留 4px 内边距，滚动距离 = 轨道宽度 - 视口宽度。
    const shift = Math.max(1, Math.round(textWidth + 8 - viewportWidth));
    setGreetingMarquee({
      id: greeting.id,
      animate: shouldScroll,
      shift: shouldScroll ? shift : 0,
    });
  }, [greeting, page]);

  // 滚动文本：完成 1 个完整往复（左滚 4s + 等待 1s + 右滚 4s + 等待 1s）后淡出；非滚动文本保持 4 秒淡入淡出后隐藏。
  useEffect(() => {
    if (!greeting || greetingMarquee.id !== greeting.id) return;
    const id = greeting.id;
    let hideTimer = 0;
    let removeTimer = 0;
    if (greetingMarquee.animate) {
      hideTimer = window.setTimeout(() => {
        setGreetingLeavingId(id);
        removeTimer = window.setTimeout(() => {
          setGreeting((current) => (current?.id === id ? null : current));
          setGreetingLeavingId((current) => (current === id ? null : current));
        }, GREETING_FADE_OUT_MS);
      }, GREETING_FADE_IN_MS + GREETING_CYCLE_MS);
    } else {
      hideTimer = window.setTimeout(() => {
        setGreeting((current) => (current?.id === id ? null : current));
      }, GREETING_STATIC_MS);
    }
    return () => {
      window.clearTimeout(hideTimer);
      window.clearTimeout(removeTimer);
    };
  }, [greeting, greetingMarquee.id, greetingMarquee.animate]);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      let loaded: AppState | null = null;
      let loadError: unknown = null;
      let needsRoadmapMigration = false;
      let needsWorkspaceBootstrap = false;
      try {
        const saved = await api.loadState();
        const rawSaved = saved as (AppState & { roadmap?: unknown[] }) | null;
        needsRoadmapMigration = Boolean(
          rawSaved &&
            (!Array.isArray(rawSaved.roadmapProjects) || rawSaved.roadmapProjects.length === 0) &&
            Array.isArray(rawSaved.roadmap) &&
            rawSaved.roadmap.length > 0,
        );
        let normalized = saved ? normalizeState(saved) : null;
        // 兼容旧版浏览器存档或空索引：内容保留，但补齐一个默认工作区。
        if (normalized && (normalized.workspaces.length === 0 || !normalized.activeWorkspaceId)) {
          const seed = createSeedState();
          const fallback = seed.workspaces[0];
          let meta = fallback;
          try {
            meta = await api.createWorkspace(uid("ws"), fallback.title, fallback.type, fallback.description);
          } catch {
            // 文档目录不可用等异常时先使用内存中的默认元数据，后续保存会给出提示。
          }
          normalized = { ...normalized, workspaces: [meta], activeWorkspaceId: meta.id };
          needsWorkspaceBootstrap = true;
        }
        loaded = normalized;
      } catch (error) {
        loadError = error;
      }
      if (cancelled) return;

      let initial: AppState;
      if (loaded) {
        initial = loaded;
      } else if (loadError) {
        initial = createSeedState();
      } else {
        // 首次运行：在文档目录创建默认工作区文件夹。
        initial = createSeedState();
        const fallback = initial.workspaces[0];
        try {
          const meta = await api.createWorkspace(fallback.id, fallback.title, fallback.type, fallback.description);
          initial = { ...initial, workspaces: [meta], activeWorkspaceId: meta.id };
        } catch {
          // 创建失败时保留内存中的默认元数据，让应用仍可进入界面并由后续保存反馈错误。
        }
      }
      if (cancelled) return;

      stateRef.current = initial;
      setState(initial);
      setSaveStatus("saved");

      // 每次启动按当前存档重新注册全局快捷键（开发热重载时若已注册则直接返回）。
      let shortcutError: unknown = null;
      try {
        await api.setShortcut(initial.settings.shortcut);
      } catch (error) {
        shortcutError = error;
      }
      if (cancelled) return;

      if (loadError) {
        setBootNotice({
          title: "读取存档失败，已载入示例数据",
          detail: errorText(loadError),
          tone: "danger",
        });
      } else {
        if (!loaded || needsWorkspaceBootstrap || needsRoadmapMigration) {
          pendingRef.current = initial;
          void flushSave().catch(() => undefined);
        }
        if (shortcutError) {
          setBootNotice({
            title: "全局快捷键未生效",
            detail: `${initial.settings.shortcut} 可能已被其他程序占用，可在「设置 › 快捷键」中重新绑定`,
            tone: "danger",
          });
        }
      }

      // 静默启动：保持窗口隐藏，仅在系统托盘后台运行；否则正常显示主窗口。
      if (!initial.settings.silentStart) {
        window.requestAnimationFrame(() => {
          void api.windowShow().catch(() => undefined);
          showGreeting();
        });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [flushSave, showGreeting]);

  useEffect(() => {
    if (!state || !bootNotice) return;
    notify(bootNotice);
    setBootNotice(null);
  }, [state, bootNotice, notify]);

  const themeSetting = state?.settings.theme;
  useEffect(() => {
    if (!themeSetting) return;
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const apply = () => {
      const resolved = themeSetting === "auto" ? (media.matches ? "dark" : "light") : themeSetting;
      document.documentElement.dataset.theme = resolved;
    };
    apply();
    media.addEventListener("change", apply);
    return () => media.removeEventListener("change", apply);
  }, [themeSetting]);

  const editorSize = state?.settings.editorSize;
  useEffect(() => {
    if (editorSize) document.documentElement.dataset.editorSize = editorSize;
  }, [editorSize]);

  /** 先落盘再隐藏窗口到系统托盘，应用继续在后台常驻运行。 */
  const hideToTray = useCallback(async () => {
    if (closingRef.current) return;
    closingRef.current = true;
    try {
      await flushSave();
      await api.hideToTray();
    } catch (error) {
      notify({
        title: "保存失败，暂时无法转入后台",
        detail: errorText(error),
        tone: "danger",
      });
    } finally {
      closingRef.current = false;
    }
  }, [flushSave, notify]);

  /** 先落盘再彻底退出应用（同时移除托盘图标）。 */
  const requestQuit = useCallback(async () => {
    if (closingRef.current) return;
    closingRef.current = true;
    try {
      await flushSave();
      await api.quitApp();
    } catch (error) {
      notify({
        title: "保存失败，暂时无法退出",
        detail: errorText(error),
        tone: "danger",
      });
    } finally {
      closingRef.current = false;
    }
  }, [flushSave, notify]);

  /** 关闭按钮 / 系统关闭请求统一入口：根据设置询问、常驻托盘或直接退出。 */
  const handleCloseIntent = useCallback(() => {
    if (closingRef.current) return;
    const current = stateRef.current;
    if (!current) {
      void requestQuit();
      return;
    }
    const action = current.settings.closeAction ?? "ask";
    if (action === "tray") {
      void hideToTray();
      return;
    }
    if (action === "quit") {
      void requestQuit();
      return;
    }
    setClosePromptOpen(true);
  }, [hideToTray, requestQuit]);

  const handlePromptStay = useCallback(
    (remember: boolean) => {
      setClosePromptOpen(false);
      if (remember) {
        update((prev) => ({
          ...prev,
          settings: { ...prev.settings, closeAction: "tray" },
        }));
      }
      void hideToTray();
    },
    [hideToTray, update],
  );

  const handlePromptQuit = useCallback(
    (remember: boolean) => {
      setClosePromptOpen(false);
      if (remember) {
        update((prev) => ({
          ...prev,
          settings: { ...prev.settings, closeAction: "quit" },
        }));
      }
      void requestQuit();
    },
    [requestQuit, update],
  );

  useEffect(() => {
    let cancelled = false;
    let dispose: (() => void) | undefined;
    void api
      .onCloseRequested(() => {
        handleCloseIntent();
      })
      .then((unlisten) => {
        if (cancelled) unlisten();
        else dispose = unlisten;
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
      dispose?.();
    };
  }, [handleCloseIntent]);

  // 托盘菜单「退出 Leafnote」：始终真正退出（不再询问），退出前同样先刷新存档。
  useEffect(() => {
    let cancelled = false;
    let dispose: (() => void) | undefined;
    void api
      .onQuitRequested(() => {
        setClosePromptOpen(false);
        void requestQuit();
      })
      .then((unlisten) => {
        if (cancelled) unlisten();
        else dispose = unlisten;
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
      dispose?.();
    };
  }, [requestQuit]);

  const togglePin = useCallback(async () => {
    const current = stateRef.current;
    if (!current) return;
    const pinned = !current.settings.alwaysOnTop;
    try {
      await api.setAlwaysOnTop(pinned);
      update((prev) => ({
        ...prev,
        settings: { ...prev.settings, alwaysOnTop: pinned },
      }));
      notify({ title: pinned ? "窗口已置顶" : "已取消置顶", tone: "default" });
    } catch (error) {
      notify({
        title: "置顶设置失败",
        detail: errorText(error),
        tone: "danger",
      });
    }
  }, [notify, update]);

  const handleNavigate = (next: PageId) => {
    if (next === page) return;
    const order = TABS.map((tab) => tab.id);
    setNavDir(order.indexOf(next) > order.indexOf(page) ? 1 : -1);
    setNavSeq((value) => value + 1);
    setPage(next);
  };

  let content: ReactNode = null;
  if (state) {
    const shared = { state, update, notify, flush, saveStatus };
    switch (page) {
      case "notes":
        content = <NotesPage {...shared} />;
        break;
      case "roadmap":
        content = <RoadmapPage {...shared} />;
        break;
      case "graph":
        content = <GraphPage {...shared} />;
        break;
      case "workspaces":
        content = <WorkspacesPage {...shared} onNavigate={handleNavigate} />;
        break;
      case "settings":
        content = <SettingsPage {...shared} onTogglePin={() => void togglePin()} />;
        break;
    }
  }

  const activeWorkspace =
    state?.workspaces.find((workspace) => workspace.id === state.activeWorkspaceId) ??
    state?.workspaces[0] ??
    null;
  const workspaceTitle = state ? workspaceDisplayTitle(activeWorkspace) : "";

  const greetingScrolling = Boolean(
    greeting && greetingMarquee.id === greeting.id && greetingMarquee.animate,
  );
  const greetingLeaving = Boolean(greeting && greetingLeavingId === greeting.id);

  return (
    <div className={cx("app-shell", state && "is-ready")}>
      <TitleBar
        pinned={state?.settings.alwaysOnTop ?? false}
        workspaceTitle={workspaceTitle}
        onTogglePin={() => void togglePin()}
        onMinimize={() => void api.windowMinimize().catch(() => undefined)}
        onClose={handleCloseIntent}
      />

      {state ? (
        <>
          <main className="page-area">
            {greeting && (
              <div
                key={greeting.id}
                className={cx(
                  "page-greeting",
                  greeting.kind === "special" && "is-special",
                  greetingBox.below && "is-below",
                  greetingScrolling && "is-marquee",
                  greetingLeaving && "is-leaving",
                )}
                style={{ left: greetingBox.left, right: greetingBox.right }}
                data-kind={greeting.kind}
                data-category={greeting.kind === "special" ? greeting.specialDay : greeting.slot}
                role="status"
                aria-live="polite"
              >
                <div
                  className={cx("page-greeting-viewport", greetingScrolling && "is-scrolling")}
                >
                  <div
                    className={cx("page-greeting-track", greetingScrolling && "is-scrolling")}
                    style={
                      greetingScrolling
                        ? ({ "--greeting-shift": `-${greetingMarquee.shift}px` } as CSSProperties)
                        : undefined
                    }
                  >
                    <span ref={greetingTextRef} className="page-greeting-text">
                      {greeting.text}
                    </span>
                  </div>
                </div>
              </div>
            )}
            <div
              key={`${page}-${navSeq}`}
              className={cx("page-wrap", navDir > 0 ? "enter-right" : "enter-left")}
            >
              {content}
            </div>
          </main>
          <TabBar active={page} onChange={handleNavigate} />
        </>
      ) : (
        <div className="boot-screen">
          <LogoMark size={40} />
          <Wordmark />
          <span className="boot-label">GARDENING…</span>
        </div>
      )}

      <Toast toast={toast} />
      {closePromptOpen && (
        <ClosePromptDialog
          onStay={handlePromptStay}
          onQuit={handlePromptQuit}
          onCancel={() => setClosePromptOpen(false)}
        />
      )}
      <div id="overlay-root" className="overlay-root" />
    </div>
  );
}

function errorText(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === "string") return error;
  return "发生未知错误";
}

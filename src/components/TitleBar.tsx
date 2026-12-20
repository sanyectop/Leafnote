import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { CSSProperties, PointerEvent as ReactPointerEvent } from "react";
import { getCurrentWindow, PhysicalPosition } from "@tauri-apps/api/window";
import { Minus, Pin, X } from "lucide-react";
import { isTauri } from "../lib/api";
import { cx, formatClock } from "../lib/utils";
import { LogoMark, Wordmark } from "./Logo";

interface TitleBarProps {
  pinned: boolean;
  workspaceTitle: string;
  onTogglePin: () => void;
  onMinimize: () => void;
  onClose: () => void;
}

/** 标题栏中心的工作区名称：文字超出可用宽度时以 3 字/秒 的速度无缝跑马灯滚动。 */
function WorkspaceTitle({ title }: { title: string }) {
  const viewportRef = useRef<HTMLDivElement>(null);
  const textRef = useRef<HTMLSpanElement>(null);
  const [marquee, setMarquee] = useState({ animate: false, shift: 0, duration: 4 });

  const displayTitle = title.trim();

  useLayoutEffect(() => {
    let cancelled = false;
    const measure = () => {
      if (cancelled) return;
      const viewport = viewportRef.current;
      const text = textRef.current;
      if (!viewport || !text) return;
      const textWidth = text.offsetWidth;
      const viewportWidth = viewport.clientWidth;
      const animate = displayTitle.length > 0 && textWidth > viewportWidth + 1;
      const chars = Array.from(displayTitle).length;
      // 「3 字 1 秒」：跑完一整句的时长 = 字数 / 3 秒；无缝循环间距 18px。
      const duration = Math.max(1.2, chars / 3);
      setMarquee({ animate, shift: animate ? Math.round(textWidth + 18) : 0, duration });
    };
    measure();
    const frame = window.requestAnimationFrame(measure);
    void document.fonts?.ready.then(() => {
      if (!cancelled) measure();
    });
    window.addEventListener("resize", measure);
    return () => {
      cancelled = true;
      window.cancelAnimationFrame(frame);
      window.removeEventListener("resize", measure);
    };
  }, [displayTitle]);

  return (
    <div className="titlebar-workspace" data-tauri-drag-region="">
      <div
        ref={viewportRef}
        className={cx("workspace-title-viewport", marquee.animate && "is-scrolling")}
        role="heading"
        aria-level={2}
        aria-label={displayTitle ? `当前工作区：${displayTitle}` : undefined}
      >
        <div
          className={cx("workspace-title-track", marquee.animate && "is-scrolling")}
          style={
            marquee.animate
              ? ({
                  "--workspace-shift": `-${marquee.shift}px`,
                  "--workspace-duration": `${marquee.duration}s`,
                } as CSSProperties)
              : undefined
          }
        >
          <span ref={textRef} className="workspace-title-text">
            {displayTitle}
          </span>
          {marquee.animate && (
            <span className="workspace-title-text" aria-hidden="true">
              {displayTitle}
            </span>
          )}
        </div>
      </div>
    </div>
  );
}

export function TitleBar({ pinned, workspaceTitle, onTogglePin, onMinimize, onClose }: TitleBarProps) {
  const [clock, setClock] = useState(() => formatClock(new Date()));
  const dragCleanupRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    const timer = window.setInterval(() => setClock(formatClock(new Date())), 15000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    return () => {
      dragCleanupRef.current?.();
    };
  }, []);

  // 鼠标拖动继续走 Tauri 原生 drag region（系统级平滑移动）；
  // 平板触控 / 触控笔不会触发原生 mousedown 拖动，这里用指针事件手动移动窗口。
  const handleTitlePointerDown = (event: ReactPointerEvent<HTMLElement>) => {
    if (event.pointerType === "mouse") return;
    const target = event.target as Element | null;
    if (target?.closest("button")) return;
    if (!isTauri() || dragCleanupRef.current) return;
    event.preventDefault();

    const header = event.currentTarget;
    const win = getCurrentWindow();
    const pointerId = event.pointerId;
    // 不能直接用 PointerEvent.screenX/Y：窗口在拖动中移动时，它在部分 WebView2 环境里
    // 会随窗口位置回退/抖动。用窗口屏幕坐标 + 视口内坐标得到稳定的手指屏幕位置。
    const readFinger = (clientX: number, clientY: number) => ({
      x: window.screenX + clientX,
      y: window.screenY + clientY,
    });
    const start = readFinger(event.clientX, event.clientY);
    let latestX = start.x;
    let latestY = start.y;
    let originX = 0;
    let originY = 0;
    let scale = 1;
    let ready = false;
    let active = true;
    let inFlight = false;
    let dirty = false;
    let lastSentX: number | null = null;
    let lastSentY: number | null = null;

    try {
      header.setPointerCapture(pointerId);
    } catch {
      // 少数环境可能不支持指针捕获，仍可通过 window 监听继续拖动。
    }

    const targetPosition = () => ({
      x: Math.round(originX + (latestX - start.x) * scale),
      y: Math.round(originY + (latestY - start.y) * scale),
    });
    const sendPosition = (x: number, y: number) => {
      if (x === lastSentX && y === lastSentY) return;
      lastSentX = x;
      lastSentY = y;
      inFlight = true;
      void win
        .setPosition(new PhysicalPosition(x, y))
        .catch(() => undefined)
        .finally(() => {
          inFlight = false;
          if (active && dirty) apply();
        });
    };
    const apply = () => {
      if (!active || !ready || !dirty || inFlight) return;
      dirty = false;
      const next = targetPosition();
      sendPosition(next.x, next.y);
    };

    void Promise.all([win.outerPosition(), win.scaleFactor()])
      .then(([position, factor]) => {
        if (!active) return;
        originX = position.x;
        originY = position.y;
        scale = factor;
        ready = true;
        if (latestX !== start.x || latestY !== start.y) {
          dirty = true;
          apply();
        }
      })
      .catch(() => undefined);

    const handleMove = (ev: PointerEvent) => {
      if (ev.pointerId !== pointerId) return;
      ev.preventDefault();
      const point = readFinger(ev.clientX, ev.clientY);
      latestX = point.x;
      latestY = point.y;
      dirty = true;
      apply();
    };
    const finish = (pid: number) => {
      if (!active || pid !== pointerId) return;
      if (ready) {
        const final = targetPosition();
        if (final.x !== lastSentX || final.y !== lastSentY) {
          lastSentX = final.x;
          lastSentY = final.y;
          void win.setPosition(new PhysicalPosition(final.x, final.y)).catch(() => undefined);
        }
      }
      active = false;
      window.removeEventListener("pointermove", handleMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onCancel);
      window.removeEventListener("blur", onBlur);
      if (header.hasPointerCapture(pointerId)) {
        try {
          header.releasePointerCapture(pointerId);
        } catch {
          // ignore
        }
      }
      dragCleanupRef.current = null;
    };
    const onUp = (ev: PointerEvent) => finish(ev.pointerId);
    const onCancel = (ev: PointerEvent) => finish(ev.pointerId);
    const onBlur = () => finish(pointerId);

    dragCleanupRef.current = () => finish(pointerId);
    window.addEventListener("pointermove", handleMove, { passive: false });
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onCancel);
    window.addEventListener("blur", onBlur);
  };

  return (
    <header className="titlebar" data-tauri-drag-region="" onPointerDown={handleTitlePointerDown}>
      <div className="titlebar-brand" data-tauri-drag-region="">
        <LogoMark size={18} />
        <Wordmark />
      </div>
      <WorkspaceTitle title={workspaceTitle} />
      <span className="titlebar-clock" data-tauri-drag-region="">
        {clock}
      </span>
      <div className="titlebar-actions">
        <button
          type="button"
          className={cx("win-btn", pinned && "is-on")}
          onClick={onTogglePin}
          title={pinned ? "取消置顶" : "窗口置顶"}
          aria-label={pinned ? "取消置顶" : "窗口置顶"}
          aria-pressed={pinned}
        >
          <Pin size={11.5} strokeWidth={2} fill={pinned ? "currentColor" : "none"} />
        </button>
        <button
          type="button"
          className="win-btn"
          onClick={onMinimize}
          title="最小化"
          aria-label="最小化"
        >
          <Minus size={13} strokeWidth={2} />
        </button>
        <button
          type="button"
          className="win-btn win-btn-close"
          onClick={onClose}
          title="关闭"
          aria-label="关闭窗口"
        >
          <X size={13} strokeWidth={2.1} />
        </button>
      </div>
    </header>
  );
}

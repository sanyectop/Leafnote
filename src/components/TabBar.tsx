import type { CSSProperties } from "react";
import { LayoutGrid, NotebookPen, Route, SlidersHorizontal, Waypoints } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import type { PageId } from "../lib/types";
import { cx } from "../lib/utils";

export interface TabItem {
  id: PageId;
  label: string;
  icon: LucideIcon;
}

export const TABS: TabItem[] = [
  { id: "notes", label: "随手记", icon: NotebookPen },
  { id: "roadmap", label: "路线图", icon: Route },
  { id: "graph", label: "图表", icon: Waypoints },
  { id: "workspaces", label: "工作区", icon: LayoutGrid },
  { id: "settings", label: "设置", icon: SlidersHorizontal },
];

interface TabBarProps {
  active: PageId;
  onChange: (page: PageId) => void;
}

export function TabBar({ active, onChange }: TabBarProps) {
  const activeIndex = Math.max(
    0,
    TABS.findIndex((tab) => tab.id === active),
  );

  return (
    <div className="tabbar-wrap">
      <nav
        className="tabbar"
        role="tablist"
        aria-label="主导航"
        style={{ "--tab-index": activeIndex } as CSSProperties}
      >
        <span className="tab-indicator" aria-hidden="true" />
        {TABS.map((tab) => {
          const Icon = tab.icon;
          const isActive = tab.id === active;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={isActive}
              className={cx("tab", isActive && "is-active")}
              onClick={() => onChange(tab.id)}
            >
              <Icon size={14.5} strokeWidth={isActive ? 2.25 : 1.9} />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </nav>
    </div>
  );
}

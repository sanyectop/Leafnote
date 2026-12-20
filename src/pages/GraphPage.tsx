import { useEffect, useMemo, useRef, useState } from "react";
import type {
  CSSProperties,
  PointerEvent as ReactPointerEvent,
  ReactNode,
  WheelEvent as ReactWheelEvent,
} from "react";
import {
  ArrowLeft,
  ArrowLeftRight,
  ArrowUpDown,
  Link2,
  LocateFixed,
  Pencil,
  Plus,
  Trash2,
  Unlink,
  Waypoints,
  X,
} from "lucide-react";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { MarkdownEditor } from "../components/MarkdownEditor";
import { NODE_KIND_META, NODE_KIND_ORDER } from "../lib/meta";
import { renderMarkdown } from "../lib/markdown";
import type { GraphEdge, GraphNode, PageProps, SlotOrientation } from "../lib/types";
import { cx, nowIso, uid } from "../lib/utils";

const NODE_W = 124;
const NODE_H = 76;

/** 槽位排布常量，必须与 graph.css 中的节点槽位布局保持一致。 */
const SLOT_INSET = 1; // 卡片边框宽度
const SLOT_STRIP_LEFT = 3; // 槽位条相对内边距左侧的偏移
const SLOT_BTN_W = 14;
const SLOT_GAP = 1;
const SLOT_CENTER_X = SLOT_INSET + SLOT_STRIP_LEFT + SLOT_BTN_W / 2;
const SLOT_PITCH = SLOT_BTN_W + SLOT_GAP;
/** 输入槽正方形中心的纵向位置（相对节点顶边）。 */
const SLOT_ROW_CENTER_Y = SLOT_INSET + 1 + 7.5;

/** 横向布局（左进右出）的槽位常量，必须与 graph.css 中 .slots-horizontal 样式一致。 */
const H_SLOT_FIRST_Y = SLOT_INSET + 1 + 6.5; // 13px 高槽位按钮的中心：8.5
const H_SLOT_PITCH = 14; // 13px 按钮 + 1px 间距

/** 无限画布中 SVG 图层的世界坐标覆盖范围（±8000px，足够任意平移）。 */
const SVG_WORLD_HALF = 8000;
const SVG_WORLD_SIZE = SVG_WORLD_HALF * 2;

interface LinkHover {
  nodeId: string;
  slotIndex: number | null;
  blocked: "occupied" | "self" | null;
}

interface DraftLink {
  from: string;
  outIndex: number;
  x: number;
  y: number;
}

interface SlotLayout {
  edges: GraphEdge[];
  inputsByNode: Map<string, GraphEdge[]>;
  outputsByNode: Map<string, GraphEdge[]>;
  edgeSlots: Map<string, { outIndex: number; inIndex: number }>;
}

function slotAnchorX(node: GraphNode, index: number): number {
  return Math.min(
    node.x + SLOT_CENTER_X + index * SLOT_PITCH,
    node.x + NODE_W - 12,
  );
}

function horizontalSlotY(node: GraphNode, index: number): number {
  return Math.min(
    node.y + H_SLOT_FIRST_Y + index * H_SLOT_PITCH,
    node.y + NODE_H - 8,
  );
}

/** 将折线转换为带圆角的 SVG 路径。 */
function roundedPolyline(points: Array<{ x: number; y: number }>, radius: number): string {
  const pts = points.filter(
    (point, index) =>
      index === 0 ||
      Math.abs(point.x - points[index - 1].x) > 0.01 ||
      Math.abs(point.y - points[index - 1].y) > 0.01,
  );
  if (pts.length === 0) return "";
  if (pts.length === 1) return `M ${pts[0].x} ${pts[0].y}`;

  let d = `M ${pts[0].x} ${pts[0].y}`;
  for (let i = 1; i < pts.length - 1; i += 1) {
    const prev = pts[i - 1];
    const cur = pts[i];
    const next = pts[i + 1];
    const v1x = cur.x - prev.x;
    const v1y = cur.y - prev.y;
    const v2x = next.x - cur.x;
    const v2y = next.y - cur.y;
    const l1 = Math.hypot(v1x, v1y);
    const l2 = Math.hypot(v2x, v2y);
    if (l1 < 0.01 || l2 < 0.01) continue;
    const r = Math.min(radius, l1 / 2, l2 / 2);
    const beforeX = cur.x - (v1x / l1) * r;
    const beforeY = cur.y - (v1y / l1) * r;
    const afterX = cur.x + (v2x / l2) * r;
    const afterY = cur.y + (v2y / l2) * r;
    d += ` L ${beforeX} ${beforeY} Q ${cur.x} ${cur.y} ${afterX} ${afterY}`;
  }
  const last = pts[pts.length - 1];
  return `${d} L ${last.x} ${last.y}`;
}

/**
 * 纵向槽位连线（上进下出）：
 * - 目标在下方：从源节点左下角输出槽（向下三角形）出发，进入目标节点左上角输入槽（正方形）。
 * - 目标在同一行或上方：从输出槽向下出线，沿卡片下方的通道绕到目标左侧竖廊，
 *   再水平进入目标的输入槽，避免曲线穿过节点卡片。
 */
function makeVerticalEdgePath(from: GraphNode, to: GraphNode, outIndex: number, inIndex: number): string {
  const startX = slotAnchorX(from, outIndex);
  const endX = slotAnchorX(to, inIndex);

  if (to.y > from.y) {
    const startY = from.y + NODE_H;
    const endY = to.y;
    const k = Math.max(18, Math.min(42, (endY - startY) * 0.5 + 14));
    return `M ${startX} ${startY} C ${startX} ${startY + k}, ${endX} ${endY - k}, ${endX} ${endY}`;
  }

  const startY = from.y + NODE_H;
  const endY = to.y + SLOT_ROW_CENTER_Y;
  // 无限画布没有边界：同一目标的多个输入槽各走相邻的左移竖廊，避免折线完全重叠。
  const corridorX = to.x - 2 - Math.min(inIndex, 3) * 3;
  const laneY = Math.max(startY, to.y + NODE_H) + 5;

  return roundedPolyline(
    [
      { x: startX, y: startY },
      { x: startX, y: laneY },
      { x: corridorX, y: laneY },
      { x: corridorX, y: endY },
      { x: endX, y: endY },
    ],
    6,
  );
}

/**
 * 横向槽位连线（左进右出）：
 * - 目标在右侧（目标左边缘在源右边缘之右）：从源右侧输出槽（向右三角形）水平平滑连到目标左侧输入槽。
 * - 目标在左侧或同列：从源右侧出线，经两节点外围的圆角折线绕到目标左侧再进入输入槽。
 */
function makeHorizontalEdgePath(from: GraphNode, to: GraphNode, outIndex: number, inIndex: number): string {
  const startX = from.x + NODE_W;
  const startY = horizontalSlotY(from, outIndex);
  const endX = to.x;
  const endY = horizontalSlotY(to, inIndex);

  if (to.x > startX) {
    const gap = endX - startX;
    const k = Math.max(8, Math.min(48, gap * 0.5 + 4));
    return `M ${startX} ${startY} C ${startX + k} ${startY}, ${endX - k} ${endY}, ${endX} ${endY}`;
  }

  const corridorRightX = Math.max(startX, to.x + NODE_W) + 6 + Math.min(outIndex, 3) * 3;
  const corridorLeftX = to.x - 6 - Math.min(inIndex, 3) * 3;
  const fromBottom = from.y + NODE_H;
  const toBottom = to.y + NODE_H;
  // 优先走两卡片之间的水平缝隙；没有缝隙时从两者下方绕行。
  let laneY: number;
  if (fromBottom + 5 <= to.y - 1) {
    laneY = fromBottom + 5;
  } else if (toBottom + 5 <= from.y - 1) {
    laneY = toBottom + 5;
  } else {
    laneY = Math.max(fromBottom, toBottom) + 5;
  }

  return roundedPolyline(
    [
      { x: startX, y: startY },
      { x: corridorRightX, y: startY },
      { x: corridorRightX, y: laneY },
      { x: corridorLeftX, y: laneY },
      { x: corridorLeftX, y: endY },
      { x: endX, y: endY },
    ],
    6,
  );
}

function makeEdgePath(
  from: GraphNode,
  to: GraphNode,
  outIndex: number,
  inIndex: number,
  orientation: SlotOrientation,
): string {
  return orientation === "horizontal"
    ? makeHorizontalEdgePath(from, to, outIndex, inIndex)
    : makeVerticalEdgePath(from, to, outIndex, inIndex);
}

function draftEdgePath(
  sx: number,
  sy: number,
  tx: number,
  ty: number,
  orientation: SlotOrientation,
): string {
  if (orientation === "horizontal") {
    const dx = tx - sx;
    if (dx >= 0) {
      const k = Math.max(8, Math.min(48, dx * 0.5 + 4));
      return `M ${sx} ${sy} C ${sx + k} ${sy}, ${tx - k} ${ty}, ${tx} ${ty}`;
    }
    const k = Math.max(20, Math.min(48, Math.abs(dx) * 0.45 + 12));
    return `M ${sx} ${sy} C ${sx + k} ${sy}, ${tx - k} ${ty}, ${tx} ${ty}`;
  }
  const dy = ty - sy;
  if (dy >= 0) {
    const k = Math.max(16, Math.min(42, dy * 0.5 + 14));
    return `M ${sx} ${sy} C ${sx} ${sy + k}, ${tx} ${ty - k}, ${tx} ${ty}`;
  }
  const k = Math.max(24, Math.min(52, Math.abs(dy) * 0.45 + 16));
  return `M ${sx} ${sy} C ${sx} ${sy + k}, ${tx} ${ty - 6}, ${tx} ${ty}`;
}

function hasNodeOverlap(nodes: GraphNode[], x: number, y: number, pad = 10): boolean {
  return nodes.some(
    (node) =>
      x < node.x + NODE_W + pad &&
      x + NODE_W + pad > node.x &&
      y < node.y + NODE_H + pad &&
      y + NODE_H + pad > node.y,
  );
}

/**
 * 在无限画布中为新节点寻找空位：
 * 优先在当前视口内按「离视口中心最近」挑选不与现有节点重叠的位置；
 * 如果当前视口已排满，则继续在视口外向四周寻找，保证永远有位置。
 */
function findFreeNodePosition(
  nodes: GraphNode[],
  viewport: { width: number; height: number; panX: number; panY: number },
): { x: number; y: number } {
  const { width, height, panX, panY } = viewport;
  const centerX = Math.round(width / 2 - panX - NODE_W / 2);
  const centerY = Math.round(height / 2 - panY - NODE_H / 2);

  // 当前视口内可完整显示节点的世界坐标范围（留 2px 呼吸边）。
  const minX = Math.round(-panX + 2);
  const maxX = Math.round(-panX + width - NODE_W - 2);
  const minY = Math.round(-panY + 2);
  const maxY = Math.round(-panY + height - NODE_H - 2);
  const insideView = (x: number, y: number) => x >= minX && x <= maxX && y >= minY && y <= maxY;

  const gapX = NODE_W + 16;
  const gapY = NODE_H + 14;
  const xs = new Set<number>([minX, maxX, centerX]);
  const ys = new Set<number>([minY, maxY, centerY]);
  for (const node of nodes) {
    xs.add(Math.round(node.x));
    xs.add(Math.round(node.x + gapX));
    xs.add(Math.round(node.x - gapX));
    ys.add(Math.round(node.y));
    ys.add(Math.round(node.y + gapY));
    ys.add(Math.round(node.y - gapY));
  }

  // 候选位置取「视口边界 / 中心」与「已有节点对齐线」的坐标组合，按离视口中心由近到远尝试。
  const candidates: Array<{ x: number; y: number; dist: number }> = [];
  for (const x of xs) {
    for (const y of ys) {
      candidates.push({ x, y, dist: (x - centerX) ** 2 + (y - centerY) ** 2 });
    }
  }
  candidates.sort((a, b) => a.dist - b.dist);

  let firstAnywhere: { x: number; y: number } | null = null;
  for (const candidate of candidates) {
    const { x, y } = candidate;
    if (hasNodeOverlap(nodes, x, y)) continue;
    if (insideView(x, y)) return { x, y };
    if (!firstAnywhere) firstAnywhere = { x, y };
  }
  if (firstAnywhere) return firstAnywhere;

  // 视口与邻近区域都排满时，以视口中心为基准向外做环形搜索，无限画布总能找到空位。
  for (let ring = 1; ring <= 24; ring += 1) {
    for (let dx = -ring; dx <= ring; dx += 1) {
      for (let dy = -ring; dy <= ring; dy += 1) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== ring) continue;
        const x = centerX + dx * gapX;
        const y = centerY + dy * gapY;
        if (!hasNodeOverlap(nodes, x, y)) return { x, y };
      }
    }
  }
  const maxRight = nodes.reduce((max, node) => Math.max(max, node.x + NODE_W), centerX);
  return { x: Math.round(maxRight + 16), y: centerY };
}

interface GraphNodeCardProps {
  node: GraphNode;
  index: number;
  previewHtml: string;
  inputs: GraphEdge[];
  outputs: GraphEdge[];
  isSelected: boolean;
  isSource: boolean;
  isDragging: boolean;
  linkHover: LinkHover | null;
  orientation: SlotOrientation;
  onPointerDown: (event: ReactPointerEvent<HTMLDivElement>, node: GraphNode) => void;
  onOpenEditor: (nodeId: string) => void;
  onInputSlotPointerDown: (
    event: ReactPointerEvent<HTMLButtonElement>,
    node: GraphNode,
    edge: GraphEdge | null,
  ) => void;
  onOutputSlotPointerDown: (
    event: ReactPointerEvent<HTMLButtonElement>,
    node: GraphNode,
    slotIndex: number,
    edge: GraphEdge | null,
  ) => void;
}

function GraphNodeCard({
  node,
  index,
  previewHtml,
  inputs,
  outputs,
  isSelected,
  isSource,
  isDragging,
  linkHover,
  orientation,
  onPointerDown,
  onOpenEditor,
  onInputSlotPointerDown,
  onOutputSlotPointerDown,
}: GraphNodeCardProps) {
  const inputStripRef = useRef<HTMLDivElement>(null);
  const outputStripRef = useRef<HTMLDivElement>(null);
  const kindMeta = NODE_KIND_META[node.kind];
  const hasContent = node.content.trim().length > 0;

  const inputSlots = useMemo<Array<GraphEdge | null>>(() => [...inputs, null], [inputs]);
  const outputSlots = useMemo<Array<GraphEdge | null>>(() => [...outputs, null], [outputs]);

  // 新增连线后槽位增多：自动滚到末尾，让新空槽位保持可见（纵向布局横向滚，横向布局竖向滚）。
  useEffect(() => {
    const strip = inputStripRef.current;
    if (!strip) return;
    if (orientation === "horizontal") strip.scrollTop = strip.scrollHeight;
    else strip.scrollLeft = strip.scrollWidth;
  }, [inputSlots.length, orientation]);

  useEffect(() => {
    const strip = outputStripRef.current;
    if (!strip) return;
    if (orientation === "horizontal") strip.scrollTop = strip.scrollHeight;
    else strip.scrollLeft = strip.scrollWidth;
  }, [outputSlots.length, orientation]);

  const handleStripWheel = (event: ReactWheelEvent<HTMLDivElement>) => {
    const strip = event.currentTarget;
    if (orientation === "horizontal") {
      if (strip.scrollHeight <= strip.clientHeight) return;
      // 横向布局下输入/输出槽是竖直列，滚轮滚动槽位列而不平移画布。
      event.stopPropagation();
      const primary = Math.abs(event.deltaY) >= Math.abs(event.deltaX) ? event.deltaY : event.deltaX;
      if (primary !== 0) strip.scrollTop += primary;
      return;
    }
    if (strip.scrollWidth <= strip.clientWidth) return;
    // 纵向布局下槽位条横向滚动时消费滚轮事件，避免同时触发画布平移。
    event.stopPropagation();
    const primary = Math.abs(event.deltaY) >= Math.abs(event.deltaX) ? event.deltaY : event.deltaX;
    if (primary !== 0) strip.scrollLeft += primary;
  };

  const targetActive = linkHover?.nodeId === node.id && linkHover.blocked === null;
  const rejectSlot =
    linkHover?.nodeId === node.id && linkHover.blocked === "occupied"
      ? linkHover.slotIndex
      : null;

  return (
    <div
      data-node-id={node.id}
      className={cx(
        "graph-node",
        `kind-${node.kind}`,
        isSelected && "is-selected",
        isSource && "is-source",
        isDragging && "is-dragging",
      )}
      style={{ transform: `translate3d(${node.x}px, ${node.y}px, 0)` }}
      onPointerDown={(event) => onPointerDown(event, node)}
      onDoubleClick={(event) => {
        event.stopPropagation();
        onOpenEditor(node.id);
      }}
    >
      <div
        ref={inputStripRef}
        className="node-slot-strip input-row"
        onWheel={handleStripWheel}
      >
        {inputSlots.map((edge, slotIndex) => {
          const occupied = edge !== null;
          const isTarget = !occupied && targetActive;
          const isReject = occupied && rejectSlot === slotIndex;
          return (
            <button
              key={edge ? edge.id : `empty-in-${slotIndex}`}
              type="button"
              className={cx(
                "node-slot",
                "slot-in",
                occupied ? "is-occupied" : "is-empty",
                isTarget && "is-target",
                isReject && "is-reject",
              )}
              data-slot-kind="input"
              data-slot-occupied={occupied ? "true" : "false"}
              data-slot-index={slotIndex}
              aria-label={
                occupied
                  ? `输入槽位 ${slotIndex + 1}：已连接，点击选中连线`
                  : `输入槽位 ${slotIndex + 1}：空闲`
              }
              title={
                occupied
                  ? "已占用的输入槽位（每个槽位仅一条连线）· 点击选中连线"
                  : "空输入槽位"
              }
              onPointerDown={(event) => onInputSlotPointerDown(event, node, edge)}
              onDoubleClick={(event) => event.stopPropagation()}
            >
              <span className="slot-square" />
            </button>
          );
        })}
      </div>

      <span className="node-index">N{String(index + 1).padStart(2, "0")}</span>
      <div className="node-title">{node.title.trim() || "未命名节点"}</div>
      {hasContent ? (
        <div
          className="node-preview"
          dangerouslySetInnerHTML={{ __html: previewHtml }}
        />
      ) : (
        <div className="node-preview is-empty">写下这个节点的想法…</div>
      )}

      <div
        ref={outputStripRef}
        className="node-slot-strip output-row"
        onWheel={handleStripWheel}
      >
        {outputSlots.map((edge, slotIndex) => {
          const occupied = edge !== null;
          const isLinking = !occupied && isSource;
          return (
            <button
              key={edge ? edge.id : `empty-out-${slotIndex}`}
              type="button"
              className={cx(
                "node-slot",
                "slot-out",
                occupied ? "is-occupied" : "is-empty",
                isLinking && "is-linking",
              )}
              data-slot-kind="output"
              data-slot-occupied={occupied ? "true" : "false"}
              data-slot-index={slotIndex}
              aria-label={
                occupied
                  ? `输出槽位 ${slotIndex + 1}：已连接，点击选中连线`
                  : `输出槽位 ${slotIndex + 1}：空闲，可拉出连线`
              }
              title={
                occupied
                  ? "已占用的输出槽位（每个槽位仅一条连线）· 点击选中连线"
                  : "空输出槽位：拖到目标节点，或点击后再点目标节点"
              }
              onPointerDown={(event) => onOutputSlotPointerDown(event, node, slotIndex, edge)}
              onDoubleClick={(event) => event.stopPropagation()}
            >
              <svg
                className="slot-triangle"
                width="10"
                height="9"
                viewBox="0 0 10 9"
                aria-hidden="true"
              >
                <path d="M1.1 1.3h7.8L5 7.9Z" />
              </svg>
            </button>
          );
        })}
      </div>

      <span className="node-kind">
        <span className="node-kind-dot" />
        {kindMeta.label}
      </span>
    </div>
  );
}

export function GraphPage({ state, update, notify, flush }: PageProps) {
  const graph = state.graph;
  const canvasRef = useRef<HTMLDivElement>(null);
  const cleanupRef = useRef<(() => void) | null>(null);
  const editTitleRef = useRef<HTMLInputElement>(null);

  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [selectedEdgeId, setSelectedEdgeId] = useState<string | null>(null);
  const [connectFrom, setConnectFrom] = useState<string | null>(null);
  const [draft, setDraft] = useState<DraftLink | null>(null);
  const [linkHover, setLinkHover] = useState<LinkHover | null>(null);
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [panning, setPanning] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [pendingDelete, setPendingDelete] = useState<{ id: string; title: string } | null>(null);

  const panX = graph.panX ?? 0;
  const panY = graph.panY ?? 0;
  const orientation: SlotOrientation = graph.slotOrientation === "horizontal" ? "horizontal" : "vertical";
  const selectedNode = graph.nodes.find((node) => node.id === selectedNodeId) ?? null;
  const selectedEdge = graph.edges.find((edge) => edge.id === selectedEdgeId) ?? null;
  const editingNode = graph.nodes.find((node) => node.id === editingId) ?? null;
  const editingIndex = editingNode ? graph.nodes.findIndex((node) => node.id === editingNode.id) : -1;

  useEffect(
    () => () => {
      cleanupRef.current?.();
      cleanupRef.current = null;
    },
    [],
  );

  useEffect(() => {
    if (!editingId) return;
    const timer = window.setTimeout(() => {
      const input = editTitleRef.current;
      if (input && input.value.trim() === "") input.focus();
    }, 80);
    return () => window.clearTimeout(timer);
  }, [editingId]);

  useEffect(() => {
    const handleKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || pendingDelete) return;
      if (editingId) {
        event.preventDefault();
        setEditingId(null);
        return;
      }
      if (connectFrom) {
        event.preventDefault();
        setConnectFrom(null);
        return;
      }
      if (draft || panning) {
        cleanupRef.current?.();
        return;
      }
      if (selectedNodeId || selectedEdgeId) {
        event.preventDefault();
        setSelectedNodeId(null);
        setSelectedEdgeId(null);
      }
    };
    window.addEventListener("keydown", handleKey);
    return () => window.removeEventListener("keydown", handleKey);
  }, [editingId, connectFrom, selectedNodeId, selectedEdgeId, pendingDelete, draft, panning]);

  const previews = useMemo(() => {
    const map: Record<string, string> = {};
    for (const node of graph.nodes) map[node.id] = renderMarkdown(node.content);
    return map;
  }, [graph.nodes]);

  /**
   * 槽位分配：
   * 每个节点的输入槽 = 所有连入的边（按创建顺序）+ 末尾 1 个空槽；
   * 输出槽 = 所有连出的边（按创建顺序）+ 末尾 1 个空槽。
   * 每条边独占一个槽位，删边后槽位自动回收并始终保持一个空槽。
   */
  const slotLayout = useMemo<SlotLayout>(() => {
    const nodeIds = new Set(graph.nodes.map((node) => node.id));
    const edges = graph.edges.filter((edge) => nodeIds.has(edge.from) && nodeIds.has(edge.to));
    const inputsByNode = new Map<string, GraphEdge[]>();
    const outputsByNode = new Map<string, GraphEdge[]>();
    for (const node of graph.nodes) {
      inputsByNode.set(node.id, []);
      outputsByNode.set(node.id, []);
    }
    for (const edge of edges) {
      outputsByNode.get(edge.from)?.push(edge);
      inputsByNode.get(edge.to)?.push(edge);
    }
    const edgeSlots = new Map<string, { outIndex: number; inIndex: number }>();
    for (const edge of edges) {
      const outs = outputsByNode.get(edge.from) ?? [];
      const ins = inputsByNode.get(edge.to) ?? [];
      edgeSlots.set(edge.id, {
        outIndex: outs.indexOf(edge),
        inIndex: ins.indexOf(edge),
      });
    }
    return { edges, inputsByNode, outputsByNode, edgeSlots };
  }, [graph.nodes, graph.edges]);

  const edgeViews = useMemo(() => {
    const nodeMap = new Map(graph.nodes.map((node) => [node.id, node]));
    const views: Array<{ edge: GraphEdge; d: string }> = [];
    for (const edge of slotLayout.edges) {
      const from = nodeMap.get(edge.from);
      const to = nodeMap.get(edge.to);
      const slots = slotLayout.edgeSlots.get(edge.id);
      if (!from || !to || !slots) continue;
      views.push({
        edge,
        d: makeEdgePath(from, to, slots.outIndex, slots.inIndex, orientation),
      });
    }
    return views;
  }, [graph.nodes, slotLayout, orientation]);

  const draftSource = draft ? (graph.nodes.find((node) => node.id === draft.from) ?? null) : null;
  const draftD =
    draft && draftSource
      ? orientation === "horizontal"
        ? draftEdgePath(
            draftSource.x + NODE_W,
            horizontalSlotY(draftSource, draft.outIndex),
            draft.x,
            draft.y,
            orientation,
          )
        : draftEdgePath(
            slotAnchorX(draftSource, draft.outIndex),
            draftSource.y + NODE_H,
            draft.x,
            draft.y,
            orientation,
          )
      : null;

  /** 客户端坐标 → 无限画布世界坐标（扣除视角平移）。 */
  const pointFromClient = (clientX: number, clientY: number) => {
    const rect = canvasRef.current?.getBoundingClientRect();
    if (!rect) return { x: 0, y: 0 };
    return { x: clientX - rect.left - panX, y: clientY - rect.top - panY };
  };

  const findLinkTarget = (clientX: number, clientY: number, fromId: string): LinkHover | null => {
    const element = document.elementFromPoint(clientX, clientY) as HTMLElement | null;
    if (!element) return null;
    const nodeEl = element.closest<HTMLElement>("[data-node-id]");
    const nodeId = nodeEl?.dataset.nodeId;
    if (!nodeEl || !nodeId) return null;
    if (nodeId === fromId) return { nodeId, slotIndex: null, blocked: "self" };
    const slotEl = element.closest<HTMLElement>("[data-slot-kind]");
    if (slotEl && slotEl.dataset.slotKind === "input") {
      const slotIndex = Number(slotEl.dataset.slotIndex ?? "0");
      const occupied = slotEl.dataset.slotOccupied === "true";
      return { nodeId, slotIndex, blocked: occupied ? "occupied" : null };
    }
    return { nodeId, slotIndex: null, blocked: null };
  };

  const patchNode = (id: string, patch: Partial<GraphNode>) => {
    update((prev) => ({
      ...prev,
      graph: {
        ...prev.graph,
        nodes: prev.graph.nodes.map((node) =>
          node.id === id ? { ...node, ...patch, updatedAt: nowIso() } : node,
        ),
      },
    }));
  };

  const moveNode = (id: string, x: number, y: number) => {
    update((prev) => ({
      ...prev,
      graph: {
        ...prev.graph,
        nodes: prev.graph.nodes.map((node) =>
          node.id === id ? { ...node, x, y, updatedAt: nowIso() } : node,
        ),
      },
    }));
  };

  const addEdge = (from: string, to: string) => {
    if (from === to) {
      notify({ title: "不能连接到自身", detail: "把线拉到另一个节点的空槽位上吧", tone: "default" });
      return;
    }
    const exists = graph.edges.some(
      (edge) => (edge.from === from && edge.to === to) || (edge.from === to && edge.to === from),
    );
    if (exists) {
      notify({ title: "这两个节点已经相连", detail: "无需重复连线", tone: "default" });
      return;
    }
    update((prev) => {
      const duplicated = prev.graph.edges.some(
        (edge) => (edge.from === from && edge.to === to) || (edge.from === to && edge.to === from),
      );
      if (duplicated) return prev;
      return {
        ...prev,
        graph: {
          ...prev.graph,
          edges: [
            ...prev.graph.edges,
            { id: uid("edge"), from, to, createdAt: nowIso() },
          ],
        },
      };
    });
    setSelectedNodeId(to);
    setSelectedEdgeId(null);
  };

  const attemptConnect = (fromId: string, target: LinkHover) => {
    if (target.blocked === "self") {
      notify({ title: "不能连接到自身", detail: "把线拉到另一个节点的空槽位上吧", tone: "default" });
      return;
    }
    if (target.blocked === "occupied") {
      notify({
        title: "这个输入槽位已被占用",
        detail: "每个槽位只能连一条线，请换一个空槽位",
        tone: "default",
      });
      return;
    }
    addEdge(fromId, target.nodeId);
  };

  const startLink = (
    event: ReactPointerEvent<HTMLButtonElement>,
    fromId: string,
    outIndex: number,
  ) => {
    if (event.pointerType === "mouse" && event.button !== 0) return;
    event.stopPropagation();
    event.preventDefault();
    cleanupRef.current?.();

    setConnectFrom(null);
    setSelectedEdgeId(null);
    setSelectedNodeId(fromId);
    setLinkHover(null);
    const start = pointFromClient(event.clientX, event.clientY);
    setDraft({ from: fromId, outIndex, x: start.x, y: start.y });
    let moved = false;

    const handleMove = (ev: PointerEvent) => {
      const point = pointFromClient(ev.clientX, ev.clientY);
      if (Math.hypot(point.x - start.x, point.y - start.y) > 5) moved = true;
      setDraft({ from: fromId, outIndex, x: point.x, y: point.y });
      if (moved) setLinkHover(findLinkTarget(ev.clientX, ev.clientY, fromId));
    };

    function finish() {
      window.removeEventListener("pointermove", handleMove);
      window.removeEventListener("pointerup", handleUp);
      window.removeEventListener("pointercancel", cancel);
      cleanupRef.current = null;
      setDraft(null);
      setLinkHover(null);
    }

    function handleUp(ev: PointerEvent) {
      const target = moved ? findLinkTarget(ev.clientX, ev.clientY, fromId) : null;
      finish();
      if (!moved) {
        // 轻点空输出槽：进入连线模式，下一次点击目标节点即可连接。
        setConnectFrom(fromId);
        return;
      }
      if (target) attemptConnect(fromId, target);
    }

    function cancel() {
      finish();
    }

    cleanupRef.current = cancel;
    window.addEventListener("pointermove", handleMove);
    window.addEventListener("pointerup", handleUp);
    window.addEventListener("pointercancel", cancel);
  };

  const onOutputSlotPointerDown = (
    event: ReactPointerEvent<HTMLButtonElement>,
    node: GraphNode,
    slotIndex: number,
    edge: GraphEdge | null,
  ) => {
    if (event.pointerType === "mouse" && event.button !== 0) return;
    if (edge) {
      event.stopPropagation();
      event.preventDefault();
      if (connectFrom) {
        notify({
          title: "这个输出槽位已连接",
          detail: "每个槽位只能连一条线，请从新的空槽位拉出连线",
          tone: "default",
        });
        return;
      }
      setConnectFrom(null);
      setSelectedNodeId(null);
      setSelectedEdgeId(edge.id);
      return;
    }
    startLink(event, node.id, slotIndex);
  };

  const onInputSlotPointerDown = (
    event: ReactPointerEvent<HTMLButtonElement>,
    node: GraphNode,
    edge: GraphEdge | null,
  ) => {
    if (event.pointerType === "mouse" && event.button !== 0) return;
    event.stopPropagation();
    event.preventDefault();
    if (connectFrom) {
      if (connectFrom === node.id) {
        setConnectFrom(null);
        return;
      }
      if (edge) {
        notify({
          title: "这个输入槽位已被占用",
          detail: "每个槽位只能连一条线，请换一个空槽位或点击节点空白处",
          tone: "default",
        });
        return;
      }
      const from = connectFrom;
      setConnectFrom(null);
      addEdge(from, node.id);
      return;
    }
    if (edge) {
      setSelectedNodeId(null);
      setSelectedEdgeId(edge.id);
    } else {
      setSelectedEdgeId(null);
      setSelectedNodeId(node.id);
    }
  };

  const onNodePointerDown = (event: ReactPointerEvent<HTMLDivElement>, node: GraphNode) => {
    if (event.pointerType === "mouse" && event.button !== 0) return;
    event.stopPropagation();

    if (connectFrom) {
      if (connectFrom === node.id) {
        setConnectFrom(null);
        return;
      }
      const from = connectFrom;
      setConnectFrom(null);
      addEdge(from, node.id);
      return;
    }

    cleanupRef.current?.();
    setSelectedEdgeId(null);
    setSelectedNodeId(node.id);

    const startX = event.clientX;
    const startY = event.clientY;
    const originX = node.x;
    const originY = node.y;
    let moved = false;

    const handleMove = (ev: PointerEvent) => {
      const dx = ev.clientX - startX;
      const dy = ev.clientY - startY;
      if (!moved && Math.hypot(dx, dy) < 4) return;
      if (!moved) {
        moved = true;
        setDraggingId(node.id);
      }
      // 无限画布：节点可拖到任意世界坐标，不再限制在视口内。
      moveNode(node.id, Math.round(originX + dx), Math.round(originY + dy));
    };

    function finish(commit: boolean) {
      window.removeEventListener("pointermove", handleMove);
      window.removeEventListener("pointerup", handleUp);
      window.removeEventListener("pointercancel", cancel);
      cleanupRef.current = null;
      setDraggingId(null);
      if (commit && moved) void flush();
    }

    function handleUp() {
      finish(true);
    }

    function cancel() {
      finish(false);
    }

    cleanupRef.current = cancel;
    window.addEventListener("pointermove", handleMove);
    window.addEventListener("pointerup", handleUp);
    window.addEventListener("pointercancel", cancel);
  };

  /** 无限画布：按住空白处拖拽平移视角；未发生拖动时视为点击空白（取消选中 / 退出连线模式）。 */
  const handleCanvasPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.pointerType === "mouse" && event.button !== 0) return;
    cleanupRef.current?.();
    if (connectFrom) setConnectFrom(null);
    setSelectedNodeId(null);
    setSelectedEdgeId(null);

    const startX = event.clientX;
    const startY = event.clientY;
    const originX = panX;
    const originY = panY;
    let moved = false;

    const handleMove = (ev: PointerEvent) => {
      const dx = ev.clientX - startX;
      const dy = ev.clientY - startY;
      if (!moved && Math.hypot(dx, dy) < 3) return;
      if (!moved) {
        moved = true;
        setPanning(true);
      }
      const nextX = Math.round(originX + dx);
      const nextY = Math.round(originY + dy);
      update((prev) => ({
        ...prev,
        graph: { ...prev.graph, panX: nextX, panY: nextY },
      }));
    };

    function finish(commit: boolean) {
      window.removeEventListener("pointermove", handleMove);
      window.removeEventListener("pointerup", handleUp);
      window.removeEventListener("pointercancel", cancel);
      cleanupRef.current = null;
      setPanning(false);
      if (commit && moved) void flush();
    }

    function handleUp() {
      finish(true);
    }

    function cancel() {
      finish(false);
    }

    cleanupRef.current = cancel;
    window.addEventListener("pointermove", handleMove);
    window.addEventListener("pointerup", handleUp);
    window.addEventListener("pointercancel", cancel);
  };

  /** 滚轮 / 触控板滚动平移无限画布。 */
  const handleCanvasWheel = (event: ReactWheelEvent<HTMLDivElement>) => {
    const { deltaX, deltaY } = event;
    if (deltaX === 0 && deltaY === 0) return;
    update((prev) => ({
      ...prev,
      graph: {
        ...prev.graph,
        panX: (prev.graph.panX ?? 0) - deltaX,
        panY: (prev.graph.panY ?? 0) - deltaY,
      },
    }));
  };

  /** 将所有节点整体居中显示在视口内（场景为空时复位视角）。 */
  const centerView = () => {
    const rect = canvasRef.current?.getBoundingClientRect();
    if (!rect) return;
    let nextX = 0;
    let nextY = 0;
    if (graph.nodes.length > 0) {
      const minX = Math.min(...graph.nodes.map((node) => node.x));
      const maxX = Math.max(...graph.nodes.map((node) => node.x + NODE_W));
      const minY = Math.min(...graph.nodes.map((node) => node.y));
      const maxY = Math.max(...graph.nodes.map((node) => node.y + NODE_H));
      nextX = Math.round(rect.width / 2 - (minX + maxX) / 2);
      nextY = Math.round(rect.height / 2 - (minY + maxY) / 2);
    }
    update((prev) => ({
      ...prev,
      graph: { ...prev.graph, panX: nextX, panY: nextY },
    }));
    void flush();
  };

  /** 切换连线槽位布局：纵向（上进下出）↔ 横向（左进右出）。 */
  const toggleOrientation = () => {
    if (connectFrom || draft) {
      cleanupRef.current?.();
      setConnectFrom(null);
      setDraft(null);
      setLinkHover(null);
    }
    setSelectedEdgeId(null);
    update((prev) => ({
      ...prev,
      graph: {
        ...prev.graph,
        slotOrientation: prev.graph.slotOrientation === "horizontal" ? "vertical" : "horizontal",
      },
    }));
    void flush();
  };

  const openEditor = (nodeId: string) => {
    setConnectFrom(null);
    setDraft(null);
    setLinkHover(null);
    setSelectedEdgeId(null);
    setSelectedNodeId(nodeId);
    setEditingId(nodeId);
  };

  const addNode = () => {
    const rect = canvasRef.current?.getBoundingClientRect();
    const width = rect?.width ?? 300;
    const height = rect?.height ?? 270;
    const position = findFreeNodePosition(graph.nodes, { width, height, panX, panY });

    const minX = -panX + 2;
    const maxX = -panX + width - NODE_W - 2;
    const minY = -panY + 2;
    const maxY = -panY + height - NODE_H - 2;
    const fullyVisible =
      position.x >= minX && position.x <= maxX && position.y >= minY && position.y <= maxY;
    let nextPanX = panX;
    let nextPanY = panY;
    if (!fullyVisible) {
      // 新节点落在视口外时自动平移，让新节点出现在视口中央。
      nextPanX = Math.round(width / 2 - (position.x + NODE_W / 2));
      nextPanY = Math.round(height / 2 - (position.y + NODE_H / 2));
    }

    const now = nowIso();
    const node: GraphNode = {
      id: uid("node"),
      title: "",
      content: "",
      kind: "idea",
      x: Math.round(position.x),
      y: Math.round(position.y),
      createdAt: now,
      updatedAt: now,
    };
    update((prev) => ({
      ...prev,
      graph: {
        ...prev.graph,
        panX: nextPanX,
        panY: nextPanY,
        nodes: [...prev.graph.nodes, node],
      },
    }));
    setConnectFrom(null);
    setDraft(null);
    setLinkHover(null);
    setSelectedEdgeId(null);
    setSelectedNodeId(node.id);
    setEditingId(node.id);
  };

  const deleteSelectedEdge = () => {
    if (!selectedEdgeId) return;
    const id = selectedEdgeId;
    update((prev) => ({
      ...prev,
      graph: {
        ...prev.graph,
        edges: prev.graph.edges.filter((edge) => edge.id !== id),
      },
    }));
    setSelectedEdgeId(null);
  };

  const confirmDelete = () => {
    if (!pendingDelete) return;
    const target = pendingDelete;
    update((prev) => ({
      ...prev,
      graph: {
        ...prev.graph,
        nodes: prev.graph.nodes.filter((node) => node.id !== target.id),
        edges: prev.graph.edges.filter((edge) => edge.from !== target.id && edge.to !== target.id),
      },
    }));
    if (editingId === target.id) setEditingId(null);
    if (selectedNodeId === target.id) setSelectedNodeId(null);
    if (connectFrom === target.id) setConnectFrom(null);
    if (
      selectedEdgeId &&
      graph.edges.some(
        (edge) => edge.id === selectedEdgeId && (edge.from === target.id || edge.to === target.id),
      )
    ) {
      setSelectedEdgeId(null);
    }
    setPendingDelete(null);
    notify({
      title: "节点已移除",
      detail: target.title.trim()
        ? `「${target.title.trim()}」及其连线已清理`
        : "空白节点及其连线已清理",
      tone: "default",
    });
  };

  let headerActions: ReactNode;
  if (connectFrom) {
    headerActions = (
      <button type="button" className="ghost-pill" onClick={() => setConnectFrom(null)}>
        <X size={12} strokeWidth={2.4} />
        取消连线
      </button>
    );
  } else if (selectedNode) {
    headerActions = (
      <>
        <button
          type="button"
          className="add-btn wide"
          onClick={() => openEditor(selectedNode.id)}
          title="编辑节点"
          aria-label="编辑节点"
        >
          <Pencil size={12.5} strokeWidth={2.2} />
          <span>编辑</span>
        </button>
        <button
          type="button"
          className="icon-btn soft"
          onClick={() => {
            setConnectFrom(selectedNode.id);
            setSelectedEdgeId(null);
          }}
          title="连线：点击后再点目标节点，或从左下角空输出槽拖出；每个槽位仅一条连线"
          aria-label="从这个节点连线"
        >
          <Link2 size={14.5} strokeWidth={2} />
        </button>
        <button
          type="button"
          className="icon-btn ghost-danger"
          onClick={() =>
            setPendingDelete({ id: selectedNode.id, title: selectedNode.title })
          }
          title="删除节点"
          aria-label="删除节点"
        >
          <Trash2 size={13.5} strokeWidth={1.9} />
        </button>
      </>
    );
  } else if (selectedEdge) {
    headerActions = (
      <button type="button" className="ghost-pill danger" onClick={deleteSelectedEdge}>
        <Unlink size={12} strokeWidth={2.1} />
        移除连线
      </button>
    );
  } else {
    headerActions = (
      <button
        type="button"
        className="add-btn"
        onClick={addNode}
        title="新建节点"
        aria-label="新建节点"
      >
        <Plus size={15} strokeWidth={2.6} />
      </button>
    );
  }

  return (
    <section className="page graph-page" aria-label="图表">
      <header className="page-head">
        <div className="page-head-text">
          <div className="page-title-line">
            <h1 className="page-title">图表</h1>
            <span className="page-index">03</span>
          </div>
          <p className={cx("page-sub", connectFrom && "is-accent")}>
            {connectFrom
              ? "连线中 · 点选目标节点"
              : `${graph.nodes.length} 个节点 · ${edgeViews.length} 条连线`}
          </p>
        </div>
        <div className="graph-actions">
          {headerActions}
          <div className="graph-view-tools" role="group" aria-label="画布视图工具">
            {graph.nodes.length > 0 && (
              <button
                type="button"
                className="view-tool-btn"
                onClick={centerView}
                title="将视角居中到全部节点（回到内容）"
                aria-label="居中显示全部节点"
              >
                <LocateFixed size={13.5} strokeWidth={2} />
              </button>
            )}
            <button
              type="button"
              className={cx("view-tool-btn", orientation === "horizontal" && "is-active")}
              onClick={toggleOrientation}
              title={
                orientation === "horizontal"
                  ? "当前：横向连线（左进右出）· 点击切换为纵向（上进下出）"
                  : "当前：纵向连线（上进下出）· 点击切换为横向（左进右出）"
              }
              aria-label={
                orientation === "horizontal"
                  ? "切换连线槽位布局（当前横向，点击切换纵向）"
                  : "切换连线槽位布局（当前纵向，点击切换横向）"
              }
              aria-pressed={orientation === "horizontal"}
            >
              {orientation === "horizontal" ? (
                <ArrowLeftRight size={14} strokeWidth={2.1} />
              ) : (
                <ArrowUpDown size={14} strokeWidth={2.1} />
              )}
            </button>
          </div>
        </div>
      </header>

      <div className="graph-body">
        <div
          ref={canvasRef}
          className={cx(
            "graph-canvas",
            connectFrom && "is-connecting",
            panning && "is-panning",
            orientation === "horizontal" && "slots-horizontal",
          )}
          style={{ "--pan-x": `${panX}px`, "--pan-y": `${panY}px` } as CSSProperties}
          onPointerDown={handleCanvasPointerDown}
          onWheel={handleCanvasWheel}
        >
          <div
            className="graph-world"
            style={{ transform: `translate3d(${panX}px, ${panY}px, 0)` }}
          >
            <svg
              className="graph-svg"
              aria-hidden="true"
              style={{
                left: -SVG_WORLD_HALF,
                top: -SVG_WORLD_HALF,
                width: SVG_WORLD_SIZE,
                height: SVG_WORLD_SIZE,
              }}
            >
              <g transform={`translate(${SVG_WORLD_HALF} ${SVG_WORLD_HALF})`}>
                {edgeViews.map(({ edge, d }) => {
                  const isSelected = selectedEdgeId === edge.id;
                  return (
                    <g key={edge.id} className={cx("edge-group", isSelected && "is-selected")}>
                      <path className="edge-base" d={d} />
                      <path className="edge-flow" d={d} />
                      <path
                        className="edge-hit"
                        d={d}
                        onPointerDown={(event) => {
                          event.stopPropagation();
                          if (connectFrom) {
                            setConnectFrom(null);
                            return;
                          }
                          setSelectedNodeId(null);
                          setSelectedEdgeId(edge.id);
                        }}
                      />
                    </g>
                  );
                })}
                {draftD && (
                  <g className="edge-draft">
                    <path className="edge-draft-line" d={draftD} />
                    <circle
                      className="edge-draft-dot"
                      cx={draft?.x ?? 0}
                      cy={draft?.y ?? 0}
                      r={3}
                    />
                  </g>
                )}
              </g>
            </svg>

            {graph.nodes.map((node, index) => {
              const inputs = slotLayout.inputsByNode.get(node.id) ?? [];
              const outputs = slotLayout.outputsByNode.get(node.id) ?? [];
              const isSource = connectFrom === node.id || draft?.from === node.id;
              return (
                <GraphNodeCard
                  key={node.id}
                  node={node}
                  index={index}
                  previewHtml={previews[node.id] ?? ""}
                  inputs={inputs}
                  outputs={outputs}
                  isSelected={selectedNodeId === node.id}
                  isSource={isSource}
                  isDragging={draggingId === node.id}
                  linkHover={linkHover}
                  orientation={orientation}
                  onPointerDown={onNodePointerDown}
                  onOpenEditor={openEditor}
                  onInputSlotPointerDown={onInputSlotPointerDown}
                  onOutputSlotPointerDown={onOutputSlotPointerDown}
                />
              );
            })}
          </div>

          {graph.nodes.length === 0 && (
            <div className="graph-empty">
              <div className="empty-art">
                <Waypoints size={22} strokeWidth={1.7} />
              </div>
              <h2 className="empty-title">图谱还在等待第一颗种子</h2>
              <p className="empty-desc">新建一个节点，把零散的想法慢慢连成一片。</p>
              <button
                type="button"
                className="btn-primary"
                onClick={addNode}
                onPointerDown={(event) => event.stopPropagation()}
              >
                <Plus size={13} strokeWidth={2.4} />
                新建节点
              </button>
            </div>
          )}

          <span className="canvas-meta" aria-hidden="true">
            拖拽空白平移 · DRAG TO PAN
          </span>
        </div>
      </div>

      {editingNode && (
        <div className="focus-overlay" role="dialog" aria-modal="true" aria-label="编辑节点">
          <div className="focus-bar">
            <button
              type="button"
              className="icon-btn soft"
              onClick={() => {
                setEditingId(null);
                void flush();
              }}
              title="返回图表"
              aria-label="返回图表"
            >
              <ArrowLeft size={15} strokeWidth={2.1} />
            </button>
            <div className="focus-bar-title">
              <span className="focus-bar-en">NODE</span>
              <span className="focus-bar-index">
                N{String(editingIndex + 1).padStart(2, "0")}
              </span>
            </div>
            <button
              type="button"
              className="icon-btn ghost-danger"
              onClick={() =>
                setPendingDelete({ id: editingNode.id, title: editingNode.title })
              }
              title="删除节点"
              aria-label="删除节点"
            >
              <Trash2 size={13.5} strokeWidth={1.9} />
            </button>
          </div>

          <div className="detail-card">
            <div className="detail-title-row">
              <span
                className={cx("detail-kind-dot", `kind-${editingNode.kind}`)}
                aria-hidden="true"
              />
              <input
                ref={editTitleRef}
                className="detail-title-input"
                value={editingNode.title}
                onChange={(event) =>
                  patchNode(editingNode.id, { title: event.target.value })
                }
                onBlur={() => {
                  void flush();
                }}
                placeholder="给这个节点起个名字"
                maxLength={32}
                aria-label="节点标题"
                spellCheck={false}
              />
            </div>
            <div className="detail-meta-row">
              <div className="kind-picker" role="group" aria-label="节点类型">
                {NODE_KIND_ORDER.map((kind) => (
                  <button
                    key={kind}
                    type="button"
                    className={cx(
                      "kind-option",
                      `kind-${kind}`,
                      editingNode.kind === kind && "is-active",
                    )}
                    aria-pressed={editingNode.kind === kind}
                    onClick={() => patchNode(editingNode.id, { kind })}
                  >
                    <span className="kind-dot" />
                    {NODE_KIND_META[kind].label}
                  </button>
                ))}
              </div>
              <span className="kind-en mono">{NODE_KIND_META[editingNode.kind].en}</span>
            </div>
            <MarkdownEditor
              key={editingNode.id}
              initialContent={editingNode.content}
              placeholder="写下这个节点的想法… 支持加粗、列表与引用等 Markdown 格式"
              onChange={(content) => patchNode(editingNode.id, { content })}
              onBlur={() => {
                void flush();
              }}
            />
          </div>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(pendingDelete)}
        title="删除这个节点？"
        description={
          pendingDelete
            ? `「${pendingDelete.title.trim() || "未命名节点"}」及其相关连线会被一并移除。`
            : undefined
        }
        confirmLabel="删除"
        tone="danger"
        icon={<Trash2 size={16} strokeWidth={1.9} />}
        onConfirm={confirmDelete}
        onCancel={() => setPendingDelete(null)}
      />
    </section>
  );
}

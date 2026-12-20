import { DEFAULT_SHORTCUT, isValidShortcut } from "./shortcut";
import type { AppState, Milestone, RoadmapProject, WorkspaceMeta } from "./types";
import { dateOffset } from "./utils";
import { normalizeWorkspaceMeta } from "./workspaces";

function normalizeMilestone(item: Milestone, fallbackTime: string): Milestone {
  return {
    id: item.id,
    title: item.title ?? "",
    content: item.content ?? "",
    status: item.status ?? "todo",
    targetDate: item.targetDate ?? "",
    createdAt: item.createdAt ?? fallbackTime,
    updatedAt: item.updatedAt ?? fallbackTime,
  };
}

export function createSeedState(): AppState {
  const now = new Date().toISOString();
  const earlier = new Date(Date.now() - 1000 * 60 * 42).toISOString();

  return {
    version: 1,
    notes: [
      {
        id: "note-welcome",
        title: "欢迎来到 Leafnote",
        content: [
          "## 把念头种下来",
          "",
          "这里是你的**数字花园**。随手写下的每一行，都会在这里慢慢生长。",
          "",
          "- [ ] 写下一篇今日手记",
          "- [ ] 在路线图上种下一个目标",
          "- [ ] 打开图表，把想法连成一片",
          "",
          "> 少即是多，记下此刻最重要的那一句。",
        ].join("\n"),
        createdAt: earlier,
        updatedAt: now,
      },
      {
        id: "note-spark",
        title: "今日灵感",
        content: [
          "今天想做的事，用一句话写下来：",
          "",
          "**把复杂的事，讲得像一杯温水。**",
          "",
          "- 清晨散步 20 分钟",
          "- 读完手边那本书的第三章",
        ].join("\n"),
        createdAt: earlier,
        updatedAt: earlier,
      },
    ],
    activeNoteId: "note-welcome",
    roadmapProjects: [
      {
        id: "project-garden",
        title: "数字花园",
        milestones: [
          {
            id: "mile-garden",
            title: "整理数字花园",
            content: [
              "把散落的笔记收进 **Leafnote**，建立自己的索引方式。",
              "",
              "- [x] 选定一款顺手的记录工具",
              "- [x] 写下第一篇手记",
            ].join("\n"),
            status: "done",
            targetDate: dateOffset(-8),
            createdAt: earlier,
            updatedAt: earlier,
          },
          {
            id: "mile-daily",
            title: "养成每日记录",
            content: [
              "每天睡前写三行，让记录像呼吸一样自然：",
              "",
              "- [x] 写下一件完成的小事",
              "- [ ] 记下一个突发的念头",
              "- [ ] 给明天留一句提醒",
            ].join("\n"),
            status: "doing",
            targetDate: dateOffset(13),
            createdAt: earlier,
            updatedAt: now,
          },
          {
            id: "mile-graph",
            title: "长成自己的知识图谱",
            content: [
              "把相关的念头连成网络，每周回顾一次**图谱**。",
              "",
              "- [ ] 每周新增 2 条节点连线",
              "- [ ] 月末整理一次路线图",
            ].join("\n"),
            status: "todo",
            targetDate: dateOffset(44),
            createdAt: earlier,
            updatedAt: earlier,
          },
        ],
        createdAt: earlier,
        updatedAt: now,
      },
      {
        id: "project-reading",
        title: "阅读与输出",
        milestones: [
          {
            id: "mile-reading",
            title: "读完三本枕边书",
            content: [
              "每晚读 20 分钟，把喜欢的句子抄进**随手记**。",
              "",
              "- [x] 养成睡前阅读习惯",
              "- [ ] 读完第二本书",
              "- [ ] 写下三则读书笔记",
            ].join("\n"),
            status: "doing",
            targetDate: dateOffset(21),
            createdAt: earlier,
            updatedAt: earlier,
          },
          {
            id: "mile-review",
            title: "写一篇年度总结",
            content: [
              "把这一年的手记、路线图和图表翻一遍，写成一篇给自己的总结。",
              "",
              "- [ ] 回看全部手记",
              "- [ ] 挑出十个关键词",
            ].join("\n"),
            status: "todo",
            targetDate: dateOffset(35),
            createdAt: earlier,
            updatedAt: earlier,
          },
        ],
        createdAt: earlier,
        updatedAt: earlier,
      },
    ],
    activeProjectId: "project-garden",
    graph: {
      nodes: [
        {
          id: "node-morning",
          title: "晨间灵感",
          content: "把 **随手记** 当作每日入口，记下醒来最清晰的念头。",
          kind: "idea",
          x: 8,
          y: 6,
          createdAt: earlier,
          updatedAt: now,
        },
        {
          id: "node-route",
          title: "拆成路线",
          content: "把反复出现的念头写成 *里程碑*，拆成可勾选的小步。",
          kind: "action",
          x: 144,
          y: 92,
          createdAt: earlier,
          updatedAt: earlier,
        },
        {
          id: "node-connect",
          title: "连成一片",
          content: "笔记越积越多时，用 **连线** 找出隐藏的暗线。",
          kind: "resource",
          x: 8,
          y: 178,
          createdAt: earlier,
          updatedAt: earlier,
        },
      ],
      edges: [
        {
          id: "edge-1",
          from: "node-morning",
          to: "node-route",
          createdAt: earlier,
        },
        {
          id: "edge-2",
          from: "node-route",
          to: "node-connect",
          createdAt: earlier,
        },
      ],
      panX: 0,
      panY: 0,
      slotOrientation: "vertical",
    },
    settings: {
      theme: "light",
      editorSize: "md",
      alwaysOnTop: false,
      shortcut: DEFAULT_SHORTCUT,
      closeAction: "ask",
      silentStart: false,
      autoStart: false,
    },
    workspaces: [
      {
        id: "ws-default",
        folder: "我的工作区",
        title: "我的工作区",
        type: "other",
        description: "默认工作区，记录随手记、路线图与图表",
        createdAt: earlier,
        updatedAt: now,
      },
    ],
    activeWorkspaceId: "ws-default",
  };
}

/** 补齐旧版存档缺失的字段，并把旧版单一路线图（roadmap 数组）迁移为项目。 */
export function normalizeState(raw: Partial<AppState> & { roadmap?: Milestone[] }): AppState {
  const seed = createSeedState();
  const now = new Date().toISOString();
  const notes = Array.isArray(raw.notes) ? raw.notes : [];

  const rawProjects = Array.isArray(raw.roadmapProjects) ? raw.roadmapProjects : null;
  const legacyRoadmap = Array.isArray(raw.roadmap)
    ? raw.roadmap.map((item) => normalizeMilestone(item, now))
    : [];

  let roadmapProjects: RoadmapProject[];
  if (rawProjects && rawProjects.length > 0) {
    roadmapProjects = rawProjects.map((project) => {
      const createdAt = project.createdAt ?? now;
      return {
        id: project.id,
        title: project.title ?? "",
        milestones: Array.isArray(project.milestones)
          ? project.milestones.map((item) => normalizeMilestone(item, createdAt))
          : [],
        createdAt,
        updatedAt: project.updatedAt ?? createdAt,
      };
    });
  } else if (legacyRoadmap.length > 0) {
    // 旧版只有一条路线图：收进一个默认项目，保留全部里程碑。
    const createdAt = legacyRoadmap[0]?.createdAt ?? now;
    const updatedAt = legacyRoadmap.reduce(
      (latest, item) => (item.updatedAt > latest ? item.updatedAt : latest),
      legacyRoadmap[0]?.updatedAt ?? now,
    );
    roadmapProjects = [
      {
        id: "project-legacy",
        title: "我的路线图",
        milestones: legacyRoadmap,
        createdAt,
        updatedAt,
      },
    ];
  } else {
    roadmapProjects = [];
  }

  const requestedProject = raw.activeProjectId;
  const activeProjectId =
    requestedProject && roadmapProjects.some((project) => project.id === requestedProject)
      ? requestedProject
      : roadmapProjects[0]?.id ?? null;

  const workspaces = (Array.isArray(raw.workspaces) ? raw.workspaces : [])
    .map((item) => normalizeWorkspaceMeta(item))
    .filter((item): item is WorkspaceMeta => Boolean(item));
  const requestedWorkspace = raw.activeWorkspaceId;
  const activeWorkspaceId =
    requestedWorkspace && workspaces.some((workspace) => workspace.id === requestedWorkspace)
      ? requestedWorkspace
      : workspaces[0]?.id ?? "";

  return {
    version: 1,
    notes: notes.map((note) => ({
      id: note.id,
      title: note.title ?? "",
      content: note.content ?? "",
      createdAt: note.createdAt ?? now,
      updatedAt: note.updatedAt ?? now,
    })),
    activeNoteId: raw.activeNoteId ?? notes[0]?.id ?? null,
    roadmapProjects,
    activeProjectId,
    graph: {
      panX: Number.isFinite(raw.graph?.panX) ? raw.graph?.panX ?? 0 : 0,
      panY: Number.isFinite(raw.graph?.panY) ? raw.graph?.panY ?? 0 : 0,
      slotOrientation: raw.graph?.slotOrientation === "horizontal" ? "horizontal" : "vertical",
      nodes: Array.isArray(raw.graph?.nodes)
        ? raw.graph.nodes.map((node) => ({
            id: node.id,
            title: node.title ?? "",
            content: node.content ?? "",
            kind: node.kind ?? "idea",
            x: Number.isFinite(node.x) ? node.x : 12,
            y: Number.isFinite(node.y) ? node.y : 12,
            createdAt: node.createdAt ?? now,
            updatedAt: node.updatedAt ?? now,
          }))
        : [],
      edges: Array.isArray(raw.graph?.edges)
        ? raw.graph.edges.map((edge) => ({
            id: edge.id,
            from: edge.from,
            to: edge.to,
            createdAt: edge.createdAt ?? now,
          }))
        : [],
    },
    settings: {
      theme: raw.settings?.theme ?? seed.settings.theme,
      editorSize: raw.settings?.editorSize ?? seed.settings.editorSize,
      alwaysOnTop: Boolean(raw.settings?.alwaysOnTop),
      shortcut: isValidShortcut(raw.settings?.shortcut)
        ? raw.settings.shortcut
        : DEFAULT_SHORTCUT,
      closeAction:
        raw.settings?.closeAction === "tray" || raw.settings?.closeAction === "quit"
          ? raw.settings.closeAction
          : "ask",
      silentStart: Boolean(raw.settings?.silentStart),
      autoStart: Boolean(raw.settings?.autoStart),
    },
    workspaces,
    activeWorkspaceId,
  };
}

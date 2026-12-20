import { useRef, useState } from "react";
import { EditorContent, useEditor, useEditorState } from "@tiptap/react";
import { Extension, InputRule } from "@tiptap/core";
import type { Editor } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import Image from "@tiptap/extension-image";
import TaskList from "@tiptap/extension-task-list";
import TaskItem from "@tiptap/extension-task-item";
import Placeholder from "@tiptap/extension-placeholder";
import { Markdown } from "tiptap-markdown";
import {
  Bold,
  Code,
  Heading2,
  Heading3,
  Italic,
  List,
  ListChecks,
  Paperclip,
  Quote,
  SquareCode,
  Strikethrough,
} from "lucide-react";
import { ConfirmDialog } from "./ConfirmDialog";
import {
  attachmentName,
  collectPastedFiles,
  downloadDataUrl,
  exceedsPasteLimit,
  formatFileSize,
  isImageFile,
  readFileAsDataUrl,
} from "../lib/attachments";
import { cx } from "../lib/utils";

/** 让 tiptap-markdown 解析内嵌图片 / 附件时允许 data: URL（HTML 仍关闭，javascript: 仍拦截）。 */
const DataUriMarkdown = Extension.create({
  name: "dataUriMarkdown",
  addStorage() {
    return {
      markdown: {
        parse: {
          setup(md: { validateLink: (url: string) => boolean }) {
            const target = md as unknown as {
              __leafnoteDataUri?: boolean;
              validateLink: (url: string) => boolean;
            };
            if (target.__leafnoteDataUri) return;
            target.__leafnoteDataUri = true;
            const original = target.validateLink.bind(target);
            target.validateLink = (url: string) => url.startsWith("data:") || original(url);
          },
        },
      },
    };
  },
});

async function insertAttachments(editor: Editor, files: File[]) {
  const nodes: Array<Record<string, unknown>> = [];
  for (const file of files) {
    let dataUrl = "";
    try {
      dataUrl = await readFileAsDataUrl(file);
    } catch {
      continue;
    }
    if (!dataUrl) continue;
    const name = attachmentName(file);
    if (isImageFile(file)) {
      nodes.push({ type: "image", attrs: { src: dataUrl, alt: name, title: null } });
    } else {
      nodes.push({
        type: "paragraph",
        content: [
          {
            type: "text",
            text: name,
            marks: [{ type: "link", attrs: { href: dataUrl } }],
          },
        ],
      });
    }
  }
  if (!nodes.length || editor.isDestroyed) return;
  editor.chain().focus().insertContent(nodes).run();
}

interface MarkdownEditorProps {
  /** 仅作为初始内容；切换文档时请通过 key 重新挂载编辑器。 */
  initialContent: string;
  placeholder?: string;
  onChange: (markdown: string) => void;
  onBlur?: () => void;
  showToolbar?: boolean;
  className?: string;
}

function readMarkdown(editor: Editor): string {
  const storage = editor.storage as unknown as {
    markdown?: { getMarkdown?: () => string };
  };
  return storage.markdown?.getMarkdown?.() ?? "";
}

/**
 * 「- [ ] 」「[ ] 」「[x] 」快捷输入：
 * 输入 `- ` 生成无序列表后，在条目开头敲 `[ ] ` 即把整个列表转为任务清单。
 */
const TaskListShortcut = Extension.create({
  name: "taskListShortcut",
  addInputRules() {
    return [
      new InputRule({
        find: /^\[([ xX]?)\]\s$/,
        handler: ({ state, range, match, chain }) => {
          const { $from } = state.selection;
          if ($from.parent.type.name !== "paragraph") return;
          if (range.from !== $from.start()) return;

          let insideTaskItem = false;
          let insideOrderedList = false;
          for (let depth = $from.depth - 1; depth > 0; depth -= 1) {
            const name = $from.node(depth).type.name;
            if (name === "taskItem") insideTaskItem = true;
            if (name === "orderedList") insideOrderedList = true;
          }
          // 有序列表里保留原样输入，不做转换。
          if (insideOrderedList && !insideTaskItem) return;

          const checked = (match[1] ?? "").toLowerCase() === "x";
          if (insideTaskItem) {
            // 已处于任务清单：`[x] ` 勾选当前项，`[ ] ` 保持未完成。
            chain().focus().deleteRange(range).updateAttributes("taskItem", { checked }).run();
            return;
          }
          const commands = chain().focus().deleteRange(range).toggleTaskList();
          if (checked) commands.updateAttributes("taskItem", { checked: true });
          commands.run();
        },
      }),
    ];
  },
});

function EditorToolbar({ editor }: { editor: Editor }) {
  const state = useEditorState({
    editor,
    selector: ({ editor: current }) => ({
      bold: current.isActive("bold"),
      italic: current.isActive("italic"),
      strike: current.isActive("strike"),
      headingLevel: current.isActive("heading", { level: 3 })
        ? 3
        : current.isActive("heading", { level: 2 })
          ? 2
          : current.isActive("heading", { level: 1 })
            ? 1
            : 0,
      bulletList: current.isActive("bulletList"),
      taskList: current.isActive("taskList"),
      blockquote: current.isActive("blockquote"),
      code: current.isActive("code"),
      codeBlock: current.isActive("codeBlock"),
    }),
  });

  const headingLevel = state.headingLevel;
  const tools = [
    {
      id: "bold",
      title: "加粗 · Ctrl+B",
      icon: Bold,
      active: state.bold,
      run: () => editor.chain().focus().toggleBold().run(),
    },
    {
      id: "italic",
      title: "斜体 · Ctrl+I",
      icon: Italic,
      active: state.italic,
      run: () => editor.chain().focus().toggleItalic().run(),
    },
    {
      id: "strike",
      title: "删除线",
      icon: Strikethrough,
      active: state.strike,
      run: () => editor.chain().focus().toggleStrike().run(),
    },
    {
      id: "heading",
      title: "标题（H2 → H3 → 正文）",
      icon: headingLevel === 3 ? Heading3 : Heading2,
      active: headingLevel > 0,
      run: () => {
        if (headingLevel === 2) {
          editor.chain().focus().setHeading({ level: 3 }).run();
        } else if (headingLevel === 3 || headingLevel === 1) {
          editor.chain().focus().setParagraph().run();
        } else {
          editor.chain().focus().setHeading({ level: 2 }).run();
        }
      },
    },
    {
      id: "bullet",
      title: "无序列表 · 「- 」",
      icon: List,
      active: state.bulletList,
      run: () => editor.chain().focus().toggleBulletList().run(),
    },
    {
      id: "task",
      title: "任务清单",
      icon: ListChecks,
      active: state.taskList,
      run: () => editor.chain().focus().toggleTaskList().run(),
    },
    {
      id: "quote",
      title: "引用 · 「> 」",
      icon: Quote,
      active: state.blockquote,
      run: () => editor.chain().focus().toggleBlockquote().run(),
    },
    {
      id: "code",
      title: "行内代码 · Ctrl+E",
      icon: Code,
      active: state.code,
      run: () => editor.chain().focus().toggleCode().run(),
    },
    {
      id: "codeBlock",
      title: "代码块 · 「```」",
      icon: SquareCode,
      active: state.codeBlock,
      run: () => editor.chain().focus().toggleCodeBlock().run(),
    },
  ];

  return (
    <div className="editor-toolbar" role="toolbar" aria-label="Markdown 格式工具栏">
      {tools.map((tool) => {
        const Icon = tool.icon;
        return (
          <button
            key={tool.id}
            type="button"
            className={cx("tool-btn", tool.active && "is-active")}
            aria-label={tool.title}
            aria-pressed={tool.active}
            title={tool.title}
            onMouseDown={(event) => event.preventDefault()}
            onClick={tool.run}
          >
            <Icon size={13.5} strokeWidth={2.1} />
          </button>
        );
      })}
    </div>
  );
}

export function MarkdownEditor({
  initialContent,
  placeholder = "写点什么…",
  onChange,
  onBlur,
  showToolbar = true,
  className,
}: MarkdownEditorProps) {
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const onBlurRef = useRef(onBlur);
  onBlurRef.current = onBlur;
  const lastMarkdownRef = useRef(initialContent);
  const editorRef = useRef<Editor | null>(null);
  const [pendingFiles, setPendingFiles] = useState<File[] | null>(null);

  const editor = useEditor({
    extensions: [
      StarterKit.configure({
        heading: { levels: [1, 2, 3] },
        link: {
          openOnClick: false,
          autolink: true,
          isAllowedUri: (url, ctx) => url.startsWith("data:") || ctx.defaultValidate(url),
        },
      }),
      Image.configure({
        inline: false,
        allowBase64: true,
      }),
      TaskList,
      TaskItem.configure({ nested: true }),
      TaskListShortcut,
      DataUriMarkdown,
      Placeholder.configure({ placeholder }),
      Markdown.configure({
        html: false,
        tightLists: true,
        bulletListMarker: "-",
        linkify: true,
        breaks: false,
        transformPastedText: true,
        transformCopiedText: true,
      }),
    ],
    content: initialContent,
    autofocus: false,
    editorProps: {
      attributes: {
        class: "ln-editor",
        spellcheck: "false",
      },
      handlePaste: (_view, event) => {
        const files = collectPastedFiles(event.clipboardData);
        if (files.length === 0) return false;
        event.preventDefault();
        if (files.some((file) => exceedsPasteLimit(file.size))) {
          setPendingFiles(files);
          return true;
        }
        const current = editorRef.current;
        if (current) void insertAttachments(current, files);
        return true;
      },
      handleClick: (_view, _pos, event) => {
        const target = event.target as HTMLElement | null;
        const anchor = target?.closest("a[href]") as HTMLAnchorElement | null;
        const href = anchor?.getAttribute("href") ?? "";
        if (!anchor || !href.startsWith("data:")) return false;
        event.preventDefault();
        downloadDataUrl(href, anchor.textContent?.trim() || "附件");
        return true;
      },
    },
    onCreate: ({ editor: current }) => {
      editorRef.current = current;
    },
    onDestroy: () => {
      editorRef.current = null;
    },
    onUpdate: ({ editor: current }) => {
      const markdown = readMarkdown(current);
      if (markdown !== lastMarkdownRef.current) {
        lastMarkdownRef.current = markdown;
        onChangeRef.current(markdown);
      }
    },
    onBlur: () => {
      onBlurRef.current?.();
    },
  });

  const oversized = pendingFiles?.filter((file) => exceedsPasteLimit(file.size)) ?? [];
  const oversizedText = oversized
    .map((file) => `「${attachmentName(file)}」${formatFileSize(file.size)}`)
    .join("、");

  return (
    <div className={cx("md-editor", !showToolbar && "no-toolbar", className)}>
      <EditorContent editor={editor} className="md-editor-content" />
      {showToolbar && <EditorToolbar editor={editor} />}
      <ConfirmDialog
        open={Boolean(pendingFiles)}
        title="文件超过 10MB，仍要粘贴吗？"
        description={
          oversized.length > 0
            ? `${oversizedText} 超过 10MB 限制。继续粘贴会将文件以 Base64 内嵌到当前笔记，可能明显增大存档、备份与云同步文件。`
            : undefined
        }
        confirmLabel="仍然粘贴"
        cancelLabel="取消"
        tone="primary"
        icon={<Paperclip size={16} strokeWidth={1.9} />}
        onConfirm={() => {
          const files = pendingFiles;
          setPendingFiles(null);
          if (files && editorRef.current) void insertAttachments(editorRef.current, files);
        }}
        onCancel={() => setPendingFiles(null)}
      />
    </div>
  );
}

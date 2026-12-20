import MarkdownIt from "markdown-it";

const md = new MarkdownIt({
  html: false,
  linkify: true,
  breaks: true,
  typographer: false,
});

// 允许粘贴的内嵌附件 / 图片使用 data: URL（HTML 仍被禁用，javascript: 等仍被拦截）。
const defaultValidateLink = md.validateLink.bind(md);
md.validateLink = (url: string) => url.startsWith("data:") || defaultValidateLink(url);

/** 将 Markdown 渲染为安全的 HTML（禁用原始 HTML），用于卡片预览与节点摘要。 */
export function renderMarkdown(markdown: string): string {
  return md.render(markdown ?? "");
}

/** 提取纯文本，用于卡片摘要、列表副标题等。 */
export function markdownToText(markdown: string): string {
  if (!markdown) return "";
  const html = md.render(markdown);
  const doc = new DOMParser().parseFromString(html, "text/html");
  doc.querySelectorAll("input").forEach((input) => input.remove());
  return (doc.body.textContent ?? "")
    .replace(/\[[ xX]\]\s*/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

export function markdownExcerpt(markdown: string, maxLength = 64): string {
  const text = markdownToText(markdown);
  if (text.length <= maxLength) return text;
  return `${text.slice(0, maxLength).trimEnd()}…`;
}

/** 统计任务清单的完成情况，用于路线图里程碑进度。 */
export function countTasks(markdown: string): { done: number; total: number } {
  const matches = (markdown ?? "").match(/^\s*[-*+]\s+\[([ xX])\]\s+/gm) ?? [];
  let done = 0;
  for (const line of matches) {
    if (/\[[xX]\]/.test(line)) done += 1;
  }
  return { done, total: matches.length };
}

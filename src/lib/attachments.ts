/** 单个粘贴附件超过 10MB 时先提示确认（10 MiB = 10 * 1024 * 1024 字节）。 */
export const MAX_PASTE_BYTES = 10 * 1024 * 1024;

export function exceedsPasteLimit(size: number): boolean {
  return size > MAX_PASTE_BYTES;
}

export function isImageFile(file: File): boolean {
  return file.type.toLowerCase().startsWith("image/");
}

export function formatFileSize(bytes: number): string {
  if (bytes >= 1024 * 1024) {
    const mb = bytes / (1024 * 1024);
    if (mb >= 100) return `${mb.toFixed(0)} MB`;
    // 向上取到 0.1 MB，避免「10 MB 超过 10MB 限制」这类自相矛盾的显示。
    return `${(Math.ceil(mb * 10) / 10).toFixed(1)} MB`;
  }
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${bytes} B`;
}

export function attachmentName(file: File): string {
  const name = file.name.trim();
  if (name) return name;
  return isImageFile(file) ? "粘贴的图片" : "粘贴的附件";
}

/** 从剪贴板读取文件列表；截图图片与资源管理器复制的文件都会出现在 files / items 中。 */
export function collectPastedFiles(clipboardData: DataTransfer | null): File[] {
  if (!clipboardData) return [];
  const files: File[] = [];
  if (clipboardData.files && clipboardData.files.length > 0) {
    for (const file of Array.from(clipboardData.files)) files.push(file);
  } else if (clipboardData.items && clipboardData.items.length > 0) {
    for (const item of Array.from(clipboardData.items)) {
      if (item.kind !== "file") continue;
      const file = item.getAsFile();
      if (file) files.push(file);
    }
  }
  return files.filter((file) => file.size > 0 || file.type.startsWith("image/") || file.name.trim() !== "");
}

export function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(typeof reader.result === "string" ? reader.result : "");
    reader.onerror = () => reject(reader.error ?? new Error("读取文件失败"));
    reader.readAsDataURL(file);
  });
}

function dataUrlToBlob(dataUrl: string): Blob | null {
  const comma = dataUrl.indexOf(",");
  if (comma < 0) return null;
  const header = dataUrl.slice(0, comma);
  const payload = dataUrl.slice(comma + 1);
  const isBase64 = /;base64/i.test(header);
  const mimeMatch = /^data:([^;,]*)/i.exec(header);
  const mime = mimeMatch && mimeMatch[1] ? mimeMatch[1] : "application/octet-stream";
  if (!isBase64) {
    try {
      return new Blob([decodeURIComponent(payload)], { type: mime });
    } catch {
      return null;
    }
  }
  try {
    const binary = window.atob(payload);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
    return new Blob([bytes], { type: mime });
  } catch {
    return null;
  }
}

/** 点击编辑器中的 data: 附件链接时触发本地下载（不跳转到 data URL）。 */
export function downloadDataUrl(dataUrl: string, filename: string): boolean {
  const blob = dataUrlToBlob(dataUrl);
  if (!blob) return false;
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename.trim() || "附件";
  link.style.display = "none";
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
  return true;
}

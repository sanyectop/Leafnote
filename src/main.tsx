import { createRoot } from "react-dom/client";
import "@fontsource-variable/manrope";
import "@fontsource-variable/fraunces";
import "@fontsource-variable/jetbrains-mono";
import "./styles/base.css";
import "./styles/editor.css";
import "./styles/notes.css";
import "./styles/roadmap.css";
import "./styles/graph.css";
import "./styles/settings.css";
import "./styles/workspaces.css";
import App from "./App";

document.documentElement.dataset.theme = "light";
document.documentElement.dataset.editorSize = "md";

// 原生桌面应用质感：除输入区域外禁用默认右键菜单与拖拽。
window.addEventListener("contextmenu", (event) => {
  const target = event.target as HTMLElement | null;
  if (!target?.closest("input, textarea, [contenteditable='true']")) {
    event.preventDefault();
  }
});

window.addEventListener("dragstart", (event) => {
  const target = event.target as HTMLElement | null;
  if (!target?.closest("input, textarea, [contenteditable='true']")) {
    event.preventDefault();
  }
});

createRoot(document.getElementById("root") as HTMLElement).render(<App />);

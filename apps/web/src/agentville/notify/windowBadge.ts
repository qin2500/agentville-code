/** The title prefix and the tab icon's coloured dot, beside what T3 already writes there. */
import type { Badge } from "./alerts";

const PREFIX = /^\((?:\u2709 \d+|\d+(?: [^)]*)?)\) /;
const DOT = { prompt: "#c39bff", error: "#ff7262", stalled: "#f2b84b" } as const;

let prefix = "";
let observer: MutationObserver | undefined;

function applyTitle() {
  const title = prefix + document.title.replace(PREFIX, "");
  if (document.title !== title) document.title = title;
}

/** T3 rewrites the title as threads open, so the prefix is put back after each write. */
export function setTitlePrefix(next: string) {
  if (next === prefix) return;
  prefix = next;
  applyTitle();
  if (!prefix) {
    observer?.disconnect();
    observer = undefined;
    return;
  }
  const title = document.querySelector("title");
  if (observer || !title) return;
  observer = new MutationObserver(applyTitle);
  observer.observe(title, { childList: true, characterData: true, subtree: true });
}

let shown: Badge["dot"] = null;

/** Adds its own icon link and removes it again; T3's icon links are never touched. */
export function setFaviconDot(dot: Badge["dot"]) {
  if (dot === shown) return;
  shown = dot;
  document.querySelector("link[data-agentville-dot]")?.remove();
  if (!dot) return;
  const image = new Image();
  image.addEventListener("load", () => {
    if (shown !== dot) return;
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 32;
    const context = canvas.getContext("2d");
    if (!context) return;
    context.drawImage(image, 0, 0, 32, 32);
    context.fillStyle = DOT[dot];
    context.beginPath();
    context.arc(24, 8, 7, 0, 7);
    context.fill();
    context.strokeStyle = "#0f1115";
    context.lineWidth = 2;
    context.stroke();
    document.querySelector("link[data-agentville-dot]")?.remove();
    const link = document.createElement("link");
    link.rel = "icon";
    link.type = "image/png";
    link.setAttribute("sizes", "any");
    link.dataset.agentvilleDot = dot;
    link.href = canvas.toDataURL();
    document.head.append(link);
  });
  image.src = `${import.meta.env.BASE_URL}favicon-32x32.png`;
}

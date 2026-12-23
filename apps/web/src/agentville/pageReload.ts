/**
 * Reloads an open page into a new web build once nobody is using it (parity I11), in the browser
 * and in the desktop renderer. A built-in terminal gets a Reload button instead, since a reload
 * would close it. Dev builds have no hashed entry script, so this does nothing there.
 */
import { getMessages, msg } from "gt-react";

import { createIdleReloadController, extractPageBuildId } from "./idleReload";

const BUILD_POLL_MS = 60_000;
const BUSY_RETRY_MS = 5_000;

const TERMINAL_SELECTOR = "[data-thread-terminal-drawer], [data-agentville-terminal-pane], .xterm";
const DIALOG_SELECTOR = "dialog[open], [role=dialog], [role=alertdialog]";
const DRAFT_SELECTOR = "textarea:not(.xterm-helper-textarea), [contenteditable=true]";

export function readPageActivity(page: Pick<Document, "querySelector" | "querySelectorAll">) {
  return {
    typing: false,
    hasDrafts: Array.from(page.querySelectorAll<HTMLElement>(DRAFT_SELECTOR)).some(
      (field) => ("value" in field ? String(field.value) : (field.textContent ?? "")).trim() !== "",
    ),
    hasOpenDialog: page.querySelector(DIALOG_SELECTOR) !== null,
    hasOpenTerminal: page.querySelector(TERMINAL_SELECTOR) !== null,
  };
}

async function offerReload() {
  // Loaded on demand: the toast module touches the DOM at import time, before boot is done.
  const { toastManager } = await import("../components/ui/toast");
  const m = await getMessages();
  toastManager.add({
    type: "info",
    title: m(msg("Agentville was updated.")),
    actionProps: { children: m(msg("Reload")), onClick: () => window.location.reload() },
  });
}

export function startPageReload(): void {
  if (!import.meta.env.PROD) return;
  const initialBuildId = extractPageBuildId(
    document.querySelector('script[type=module][src*="assets/index-"]')?.getAttribute("src") ?? "",
  );
  if (initialBuildId === null) return;

  let lastUserActivityAt = Date.now();
  for (const type of ["keydown", "pointerdown", "input"]) {
    window.addEventListener(
      type,
      () => {
        lastUserActivityAt = Date.now();
      },
      true,
    );
  }

  const controller = createIdleReloadController({
    initialBuildId,
    getSnapshot: () => ({ lastUserActivityAt, ...readPageActivity(document) }),
    onReload: () => window.location.reload(),
    onTerminalDeferred: () => void offerReload(),
  });

  const poll = async () => {
    if (controller.pendingBuildId() === null) {
      try {
        const response = await fetch("/index.html", { cache: "no-store" });
        if (response.ok) controller.observeBuild(extractPageBuildId(await response.text()));
      } catch {
        // The server is restarting; the next poll asks again.
      }
    } else {
      controller.evaluate();
    }
    window.setTimeout(
      () => void poll(),
      controller.pendingBuildId() === null ? BUILD_POLL_MS : BUSY_RETRY_MS,
    );
  };
  window.setTimeout(() => void poll(), BUILD_POLL_MS);
}

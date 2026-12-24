/**
 * Mounted once by the app shell. Reads the shared agents poll, so notices reach the user on any
 * page. Draws nothing but a screen-reader status line.
 */
import { useNavigate } from "@tanstack/react-router";
import { getMessages, useGT } from "gt-react";
import { useEffect, useState } from "react";

import { getClientSettings } from "../../hooks/useSettings";
import { hasDesktopNotifications } from "../../threadNotifications";
import { useMux } from "../mux/store";
import { goToAgent } from "../panel/useAgentHash";
import { villageStore } from "../village/store";
import { badgeOf, createAlerts, titlePrefix, type AlertStep } from "./alerts";
import { chime } from "./chime";
import { alertText } from "./copy";
import { openAgentNotice, useNoticeStore, visibleSnapshot } from "./noticeStore";
import { useNotifyPrefs } from "./prefs";
import { setFaviconDot, setTitlePrefix } from "./windowBadge";

/** The agent of a terminal pane. A plain pane stands for the agent running in it. */
function agentOf(pane: string) {
  const plain = villageStore.getState().snapshot?.term?.plain.find((item) => item.id === pane);
  return plain?.agentId ?? pane;
}

/** What arrives for the agent in whose terminal the keyboard is has been seen. */
function readInTerminal() {
  if (!document.hasFocus()) return;
  const pane = document.activeElement?.closest("[data-mux-pane]")?.getAttribute("data-mux-pane");
  const { snapshot } = villageStore.getState();
  if (!pane || !snapshot) return;
  const agent = visibleSnapshot(snapshot).agents.find(({ id }) => id === agentOf(pane));
  if (agent?.notice) openAgentNotice(agent.id);
}

export function AgentvilleNotifications() {
  const gt = useGT();
  const navigate = useNavigate();
  const [announcement, setAnnouncement] = useState("");

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Subscribes to the engine poll and drives the window title, tab icon, sound and OS notifications.
  useEffect(() => {
    const step = createAlerts();
    const clickWord = gt`to click`;
    let last: unknown;

    async function show(alerts: AlertStep["notify"]) {
      if (typeof Notification === "undefined" || Notification.permission !== "granted") return;
      const m = await getMessages();
      for (const alert of alerts) {
        const { title, body } = alertText(m, alert);
        try {
          const notification = new Notification(title, { body, tag: alert.tag });
          notification.addEventListener("click", () => {
            notification.close();
            window.focus();
            void window.desktopBridge?.revealWindow().catch(() => undefined);
            openAgentNotice(alert.id);
            void goToAgent(navigate, alert.id);
          });
        } catch {
          // Some browsers expose Notification but reject desktop presentation.
        }
      }
    }

    const update = () => {
      const { snapshot } = villageStore.getState();
      if (!snapshot) return;
      const visible = visibleSnapshot(snapshot);
      const prefs = useNotifyPrefs.getState();
      // A clear only changes the badge: the same poll is not compared with itself.
      const fresh = snapshot !== last;
      last = snapshot;
      const result = fresh ? step(visible, prefs) : null;
      const badge = result?.badge ?? badgeOf(visible);
      setTitlePrefix(titlePrefix(badge, clickWord));
      setFaviconDot(badge.dot);
      if (!result) return;

      const { newClicks, stalledChanged } = result;
      const [first] = newClicks;
      const count = newClicks.length;
      if (count === 1) setAnnouncement(gt`${{ name: first }} needs a click`);
      else if (count) setAnnouncement(gt`${{ count }} agents need a click`);
      else if (stalledChanged !== null)
        setAnnouncement(gt`Stalled: ${{ stalled: stalledChanged }}`);
      if (result.chime && prefs.sound) chime();

      // T3 already notifies for its own threads when its desktop notifications are on. Only the OS
      // notification is skipped: the title, tab dot, villager badge and row colour still apply.
      const t3Notifies = hasDesktopNotifications(getClientSettings().notificationMode);
      const owned = new Set(
        t3Notifies ? visible.agents.filter((a) => a.owner === "t3").map((a) => a.id) : [],
      );
      void show(result.notify.filter((a) => a.kind === "checks" || !owned.has(a.id)));
    };

    const stopSnapshots = villageStore.subscribe(() => {
      update();
      readInTerminal();
    });
    const stopCleared = useNoticeStore.subscribe(update);
    // Opening an agent's terminal, or focusing its pane in a split, is opening the agent, as in
    // legacy. So is coming back to it, from elsewhere on the page or from another window.
    const stopTerminals = useMux.subscribe(({ open, focus }, previous) => {
      if (!open || !focus || (previous.open && previous.focus === focus)) return;
      openAgentNotice(agentOf(focus));
    });
    const back = new AbortController();
    document.addEventListener("focusin", readInTerminal, { signal: back.signal });
    window.addEventListener("focus", readInTerminal, { signal: back.signal });
    update();
    return () => {
      back.abort();
      stopSnapshots();
      stopCleared();
      stopTerminals();
      setTitlePrefix("");
      setFaviconDot(null);
    };
  }, [gt, navigate]);

  return (
    <span role="status" aria-live="polite" className="sr-only">
      {announcement}
    </span>
  );
}

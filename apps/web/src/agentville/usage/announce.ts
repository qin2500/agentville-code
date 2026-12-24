import { getMessages, msg, useMessages } from "gt-react";
import type { SpendReport } from "@t3tools/agentville-client";
import * as S from "effect/Schema";
import { useEffect } from "react";
import { toastManager } from "../../components/ui/toast";
import { deliberateAction } from "../deliberate";
import { failureReason } from "../menu/events";
import { engine } from "./engine";

const reasons: Record<string, string> = {
  five_hour: "5-hour limit reached",
  weekly: "weekly limit reached",
  projected: "the 5-hour limit was about to be reached",
  limit: "agents hit a usage limit",
  login_expired: "its login expired",
  rebalance: "usage here expires sooner",
  off_pool: "an account has room again",
  quarantine: "quarantine account on the work Wi-Fi",
  prefer: "off the work Wi-Fi, quarantine accounts come first",
  company: "left the company seat (it may not be used now)",
};
type Last = NonNullable<(typeof SpendReport.Type)["autoSwitch"]["last"]>;
/** "Main: 5-hour limit reached. 2 jobs restarted." */
function switchReason(last: Last) {
  const jobs = last.respawned ?? 0;
  return `${last.to && last.fromLabel ? `${last.fromLabel}: ` : ""}${
    reasons[last.why] ?? "out of usage"
  }. ${jobs} job${jobs === 1 ? "" : "s"} restarted.`;
}
async function undo() {
  const m = await getMessages();
  try {
    await engine.post("account/undo", {}, S.Unknown);
    toastManager.add({
      title: m(msg("Account settings restored")),
      description: m(msg("Running jobs move back when they next restart.")),
    });
    window.dispatchEvent(new CustomEvent("va:account-changed"));
  } catch (error) {
    toastManager.add({
      type: "error",
      title: m(msg("Could not undo the switch")),
      description: failureReason(error, m),
    });
  }
}
export function useSwitchAnnouncement(last: Last | null | undefined) {
  const m = useMessages();
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Announce only new engine events across village remounts.
  useEffect(() => {
    if (!last || last.at <= Number(localStorage.getItem("va.autoswitch.seen"))) return;
    localStorage.setItem("va.autoswitch.seen", String(last.at));
    window.dispatchEvent(new CustomEvent("va:account-changed"));
    if (Date.now() - last.at > 3600000 || last.why === "free_reset" || last.why === "stale_login")
      return;
    const to = last.to === "pool" ? "the pool" : last.toLabel || "another account";
    const failure =
      last.error ||
      (last.restored ? "The switch was rolled back: the new login couldn't be confirmed" : "");
    const id = toastManager.add({
      timeout: 30000,
      title: failure ? "Auto-switch to " + to + " failed" : "Switched automatically to " + to,
      description: failure || switchReason(last),
      ...(failure
        ? { type: "error" as const }
        : {
            actionProps: deliberateAction("undo", m(msg("Undo")), () => {
              toastManager.close(id);
              void undo();
            }),
          }),
    });
  }, [last, m]);
}

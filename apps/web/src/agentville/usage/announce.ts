import { mSource, msg } from "gt-react";
import type { SpendReport } from "@t3tools/agentville-client";
import * as S from "effect/Schema";
import { useEffect } from "react";
import { toastManager } from "../../components/ui/toast";
import { engine } from "./engine";

const reasons: Record<string, string> = {
  five_hour: "5-hour limit reached",
  weekly: "Weekly limit reached",
  limit: "Agents hit a usage limit",
  quarantine: "Quarantine account on work Wi-Fi",
  prefer: "Away from work Wi-Fi",
  company: "Company seat unavailable",
};
async function undo() {
  try {
    await engine.post("account/undo", {}, S.Unknown);
    toastManager.add({
      title: mSource(msg("Account settings restored")),
      description: mSource(msg("Running jobs move back when they next restart.")),
    });
    window.dispatchEvent(new CustomEvent("va:account-changed"));
  } catch (error) {
    toastManager.add({
      type: "error",
      title: mSource(msg("Could not undo the switch")),
      description: String(error),
    });
  }
}
export function useSwitchAnnouncement(
  last: (typeof SpendReport.Type)["autoSwitch"]["last"] | undefined,
) {
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Announce only new engine events across village remounts.
  useEffect(() => {
    if (!last || last.at <= Number(localStorage.getItem("va.autoswitch.seen"))) return;
    localStorage.setItem("va.autoswitch.seen", String(last.at));
    window.dispatchEvent(new CustomEvent("va:account-changed"));
    if (Date.now() - last.at > 3600000 || last.why === "free_reset" || last.why === "stale_login")
      return;
    const to = last.to === "pool" ? "the pool" : last.toLabel || "another account";
    const failure = last.error || (last.restored ? "The switch was rolled back" : "");
    const id = toastManager.add({
      timeout: 30000,
      title: failure ? "Auto-switch to " + to + " failed" : "Switched automatically to " + to,
      description: failure || last.note || reasons[last.why] || last.why,
      ...(failure
        ? { type: "error" as const }
        : {
            actionProps: {
              children: mSource(msg("Undo")),
              onClick: () => {
                toastManager.close(id);
                void undo();
              },
            },
          }),
    });
  }, [last]);
}

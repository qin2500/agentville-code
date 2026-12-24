import { getMessages, msg, type Msg } from "gt-react";

import { toastManager } from "~/components/ui/toast";
import { accountsApi } from "../../accounts/api";
import { formatApiError } from "../../accounts/logic";
import { isOlderCopy } from "../../panel/model";
import type { AgentAction } from "./types";

/** Custom window event that opens the top-bar Accounts dropdown from an agent menu action. */
export const OPEN_ACCOUNTS_MENU_EVENT = "agentville:open-accounts-menu";

const actions: ReadonlyArray<AgentAction> = [
  {
    id: "account.continue",
    label: msg({ context: "Agent menu" })`Continue after limit` as Msg,
    group: "account",
    when: ({ agent }) =>
      agent.harness === "claude-code" &&
      agent.live &&
      !agent.messageWhy &&
      (agent.limitStop !== null || agent.subsStopped !== null || agent.severity === "error"),
    run: async ({ agent }) => {
      const m = await getMessages();
      const preview = await accountsApi.previewContinue(agent.id);
      if (!preview.ok) {
        toastManager.add({
          type: "error",
          title: m(msg`Couldn't continue ${{ name: agent.name }}`),
          description: formatApiError(preview.error, m),
        });
        return;
      }
      const sent = await accountsApi.sendContinue(preview.data.confirm);
      if (!sent.ok) {
        toastManager.add({
          type: "error",
          title: m(msg`Couldn't continue ${{ name: agent.name }}`),
          description: formatApiError(sent.error, m),
        });
        return;
      }
      if (sent.data.status === "failed" || sent.data.status === "skipped") {
        toastManager.add({
          type: "warning",
          title: m(msg`Couldn't continue ${{ name: agent.name }}`),
          description: sent.data.detail ?? sent.data.status,
        });
        return;
      }
      toastManager.add({
        type: "success",
        title: m(msg`Sent "continue" to ${{ name: agent.name }}`),
      });
    },
  },
  {
    id: "account.switch",
    label: msg({ context: "Agent menu" })`Switch account…` as Msg,
    group: "account",
    // On an older copy it could start that session again, beside the current one.
    when: ({ agent }) => agent.harness === "claude-code" && !isOlderCopy(agent),
    run: () => {
      if (typeof window !== "undefined") {
        window.dispatchEvent(new CustomEvent(OPEN_ACCOUNTS_MENU_EVENT));
      }
    },
  },
];

export default actions;

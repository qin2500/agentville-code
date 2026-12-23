import { msg } from "gt-react";

import type { MessageResolver } from "../../i18n/messages";
import type { Alert } from "./transitions";

/** The title and body of a desktop notification, worded as in legacy. */
export function alertText(m: MessageResolver, alert: Alert): { title: string; body: string } {
  const { name, project } = alert;
  const where = project ? ` · ${project}` : "";
  switch (alert.kind) {
    case "click": {
      const prompt =
        alert.prompt === "permission"
          ? m(msg("Permission prompt"))
          : alert.prompt === "question"
            ? m(msg("Pick an option"))
            : alert.prompt === "plan"
              ? m(msg("Approve the plan"))
              : m(msg("A dialog is open"));
      return { title: m(msg`${{ name }} needs a click`), body: `${prompt} · ${project}` };
    }
    case "input":
      return {
        title: m(msg`${{ name }} needs your input`),
        body: `${alert.needs || m(msg("Needs your input"))}${where}`,
      };
    case "finished":
      return {
        title: alert.done ? m(msg`${{ name }} is done`) : m(msg`${{ name }} finished its turn`),
        body: `${alert.done ? m(msg("Job finished")) : m(msg("Awaiting your reply"))}${where}`,
      };
    case "checks": {
      const { pr, failed } = alert;
      return {
        title: m(msg`PR #${{ pr }} checks failing`),
        body: `${m(msg`${{ failed }} failed`)} · ${name}${where}`,
      };
    }
  }
}

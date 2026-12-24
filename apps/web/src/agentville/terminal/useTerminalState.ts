import { useGT } from "gt-react";
import { useSyncExternalStore } from "react";

import type { TerminalBelow, TerminalHandle } from "./handle";
import type { TerminalNotice, TerminalSessionState, TerminalStatus } from "./session";

const noSubscribe = () => () => {};
const noState = () => null;

/** A handle's session state, re-rendering on every change; null without a handle. */
export function useTerminalState(handle: TerminalHandle | null): TerminalSessionState | null {
  return useSyncExternalStore(
    handle?.session.subscribe ?? noSubscribe,
    handle?.session.getState ?? noState,
  );
}

/** What a view that is scrolled back hides below it; null at the bottom. */
export function useTerminalBelow(handle: TerminalHandle | null): TerminalBelow {
  return useSyncExternalStore(handle?.subscribeBelow ?? noSubscribe, handle?.getBelow ?? noState);
}

export interface StatusText {
  readonly text: string;
  /** The label of the button that starts it again, when there is one. */
  readonly again: string | null;
  /** Why it could not start. */
  readonly detail: string | null;
}

/** What the header says for a status, in the page's language. */
export function useStatusText(): (status: TerminalStatus) => StatusText {
  const gt = useGT();
  const plain = (text: string): StatusText => ({ text, again: null, detail: null });
  const ended = (text: string): StatusText => ({ text, again: gt`Start again`, detail: null });
  return (status) => {
    switch (status.kind) {
      case "idle":
      case "connecting":
        return plain(gt`Connecting…`);
      case "attached":
        return plain(gt`Attached`);
      case "reconnecting":
        return plain(status.restarting ? gt`Server restarting. Reconnecting…` : gt`Reconnecting…`);
      case "respawning":
        return plain(gt`Session restarting. Reconnecting…`);
      case "ending":
        return plain(status.why === "popout" ? gt`Moving to another terminal…` : gt`Ending…`);
      case "exited":
        if (status.why === "popout") return ended(gt`Popped out to another terminal`);
        if (status.why === "idle") return ended(gt`Ended after 10 idle minutes`);
        return ended(
          status.signal
            ? gt`Process exited (signal ${{ signal: status.signal }})`
            : gt`Process exited (code ${{ code: String(status.code ?? "?") }})`,
        );
      case "ended":
        if (status.why === "idle") return ended(gt`Ended after 10 idle minutes`);
        if (status.why === "stop") return ended(gt`Stopped`);
        if (status.why === "popout") return ended(gt`Popped out to another terminal`);
        return ended(gt`Process ended`);
      case "failed":
        return {
          text: gt`Couldn't start the terminal`,
          again: gt`Try again`,
          detail: status.unreachable
            ? gt`Couldn't connect: the Agentville server isn't reachable.`
            : (status.error ?? null),
        };
    }
  };
}

/** The overlay over a terminal that can't take keys right now. */
export function useNoticeText(): (notice: TerminalNotice) => string {
  const gt = useGT();
  return (notice) => {
    if (notice.kind === "starting-again") {
      return gt`Starting the session again. What you typed is sent when it is ready.`;
    }
    if (notice.kind === "reconnecting") {
      return notice.restarting
        ? gt`Server restarting. Reconnecting… The process is still running.`
        : gt`Reconnecting… The process is still running.`;
    }
    switch (notice.reason) {
      case "reconnecting":
        return gt`Reconnecting: what you just typed was not sent. Typing works again in a moment.`;
      case "respawning":
        return gt`Session restarting: what you just typed was not sent. Typing works again in a moment.`;
      case "popout":
        return gt`Not sent: this session runs in another terminal now. Use Start again to bring it back here.`;
      case "not-started":
        return gt`Not sent: the session couldn't be started again.`;
    }
  };
}

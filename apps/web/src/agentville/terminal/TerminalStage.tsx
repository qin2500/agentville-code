/**
 * The village's terminal area: the open agent's engine terminal with its header (name, state,
 * Start again, Stop, Close). Close and Shift+Esc only hide it; the session keeps running.
 */
import { useGT } from "gt-react";
import { useState, useSyncExternalStore } from "react";
import { isMacPlatform } from "@t3tools/shared/keybindings";

import { Button } from "../../components/ui/button";
import { villageStore } from "../village/store";
import { EngineTerminalPane } from "./EngineTerminalPane";
import type { TerminalHandle } from "./handle";
import { canStartAgain } from "./session";
import { closeAgentTerminal, useTerminalStage } from "./store";
import { useStatusText, useTerminalState } from "./useTerminalState";

/** The agent's current name: the agents list, a plain terminal's title, or what it opened with. */
function useAgentName(agentId: string, fallback: string | null): string {
  const snapshot = useSyncExternalStore(villageStore.subscribe, villageStore.getState).snapshot;
  const agent = snapshot?.agents.find((item) => item.id === agentId);
  const plain = snapshot?.term?.plain.find((item) => item.id === agentId);
  return agent?.name ?? plain?.title ?? fallback ?? agentId;
}

export function TerminalStage() {
  const { agentId, name } = useTerminalStage();
  if (!agentId) return null;
  return <TerminalStageView key={agentId} agentId={agentId} initialName={name} />;
}

function TerminalStageView({
  agentId,
  initialName,
}: {
  readonly agentId: string;
  readonly initialName: string | null;
}) {
  const gt = useGT();
  const statusText = useStatusText();
  const name = useAgentName(agentId, initialName);
  const [handle, setHandle] = useState<TerminalHandle | null>(null);
  const state = useTerminalState(handle);
  const [stopping, setStopping] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const status = state ? statusText(state.status) : null;
  const mod = isMacPlatform(navigator.platform) ? "⌘" : "Ctrl+Shift+";

  const stop = async () => {
    if (!handle) return;
    setStopping(true);
    setError(null);
    const outcome = await handle.session.stop();
    setStopping(false);
    if (outcome._tag === "Unreachable") setError(gt`Couldn't reach the Agentville server.`);
    else if (outcome._tag === "Refused") setError(outcome.error ?? gt`The terminal did not stop.`);
  };

  const again = () => {
    setError(null);
    handle?.restart();
    handle?.focus();
  };

  return (
    <section
      aria-label={gt`Terminal: ${{ name }}`}
      className="flex min-h-0 flex-[2] flex-col border-t bg-background"
      onMouseUp={(event) => {
        // A click on the area that isn't a control gives the keyboard back to the terminal.
        const target = event.target as HTMLElement;
        if (
          event.button !== 0 ||
          target.closest("button, a, input, textarea, select, [role=search]")
        )
          return;
        handle?.focus();
      }}
    >
      <header className="flex h-10 shrink-0 items-center gap-3 border-b px-3 text-sm">
        <h2 className="truncate font-medium">{name}</h2>
        <span role="status" aria-live="polite" className="truncate text-muted-foreground text-xs">
          {status?.text}
          {status?.again ? (
            <>
              {" · "}
              <button type="button" className="underline underline-offset-2" onClick={again}>
                {status.again}
              </button>
            </>
          ) : null}
        </span>
        <span className="flex-1" />
        <Button
          size="xs"
          variant="ghost"
          title={gt`End the process running in this terminal`}
          disabled={!handle || stopping || (state ? canStartAgain(state.status) : true)}
          onClick={() => void stop()}
        >
          {gt`Stop`}
        </Button>
        <Button
          size="xs"
          variant="ghost"
          title={gt`Close (Shift+Esc). The session keeps running for 10 minutes.`}
          onClick={closeAgentTerminal}
        >
          {gt`Close`}
        </Button>
      </header>
      {error || status?.detail ? (
        <p role="alert" className="border-b px-3 py-1.5 text-destructive text-xs">
          {error ?? status?.detail}
        </p>
      ) : null}
      <EngineTerminalPane
        agentId={agentId}
        name={name}
        focused
        onClose={closeAgentTerminal}
        onHandle={setHandle}
      />
      <p className="shrink-0 border-t px-3 py-1 text-muted-foreground text-xs">
        {gt`Every key goes to the terminal, Esc included. Shift+Esc closes it; the session keeps running. ${{ mod }}F finds, ${{ mod2: mod }}K clears the view, double-click opens a link.`}
      </p>
    </section>
  );
}

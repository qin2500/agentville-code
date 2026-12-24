/**
 * The village's terminal view: the split layout of engine terminals with a header for the focused
 * pane (name, state, Start again, pop-out, Stop, Close) and the plain-pane and observer buttons.
 * Close and Shift+Esc only hide it; every session keeps running.
 */
import { useGT } from "gt-react";
import { useRef, useState, useSyncExternalStore } from "react";
import { isMacPlatform } from "@t3tools/shared/keybindings";

import { Button } from "../../components/ui/button";
import { Deliberate } from "../deliberate";
import { isObservable, isObserverPane, isPlainPane, paneName } from "../panes/plain";
import { openObserverPane, openPlainPane } from "../panes/open";
import type { TerminalHandle } from "../terminal/handle";
import { canStartAgain } from "../terminal/session";
import { useStatusText, useTerminalState } from "../terminal/useTerminalState";
import { villageStore } from "../village/store";
import type { ActionOutcome } from "./actions";
import * as Mux from "./model";
import { MuxGrid } from "./MuxGrid";
import { popOutLayout, popOutPane, popsWholeLayout } from "./popout";
import { closeAgentTerminal, useMux } from "./store";

type Busy = "stop" | "popout" | "shell" | "claude" | "observe" | null;

const TERMINAL_NAMES: Readonly<Record<string, string>> = {
  ghostty: "Ghostty",
  terminal: "Terminal",
  iterm: "iTerm",
  wt: "Windows Terminal",
};

export function MuxStage() {
  const { open, layout, focus } = useMux();
  if (!open || !layout) return null;
  return <MuxStageView layout={layout} focus={focus ?? Mux.leaves(layout)[0]!} />;
}

function MuxStageView({ layout, focus }: { readonly layout: Mux.MuxNode; readonly focus: string }) {
  const gt = useGT();
  const statusText = useStatusText();
  const snapshot = useSyncExternalStore(villageStore.subscribe, villageStore.getState).snapshot;
  const names = useMux((state) => state.names);
  const [handles, setHandles] = useState<Readonly<Record<string, TerminalHandle>>>({});
  const handle = handles[focus] ?? null;
  const state = useTerminalState(handle);
  const [busy, setBusy] = useState<Busy>(null);
  const [error, setError] = useState<string | null>(null);
  const grid = useRef<HTMLDivElement>(null);
  const nameOf = (id: string) => paneName(snapshot, id, names[id]);
  const name = nameOf(focus);
  const status = state ? statusText(state.status) : null;
  const panes = Mux.count(layout);
  const mac = isMacPlatform(navigator.platform);
  const mod = mac ? "⌘" : "Ctrl+Shift+";
  const terminal = snapshot?.open?.terminal ?? null;
  const terminalName = terminal ? (TERMINAL_NAMES[terminal] ?? terminal) : "";
  const whole = popsWholeLayout(layout, terminal);
  const canPop = !!terminal && !isObserverPane(snapshot, focus);

  /** Runs one header action, showing why it failed. */
  const run = async (kind: Busy, act: () => Promise<ActionOutcome<unknown>>) => {
    setBusy(kind);
    setError(null);
    const outcome = await act();
    setBusy(null);
    if (outcome._tag === "Unreachable") setError(gt`Couldn't reach the Agentville server.`);
    else if (outcome._tag === "Refused") {
      setError(
        outcome.error ?? gt`The Agentville server refused (${{ status: String(outcome.status) }}).`,
      );
    }
  };

  const stop = async () => {
    if (!handle) return;
    setBusy("stop");
    setError(null);
    const outcome = await handle.session.stop();
    setBusy(null);
    if (outcome._tag === "Unreachable") setError(gt`Couldn't reach the Agentville server.`);
    else if (outcome._tag === "Refused") setError(outcome.error ?? gt`The terminal did not stop.`);
  };

  const popout = () =>
    run("popout", () => {
      if (!whole) return popOutPane(focus);
      const area = grid.current?.getBoundingClientRect() ?? { width: 0, height: 0 };
      return popOutLayout(layout, focus, handle, area);
    });

  const again = () => {
    setError(null);
    handle?.restart();
    handle?.focus();
  };

  const onHandle = (id: string, next: TerminalHandle | null) =>
    setHandles((current) => {
      if (next) return current[id] === next ? current : { ...current, [id]: next };
      if (!(id in current)) return current;
      const rest = { ...current };
      delete rest[id];
      return rest;
    });

  return (
    <section
      aria-label={gt`Terminal: ${{ name }}`}
      className="flex min-h-0 flex-[2] flex-col border-t bg-background"
      onMouseUp={(event) => {
        // A click on the area that isn't a control gives the keyboard back to the terminal.
        const target = event.target as HTMLElement;
        if (
          event.button !== 0 ||
          target.closest("button, a, input, textarea, select, [role=search], [role=separator]")
        )
          return;
        handle?.focus();
      }}
    >
      <header className="flex h-10 shrink-0 items-center gap-2 border-b px-3 text-sm">
        {/* The agent menu opens from the terminal's name too. */}
        <h2 className="truncate font-medium" data-agent-id={isPlainPane(focus) ? undefined : focus}>
          {name}
        </h2>
        <span role="status" aria-live="polite" className="truncate text-muted-foreground text-xs">
          {status?.text}
          {status?.again ? (
            <>
              {" · "}
              <Deliberate act={focus}>
                <button type="button" className="underline underline-offset-2" onClick={again}>
                  {status.again}
                </button>
              </Deliberate>
            </>
          ) : null}
        </span>
        <span className="flex-1" />
        {snapshot?.term?.available ? (
          <>
            <Button
              size="xs"
              variant="ghost"
              title={gt`Open your login shell in this pane`}
              disabled={busy !== null}
              onClick={() => void run("shell", () => openPlainPane("shell"))}
            >
              {gt`+ Terminal`}
            </Button>
            <Button
              size="xs"
              variant="ghost"
              title={gt`Start Claude in this pane; it joins the village once it runs`}
              disabled={busy !== null}
              onClick={() => void run("claude", () => openPlainPane("claude"))}
            >
              {gt`+ Claude`}
            </Button>
          </>
        ) : null}
        {isObservable(snapshot, focus) ? (
          <Button
            size="xs"
            variant="ghost"
            title={gt`Open an observer beside this terminal: a temporary Claude that reads this agent's conversation and answers your questions without interrupting it. It can message the agent if needed; the agent can't message it.`}
            disabled={busy !== null}
            onClick={() => void run("observe", () => openObserverPane(focus))}
          >
            {gt`Observe`}
          </Button>
        ) : null}
        {canPop ? (
          <Button
            size="xs"
            variant="ghost"
            aria-busy={busy === "popout"}
            title={
              whole
                ? gt`Open these ${{ count: String(panes) }} terminals in one ${{ terminalName }} window with the same splits`
                : undefined
            }
            disabled={busy !== null}
            onClick={() => void popout()}
          >
            {busy === "popout"
              ? gt`Popping out…`
              : whole
                ? gt`Pop out layout to ${{ terminalName }}`
                : gt`Pop out to ${{ terminalName }}`}
          </Button>
        ) : null}
        <Deliberate act={focus}>
          <Button
            size="xs"
            variant="ghost"
            title={gt`End the process running in this terminal`}
            disabled={!handle || busy !== null || (state ? canStartAgain(state.status) : true)}
            onClick={() => void stop()}
          >
            {gt`Stop`}
          </Button>
        </Deliberate>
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
        <p role="alert" className="border-b px-3 py-1.5 text-destructive-foreground text-xs">
          {error ?? status?.detail}
        </p>
      ) : null}
      {/* Above the sidebar's resize rail (z-10), which reaches 8 px in here and would take a
          selection that starts at the edge. The rail keeps its half inside the sidebar. */}
      <div ref={grid} className="relative z-10 flex min-h-0 flex-1">
        <MuxGrid
          layout={layout}
          focus={focus}
          nameOf={nameOf}
          observable={(id) => isObservable(snapshot, id)}
          onObserve={(id) => void run("observe", () => openObserverPane(id))}
          onHandle={onHandle}
        />
      </div>
      <p className="shrink-0 border-t px-3 py-1 text-muted-foreground text-xs">
        {panes > 1
          ? mac
            ? gt`⌘⌥-arrows move between panes, ⌘[ and ⌘] cycle, ⌘⌃-arrows resize, ⌘⌃= evens them out, ⌘⇧W closes a pane. Drag a pane's bar onto another to swap them.`
            : gt`Ctrl+Alt-arrows move between panes, Ctrl+Shift+[ and ] cycle, Ctrl+Shift-arrows resize, Ctrl+Shift+= evens them out, Ctrl+Shift+W closes a pane. Drag a pane's bar onto another to swap them.`
          : gt`Every key goes to the terminal, Esc included. Shift+Esc closes it; the session keeps running. ${{ mod }}F finds, ${{ mod2: mod }}K clears the view, double-click opens a link. Drag an agent here to split.`}
      </p>
    </section>
  );
}

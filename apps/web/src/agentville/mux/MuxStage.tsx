/**
 * The village's terminal view: the split layout of engine terminals with a header for the focused
 * pane (name, state, Start again, pop-out, Stop, Close) and the plain-pane and observer buttons.
 * Close and Shift+Esc only hide it; every session keeps running.
 */
import { useGT } from "gt-react";
import { useRef, useState, useSyncExternalStore } from "react";
import { EllipsisIcon } from "lucide-react";
import { isMacPlatform } from "@t3tools/shared/keybindings";

import { Button } from "../../components/ui/button";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../../components/ui/menu";
import { Deliberate } from "../deliberate";
import { FullName } from "../panel/FullName";
import { isObservable, isObserverPane, isPlainPane, paneName } from "../panes/plain";
import { openObserverPane, openPlainPane } from "../panes/open";
import type { TerminalHandle } from "../terminal/handle";
import { canStartAgain } from "../terminal/session";
import { TerminalStatusText } from "../terminal/TerminalStatusText";
import { useStatusText, useTerminalState } from "../terminal/useTerminalState";
import { villageStore } from "../village/store";
import type { ActionOutcome } from "./actions";
import * as Mux from "./model";
import { MuxGrid } from "./MuxGrid";
import { popOutLayout, popOutPane, popsWholeLayout } from "./popout";
import { closeAgentTerminal, useMux } from "./store";
import { nameRoom, useTightBar } from "./useTightBar";

type Busy = "stop" | "popout" | "shell" | "claude" | "observe" | null;

/** One of the header's buttons, or an item of its menu where there is no room for the button. */
interface HeaderAction {
  readonly id: Exclude<Busy, null>;
  readonly label: string;
  readonly title: string | undefined;
  readonly disabled: boolean;
  /** Ends or restarts something, and what: only a click that was meant for it counts. */
  readonly ends?: string;
  /** Which step of a tighter header moves it into the menu. */
  readonly step: 2 | 3 | 4;
}

const GONE = {
  2: "flex group-data-tight-2/bar:hidden",
  3: "flex group-data-tight-3/bar:hidden",
  4: "flex group-data-tight-4/bar:hidden",
} as const;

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
  const { bar, tight } = useTightBar(5);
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

  const act = (id: HeaderAction["id"]) => {
    if (id === "shell" || id === "claude") void run(id, () => openPlainPane(id));
    else if (id === "observe") void run(id, () => openObserverPane(focus));
    else if (id === "popout") void popout();
    else void stop();
  };

  const actions: readonly HeaderAction[] = [
    ...(snapshot?.term?.available
      ? [
          {
            id: "shell",
            label: gt`+ Terminal`,
            title: gt`Open your login shell in this pane`,
            disabled: busy !== null,
            step: 2,
          } as const,
          {
            id: "claude",
            label: gt`+ Claude`,
            title: gt`Start Claude in this pane; it joins the village once it runs`,
            disabled: busy !== null,
            step: 2,
          } as const,
        ]
      : []),
    ...(isObservable(snapshot, focus)
      ? [
          {
            id: "observe",
            label: gt`Observe`,
            title: gt`Open an observer beside this terminal: a temporary Claude that reads this agent's conversation and answers your questions without interrupting it. It can message the agent if needed; the agent can't message it.`,
            disabled: busy !== null,
            step: 3,
          } as const,
        ]
      : []),
    ...(canPop
      ? [
          {
            id: "popout",
            label:
              busy === "popout"
                ? gt`Popping out…`
                : whole
                  ? gt`Pop out layout to ${{ terminalName }}`
                  : gt`Pop out to ${{ terminalName }}`,
            title: whole
              ? gt`Open these ${{ count: String(panes) }} terminals in one ${{ terminalName }} window with the same splits`
              : undefined,
            disabled: busy !== null,
            step: 3,
          } as const,
        ]
      : []),
    {
      id: "stop",
      label: gt`Stop`,
      title: gt`End the process running in this terminal`,
      disabled: !handle || busy !== null || (state ? canStartAgain(state.status) : true),
      ends: focus,
      step: 4,
    },
  ];

  return (
    <section
      aria-label={gt`Terminal: ${{ name }}`}
      className="flex min-h-0 flex-[2] flex-col border-t bg-background"
      onMouseUp={(event) => {
        // A click on the area that isn't a control gives the keyboard back to the terminal.
        const target = event.target as HTMLElement;
        if (
          event.button !== 0 ||
          target.closest(
            "button, a, input, textarea, select, [role=search], [role=separator], [role=menu]",
          )
        )
          return;
        handle?.focus();
      }}
    >
      <header
        ref={bar}
        className="group/bar flex h-10 shrink-0 items-center gap-2 border-b px-3 text-sm"
      >
        {/* The agent menu opens from the terminal's name too. */}
        <FullName
          name={name}
          render={
            <h2
              className="min-w-(--name) truncate font-medium group-data-tight-5/bar:min-w-0"
              style={nameRoom(name)}
              data-agent-id={isPlainPane(focus) ? undefined : focus}
            >
              {name}
            </h2>
          }
        />
        <span
          role="status"
          aria-live="polite"
          className="flex shrink-0 items-center gap-1 text-muted-foreground text-xs"
        >
          {state ? <TerminalStatusText status={state.status} /> : null}
          {status?.again ? (
            <>
              <span aria-hidden className="group-data-tight-1/bar:hidden">
                ·
              </span>
              <Deliberate act={focus}>
                <button type="button" className="underline underline-offset-2" onClick={again}>
                  {status.again}
                </button>
              </Deliberate>
            </>
          ) : null}
        </span>
        <span className="flex-1" />
        {actions.map((action) => (
          <span key={action.id} className={GONE[action.step]}>
            <Deliberate act={action.ends}>
              <Button
                size="xs"
                variant="ghost"
                title={action.title}
                aria-busy={busy === action.id}
                disabled={action.disabled}
                onClick={() => act(action.id)}
              >
                {action.label}
              </Button>
            </Deliberate>
          </span>
        ))}
        <Menu>
          <MenuTrigger
            render={
              <Button
                size="icon-xs"
                variant="ghost"
                className="hidden group-data-tight-2/bar:inline-flex"
                aria-label={gt`More actions`}
              />
            }
          >
            <EllipsisIcon />
          </MenuTrigger>
          <MenuPopup align="end">
            {actions
              .filter((action) => action.step <= tight)
              .map((action) => (
                <Deliberate key={action.id} act={action.ends} atOnce='[role="menu"]'>
                  <MenuItem disabled={action.disabled} onClick={() => act(action.id)}>
                    {action.label}
                  </MenuItem>
                </Deliberate>
              ))}
          </MenuPopup>
        </Menu>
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

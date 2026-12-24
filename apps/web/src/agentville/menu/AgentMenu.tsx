import type { Agent } from "@t3tools/agentville-client";
import { T, useGT, useMessages, Var, type Msg } from "gt-react";
import {
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { Spinner } from "../../components/ui/spinner";
import { agentActions } from "../registry";
import type { AgentAction, AgentActionContext } from "../registry/agentActions/types";
import {
  ago,
  AGENT_COLOR,
  BUCKET_LABEL,
  COLOR_LABEL,
  currentCopy,
  HARNESS_LABEL,
  isOlderCopy,
  ROLE_LABEL,
  shortId,
  stoppedWhy,
} from "../panel/model";
import { Deliberate } from "../deliberate";
import { villageStore } from "../village/store";
import { isCommandPaletteOpen } from "../../commandPaletteBus";
import { useKept } from "../kept";
import { failureReason, openAgentMenu, patchAgent, type Offer } from "./events";
import { PrChips } from "./PrChips";
import "../panel/panel.css";

const groups = ["open", "launch", "manage", "account", "danger"] as const;
/** AgentAction, widened to the `string | Msg` gt-react gives for labels without substitutions. */
type MenuAction = Omit<AgentAction, "label"> & {
  readonly label: string | Msg | ((ctx: AgentActionContext) => string | Msg);
};

async function loadActions() {
  const modules = await Promise.all(
    Object.values(agentActions).map(
      async (load) => (await load()) as { default?: readonly MenuAction[] },
    ),
  );
  // These two lead the menu; the sort is stable for everything else.
  const lead = (action: MenuAction) => ["term", "current"].indexOf(action.id);
  return modules.flatMap((module) => module.default ?? []).toSorted((a, b) => lead(b) - lead(a));
}

/** In a window too short for the menu, a shade at the bottom edge until its end is in view. */
const SCROLL_HINT = [
  "linear-gradient(transparent, var(--popover)) bottom / 100% 3rem no-repeat local",
  "linear-gradient(transparent, color-mix(in srgb, var(--foreground) 20%, transparent)) bottom / 100% 1rem no-repeat",
  "var(--popover)",
].join(", ");

/** At the pointer, above it when there is no room below, and always inside the window. */
function placeMenu(node: HTMLElement, at: { x: number; y: number }, mayFlip = true) {
  const margin = 8;
  const { offsetWidth: width, offsetHeight: height } = node;
  const bottom = window.innerHeight - margin;
  const above = mayFlip && at.y + height > bottom && at.y - height >= margin;
  const top = above ? at.y - height : at.y;
  node.style.left = `${Math.max(margin, Math.min(at.x, window.innerWidth - margin - width))}px`;
  node.style.top = `${Math.max(margin, Math.min(top, bottom - height))}px`;
}

export function AgentMenu() {
  const [offer, setOffer] = useState<Offer | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Subscribe to canvas callbacks and delegated panel gestures.
  useEffect(() => {
    const controller = new AbortController();
    const options = { signal: controller.signal };
    const row = (event: Event) =>
      event.target instanceof Element
        ? event.target.closest<HTMLElement>(".av-row[data-id], [data-agent-id], [data-agent-menu]")
        : null;
    function show(element: HTMLElement, point?: { x: number; y: number }) {
      const id = element.dataset.agentMenu || element.dataset.agentId || element.dataset.id;
      const bounds = element.getBoundingClientRect();
      if (id) openAgentMenu(id, point ?? { x: bounds.left, y: bounds.bottom });
    }
    // A long press opens the menu under the finger, on a villager's drawing too. Lifting that finger
    // is not a click on the item that appeared there.
    let touching = false;
    let swallow = false;
    const capture = { ...options, capture: true };
    window.addEventListener(
      "agentville:menu",
      (event) => {
        swallow = touching;
        setOffer((event as CustomEvent<Offer>).detail);
      },
      options,
    );
    window.addEventListener(
      "pointerdown",
      (event) => {
        touching = event.pointerType !== "mouse";
        swallow = false;
      },
      capture,
    );
    for (const name of ["pointerup", "pointercancel"])
      window.addEventListener(name, () => (touching = false), capture);
    window.addEventListener("keydown", () => (swallow = false), capture);
    window.addEventListener(
      "click",
      (event) => {
        if (!swallow) return;
        swallow = false;
        event.preventDefault();
        event.stopPropagation();
      },
      capture,
    );
    document.addEventListener(
      "contextmenu",
      (event) => {
        const target = row(event);
        if (!target) return;
        event.preventDefault();
        show(target, { x: event.clientX, y: event.clientY });
      },
      options,
    );
    document.addEventListener(
      "keydown",
      (event) => {
        const target = row(event);
        // The list may have handled the key already; a second offer would lose the opener.
        if (event.defaultPrevented) return;
        if (target && (event.key === "ContextMenu" || (event.shiftKey && event.key === "F10"))) {
          event.preventDefault();
          show(target);
        }
      },
      options,
    );
    document.addEventListener(
      "click",
      (event) => {
        const target = row(event);
        if (target?.dataset.agentMenu) show(target);
      },
      options,
    );
    let timer: number | undefined;
    const cancel = () => window.clearTimeout(timer);
    document.addEventListener(
      "pointerdown",
      (event) => {
        cancel();
        const target = row(event);
        if (target && !target.dataset.agentMenu && event.pointerType !== "mouse") {
          timer = window.setTimeout(
            () => show(target, { x: event.clientX, y: event.clientY }),
            500,
          );
        }
      },
      options,
    );
    for (const name of ["pointerup", "pointermove", "pointercancel", "scroll"]) {
      document.addEventListener(name, cancel, capture);
    }
    return () => {
      cancel();
      controller.abort();
    };
  }, []);
  return (
    offer && (
      <AgentPanel
        key={JSON.stringify(offer)}
        offer={offer}
        close={() => setOffer((current) => (current === offer ? null : current))}
      />
    )
  );
}

function AgentPanel({ offer, close }: { offer: Offer; close: () => void }) {
  const { snapshot } = useSyncExternalStore(villageStore.subscribe, villageStore.getState);
  const now = snapshot?.agents.find((item) => item.id === offer.id);
  // The agent as it was when this opened. A poll would change which items there are, and put
  // "Stop job…" where another item was, under the pointer.
  const [agent, setAgent] = useState(now);
  const replacement = now && currentCopy(now, snapshot?.agents);
  const [newer, setNewer] = useState(replacement);
  if (!agent && now) {
    setAgent(now);
    setNewer(replacement);
  }
  const [actions, setActions] = useState<MenuAction[]>([]);
  const [error, setError] = useState("");
  // The action it waits for, or "edit".
  const [busy, setBusy] = useState<string>();
  // The colour just picked, shown before the engine's next snapshot carries it.
  const [picked, setPicked] = useState<string>();
  const dialog = useRef<HTMLDialogElement>(null);
  const messages = useMessages();
  const gt = useGT();
  const { at } = offer;
  // Not in the effect's list: another language must not load the items again and move the focus.
  const unloaded = useEffectEvent((err: unknown) => setError(failureReason(err, messages)));
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Load registry chunks on demand, including later action packages.
  useEffect(() => {
    if (!offer.edit) void loadActions().then(setActions, (err: unknown) => unloaded(err));
  }, [offer.edit]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Native modal focus, dismissal and viewport placement.
  useEffect(() => {
    const node = dialog.current;
    if (!node || !agent?.id) return;
    node.showModal();
    if (at) placeMenu(node, at);
    node.querySelector<HTMLInputElement>('input[name="name"]')?.focus();
    const outside = (event: Event) => {
      if (event.target instanceof Node && !node.contains(event.target)) close();
    };
    if (at) document.addEventListener("scroll", outside, true);
    return () => {
      document.removeEventListener("scroll", outside, true);
      node.close();
    };
  }, [at, close, agent?.id]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- The menu's height is known once the lazy action buttons exist.
  useLayoutEffect(() => {
    if (at && actions.length && dialog.current?.open) placeMenu(dialog.current, at);
  }, [at, actions]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- An error makes the menu higher: move up only as far as it needs.
  useLayoutEffect(() => {
    const node = dialog.current;
    if (at && error && node?.open)
      placeMenu(node, { x: node.offsetLeft, y: node.offsetTop }, false);
  }, [at, error]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Move focus once lazy action buttons exist.
  useEffect(() => {
    // The command palette can have been opened over the menu before they came.
    if (agent?.id && actions.length && !isCommandPaletteOpen())
      dialog.current
        ?.querySelector<HTMLElement>('[role="menuitem"]:not([aria-disabled="true"])')
        ?.focus();
  }, [actions, agent?.id]);
  // Closing the dialog while it is still in the page hands focus back to what opened the menu.
  function dismiss() {
    dialog.current?.close();
    close();
  }
  if (!agent || !now || !snapshot) return null;
  const context: AgentActionContext = {
    agent,
    surface: at ? "menu" : "sheet",
    currentCopy: newer?.hidden ? undefined : newer,
  };
  async function run(id: string, action: () => void | Promise<void>) {
    if (busy) return;
    setBusy(id);
    setError("");
    try {
      const pending = action();
      // An action that returns at once may have opened another dialog. Leave the top layer before
      // that one mounts: a modal menu makes it inert, so it could not take focus.
      if (!(pending instanceof Promise)) dialog.current?.close();
      await pending;
      close();
    } catch (err) {
      setError(failureReason(err, messages));
      setBusy(undefined);
    }
  }
  const current = picked ?? agent.color ?? "";
  const color = AGENT_COLOR[current];
  const stopped = stoppedWhy(agent);
  const agentId = agent.id;
  function olderCopyLine(copy: Agent | undefined) {
    if (!copy) return gt`Older copy. The current one isn't there any more.`;
    const { name } = copy;
    const id = shortId(copy.id);
    return copy.hidden
      ? gt`Older copy. The current one, ${{ name }} (${{ id }}), is hidden.`
      : gt`Older copy. The current one is ${{ name }} (${{ id }}).`;
  }
  async function pickColor(name: string) {
    if (name === current) return;
    setPicked(name);
    setError("");
    try {
      await patchAgent(agentId, { color: name || null });
    } catch (err) {
      setPicked(undefined);
      const reason = failureReason(err, messages);
      setError(gt`Couldn't save: ${{ reason }}`);
    }
  }
  return (
    <dialog
      ref={dialog}
      data-av-menu=""
      aria-label={agent.name}
      className="fixed m-auto max-h-[calc(100dvh-1rem)] w-96 max-w-[calc(100vw-1rem)] overflow-auto rounded-xl border p-3 text-sm text-popover-foreground shadow-xl backdrop:bg-black/20"
      style={{
        ...(at && { margin: 0, right: "auto", bottom: "auto", width: 320 }),
        borderColor: color,
        background: SCROLL_HINT,
      }}
      onContextMenu={(event) => {
        // The key that opened the menu can fire this too, now on the menu itself.
        if (!offer.edit) event.preventDefault();
      }}
      onCancel={(event) => {
        event.preventDefault();
        dismiss();
      }}
      onClick={(event) => {
        // A click beside the form loses nothing that was typed.
        if (offer.edit || event.target !== event.currentTarget) return;
        const rect = event.currentTarget.getBoundingClientRect();
        if (
          event.clientX < rect.left ||
          event.clientX > rect.right ||
          event.clientY < rect.top ||
          event.clientY > rect.bottom
        )
          close();
      }}
    >
      <header className="mb-2 rounded-lg p-2" style={{ backgroundColor: color && color + "20" }}>
        <button
          type="button"
          className="float-right size-6"
          aria-label={gt`Close`}
          onClick={dismiss}
        >
          ×
        </button>
        <h2 className="break-words font-semibold">
          {offer.edit && <T>Edit</T>} {agent.name} {agent.important && "★"}{" "}
          {agent.hidden && <T>Hidden</T>}
        </h2>
        <p>
          <span className="whitespace-nowrap">
            {agent.severity === "error" ? <T>Error</T> : messages(BUCKET_LABEL[agent.bucket])} ·{" "}
            {ago(snapshot.serverTime - (agent.since || snapshot.serverTime))}
          </span>{" "}
          <span className="text-muted-foreground">{agent.reason}</span>
        </p>
        {isOlderCopy(agent) && <p className="break-words">{olderCopyLine(newer)}</p>}
        <p className="text-xs text-muted-foreground">
          {[
            agent.project || gt`No project`,
            messages(ROLE_LABEL[agent.role]),
            HARNESS_LABEL[agent.harness] ?? agent.harness,
            agent.lastActivityAt &&
              gt`active ${{ time: ago(snapshot.serverTime - agent.lastActivityAt) }} ago`,
          ]
            .filter(Boolean)
            .join(" · ")}
        </p>
        {agent.permissionMode !== undefined && (
          <p>
            <T>Mode</T> · {agent.permissionMode || <T>Default</T>}
          </p>
        )}
        {stopped !== null && (
          <p className="text-xs">
            <T>
              <b>
                <Var>{stopped ? gt`Stopped · ${{ why: stopped }}` : gt`Stopped`}</Var>
              </b>
              . It isn't running; it stays in view because it's Important.
            </T>{" "}
            {snapshot.term?.available && <T>Open it in the terminal to resume it.</T>}
          </p>
        )}
        <PrChips prs={agent.prs.map((pr) => now.prs.find((item) => item.href === pr.href) ?? pr)} />
      </header>
      {offer.edit ? (
        <EditAgent
          agent={agent}
          agents={snapshot.agents}
          busy={!!busy}
          run={(save) => run("edit", save)}
        />
      ) : (
        <div
          role="menu"
          aria-label={agent.name}
          onKeyDown={(event) => {
            if (
              event.target instanceof HTMLInputElement ||
              event.ctrlKey ||
              event.metaKey ||
              event.altKey
            )
              return;
            // The colour row is one stop: its current swatch.
            const items = Array.from(
              event.currentTarget.querySelectorAll<HTMLButtonElement>(
                '[role="menuitem"], [role="radio"][tabindex="0"]',
              ),
            );
            if (event.key.length === 1 && event.key !== " ") {
              // The next item with that letter, so pressing it again moves on.
              const from = items.findIndex((item) => item === event.target) + 1;
              [...items.slice(from), ...items.slice(0, from)]
                .find((item) => item.textContent?.toLowerCase().startsWith(event.key.toLowerCase()))
                ?.focus();
              return;
            }
            if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
            const index = items.findIndex((item) => item === event.target);
            event.preventDefault();
            const next =
              event.key === "Home"
                ? 0
                : event.key === "End"
                  ? items.length - 1
                  : index + (event.key === "ArrowDown" ? 1 : -1);
            items[(next + items.length) % items.length]?.focus();
          }}
        >
          {groups.map((group) => {
            const entries = actions.filter(
              (action) => action.group === group && action.when(context),
            );
            if (!entries.length) return null;
            return (
              <div
                key={group}
                role="group"
                data-group={group}
                className="border-t py-1 first:border-0"
              >
                {group === "manage" && (
                  <Swatches current={current} busy={!!busy} pick={pickColor} />
                )}
                {entries.map((action) => {
                  const why = action.blocked?.(context);
                  return (
                    <Deliberate key={action.id} act={action.id} atOnce="button">
                      <button
                        type="button"
                        role="menuitem"
                        data-cm={action.id}
                        // oxlint-disable-next-line t3code/no-native-title-tooltip -- the menu is a modal dialog in the top layer, above any portalled tooltip.
                        title={action.title && messages(action.title)}
                        className="block w-full rounded-md px-2 py-1.5 text-left hover:bg-accent focus-visible:bg-accent disabled:opacity-50 aria-busy:opacity-100 aria-disabled:cursor-default aria-disabled:opacity-50"
                        disabled={!!busy}
                        aria-busy={busy === action.id || undefined}
                        aria-disabled={why ? true : undefined}
                        onClick={() => {
                          if (!why) void run(action.id, () => action.run(context));
                        }}
                      >
                        {busy === action.id && <Spinner size="sm" className="float-right mt-0.5" />}
                        {messages(
                          typeof action.label === "function" ? action.label(context) : action.label,
                        )}
                        {why && (
                          <span className="block text-xs text-muted-foreground">
                            {messages(why)}
                          </span>
                        )}
                      </button>
                    </Deliberate>
                  );
                })}
              </div>
            );
          })}
        </div>
      )}
      {error && (
        <p role="alert" className="break-words p-2 text-destructive-foreground">
          {error}
        </p>
      )}
    </dialog>
  );
}

/** "Colour": arrows move between the swatches, Enter or Space picks; "None" clears the override. */
function Swatches({
  current,
  busy,
  pick,
}: {
  current: string;
  busy: boolean;
  pick: (name: string) => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  // The row is one stop for Up, Down and Tab: the swatch the arrows left it on, else the current one.
  const [stop, setStop] = useState<string>();
  return (
    <div className="flex items-center justify-between gap-2 px-2 py-1">
      <span aria-hidden="true">
        <T>Colour</T>
      </span>
      <div
        role="radiogroup"
        aria-label={gt`Colour`}
        className="flex gap-1.5"
        onKeyDown={(event) => {
          const step = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
          if (!step) return;
          event.preventDefault();
          const all = [...event.currentTarget.querySelectorAll("button")];
          const at = all.indexOf(event.target as HTMLButtonElement);
          const next = all[(at + step + all.length) % all.length]!;
          setStop(next.dataset.color);
          next.focus();
        }}
      >
        {["", ...Object.keys(AGENT_COLOR)].map((name) => (
          <button
            type="button"
            role="radio"
            key={name}
            data-color={name}
            aria-checked={current === name}
            aria-label={messages(COLOR_LABEL[name]!)}
            // oxlint-disable-next-line t3code/no-native-title-tooltip -- the menu is a modal dialog in the top layer, above any portalled tooltip.
            title={messages(COLOR_LABEL[name]!)}
            tabIndex={(stop ?? current) === name ? 0 : -1}
            disabled={busy}
            className="size-4 cursor-pointer rounded-full border aria-checked:ring-2 aria-checked:ring-inset aria-checked:ring-foreground focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
            style={{
              background:
                AGENT_COLOR[name] ??
                "linear-gradient(135deg, transparent 45%, var(--muted-foreground) 45% 55%, transparent 55%)",
            }}
            onClick={() => pick(name)}
          />
        ))}
      </div>
    </div>
  );
}

function EditAgent({
  agent,
  agents: latest,
  busy,
  run,
}: {
  agent: Agent;
  agents: readonly Agent[];
  busy: boolean;
  run: (action: () => Promise<void>) => Promise<void>;
}) {
  const messages = useMessages();
  // As they were when this opened, like the agent: a poll must not take away a parent just chosen.
  const [agents] = useState(latest);
  const current = agent.overrides;
  const saved = {
    name: current?.name ?? "",
    role: current?.role ?? "",
    parent: current?.parentId ?? "__auto",
  };
  // Only what the person changed: the rest follows the agent, so saving undoes nobody's change.
  const [changed, setChanged] = useKept<Partial<Record<keyof typeof saved, string | undefined>>>(
    "edit:" + agent.id,
    {},
  );
  const value = {
    name: changed.name ?? saved.name,
    role: changed.role ?? saved.role,
    parent: changed.parent ?? saved.parent,
  };
  function change(key: keyof typeof saved, next: string) {
    setChanged({ ...changed, [key]: next === saved[key] ? undefined : next });
  }
  const parents = new Map(agents.map((item) => [item.id, item.parentId]));
  const options: Pick<Agent, "id" | "name" | "project">[] = agents
    .filter((item) => {
      if (item.bucket === "resting" || item.hidden || item.replacedBy) return false;
      const seen = new Set([agent.id]);
      for (let id: string | null = item.id; id; id = parents.get(id) ?? null) {
        if (seen.has(id)) return false;
        seen.add(id);
      }
      return true;
    })
    .sort((a, b) => a.name.localeCompare(b.name));
  // The saved and the chosen parent stay, whatever became of them: the engine says if it can't be.
  for (const id of new Set([value.parent, saved.parent]))
    if (id && id !== "__auto" && !options.some((item) => item.id === id))
      options.unshift(agents.find((item) => item.id === id) ?? { id, name: id, project: "" });
  const field = "block w-full rounded-md border bg-background p-2";
  return (
    <form
      className="grid gap-3"
      onSubmit={(event) => {
        event.preventDefault();
        const fields = new FormData(event.currentTarget);
        const selected = String(fields.get("parent"));
        void run(() =>
          patchAgent(agent.id, {
            name: String(fields.get("name")).trim() || null,
            role: String(fields.get("role")) || null,
            parentId: selected === "__auto" ? null : selected,
          }),
        );
      }}
    >
      <label>
        <T>Name</T>
        <input
          className={field}
          name="name"
          maxLength={80}
          placeholder={agent.name}
          value={value.name}
          onChange={(event) => change("name", event.target.value)}
        />
      </label>
      <label>
        <T>Role</T>
        <select
          className={field}
          name="role"
          value={value.role}
          onChange={(event) => change("role", event.target.value)}
        >
          <option value="">
            <T>Auto (detected)</T>
          </option>
          {(["boss", "lead", "sub", "solo"] as const).map((role) => (
            <option key={role} value={role}>
              {messages(ROLE_LABEL[role])}
            </option>
          ))}
        </select>
      </label>
      <label>
        <T>Parent</T>
        <select
          className={field}
          name="parent"
          value={value.parent}
          onChange={(event) => change("parent", event.target.value)}
        >
          <option value="__auto">
            <T>Auto (detected)</T>
          </option>
          <option value="">
            <T>None</T>
          </option>
          {options.map((item) => (
            <option key={item.id} value={item.id}>
              {item.name}
              {item.project && ` · ${item.project}`}
            </option>
          ))}
        </select>
      </label>
      <button
        className="rounded-md bg-primary p-2 text-primary-foreground"
        disabled={busy}
        type="submit"
      >
        <T>Save</T>
      </button>
    </form>
  );
}

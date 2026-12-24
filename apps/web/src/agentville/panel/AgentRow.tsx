import type { Agent } from "@t3tools/agentville-client";
import { Plural, T, useGT, useMessages, Var } from "gt-react";
import type { CSSProperties, MouseEvent } from "react";
import { SharedTooltipTrigger } from "../../components/ui/shared-tooltip";
import {
  agentColor,
  ago,
  agoLong,
  BUCKET_LABEL,
  bucketIcon,
  changesLabel,
  HARNESS_LABEL,
  isError,
  isPrompt,
  ROLE_LABEL,
  stoppedWhy,
  type PixelIconName,
} from "./model";
import { setAgentDragData } from "../mux/drag";
import { useMux } from "../mux/store";
import { noticeRow } from "../notify/notice";
import { FullName } from "./FullName";
import { PixelIcon } from "./PixelIcon";
import { Tally } from "./Tally";
import type { StatusTallies } from "./teamLayout";

const STALLED_OLD_MS = 30 * 60_000;

export interface AgentRowProps {
  readonly agent: Agent;
  readonly parent: Agent | null;
  readonly serverTime: number;
  readonly dup: string;
  readonly selected: boolean;
  readonly compact: boolean;
  readonly wide: boolean;
  readonly showChips: boolean;
  readonly crumb?: boolean | undefined;
  readonly dropProject?: boolean | undefined;
  readonly noProject?: boolean | undefined;
  readonly depth?: number | undefined;
  readonly ctx?: boolean | undefined;
  readonly summary?: { readonly count: number; readonly tally: StatusTallies } | null | undefined;
  readonly heldNotice?:
    | { readonly id: string; readonly notice: NonNullable<Agent["notice"]> }
    | null
    | undefined;
  readonly onSelect: (agent: Agent, event: MouseEvent<HTMLButtonElement>) => void;
  readonly onActivate?: ((agent: Agent, at: { x: number; y: number }) => void) | undefined;
}

/** A row and its "⋯", which opens the same menu as a right-click. Their parent is positioned. */
export function AgentRow(props: AgentRowProps) {
  const gt = useGT();
  const { id, name } = props.agent;
  return (
    <>
      <Row {...props} />
      <SharedTooltipTrigger
        label={gt`Actions for ${{ name }} (right-click, or Shift+F10)`}
        render={
          <button
            type="button"
            data-av-more=""
            data-agent-menu={id}
            aria-haspopup="menu"
            aria-label={gt`Actions for ${{ name }}`}
          >
            <span aria-hidden="true">⋯</span>
          </button>
        }
      />
    </>
  );
}

function Row({
  agent,
  parent,
  serverTime,
  dup,
  selected,
  compact,
  wide,
  showChips,
  crumb = false,
  dropProject = false,
  noProject = false,
  depth = 0,
  ctx = false,
  summary = null,
  heldNotice = null,
  onSelect,
  onActivate,
}: AgentRowProps) {
  const gt = useGT();
  const m = useMessages();
  // With the terminal open, a row drags onto a pane to split it; the pane says why it can't.
  const terminalOpen = useMux((s) => s.open);

  const elapsed = serverTime - (agent.since || 0);
  const error = isError(agent);
  const prompt = isPrompt(agent);
  const note = agent.notice ?? null;
  const notice = noticeRow(agent, selected || terminalOpen ? heldNotice : null);

  const bucketName = m(BUCKET_LABEL[agent.bucket]);
  const roleName = m(ROLE_LABEL[agent.role]);
  const stopped = stoppedWhy(agent);
  const stoppedText =
    stopped === null ? "" : stopped ? gt`Stopped · ${{ why: stopped }}` : gt`Stopped`;
  const reason = stoppedText || agent.reason || bucketName;
  const project =
    noProject || (dropProject && parent && parent.project === agent.project)
      ? ""
      : agent.project || "";
  const extra = wide
    ? [
        HARNESS_LABEL[agent.harness] ?? agent.harness,
        agent.lastActivityAt
          ? gt`active ${{ time: ago(serverTime - agent.lastActivityAt) }} ago`
          : "",
      ]
    : [];
  const line2 = [
    notice?.line ?? reason,
    project,
    crumb && parent && agent.role !== "boss" ? `↳ ${parent.name}` : "",
    ...extra,
  ]
    .filter(Boolean)
    .join(" · ");

  const durationLong = m(agoLong(elapsed));
  const tail = [
    roleName,
    gt`${{ bucket: bucketName }} for ${{ duration: durationLong }}`,
    parent ? gt`under ${{ name: parent.name }}` : "",
    agent.live ? "" : gt`not running`,
  ]
    .filter(Boolean)
    .join(", ");

  const changesText = agent.changes && showChips ? m(changesLabel(agent.changes)) : "";
  const color = agentColor(agent);
  const isOldStalled = agent.bucket === "stalled" && elapsed > STALLED_OLD_MS;

  const roleIconName: PixelIconName = agent.role;
  const statusIconName: PixelIconName = note ? "note" : bucketIcon(agent);
  const statusTone = note ? "notice" : error ? "error" : prompt ? "prompt" : agent.bucket;

  const className = [
    "grid w-full cursor-pointer items-center gap-x-2 gap-y-0.5 border-0 bg-transparent px-3 text-left text-xs leading-snug hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring focus-visible:outline-none",
    compact ? "min-h-7 py-0.5" : "min-h-11 py-1.5",
    agent.hidden ? "opacity-50" : "",
    ctx ? "opacity-45" : "",
    agent.bucket === "resting" ? "text-muted-foreground" : "text-foreground",
    notice?.className ?? "",
  ]
    .filter(Boolean)
    .join(" ");

  const style = {
    gridTemplateColumns: "14px 1fr auto",
    "--depth": depth,
    ...(color ? { "--agent-color": color } : {}),
  } as CSSProperties;

  return (
    <button
      type="button"
      data-av-row=""
      data-id={agent.id}
      // The agent menu (right-click, Shift+F10, long press) finds rows by this.
      data-agent-id={agent.id}
      data-role={agent.role}
      data-bucket={agent.bucket}
      data-severity={error ? "error" : prompt ? "prompt" : undefined}
      data-notice={note ? "true" : undefined}
      data-ctx={ctx ? "true" : undefined}
      data-hidden={agent.hidden ? "true" : undefined}
      data-has-color={color ? "true" : undefined}
      className={className}
      style={style}
      aria-current={selected ? "true" : undefined}
      draggable={terminalOpen}
      onDragStart={(event) => setAgentDragData(event.dataTransfer, agent.id)}
      onClick={(event) => {
        if (event.detail === 2) return;
        onSelect(agent, event);
      }}
      onDoubleClick={(event) => onActivate?.(agent, { x: event.clientX, y: event.clientY })}
    >
      <span className="relative row-start-1 grid">
        <PixelIcon name={roleIconName} roleIcon />
        {agent.roleSource === "override" && (
          <i
            data-av-override-dot=""
            className="absolute -top-0.5 -right-0.5 size-1"
            aria-hidden="true"
          />
        )}
      </span>

      <span className="row-start-1 flex min-w-0 items-center gap-2">
        <FullName
          name={agent.name}
          render={
            <span
              dir="auto"
              className={`min-w-[4em] shrink truncate${
                agent.role === "boss" || agent.role === "lead" ? " font-semibold" : ""
              }`}
            >
              {agent.name}
            </span>
          }
        />
        {agent.important && (
          <span
            data-av-tone="waiting"
            className="ml-0.5 shrink-0 text-xs"
            aria-label={gt`Important`}
          >
            ★
          </span>
        )}
        {dup && (
          <span className="min-w-0 shrink-[1000] overflow-hidden whitespace-nowrap font-mono text-2xs text-muted-foreground">
            {dup}
          </span>
        )}
        <span className="contents">
          {agent.hidden && (
            <span className="shrink-0 rounded border border-border px-1 text-2xs text-muted-foreground">
              <T>Hidden</T>
            </span>
          )}
          {changesText && (
            <span
              data-av-chip="changes"
              className="min-w-0 shrink-[6] truncate rounded bg-muted px-1.5 font-mono text-2xs tabular-nums text-muted-foreground"
            >
              <span className="sr-only">
                <T>Changes: </T>
              </span>
              {changesText}
            </span>
          )}
        </span>
      </span>

      <span className="row-start-1 flex items-center gap-2 text-xs text-muted-foreground">
        <i
          data-av-live={agent.live ? "true" : "false"}
          className={`size-1.5 shrink-0 rounded-full ${
            agent.live ? "" : "ring-1 ring-inset ring-muted-foreground/60"
          }`}
          aria-hidden="true"
        />
        <span
          data-av-tone={isOldStalled && !note ? (error ? "error" : "stalled") : undefined}
          className="tabular-nums"
        >
          {ago(elapsed)}
        </span>
      </span>

      {!compact && (
        <span
          data-av-l2=""
          data-av-tone={prompt ? "prompt" : undefined}
          className={`col-span-2 col-start-2 flex min-w-0 items-center gap-1.5 overflow-hidden whitespace-nowrap text-xs ${
            prompt ? "" : "text-muted-foreground"
          } ${notice?.lineClassName ?? ""}`}
        >
          <PixelIcon name={statusIconName} tone={statusTone} />
          <span dir="auto" className="truncate">
            {line2}
          </span>
        </span>
      )}

      {notice?.body && (
        <span
          className="col-span-2 col-start-2 whitespace-pre-wrap text-xs text-foreground"
          role="note"
        >
          <span className="sr-only">
            <T>Notice: </T>
          </span>
          {notice.body}
        </span>
      )}

      {summary && (
        <span
          data-av-tsum=""
          className="col-span-2 col-start-2 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 overflow-hidden whitespace-nowrap text-2xs text-muted-foreground"
        >
          <span className="sr-only">, </span>
          <span data-av-tsn="" className="shrink-0">
            <T>
              <Var>{summary.count}</Var>{" "}
              <Plural n={summary.count} one="report">
                reports
              </Plural>
            </T>
          </span>
          <Tally tally={summary.tally} />
        </span>
      )}

      <span className="sr-only">, {tail}</span>
    </button>
  );
}

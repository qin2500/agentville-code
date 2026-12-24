import type { Agent } from "@t3tools/agentville-client";
import { msg, Plural, T, useGT, useMessages, Var } from "gt-react";
import { useState } from "react";
import { patchAgentOverride } from "./api";
import { HARNESS_LABEL, ROLE_LABEL } from "./model";
import { visibleTeamOf, type PanelFilters } from "./teamLayout";

const HARNESS_OPTIONS = [
  { value: "claude-code", label: HARNESS_LABEL["claude-code"]! },
  { value: "codex", label: HARNESS_LABEL.codex! },
  { value: "gemini-cli", label: msg("Gemini (Antigravity)") },
] as const;

const ROLE_OPTIONS: ReadonlyArray<{
  readonly value: Agent["role"];
  readonly label: (typeof ROLE_LABEL)[Agent["role"]];
}> = [
  { value: "boss", label: ROLE_LABEL.boss },
  { value: "lead", label: ROLE_LABEL.lead },
  { value: "sub", label: ROLE_LABEL.sub },
  { value: "solo", label: ROLE_LABEL.solo },
];

export function FiltersPopover({
  allAgents,
  filters,
  compact,
  onToggleFilterItem,
  onSetShowHidden,
  onSetCompact,
}: {
  readonly allAgents: ReadonlyArray<Agent>;
  readonly filters: PanelFilters;
  readonly compact: boolean;
  readonly onToggleFilterItem: (group: "projects" | "harness" | "roles", value: string) => void;
  readonly onSetShowHidden: (show: boolean) => void;
  readonly onSetCompact: (compact: boolean) => void;
}) {
  const gt = useGT();
  const m = useMessages();

  const projectCounts = new Map<string, number>();
  for (const agent of allAgents) {
    const name = agent.project || "-";
    projectCounts.set(name, (projectCounts.get(name) ?? 0) + 1);
  }
  const projects = [...projectCounts.entries()].toSorted(
    (a, b) => b[1] - a[1] || a[0].localeCompare(b[0]),
  );

  return (
    <div
      id="pop-filters"
      data-av-pop=""
      role="dialog"
      aria-label={gt`Filters`}
      className="absolute top-full left-3 z-20 mt-1.5 grid max-h-96 w-72 gap-3 overflow-auto rounded-md border border-border bg-card p-3 text-xs shadow-lg"
    >
      <div>
        <h4 className="m-0 mb-1 text-2xs font-semibold tracking-wider uppercase text-muted-foreground">
          <T>Project</T>
        </h4>
        {projects.length === 0 ? (
          <span className="text-xs text-muted-foreground">
            <T>No projects yet</T>
          </span>
        ) : (
          projects.map(([project, count]) => (
            <label key={project} className="flex cursor-pointer items-center gap-2 py-0.5">
              <input
                type="checkbox"
                data-f="projects"
                value={project}
                checked={filters.projects.includes(project)}
                onChange={() => onToggleFilterItem("projects", project)}
              />
              <span className="truncate">{project}</span>
              <span className="ml-auto tabular-nums text-muted-foreground">{count}</span>
            </label>
          ))
        )}
      </div>

      <div>
        <h4 className="m-0 mb-1 text-2xs font-semibold tracking-wider uppercase text-muted-foreground">
          <T>Harness</T>
        </h4>
        {HARNESS_OPTIONS.map((option) => (
          <label key={option.value} className="flex cursor-pointer items-center gap-2 py-0.5">
            <input
              type="checkbox"
              data-f="harness"
              value={option.value}
              checked={filters.harness.includes(option.value)}
              onChange={() => onToggleFilterItem("harness", option.value)}
            />
            <span>{m(option.label)}</span>
          </label>
        ))}
      </div>

      <div>
        <h4 className="m-0 mb-1 text-2xs font-semibold tracking-wider uppercase text-muted-foreground">
          <T>Role</T>
        </h4>
        {ROLE_OPTIONS.map((option) => (
          <label key={option.value} className="flex cursor-pointer items-center gap-2 py-0.5">
            <input
              type="checkbox"
              data-f="roles"
              value={option.value}
              checked={filters.roles.includes(option.value)}
              onChange={() => onToggleFilterItem("roles", option.value)}
            />
            <span>{m(option.label)}</span>
          </label>
        ))}
      </div>

      <div>
        <h4 className="m-0 mb-1 text-2xs font-semibold tracking-wider uppercase text-muted-foreground">
          <T>Display</T>
        </h4>
        <label className="flex cursor-pointer items-center gap-2 py-0.5">
          <input
            type="checkbox"
            data-set="hidden"
            checked={filters.showHidden}
            onChange={(event) => onSetShowHidden(event.target.checked)}
          />
          <span>
            <T>Show hidden agents</T>
          </span>
        </label>
        <label className="flex cursor-pointer items-center gap-2 py-0.5">
          <input
            type="checkbox"
            data-set="compact"
            checked={compact}
            onChange={(event) => onSetCompact(event.target.checked)}
          />
          <span>
            <T>Compact rows</T>
          </span>
        </label>
      </div>
    </div>
  );
}

export function HiddenAgentsPopover({
  allAgents,
  hiddenAgents,
  onUnhidden,
}: {
  readonly allAgents: ReadonlyArray<Agent>;
  readonly hiddenAgents: ReadonlyArray<Agent>;
  readonly onUnhidden: (ids: ReadonlyArray<string>) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const handleUnhide = async (ids: ReadonlyArray<string>, key: string) => {
    setBusyId(key);
    setError(null);
    for (const id of ids) {
      // Not null, which leaves an older copy to the engine: it hides that one by itself.
      const result = await patchAgentOverride(id, { hidden: false });
      if (!result.ok) {
        setBusyId(null);
        setError(
          result.kind === "unreachable"
            ? gt`Couldn't unhide: server not reachable.`
            : result.detail
              ? gt`Couldn't unhide: ${{ error: result.detail }}`
              : result.status
                ? gt`Couldn't unhide: server returned ${{ status: result.status }}`
                : gt`Couldn't unhide.`,
        );
        return;
      }
    }
    setBusyId(null);
    onUnhidden(ids);
  };

  return (
    <div
      id="pop-hidden"
      data-av-pop=""
      role="dialog"
      aria-label={gt`Hidden agents`}
      className="absolute top-full left-3 z-20 mt-1.5 grid max-h-96 w-80 gap-2 overflow-auto rounded-md border border-border bg-card p-3 text-xs shadow-lg"
    >
      <div>
        <h4 className="m-0 mb-1 text-2xs font-semibold tracking-wider uppercase text-muted-foreground">
          <T>
            Hidden agents · <Var>{hiddenAgents.length}</Var>
          </T>
        </h4>
        <p className="m-0 mb-2 text-xs text-muted-foreground">
          <T>Hidden agents are left out of the counts, the list and the village.</T>
        </p>
        <ul className="m-0 mb-2 grid list-none p-0">
          {hiddenAgents.map((agent) => {
            const teamCount = visibleTeamOf(allAgents, agent.id).length;
            const roleName = m(ROLE_LABEL[agent.role]);
            const isBusy = busyId === agent.id || busyId === "*";
            return (
              <li key={agent.id} className="flex items-center gap-2 border-t border-border py-2">
                <div className="grid min-w-0 flex-1 gap-0.5">
                  <b className="truncate font-semibold text-foreground">{agent.name}</b>
                  <span className="text-muted-foreground">
                    {roleName} · {agent.project || "-"}
                  </span>
                  {teamCount > 0 && (
                    <span className="text-muted-foreground">
                      <T>
                        Its <Var>{teamCount}</Var>{" "}
                        <Plural n={teamCount} one="team member stays">
                          team members stay
                        </Plural>{" "}
                        visible without it.
                      </T>
                    </span>
                  )}
                </div>
                <button
                  type="button"
                  data-unhide={agent.id}
                  disabled={isBusy}
                  aria-label={gt`Unhide ${{ name: agent.name }}`}
                  className="shrink-0 cursor-pointer rounded-md border border-border bg-transparent px-2.5 py-0.5 text-xs text-muted-foreground hover:bg-muted/60 hover:text-foreground disabled:opacity-50"
                  onClick={() => void handleUnhide([agent.id], agent.id)}
                >
                  {isBusy ? <T>Unhiding…</T> : <T>Unhide</T>}
                </button>
              </li>
            );
          })}
        </ul>
        {hiddenAgents.length > 1 && (
          <button
            type="button"
            data-unhide="*"
            disabled={busyId !== null}
            className="cursor-pointer rounded-md border border-border bg-transparent px-2.5 py-0.5 text-xs text-muted-foreground hover:bg-muted/60 hover:text-foreground disabled:opacity-50"
            onClick={() =>
              void handleUnhide(
                hiddenAgents.map((a) => a.id),
                "*",
              )
            }
          >
            {busyId === "*" ? <T>Unhiding…</T> : <T>Unhide all</T>}
          </button>
        )}
        {error && (
          <p id="hidden-err" data-av-tone="error" role="alert" className="m-0 mt-1">
            {error}
          </p>
        )}
      </div>
    </div>
  );
}

export function WarningsPopover({ warnings }: { readonly warnings: ReadonlyArray<string> }) {
  const gt = useGT();
  const uniqueWarnings = Array.from(new Set(warnings));
  return (
    <div
      id="pop-warnings"
      data-av-pop=""
      role="dialog"
      aria-label={gt`Server warnings`}
      className="absolute top-full right-3 z-20 mt-1.5 grid max-h-96 w-72 gap-2 overflow-auto rounded-md border border-border bg-card p-3 text-xs shadow-lg"
    >
      <div>
        <h4 className="m-0 mb-1 text-2xs font-semibold tracking-wider uppercase text-muted-foreground">
          <T>Server warnings</T>
        </h4>
        <ul className="m-0 grid list-disc gap-1.5 pl-4 text-foreground">
          {uniqueWarnings.map((warning) => (
            <li key={warning}>{warning}</li>
          ))}
        </ul>
      </div>
    </div>
  );
}

import { useState } from "react";
import { groups, type Agent } from "./mail";
export function Picker({
  agents,
  value,
  suggested,
  onChange,
}: {
  agents: readonly Agent[];
  value: string;
  suggested?: string | null | undefined;
  onChange: (id: string) => void;
}) {
  const [all, setAll] = useState(false);
  const lists = groups(agents, value, suggested);
  return (
    <select
      aria-label="Send to"
      className="w-full rounded border bg-background p-2"
      value={value}
      onChange={(e) => {
        const id = e.target.value;
        if (id === "__all" || id === "__few") setAll(id === "__all");
        else onChange(id);
      }}
    >
      <option value="">Choose an agent…</option>
      {lists.map(
        (list, i) =>
          list.length > 0 &&
          (i === 0 || all) && (
            <optgroup key={i} label={["Your agents", "Running", "Stopped"][i]}>
              {list.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                  {a.project && ` · ${a.project}`}
                  {!a.live && " (stopped)"}
                </option>
              ))}
            </optgroup>
          ),
      )}
      {all ? (
        <option value="__few">Show fewer</option>
      ) : (
        lists[0].length < agents.length && (
          <option value="__all">Show all agents ({agents.length})…</option>
        )
      )}
    </select>
  );
}

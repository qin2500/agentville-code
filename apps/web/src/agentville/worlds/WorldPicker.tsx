import { listWorlds, registerWorlds, webStore } from "@matthxie/switchboard-city";
import { T } from "gt-react";
import { useEffect, useId, useState } from "react";
import mods from "virtual:village-mods";
import { clearWorldLink, readWorldLink } from "../address";

registerWorlds(mods);
const worlds = listWorlds();
const worldKey = "va.world.mod";
/** Not offered, as in Agentville. `?world=` and an earlier choice still open it. */
const UNLISTED_WORLDS = new Set(["agentville.dusk"]);

export function initialWorld() {
  const query = readWorldLink();
  const saved = webStore(localStorage).get(worldKey);
  return (
    worlds.find((w) => w.id === query)?.id ??
    worlds.find((w) => w.id === saved)?.id ??
    "agentville.fantasy"
  );
}

interface WorldProps {
  readonly world: string;
  readonly change: (id: string) => void;
}

/** Saved on leaving the field or Enter, as a number is not final while someone types it. */
function HomesPerCity() {
  const store = webStore(localStorage);
  const saved = () => Number(store.get("va.cityCap", 40));
  const [cap] = useState(saved);
  const [refused, setRefused] = useState(false);
  const hint = useId();
  const save = (input: HTMLInputElement) => {
    const { validity, valueAsNumber } = input;
    setRefused(!validity.valid);
    if (validity.valid && valueAsNumber !== saved()) store.set("va.cityCap", valueAsNumber);
  };
  return (
    <div>
      <label>
        <T>Homes per city (0 for unlimited)</T>
        <input
          type="number"
          className="ml-2 w-14 border"
          min={0}
          max={500}
          step={1}
          required
          defaultValue={Number.isInteger(cap) && cap >= 0 && cap <= 500 ? cap : 40}
          aria-invalid={refused}
          aria-describedby={refused ? hint : undefined}
          onBlur={(event) => save(event.currentTarget)}
          onKeyDown={(event) => {
            if (event.key === "Enter") save(event.currentTarget);
          }}
        />
      </label>
      {refused && (
        <p id={hint} role="alert" className="mt-1 text-destructive-foreground">
          <T>Not saved. Use a whole number from 0 to 500.</T>
        </p>
      )}
    </div>
  );
}

/** The village's options: the same fields in its own menu and on the settings page. */
export function WorldOptions({ world, change }: WorldProps) {
  const store = webStore(localStorage);
  const [hideQuiet, setHideQuiet] = useState(() => store.get("va.hideQuiet", true) !== false);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- The village's "Show" link changes it too.
  useEffect(() => {
    const changed = () => setHideQuiet(localStorage.getItem("va.hideQuiet") !== "false");
    window.addEventListener("agentville:hide-quiet", changed);
    return () => window.removeEventListener("agentville:hide-quiet", changed);
  }, []);
  return (
    <>
      <label className="flex justify-between">
        <T>World</T>
        <select
          value={world}
          onChange={(event) => {
            const id = event.target.value;
            store.set(worldKey, id);
            clearWorldLink();
            change(id);
          }}
        >
          {worlds
            .filter((w) => w.id === world || !UNLISTED_WORLDS.has(w.id))
            .map((w) => (
              <option key={w.id} value={w.id}>
                {w.name || w.id}
              </option>
            ))}
        </select>
      </label>
      <HomesPerCity />
      <label>
        <input
          type="checkbox"
          checked={hideQuiet}
          onChange={(event) => {
            store.set("va.hideQuiet", event.target.checked);
            window.dispatchEvent(new Event("agentville:hide-quiet"));
          }}
        />{" "}
        <T>Hide quiet projects</T>
      </label>
      <label>
        <input
          type="checkbox"
          defaultChecked={store.get("va.planSync") === true}
          onChange={(event) => {
            store.set("va.planSync", event.target.checked);
            location.reload();
          }}
        />{" "}
        <T>Sync town layout across windows</T>
      </label>
    </>
  );
}

export function WorldPicker({ world, change }: WorldProps) {
  return (
    <details className="rounded-md border bg-background px-3 py-2 text-xs">
      <summary className="cursor-pointer">
        {worlds.find((w) => w.id === world)?.name ?? world}
      </summary>
      <div className="absolute right-0 top-full mt-1 grid w-64 max-w-full gap-3 rounded-md border bg-background p-3 shadow">
        <WorldOptions world={world} change={change} />
      </div>
    </details>
  );
}

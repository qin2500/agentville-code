import { webStore } from "@matthxie/switchboard-city";
import { T } from "gt-react";
import { useEffect, useState } from "react";
import {
  hydratePlan,
  installPlanMirror,
  keepThisPlan,
  planConflicts,
  useOtherPlan,
} from "../../../../../packages/agentville-engine/upstream/web/src/plan-sync.js";
import { Deliberate } from "../deliberate";
import { villageFetch } from "../village/store";

const planFetch: typeof fetch = (_, init) => villageFetch("/api/agentville/world-plan", init);

function localTown() {
  const store = webStore(localStorage);
  return { store, sync: null };
}

function mirrorTown(tab: unknown, notify: () => void) {
  const options = { fetch: planFetch, ls: localStorage, tab };
  const store = webStore(localStorage);
  let changed: (key: string) => void;
  const mirror = installPlanMirror({
    ...options,
    onStoreSet: (hook) => {
      changed = hook;
    },
    onChoice: notify,
  });
  function flush() {
    void mirror.flush({ keepalive: true });
  }
  window.addEventListener("pagehide", flush);
  return {
    store: {
      ...store,
      set(key: string, value: unknown) {
        store.set(key, value);
        changed(key);
      },
    },
    sync: {
      conflicts: () => planConflicts(localStorage, tab).length > 0,
      adopt() {
        useOtherPlan(options);
        location.reload();
      },
      async keep() {
        const result = await keepThisPlan(options);
        mirror.resume(result.kept);
        notify();
        return result.failed.length === 0;
      },
      stop() {
        window.removeEventListener("pagehide", flush);
        void mirror.flush({ keepalive: false }).finally(() => mirror.stop());
      },
    },
  };
}

export function useTown() {
  const [town, setTown] = useState<ReturnType<typeof localTown | typeof mirrorTown> | null>(() =>
    webStore(localStorage).get("va.planSync") === true ? null : localTown(),
  );
  // Read again on every change: the town object itself stays the same while its conflict comes and goes.
  const [conflict, setConflict] = useState(false);
  const [enabled] = useState(!town);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Hydrate before mounting the renderer and mirror only this tab's saves.
  useEffect(() => {
    if (!enabled) return;
    let disposed = false;
    let current: ReturnType<typeof mirrorTown> | undefined;
    void hydratePlan({ fetch: planFetch, ls: localStorage })
      .then(({ tab }) => {
        if (disposed) return;
        const mirrored = mirrorTown(tab, () => {
          if (!disposed) setConflict(mirrored.sync.conflicts());
        });
        current = mirrored;
        setTown(mirrored);
        setConflict(mirrored.sync.conflicts());
      })
      .catch(() => {
        if (!disposed) setTown(localTown());
      });
    return () => {
      disposed = true;
      current?.sync.stop();
    };
  }, [enabled]);
  return { town, conflict };
}

export function TownConflict({
  sync,
  beforeKeep,
}: {
  sync: ReturnType<typeof mirrorTown>["sync"];
  /** Saves the town on screen first, so that town is the one kept. */
  beforeKeep: () => void;
}) {
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  return (
    <div
      className="absolute bottom-14 left-3 z-20 grid max-w-[calc(100%-24px)] gap-2 rounded border bg-background p-3 text-sm"
      role="status"
    >
      <p>
        <T>Another window saved a different town.</T>
      </p>
      <Deliberate act="adopt">
        <button type="button" disabled={saving} onClick={sync.adopt}>
          <T>Use the other town</T>
        </button>
      </Deliberate>
      <Deliberate act="keep">
        <button
          type="button"
          disabled={saving}
          onClick={() => {
            setSaving(true);
            beforeKeep();
            void sync
              .keep()
              .then((saved) => setFailed(!saved))
              .finally(() => setSaving(false));
          }}
        >
          <T>Keep this town</T>
        </button>
      </Deliberate>
      {failed && (
        <p>
          <T>Could not save. Check the other window and try again.</T>
        </p>
      )}
    </div>
  );
}

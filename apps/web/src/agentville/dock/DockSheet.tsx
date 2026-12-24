import { T, useGT } from "gt-react";
import { useSyncExternalStore } from "react";
import { villageStore } from "../village/store";

export function DockSheet({
  href,
  close,
  select,
}: {
  href: string | null;
  close: () => void;
  select: (id: string) => void;
}) {
  const gt = useGT();
  const { snapshot, updatedAt } = useSyncExternalStore(
    villageStore.subscribe,
    villageStore.getState,
  );
  const { loading, sailed, total, level } = snapshot?.dock ?? {
    loading: [],
    sailed: [],
    total: 0,
    level: 1,
  };
  const today = sailed.filter(
    (ship) => new Date(ship.at).toDateString() === new Date(updatedAt ?? 0).toDateString(),
  ).length;

  function row(ship: (typeof loading)[number] | (typeof sailed)[number]) {
    const current = href === ship.href;
    const checks = "checks" in ship ? ship.checks : null;
    const count = checks ? checks.passed + checks.failed + checks.pending : 0;
    const agent = snapshot?.agents.find((a) => a.id === ship.agentId);
    const time = new Date("since" in ship ? ship.since : ship.at);
    const title = ship.repo && ship.id ? ship.repo + " #" + ship.id : ship.href;
    return (
      <li
        key={ship.href}
        aria-current={current}
        className="flex flex-wrap items-center gap-2 rounded-md p-2 aria-current:bg-accent"
      >
        {/^https:\/\/github\.com\/[^/?#]+\/[^/?#]+\/pull\/\d+$/i.test(ship.href) ? (
          <a
            className="font-medium underline"
            href={ship.href}
            target="_blank"
            rel="noopener noreferrer"
          >
            {title}
          </a>
        ) : (
          <span>{title}</span>
        )}
        {agent ? (
          <button
            className="underline"
            onClick={() => {
              close();
              select(agent.id);
            }}
          >
            {ship.agentName || agent.name}
          </button>
        ) : (
          ship.agentName
        )}
        {"review" in ship && ship.review === "approved" && <T>Approved</T>}
        {!!checks?.failed && (
          <span className="text-destructive-foreground">
            <T>Checks failing</T>
          </span>
        )}
        <time className="ml-auto text-xs text-muted-foreground in-aria-current:text-foreground">
          {time.toLocaleString()}
        </time>
        {checks && (
          <div className="flex w-full items-center gap-2 text-xs">
            <progress aria-label={gt`Checks passed`} max={count || 1} value={checks.passed} />
            {gt`${{ passed: checks.passed }}/${{ count }} checks`}
          </div>
        )}
      </li>
    );
  }

  return (
    <dialog
      aria-labelledby="dock-heading"
      className="m-auto max-h-[75vh] w-lg max-w-[95vw] rounded-xl border bg-background p-5 text-sm text-foreground shadow-lg backdrop:bg-black/40"
      ref={(dialog) => {
        if (!dialog || dialog.open) return;
        dialog.showModal();
        dialog.querySelector('[aria-current="true"]')?.scrollIntoView({ block: "nearest" });
      }}
      onClose={close}
    >
      <div className="flex justify-between">
        <h2 id="dock-heading" className="text-lg font-semibold">
          <T>The dock</T>
        </h2>
        <form method="dialog">
          <button className="rounded border px-3 py-1">
            <T>Close</T>
          </button>
        </form>
      </div>
      <p className="my-2 text-xs text-muted-foreground">{gt`${{ loading: loading.length }} loading · ${{ today }} delivered today · ${{ total }} delivered in all · Dock level ${{ level }}`}</p>
      <h3 className="mt-4 font-semibold">
        <T>Loading now</T>
      </h3>
      {loading.length ? (
        <ul>{loading.map(row)}</ul>
      ) : (
        <p>
          <T>No ships loading. Open a PR and a porter starts carrying crates.</T>
        </p>
      )}
      <h3 className="mt-4 font-semibold">
        <T>Delivered</T>
      </h3>
      {sailed.length ? (
        <ul>{sailed.map(row)}</ul>
      ) : (
        <p>
          <T>Nothing has sailed yet.</T>
        </p>
      )}
    </dialog>
  );
}

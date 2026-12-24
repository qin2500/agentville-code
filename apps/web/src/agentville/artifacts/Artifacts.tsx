import { T, useGT } from "gt-react";
import { useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { useCommandPaletteStore } from "../../commandPaletteStore";
import { isElectron } from "../../env";
import { useStableCallback } from "../../hooks/useStableCallback";
import { client, localFetch } from "../browser/transport";
import { ArtifactFrame } from "./ArtifactFrame";
import { inlineSnapshot } from "./inline";
import { ArtifactList, filterArtifacts, snapshotPath, type Artifact } from "./model";

function published(item: Artifact) {
  return /^https:\/\/claude\.ai\/(code\/)?artifact\//.test(item.url);
}

const ESCAPE = "agentville:escape";
/**
 * With the keyboard inside the page, its keys never reach this window: the page passes Escape on,
 * unless it used the key itself or has a dialog of its own to close.
 */
const PASS_ESCAPE_ON = `<script>addEventListener("keydown", (event) => {
  if (event.key === "Escape" && !event.defaultPrevented && !document.querySelector(":modal"))
    parent.postMessage("${ESCAPE}", "*");
});</script>`;

/** The saved copy as one document, or null when its file is gone. */
async function readSnapshot(path: string, signal: AbortSignal) {
  const response = await localFetch(path, { signal });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error("Snapshot unavailable");
  // Never expose a bearer token or media ticket to scripts in the snapshot.
  const page = await inlineSnapshot(await response.text(), path, (file) =>
    localFetch(file, { signal }),
  );
  return page + PASS_ESCAPE_ON;
}

export function Artifacts({
  onOpenChange,
  desktop = isElectron,
}: {
  onOpenChange: (open: boolean) => void;
  desktop?: boolean;
}) {
  const gt = useGT();
  // claude.ai refuses to be framed, so a web page opens it in a new tab. The desktop app's Browser
  // panel can show it, and leaves this window when it takes the click.
  const external = desktop ? undefined : "";
  const dialog = useRef<HTMLDialogElement>(null);
  const [items, setItems] = useState<readonly Artifact[] | null>(null);
  const [query, search] = useState("");
  const [error, setError] = useState(false);
  const [viewer, view] = useState<{
    item: Artifact;
    page: { srcDoc: string } | "reading" | "gone" | "failed";
  } | null>(null);
  const pending = useRef<AbortController | null>(null);
  const rows = filterArtifacts(items ?? [], query);
  function start() {
    pending.current?.abort();
    pending.current = new AbortController();
    return pending.current.signal;
  }
  async function load() {
    const signal = start();
    setError(false);
    dialog.current?.showModal();
    onOpenChange(true);
    try {
      const result = await client.get("artifacts", ArtifactList, { signal });
      if (!signal.aborted) setItems(result.artifacts);
    } catch {
      if (!signal.aborted) setError(true);
    }
  }
  async function open(item: Artifact, path: string) {
    const signal = start();
    view({ item, page: "reading" });
    try {
      const srcDoc = await readSnapshot(path, signal);
      if (!signal.aborted) view({ item, page: srcDoc === null ? "gone" : { srcDoc } });
    } catch {
      if (!signal.aborted) view({ item, page: "failed" });
    }
  }
  function leave() {
    pending.current?.abort();
    view(null);
  }
  /** From an artifact to the list, on the row it was opened from. */
  function back() {
    const id = viewer?.item.id;
    flushSync(leave);
    if (id)
      dialog.current?.querySelector<HTMLElement>(`[data-artifact="${CSS.escape(id)}"]`)?.focus();
  }
  const goBack = useStableCallback(back);
  const viewing = viewer !== null;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Escape closes the artifact before the dialog or anything behind it sees the key.
  useEffect(() => {
    if (!viewing) return;
    const listening = new AbortController();
    const { signal } = listening;
    document.addEventListener(
      "keydown",
      (event) => {
        if (event.key !== "Escape" || useCommandPaletteStore.getState().open) return;
        event.preventDefault();
        event.stopPropagation();
        goBack();
      },
      { capture: true, signal },
    );
    window.addEventListener(
      "message",
      (event) => {
        const page = dialog.current?.querySelector("iframe")?.contentWindow;
        if (event.data === ESCAPE && page && event.source === page) goBack();
      },
      { signal },
    );
    return () => listening.abort();
  }, [viewing, goBack]);

  return (
    <>
      <button data-agentville-open="artifacts" onClick={() => void load()}>
        <T>Artifacts</T>
      </button>
      <dialog
        data-artifacts=""
        ref={dialog}
        aria-label={gt`Artifacts`}
        className="m-auto rounded-xl border bg-background text-foreground shadow-xl backdrop:bg-black/40"
        onClose={() => {
          onOpenChange(false);
          leave();
        }}
      >
        <div
          className={
            viewer
              ? "flex h-[85vh] w-[90vw] flex-col"
              : "flex max-h-[75vh] w-[min(28rem,90vw)] flex-col"
          }
        >
          <div className="flex items-center gap-3 border-b p-3">
            {viewer && (
              // The row that had the focus is gone.
              <button autoFocus data-artifact-viewer="" onClick={back}>
                ← <T>Artifacts</T>
              </button>
            )}
            <strong className="min-w-0 flex-1 truncate">
              {viewer ? viewer.item.title : <T>Artifacts</T>}
            </strong>
            {viewer && published(viewer.item) && (
              <a
                data-external={external}
                href={viewer.item.url}
                target="_blank"
                rel="noopener noreferrer"
              >
                <T>Open on claude.ai</T>
              </a>
            )}
            <button aria-label={gt`Close`} onClick={() => dialog.current?.close()}>
              ×
            </button>
          </div>
          {viewer ? (
            typeof viewer.page === "object" ? (
              <ArtifactFrame title={viewer.item.title || gt`Artifact`} source={viewer.page} />
            ) : (
              <div className="p-3" role={viewer.page === "reading" ? "status" : "alert"}>
                {viewer.page === "reading" && <T>Reading this artifact…</T>}
                {viewer.page === "gone" && <T>The saved copy of this artifact is gone.</T>}
                {viewer.page === "failed" && (
                  <>
                    <T>Could not load this artifact.</T>{" "}
                    <button
                      className="underline"
                      onClick={() => {
                        const path = snapshotPath(viewer.item);
                        if (path) void open(viewer.item, path);
                      }}
                    >
                      <T>Try again</T>
                    </button>
                  </>
                )}
              </div>
            )
          ) : (
            <div className="overflow-auto p-3">
              <input
                type="search"
                className="mb-2 w-full rounded border p-2"
                aria-label={gt`Search artifacts`}
                placeholder={gt`Search title or project`}
                value={query}
                onChange={(e) => search(e.target.value)}
              />
              {error && (
                <p role="alert">
                  <T>Could not load artifacts.</T>
                </p>
              )}
              {!error &&
                !rows.length &&
                (!items ? (
                  <T>Reading your artifacts…</T>
                ) : items.length ? (
                  <T>No artifacts match.</T>
                ) : (
                  <T>No artifacts yet.</T>
                ))}
              {rows.map((item) => {
                const path = snapshotPath(item);
                const label = (
                  <>
                    <strong>{item.title || gt`Untitled`}</strong>
                    <span className="block text-xs text-muted-foreground" aria-label={item.project}>
                      {item.project.split(/[\\/]/).filter(Boolean).at(-1)} ·{" "}
                      {new Date(item.updatedAt).toLocaleDateString()} · v{item.versions}
                    </span>
                  </>
                );
                const style = "block w-full rounded p-2 text-left hover:bg-muted";
                return path ? (
                  <button
                    key={item.id}
                    data-artifact={item.id}
                    className={style}
                    onClick={() => void open(item, path)}
                  >
                    {label}
                  </button>
                ) : (
                  <a
                    data-external={external}
                    key={item.id}
                    className={style}
                    href={published(item) ? item.url : undefined}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    {label}
                    {item.reason === "missing" ? <T>File gone</T> : <T>claude.ai only</T>}
                  </a>
                );
              })}
            </div>
          )}
        </div>
      </dialog>
    </>
  );
}

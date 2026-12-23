import { Plural, T, useGT } from "gt-react";
import { clock } from "../panel/model";
import { WarningsPopover } from "../panel/PanelPopovers";
import { useAgentsState, usePanelStore } from "../panel/panelStore";
import { PixelIcon } from "../panel/PixelIcon";
import "../panel/panel.css";

export default function TopbarCounters() {
  const gt = useGT();
  const agentsState = useAgentsState();
  const activeBucket = usePanelStore((s) => s.filters.bucket);
  const activePopover = usePanelStore((s) => s.activePopover);
  const toggleBucketFilter = usePanelStore((s) => s.toggleBucketFilter);
  const setActivePopover = usePanelStore((s) => s.setActivePopover);

  const snapshot = agentsState.snapshot;
  const offline = agentsState.error !== null;
  const loading = snapshot === null && !offline;

  const stalled = snapshot?.counts.stalled ?? 0;
  const errors = snapshot?.counts.errors ?? 0;
  const prompts = snapshot?.counts.prompts ?? 0;
  const waiting = snapshot?.counts.waiting ?? 0;
  const building = snapshot?.counts.building ?? 0;
  const warnings = snapshot?.warnings ?? [];

  const n = (value: number) => (loading ? "-" : String(value));
  const split = !loading && (errors > 0 || prompts > 0);
  const hasPrompts = !loading && prompts > 0;
  const hasErrors = !loading && errors > 0;
  const stalledActive = !loading && stalled > 0;

  return (
    <div
      data-av-topbar=""
      className="relative flex min-w-0 flex-auto flex-wrap items-center gap-x-3 gap-y-1"
    >
      <div
        id="counters"
        role="group"
        aria-label={gt`Agent counts`}
        className={`flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1${offline ? " opacity-50" : ""}`}
      >
        <span data-av-pillgroup={split ? "split" : "single"} className="inline-flex">
          <button
            type="button"
            data-bucket="stalled"
            data-av-counter="stalled"
            data-active={stalledActive ? "true" : "false"}
            aria-pressed={activeBucket === "stalled"}
            aria-label={
              loading
                ? gt`Stalled, loading`
                : stalled > 0
                  ? gt`${{ count: stalled }} Stalled, needs you`
                  : gt`0 Stalled`
            }
            className={`inline-flex cursor-pointer items-center gap-1.5 border-0 text-sm whitespace-nowrap ${
              !stalledActive
                ? "rounded-full bg-transparent px-3 py-1 font-normal text-muted-foreground ring-1 ring-inset ring-border hover:bg-muted/60"
                : split
                  ? "rounded-l-full py-1 pr-2.5 pl-3 font-bold"
                  : "rounded-full px-3 py-1 font-bold"
            }`}
            onClick={() => toggleBucketFilter("stalled")}
          >
            <PixelIcon name={!loading && stalled === 0 ? "check" : "stalled"} />
            <b className="tabular-nums">{n(stalled)}</b>{" "}
            <span>
              <T>Stalled</T>
            </span>
          </button>

          {hasErrors && (
            <button
              type="button"
              data-bucket="error"
              data-av-counter="error"
              aria-pressed={activeBucket === "error"}
              aria-label={
                errors === 1
                  ? gt`1 Error, included in Stalled`
                  : gt`${{ count: errors }} Errors, included in Stalled`
              }
              className={`inline-flex cursor-pointer items-center gap-1.5 border-0 py-1 pr-3 pl-2.5 text-sm font-bold whitespace-nowrap ${
                hasPrompts ? "rounded-none" : "rounded-r-full"
              }`}
              onClick={() => toggleBucketFilter("error")}
            >
              <PixelIcon name="error" />
              <b className="tabular-nums">{errors}</b>{" "}
              <span>
                <T>
                  <Plural n={errors} one="Error">
                    Errors
                  </Plural>
                </T>
              </span>
            </button>
          )}

          {hasPrompts && (
            <button
              type="button"
              data-bucket="prompt"
              data-av-counter="prompt"
              aria-pressed={activeBucket === "prompt"}
              aria-label={
                prompts === 1
                  ? gt`1 needs a click, included in Stalled`
                  : gt`${{ count: prompts }} need a click, included in Stalled`
              }
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-r-full border-0 py-1 pr-3 pl-2.5 text-sm font-bold whitespace-nowrap"
              onClick={() => toggleBucketFilter("prompt")}
            >
              <PixelIcon name="prompt" />
              <b className="tabular-nums">{prompts}</b>{" "}
              <span>{prompts === 1 ? <T>Needs a click</T> : <T>Need a click</T>}</span>
            </button>
          )}
        </span>

        <button
          type="button"
          data-bucket="waiting"
          data-av-counter="waiting"
          aria-pressed={activeBucket === "waiting"}
          aria-label={loading ? gt`Waiting, loading` : gt`${{ count: waiting }} Waiting`}
          className={`inline-flex cursor-pointer items-center gap-1.5 rounded-full border-0 bg-transparent px-2 py-1 text-sm whitespace-nowrap text-muted-foreground hover:bg-muted/60${
            activeBucket === "waiting" ? " bg-muted/80 text-foreground" : ""
          }`}
          onClick={() => toggleBucketFilter("waiting")}
        >
          <span className="inline-grid">
            <PixelIcon name="waiting" tone="waiting" />
          </span>
          <b className="font-semibold tabular-nums text-foreground">{n(waiting)}</b>{" "}
          <span>
            <T>Waiting</T>
          </span>
        </button>

        <button
          type="button"
          data-bucket="building"
          data-av-counter="building"
          aria-pressed={activeBucket === "building"}
          aria-label={loading ? gt`Building, loading` : gt`${{ count: building }} Building`}
          className={`inline-flex cursor-pointer items-center gap-1.5 rounded-full border-0 bg-transparent px-2 py-1 text-sm whitespace-nowrap text-muted-foreground hover:bg-muted/60${
            activeBucket === "building" ? " bg-muted/80 text-foreground" : ""
          }`}
          onClick={() => toggleBucketFilter("building")}
        >
          <span className="inline-grid">
            <PixelIcon name="building" tone="building" />
          </span>
          <b className="font-semibold tabular-nums text-foreground">{n(building)}</b>{" "}
          <span>
            <T>Building</T>
          </span>
        </button>
      </div>

      <div className="flex-1" />

      {warnings.length > 0 && (
        <button
          type="button"
          id="btn-warnings"
          data-pop-trigger="warnings"
          data-av-tone="stalled"
          aria-haspopup="dialog"
          aria-expanded={activePopover === "warnings"}
          aria-label={
            warnings.length === 1
              ? gt`1 server warning`
              : gt`${{ count: warnings.length }} server warnings`
          }
          className="cursor-pointer rounded-md border border-transparent bg-transparent px-2.5 py-0.5 text-xs whitespace-nowrap hover:bg-muted/60"
          onClick={() => setActivePopover(activePopover === "warnings" ? null : "warnings")}
        >
          ⚠ {warnings.length}
        </button>
      )}

      <span
        id="conn"
        data-av-tone={offline ? "error" : undefined}
        aria-label={
          agentsState.updatedAt ? gt`Updated ${{ time: clock(agentsState.updatedAt) }}` : undefined
        }
        className={`inline-flex items-center gap-1.5 text-xs whitespace-nowrap ${
          offline ? "" : "text-muted-foreground"
        }`}
      >
        <i
          aria-hidden="true"
          data-av-conn-dot={offline ? "off" : snapshot ? "ok" : "pending"}
          className={`size-2 rounded-full ${offline || snapshot ? "" : "bg-muted-foreground/50"}`}
        />
        <span>{offline ? <T>Offline</T> : snapshot ? <T>Live</T> : <T>Connecting…</T>}</span>
      </span>

      {activePopover === "warnings" && warnings.length > 0 && (
        <WarningsPopover warnings={warnings} />
      )}
    </div>
  );
}

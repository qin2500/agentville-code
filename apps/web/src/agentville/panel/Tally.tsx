import { T } from "gt-react";
import { PixelIcon } from "./PixelIcon";
import type { StatusTallies } from "./teamLayout";

export function Tally({ tally }: { readonly tally: StatusTallies }) {
  return (
    <span
      data-av-tally
      className="inline-flex max-w-full shrink-0 flex-wrap items-center gap-x-2 gap-y-0.5 text-2xs font-normal tracking-normal normal-case text-muted-foreground"
    >
      {tally.error > 0 && (
        <span data-av-tt="error" className="inline-flex items-center gap-1">
          <PixelIcon name="error" tone="error" />
          <span data-av-num className="tabular-nums">
            {tally.error}
          </span>
          <span className="sr-only">
            {" "}
            <T>errors</T>
          </span>
        </span>
      )}
      {tally.stalled > 0 && (
        <span data-av-tt="stalled" className="inline-flex items-center gap-1">
          <PixelIcon name="stalled" tone="stalled" />
          <span data-av-num className="tabular-nums">
            {tally.stalled}
          </span>
          <span className="sr-only">
            {" "}
            <T>need you</T>
          </span>
        </span>
      )}
      {tally.waiting > 0 && (
        <span data-av-tt="waiting" className="inline-flex items-center gap-1">
          <PixelIcon name="waiting" tone="waiting" />
          <span data-av-num className="tabular-nums">
            {tally.waiting}
          </span>
          <span className="sr-only">
            {" "}
            <T>waiting</T>
          </span>
        </span>
      )}
      {tally.building > 0 && (
        <span data-av-tt="building" className="inline-flex items-center gap-1">
          <PixelIcon name="building" tone="building" />
          <span data-av-num className="tabular-nums">
            {tally.building}
          </span>
          <span className="sr-only">
            {" "}
            <T>building</T>
          </span>
        </span>
      )}
      {tally.resting > 0 && (
        <span data-av-tt="resting" className="inline-flex items-center gap-1">
          <PixelIcon name="resting" tone="resting" />
          <span data-av-num className="tabular-nums">
            {tally.resting}
          </span>
          <span className="sr-only">
            {" "}
            <T>resting</T>
          </span>
        </span>
      )}
    </span>
  );
}

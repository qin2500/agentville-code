import { useGT } from "gt-react";
import { useRef, useState } from "react";

import { Tooltip, TooltipPopup, TooltipTrigger } from "../../components/ui/tooltip";

/**
 * The left edge of a part of the village page whose right edge stays put. A drag counts from the
 * width and the pointer at its start, so the edge stays under the pointer.
 */
export function WidthGrip({
  label,
  width,
  min,
  max,
  initial,
  hidden = false,
  resize,
}: {
  label: string;
  /** The width as shown, from `min` to `max`. */
  width: number;
  min: number;
  max: number;
  /** What a double-click goes back to; without it, a double-click does nothing. */
  initial?: number;
  hidden?: boolean;
  /** Takes any width, so the caller holds it to its limits; `persist` at the end of a drag. */
  resize: (to: number, persist: boolean) => void;
}) {
  const gt = useGT();
  const drag = useRef<{ x: number; width: number; to: number | null } | null>(null);
  const [dragging, setDragging] = useState(false);
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <div
            role="separator"
            tabIndex={0}
            aria-orientation="vertical"
            aria-label={label}
            aria-valuemin={min}
            aria-valuemax={max}
            aria-valuenow={width}
            aria-valuetext={gt`${{ width }} pixels wide`}
            hidden={hidden}
            data-resizing={dragging ? "true" : undefined}
            className="absolute inset-y-0 -left-px z-10 w-2 cursor-col-resize touch-none hover:bg-ring/40 focus-visible:bg-ring"
            onPointerDown={(event) => {
              if (event.button !== 0) return;
              event.preventDefault();
              event.currentTarget.setPointerCapture(event.pointerId);
              drag.current = { x: event.clientX, width, to: null };
              setDragging(true);
            }}
            onPointerMove={(event) => {
              const from = drag.current;
              if (!from || (from.to === null && event.clientX === from.x)) return;
              from.to = from.width + from.x - event.clientX;
              resize(from.to, false);
            }}
            // Fires however the drag ends: released, cancelled or taken over.
            onLostPointerCapture={() => {
              const to = drag.current?.to ?? null;
              drag.current = null;
              setDragging(false);
              // A press that never moved keeps the wider width a small window is holding back.
              if (to !== null) resize(to, true);
            }}
            onDoubleClick={() => {
              if (initial !== undefined) resize(initial, true);
            }}
            onKeyDown={(event) => {
              const step = event.shiftKey ? 80 : 16;
              if (event.key === "ArrowLeft") resize(width + step, true);
              else if (event.key === "ArrowRight") resize(width - step, true);
              else if (event.key === "Home") resize(min, true);
              else if (event.key === "End") resize(max, true);
              else return;
              event.preventDefault();
              event.stopPropagation();
            }}
          />
        }
      />
      <TooltipPopup side="left">
        {initial === undefined ? gt`Drag to resize` : gt`Drag to resize · double-click to reset`}
      </TooltipPopup>
    </Tooltip>
  );
}

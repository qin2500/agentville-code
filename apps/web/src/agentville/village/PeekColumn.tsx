import { T, useGT } from "gt-react";
import { useEffect, useRef, useState, type ReactNode } from "react";

import { Tooltip, TooltipPopup, TooltipTrigger } from "../../components/ui/tooltip";
import { useMediaQuery } from "../../hooks/useMediaQuery";
import { observeResize } from "../../lib/observeResize";
import { MIN_LIST_W, MIN_VILLAGE_W } from "../shell/room";
import { WidthGrip } from "../shell/WidthGrip";

// Agentville's village peek: a resizable column beside the full panel, a bottom sheet when narrow.
const WIDTH_KEY = "va.peekW";
const DEFAULT_W = 380;
const MIN_CENTRE = 420;

function read(key: string): unknown {
  try {
    return JSON.parse(localStorage.getItem(key) ?? "null");
  } catch {
    return null;
  }
}
function write(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Blocked storage: the peek still works, it is just not remembered.
  }
}

function peekWidth(wanted: number, main: number) {
  const max = Math.max(MIN_VILLAGE_W, Math.min(Math.round(main * 0.6), main - MIN_CENTRE));
  return { width: Math.round(Math.max(MIN_VILLAGE_W, Math.min(max, wanted))), max };
}

export function PeekColumn({
  close,
  raised,
  children,
}: {
  close: () => void;
  /** The village fills the window from in here, so the narrow sheet must not hold it down. */
  raised: boolean;
  children: ReactNode;
}) {
  const gt = useGT();
  const column = useRef<HTMLElement>(null);
  const [wanted, setWanted] = useState(() => Number(read(WIDTH_KEY)) || DEFAULT_W);
  // The row the column sits in: the window without the app's own sidebar.
  const [{ left, main }, setRow] = useState(() => ({ left: 0, main: window.innerWidth }));
  const { width, max } = peekWidth(wanted, main);
  // The browser panel can narrow the row of a wide window too.
  const sheet = useMediaQuery("(max-width: 900px)") || main < MIN_LIST_W + MIN_VILLAGE_W;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- The limits follow the row the column sits in.
  useEffect(() => {
    const row = column.current?.parentElement?.closest<HTMLElement>("[data-village-row]");
    if (!row) return;
    return observeResize(row, () =>
      setRow({ left: row.getBoundingClientRect().left, main: row.clientWidth }),
    );
  }, []);

  function resize(to: number, persist: boolean) {
    const next = peekWidth(to, main).width;
    setWanted(next);
    if (persist) write(WIDTH_KEY, next);
  }

  return (
    <section
      ref={column}
      aria-label={gt`Village peek`}
      data-village-peek=""
      style={sheet ? { left } : { width }}
      // The narrow sheet stays under the browser panel and the gateway pop-up (z-40 and z-50).
      className={`flex flex-col bg-background ${
        sheet
          ? `fixed right-(--browser-w,0px) bottom-0 h-[min(60dvh,520px)] border-t ${raised ? "z-50" : "z-30"}`
          : "relative shrink-0 border-l"
      }`}
      onKeyDown={(event) => {
        // Esc with the keyboard inside the peek closes it, and nothing underneath reacts.
        // A dialog opened from the village closes itself first.
        if (event.key !== "Escape" || event.defaultPrevented) return;
        if ((event.target as Element).closest("dialog")) return;
        event.preventDefault();
        event.stopPropagation();
        close();
      }}
    >
      <header className="flex items-center gap-2 border-b py-1 pr-1 pl-3">
        <span className="flex-1 font-semibold text-muted-foreground text-xs">
          <T>Village</T>
        </span>
        <Tooltip>
          <TooltipTrigger
            render={
              <button
                type="button"
                aria-label={gt`Close village peek (Esc)`}
                className="px-2"
                onClick={close}
              />
            }
          >
            ×
          </TooltipTrigger>
          <TooltipPopup>{gt`Close (Esc)`}</TooltipPopup>
        </Tooltip>
      </header>
      {children}
      <WidthGrip
        label={gt`Resize village peek`}
        width={width}
        min={MIN_VILLAGE_W}
        max={max}
        hidden={sheet}
        resize={resize}
      />
    </section>
  );
}

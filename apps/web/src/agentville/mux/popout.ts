/**
 * Pop out (B13): one pane to the user's terminal app, or the whole split layout to one Ghostty
 * window with the same splits. The engine ends each embedded process first (a session is never
 * in two places), then opens the window; the cell size places Ghostty's dividers.
 */
import type { TerminalHandle } from "../terminal/handle";
import { engineActions, type ActionOutcome } from "./actions";
import * as Mux from "./model";
import { layoutPoppedOut, panePoppedOut } from "./store";

/** The layout goes as a whole only when it has splits and the terminal app can make them. */
export const popsWholeLayout = (layout: Mux.MuxTree, terminal: string | null | undefined) =>
  Mux.count(layout) > 1 && terminal === "ghostty";

export async function popOutPane(id: string): Promise<ActionOutcome<unknown>> {
  const outcome = await engineActions().popout(id);
  if (outcome._tag === "Done") panePoppedOut(id);
  return outcome;
}

export async function popOutLayout(
  layout: Mux.MuxNode,
  focus: string,
  focused: TerminalHandle | null,
  area: { readonly width: number; readonly height: number },
): Promise<ActionOutcome<unknown>> {
  const surface = focused?.terminal;
  const cell =
    surface && surface.cols > 0 && surface.rows > 0
      ? {
          w: surface.canvas.clientWidth / surface.cols,
          h: surface.canvas.clientHeight / surface.rows,
        }
      : undefined;
  const outcome = await engineActions().popoutLayout({
    layout,
    focus,
    ...(cell ? { cell } : {}),
    size: { w: Math.round(area.width), h: Math.round(area.height) },
  });
  if (outcome._tag === "Done") layoutPoppedOut();
  return outcome;
}

import type { DesktopBridge } from "@t3tools/contracts";
import { expect, it } from "vite-plus/test";
import { render, stubGlobal } from "../../test/render";
import { isMacPlatform } from "../lib/utils";
import { QuitHoldOverlay } from "./QuitHoldOverlay";

// What quits in each mode is proven in apps/desktop/src/window/QuitHold.test.ts.
it("finding D27: promises only what quits in the mode that is set", async () => {
  let press: Parameters<DesktopBridge["onQuitShortcut"]>[0] | undefined;
  using _bridge = stubGlobal("desktopBridge", {
    onQuitShortcut: (listener: typeof press) => {
      press = listener;
      return () => undefined;
    },
  });
  await using screen = await render(<QuitHoldOverlay />);
  const keys = isMacPlatform(navigator.platform) ? "⌘Q" : "Ctrl+Q";
  const hint = screen.getByRole("status");
  press!({ state: "down", mode: "hold" });
  await expect.element(hint).toHaveTextContent(`Hold ${keys} to quit`);
  press!({ state: "down", mode: "double-click" });
  await expect.element(hint).toHaveTextContent(`Press ${keys} again to quit`);
});

import { expect, it, vi } from "vite-plus/test";
import { render } from "../../../test/render";
import { AgentMenu } from "../menu/AgentMenu";
import { openAgentMenu } from "../menu/events";
import { replaySnapshot } from "../village/replay.fixture";
import { useLaunch } from "./actions";
import LaunchDialog from "./LaunchDialog";
import "../../index.css";

const payload = replaySnapshot();
const job = {
  ...payload.agents[0]!,
  id: "claude-code:example",
  harness: "claude-code",
  owner: "engine",
  t3: null,
  kind: "job",
  jobId: "deadbeef",
};

it("[parity:B5] closes the menu before the Stop dialog opens, so focus lands in it", async () => {
  using _engine = vi
    .spyOn(window, "fetch")
    .mockImplementation(async () => Response.json({ ...payload, agents: [job] }));
  await using _screen = await render(
    <>
      <LaunchDialog />
      <AgentMenu />
    </>,
  );
  for (let attempt = 0; attempt < 5; attempt++) {
    openAgentMenu(job.id, { x: 100, y: 100 });
    const stop = () => document.querySelector<HTMLButtonElement>('[data-cm="stop"]');
    await vi.waitFor(() => expect(stop()).toBeTruthy());
    // A modal menu makes everything outside it inert: a dialog mounted under it can't take focus.
    let menuOpenAtMount: boolean | null = null;
    const observer = new MutationObserver(() => {
      if (menuOpenAtMount === null && document.querySelector('[data-slot="dialog-popup"]'))
        menuOpenAtMount = document.querySelector("dialog[open]") !== null;
    });
    observer.observe(document.body, { childList: true, subtree: true });
    stop()!.click();
    await vi.waitFor(() => {
      const dialog = document.querySelector('[data-slot="dialog-popup"]');
      expect(dialog?.contains(document.activeElement)).toBe(true);
    });
    observer.disconnect();
    expect(menuOpenAtMount).toBe(false);
    useLaunch.setState({ request: null });
    await vi.waitFor(() => expect(document.querySelector('[data-slot="dialog-popup"]')).toBeNull());
  }
});

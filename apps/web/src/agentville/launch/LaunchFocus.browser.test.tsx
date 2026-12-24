import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";
import { render } from "../../../test/render";
import { LOOKED, strayClick } from "../clicks.fixture";
import { AgentMenu } from "../menu/AgentMenu";
import { openAgentMenu } from "../menu/events";
import { replaySnapshot } from "../village/replay.fixture";
import { villageStore } from "../village/store";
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

it("[parity:B5] keeps the open menu still under the pointer, and says it waits for a busy agent", async () => {
  let agent = { ...job, bucket: "building", live: true, permissionMode: "" };
  const restarted = Promise.withResolvers<Response>();
  const posts: string[] = [];
  using _engine = vi.spyOn(window, "fetch").mockImplementation(async (url, init) => {
    if (init?.method !== "POST") return Response.json({ ...payload, agents: [agent] });
    posts.push(String(url));
    return restarted.promise;
  });
  // The list polls the agents before a menu opens.
  using _list = { [Symbol.dispose]: villageStore.subscribe(() => {}) };
  await using _screen = await render(
    <>
      <LaunchDialog />
      <AgentMenu />
    </>,
  );
  const items = () =>
    [...document.querySelectorAll<HTMLButtonElement>("[data-cm]")].map((item) => item.dataset.cm);
  await vi.waitFor(() =>
    expect(villageStore.getState().snapshot?.agents[0]).toMatchObject({ permissionMode: "" }),
  );
  openAgentMenu(agent.id, { x: 100, y: 100 });
  await vi.waitFor(() => expect(items()).toContain("bypass"));
  const before = items();
  // The next poll says it already bypasses permissions, which has no use for that item.
  agent = { ...agent, permissionMode: "bypassPermissions" };
  document.dispatchEvent(new Event("visibilitychange"));
  await vi.waitFor(() =>
    expect(villageStore.getState().snapshot?.agents[0]?.permissionMode).toBe("bypassPermissions"),
  );
  expect(items()).toEqual(before);

  document.querySelector<HTMLButtonElement>('[data-cm="bypass"]')!.click();
  const confirm = page.getByRole("button", { name: "Switch", exact: true });
  await expect.element(confirm).toBeVisible();
  // The second click of a double click on the menu's item.
  strayClick(confirm.element());
  expect(posts).toEqual([]);
  await confirm.click(LOOKED);
  expect(posts).toEqual(["/api/agentville/agents/claude-code%3Aexample/bypass"]);
  await expect.element(page.getByRole("button", { name: "Switching…" })).toBeDisabled();
  await expect
    .element(page.getByRole("status"))
    .toHaveTextContent("In the middle of a turn, it gets up to 2 minutes to finish that first.");
  restarted.resolve(Response.json({ ok: true }));
  await vi.waitFor(() => expect(useLaunch.getState().request).toBeNull());
});

import type { Agent } from "@t3tools/agentville-client";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import { render } from "../../../test/render";
import { LOOKED } from "../clicks.fixture";
import { AgentvillePanel } from "../panel/AgentvillePanel";
import { resetPanelState } from "../panel/fixtures";
import { usePanelStore } from "../panel/panelStore";
import { replaySnapshot } from "../village/replay.fixture";
import { useLaunch } from "./actions";
import LaunchDialog from "./LaunchDialog";
import "../../index.css";
import { expectReadable } from "../panel/contrast.fixture";

const payload = replaySnapshot();

it("[parity:B1] [parity:B2] reviews the selected folder and exact command before starting", async () => {
  const cwd = "/work/sample";
  const command = "claude --bg -- 'two lines\n  with spaces'";
  const choices = {
    models: [""],
    efforts: [""],
    modes: ["", "bypassPermissions"],
    promptMax: 8000,
    nameMax: 80,
  };
  const calls: unknown[] = [];
  using _fetchSpy = vi.spyOn(window, "fetch").mockImplementation(async (url, init) => {
    const path = String(url);
    // The app also looks for its primary environment; only engine calls are under test.
    if (!path.startsWith("/api/agentville/")) return new Response(null, { status: 404 });
    // The result watches the list for the new job.
    if (path.endsWith("/agents")) return Response.json(payload);
    const body = init?.body ? JSON.parse(String(init.body)) : null;
    calls.push([path, body]);
    switch (path) {
      case "/api/agentville/act/options":
        return Response.json({
          ...choices,
          projects: [],
          defaultProvider: "claude",
          providers: { claude: { ...choices, label: "Claude", available: true } },
        });
      case "/api/agentville/pick-folder":
        return Response.json({ path: cwd });
      case "/api/agentville/act/preview":
        return Response.json({ command, cwd, provider: "claude", blocked: "", confirm: "once" });
      case "/api/agentville/act/run":
        return Response.json({ ok: true, name: "", jobId: "feedface" });
      default:
        throw new Error(path);
    }
  });
  await using screen = await render(<LaunchDialog />);
  await screen.getByRole("button", { name: "New agent" }).click();
  await page.getByRole("button", { name: "Browse…" }).click();
  await page.getByRole("textbox", { name: "Prompt" }).fill("two lines\n  with spaces");
  expect(document.querySelector('option[value="bypassPermissions"]')).toBeNull();
  await page.getByRole("button", { name: "Review…" }).click();
  await vi.waitFor(() => expect(document.querySelector("pre")?.textContent).toBe(command));
  expect(calls.at(-1)).toEqual([
    "/api/agentville/act/preview",
    expect.objectContaining({ cwd, kind: "start", prompt: "two lines\n  with spaces" }),
  ]);
  await expect.element(page.getByRole("button", { name: "Start agent" })).toHaveFocus();
  await userEvent.keyboard("{Enter}");
  await expect.element(page.getByRole("dialog", { name: "Started the agent" })).toBeVisible();
  await page.getByRole("button", { name: "Done" }).click(LOOKED);
  await vi.waitFor(() => expect(useLaunch.getState().request).toBeNull());
  expect(calls).toHaveLength(4);
  expect(calls.at(-1)).toEqual([
    "/api/agentville/act/run",
    { confirm: "once", provider: "claude" },
  ]);
});

it("[parity:B3] shows the command that stops a job at once, or only why it can't be stopped", async () => {
  const why = "This is an interactive session, not a background job.";
  let refuse = false;
  using _fetch = vi.spyOn(window, "fetch").mockImplementation(async (url) => {
    if (!String(url).endsWith("/act/preview")) return new Response(null, { status: 404 });
    return refuse
      ? Response.json({ error: why }, { status: 409 })
      : Response.json({
          command: "claude stop deadbeef",
          cwd: "/",
          provider: "claude",
          blocked: "",
          confirm: "x",
        });
  });
  await using _screen = await render(<LaunchDialog />);
  useLaunch.setState({ request: { kind: "stop", agent: lead } });
  await expect.element(page.getByText("claude stop deadbeef")).toBeVisible();
  await expect.element(page.getByRole("button", { name: "Stop job", exact: true })).toHaveFocus();
  await page.getByRole("button", { name: "Cancel" }).click();
  await vi.waitFor(() => expect(useLaunch.getState().request).toBeNull());

  refuse = true;
  useLaunch.setState({ request: { kind: "stop", agent: lead } });
  await expect.element(page.getByRole("alert")).toHaveTextContent(why);
  expect(page.getByRole("button", { name: "Stop job", exact: true }).elements()).toEqual([]);
  useLaunch.setState({ request: null });
});

it("[parity:B21] mounting the launch control makes no engine request", async () => {
  using request = vi.spyOn(window, "fetch").mockRejectedValue(new Error("Unexpected request"));
  await using screen = await render(<LaunchDialog />);
  expect(screen.container.querySelector("button")).toBeTruthy();
  expect(useLaunch.getState().request).toBeNull();
  expect(request).not.toHaveBeenCalled();
});

it("[parity:B2] [parity:D13] says it is choosing, reports a failed picker, and reviews on Ctrl+Enter", async () => {
  const picker = Promise.withResolvers<Response>();
  const calls: string[] = [];
  const choices = { models: [""], efforts: [""], modes: [""], promptMax: 8000, nameMax: 80 };
  using _fetch = vi.spyOn(window, "fetch").mockImplementation(async (url) => {
    const path = String(url);
    if (!path.startsWith("/api/agentville/")) return new Response(null, { status: 404 });
    calls.push(path);
    if (path.endsWith("/pick-folder")) return picker.promise;
    if (path.endsWith("/act/preview"))
      return Response.json({
        command: "claude --bg",
        cwd: "/work/typed",
        provider: "claude",
        blocked: "",
        confirm: "x",
      });
    return Response.json({
      ...choices,
      projects: [],
      defaultProvider: "claude",
      providers: { claude: { ...choices, label: "Claude", available: true } },
    });
  });
  await using screen = await render(<LaunchDialog />);
  await screen.getByRole("button", { name: "New agent" }).click();
  await page.getByRole("button", { name: "Browse…" }).click();
  await expect.element(page.getByRole("button", { name: "Choosing…" })).toBeDisabled();
  picker.resolve(Response.json({ error: "A folder picker is already open" }, { status: 409 }));
  await expect
    .element(page.getByRole("alert"))
    .toHaveTextContent("Couldn't pick a folder: A folder picker is already open");
  await expectReadable(page.getByRole("alert").element());
  await page.getByRole("textbox", { name: "Folder override (full path)" }).fill("/work/typed");
  await page.getByRole("textbox", { name: "Prompt" }).fill("go");
  await userEvent.keyboard("{Control>}{Enter}{/Control}");
  await vi.waitFor(() => expect(document.querySelector("pre")?.textContent).toBe("claude --bg"));
  expect(calls.filter((path) => path.endsWith("/act/run"))).toHaveLength(0);
  useLaunch.setState({ request: null });
});

const lead = {
  ...payload.agents[0]!,
  id: "claude-code:lead",
  name: "CI Lead",
  jobId: "deadbeef",
} as unknown as Agent;
const copy = { ...lead, id: "claude-code:copy", name: "CI Lead (fork)", jobId: "feedface" };

/** An engine whose list gains the copy once `act/run` has answered. */
function engineRunning(jobId: string) {
  const state = { agents: [lead], runs: 0 };
  const fetch = vi.spyOn(window, "fetch").mockImplementation(async (url) => {
    const path = String(url);
    if (path.endsWith("/act/preview"))
      return Response.json({
        command: "claude",
        cwd: "/",
        provider: "claude",
        blocked: "",
        confirm: "x",
      });
    if (path.endsWith("/act/run")) {
      state.runs++;
      return Response.json({ ok: true, name: lead.name, jobId });
    }
    return Response.json({ ...payload, agents: state.agents });
  });
  return { state, [Symbol.dispose]: () => fetch.mockRestore() };
}

it("[parity:B3] finding T121: a stop says that it stopped, and how to open the conversation again", async () => {
  using engine = engineRunning("deadbeef");
  await using _screen = await render(<LaunchDialog />);
  useLaunch.setState({ request: { kind: "stop", agent: lead } });
  await page.getByRole("button", { name: "Stop job", exact: true }).click(LOOKED);
  const done = page.getByRole("dialog", { name: "Stopped CI Lead" });
  await expect
    .element(done.getByRole("status"))
    .toHaveTextContent("Its conversation is kept: claude attach deadbeef opens it again.");
  await expect.element(done.getByRole("button", { name: "Done" })).toHaveFocus();
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() => expect(useLaunch.getState().request).toBeNull());
  expect(engine.state.runs).toBe(1);
});

it("[parity:B4] a fork names its job and shows it once it is in the list", async () => {
  using engine = engineRunning("feedface");
  await using _screen = await render(<LaunchDialog />);
  useLaunch.setState({ request: { kind: "fork", agent: lead } });
  await page.getByRole("button", { name: "Review…" }).click();
  await page.getByRole("button", { name: "Fork agent" }).click(LOOKED);
  const done = page.getByRole("dialog", { name: "Forked CI Lead" });
  await expect
    .element(done.getByRole("status"))
    .toHaveTextContent("New background job feedface. It appears in the list within a few seconds.");
  engine.state.agents = [lead, copy];
  await done.getByRole("button", { name: "Show it" }).click();
  await vi.waitFor(() => expect(useLaunch.getState().request).toBeNull());
  expect(decodeURIComponent(location.hash)).toBe("#agent=claude-code:copy");
  history.replaceState(null, "", location.pathname + location.search);
});

it("[parity:B4] Show it brings the new agent into view in the list, past a filter that hides it", async () => {
  await page.viewport(1100, 780);
  using engine = engineRunning("feedface");
  resetPanelState("docked");
  const panel = usePanelStore.getState;
  await using screen = await render(
    <>
      <div className="flex h-screen">
        <AgentvillePanel />
      </div>
      <LaunchDialog />
    </>,
  );
  const row = () => screen.container.querySelector(`[data-av-row][data-id="${copy.id}"]`);
  panel().toggleBucketFilter("waiting");
  panel().setQuery("somebody else");
  useLaunch.setState({ request: { kind: "fork", agent: lead } });
  await page.getByRole("button", { name: "Review…" }).click();
  await page.getByRole("button", { name: "Fork agent" }).click(LOOKED);
  engine.state.agents = [lead, copy];
  const done = page.getByRole("dialog", { name: "Forked CI Lead" });
  await expect.element(done.getByRole("button", { name: "Show it" })).toBeVisible();
  expect(row()).toBeNull();
  await done.getByRole("button", { name: "Show it" }).click();
  await vi.waitFor(() => expect(row()?.getAttribute("aria-current")).toBe("true"));
  expect(panel().filters.bucket).toBeNull();
  expect(panel().query).toBe("");
  history.replaceState(null, "", location.pathname + location.search);
});

it.each([320, 480, 1100])(
  "[parity:B4] Done stays where it is when the new agent comes into the list, in a window of %i px",
  async (width) => {
    await page.viewport(width, 780);
    using engine = engineRunning("feedface");
    await using _screen = await render(<LaunchDialog />);
    useLaunch.setState({ request: { kind: "fork", agent: lead } });
    await page.getByRole("button", { name: "Review…" }).click();
    await page.getByRole("button", { name: "Fork agent" }).click(LOOKED);
    const dialog = page.getByRole("dialog", { name: "Forked CI Lead" });
    const done = dialog.getByRole("button", { name: "Done" });
    const place = () => {
      const { x, y, right, bottom } = done.element().getBoundingClientRect();
      return { x, y, right, bottom };
    };
    await expect.element(done).toHaveFocus();
    // The dialog opens with a movement of its own.
    let before = { x: 0, y: 0, right: 0, bottom: 0 };
    await vi.waitFor(() => {
      const last = before;
      before = place();
      expect(before).toEqual(last);
    });
    const { x, y, right, bottom } = before;
    const under = () => document.elementFromPoint((x + right) / 2, (y + bottom) / 2);
    expect(under()?.closest("button")).toBe(done.element());

    engine.state.agents = [lead, copy];
    await expect.element(dialog.getByRole("button", { name: "Show it" })).toBeVisible();
    expect(place()).toEqual(before);
    expect(under()?.closest("button")).toBe(done.element());
    await done.click(LOOKED);
    await vi.waitFor(() => expect(useLaunch.getState().request).toBeNull());
  },
);

it("[parity:B3] a confirmation that ran out says so, and the command can be reviewed again", async () => {
  using _fetch = vi.spyOn(window, "fetch").mockImplementation(async (url) =>
    String(url).endsWith("/act/run")
      ? Response.json({ error: "Unknown or expired confirmation" }, { status: 409 })
      : Response.json({
          command: "claude stop deadbeef",
          cwd: "/",
          provider: "claude",
          blocked: "",
          confirm: "x",
        }),
  );
  await using _screen = await render(<LaunchDialog />);
  useLaunch.setState({ request: { kind: "stop", agent: lead } });
  await page.getByRole("button", { name: "Stop job", exact: true }).click(LOOKED);
  await expect
    .element(page.getByRole("alert"))
    .toHaveTextContent("That confirmation expired. Check the command again.");
  await expect.element(page.getByText("claude stop deadbeef")).toBeVisible();
  await expect.element(page.getByRole("button", { name: "Stop job", exact: true })).toHaveFocus();
  useLaunch.setState({ request: null });
});

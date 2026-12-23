import type { Agent } from "@t3tools/agentville-client";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";
import { render } from "../../../test/render";
import { ConfirmDialogHost } from "../../components/ConfirmDialogHost";
import { useMux } from "../mux/store";
import { AgentTree } from "../tree/AgentTree";
import { replaySnapshot } from "../village/replay.fixture";
import { villageStore } from "../village/store";
import { activateAgent } from "./activate";
import "../../index.css";

const base = replaySnapshot();
const { owner: _owner, t3: _t3, ...replay } = base.agents[0]!;
const agent = {
  ...replay,
  id: "session:activate",
  harness: "codex",
  kind: "session",
  neverStarted: false,
  live: false,
} as Agent;

/** The village store holding only `agent`, and a spy on the menu; both undone on disposal. */
function setup(available: boolean, agents: Agent[] = [agent]) {
  const state = {
    ...villageStore.getState(),
    snapshot: { ...base, agents, term: { available, running: [], plain: [] } },
    error: null,
  };
  const read = vi.spyOn(villageStore, "getState").mockReturnValue(state);
  const menu = vi.fn<(event: Event) => void>();
  useMux.setState({ open: false, focus: null });
  window.addEventListener("agentville:menu", menu);
  return {
    menu,
    [Symbol.dispose]() {
      window.removeEventListener("agentville:menu", menu);
      read.mockRestore();
      useMux.setState({ open: false, focus: null });
      history.replaceState(history.state, "", location.pathname + location.search);
    },
  };
}

it("opens the terminal of an agent that can have one", () => {
  using test = setup(true);
  activateAgent(agent, { x: 4, y: 5 });
  expect(useMux.getState()).toMatchObject({ open: true, focus: agent.id });
  expect(test.menu).not.toHaveBeenCalled();
});

it.each([
  ["the agent is terminal-blocked", true, { ...agent, kind: "subagent" as const }],
  ["there is no terminal", false, agent],
])("opens the menu at the pointer when %s", (_, available, target) => {
  using test = setup(available);
  activateAgent(target, { x: 4, y: 5 });
  expect(useMux.getState().open).toBe(false);
  const event = test.menu.mock.calls[0]![0] as CustomEvent;
  expect(event.detail).toEqual({
    id: target.id,
    at: { x: 4, y: 5 },
  });
});

it("is what a tree double-click does", async () => {
  using _setup = setup(true);
  await using screen = await render(<AgentTree store={villageStore} />);
  const row = await vi.waitFor(() => {
    const found = [...screen.container.querySelectorAll('[role="treeitem"]')].find((item) =>
      item.textContent?.includes(agent.name),
    );
    expect(found).toBeTruthy();
    return found!;
  });
  row.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
  expect(useMux.getState()).toMatchObject({ open: true, focus: agent.id });
});

const older = { ...agent, id: "session:older", name: "Old build", replacedBy: "session:current" };
const current = { ...agent, id: "session:current", name: "New build" };

it.each([
  ["Confirm", { open: true, focus: current.id }],
  ["Cancel", { open: false, focus: null }],
])("asks before opening an older copy, and %s is honoured", async (button, outcome) => {
  using _setup = setup(true, [older, current]);
  await using _screen = await render(<ConfirmDialogHost />);
  activateAgent(older, { x: 4, y: 5 });
  await expect.element(page.getByRole("alertdialog")).toBeVisible();
  await expect
    .element(page.getByText('A newer "New build" replaced it', { exact: false }))
    .toBeVisible();
  expect(useMux.getState().open).toBe(false);
  await page.getByRole("button", { name: button }).click();
  await expect.element(page.getByRole("alertdialog")).not.toBeInTheDocument();
  await vi.waitFor(() => expect(useMux.getState()).toMatchObject(outcome));
});

import type { createVillage } from "@matthxie/switchboard-city";
import { VillagePage } from "../shell/VillagePage";
import { agentActions } from "../registry";
import core from "../registry/agentActions/core";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import { render } from "../../../test/render";
import { strayClick } from "../clicks.fixture";
import { settled, type Canvas } from "../village/testing/mountVillage";
import { villageStore } from "../village/store";
import { runPaletteCommand } from "../../commandPaletteStore";
import { replaySnapshot } from "../village/replay.fixture";
import { AgentMenu } from "./AgentMenu";
import { readAgentHash, selectAgent } from "../address";
import { openAgentSheet } from "./events";
import { usePanelStore } from "../panel/panelStore";
import "../../index.css";

const payload = replaySnapshot();
const lead = payload.agents[0]!;
const fixture = {
  ...payload,
  agents: [
    {
      ...lead,
      // A session outside T3: only those offer a command to copy.
      owner: "engine",
      t3: null,
      resume: "claude attach example",
      prs: [
        {
          id: "101",
          href: "https://github.com/example/demo/pull/101",
          checks: { passed: 0, failed: 1, pending: 0 },
        },
      ],
    },
    { ...lead, id: "child", kind: "subagent", parentId: lead.id },
    { ...lead, id: "grandchild", parentId: "child" },
    { ...lead, id: "other", name: "Other" },
  ],
};
function item(id: string) {
  return document.querySelector<HTMLButtonElement>(`[data-cm="${id}"]`)!;
}
const ready = () => vi.waitFor(() => expect(item("edit")).toBeTruthy());

it("[parity:D5] opens by pointer, keyboard and more button, wraps focus and shares actions with the sheet", async () => {
  using request = vi.spyOn(window, "fetch").mockImplementation(async () => Response.json(fixture));
  await using screen = await render(
    <>
      <button data-agent-id={lead.id}>Row</button>
      <button data-agent-menu="child">…</button>
      <AgentMenu />
    </>,
  );
  const fixtureAction = core.find((action) => action.id === "copy-id")!;
  const extensions = {
    "./agentActions/act-fixture.ts": async () => ({
      default: [
        { ...fixtureAction, group: "account", id: "fixture-account" },
        { ...fixtureAction, group: "launch", id: "fixture-launch" },
      ],
    }),
  };
  Object.assign(agentActions, extensions);
  using _cleanup = {
    [Symbol.dispose]() {
      Reflect.deleteProperty(agentActions, "./agentActions/act-fixture.ts");
    },
  };
  const row = screen.container.querySelector("button")!;
  row.focus();
  row.dispatchEvent(
    new MouseEvent("contextmenu", {
      bubbles: true,
      clientX: innerWidth - 1,
      clientY: innerHeight - 1,
    }),
  );
  await ready();
  const dialog = document.querySelector("dialog")!;
  expect(dialog.textContent).toContain(lead.name);
  expect(dialog.querySelector("a")?.target).toBe("_blank");
  expect(dialog.getBoundingClientRect().right).toBeLessThanOrEqual(innerWidth);
  expect(item("copy-command").textContent).toBe("Copy attach command");
  expect(
    [...dialog.querySelectorAll<HTMLElement>("[data-group]")].map((el) => el.dataset.group),
  ).toEqual(["open", "launch", "manage", "account", "danger"]);
  item("hide").dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
  expect(document.activeElement).toBe(dialog.querySelector('[role="menuitem"]'));
  item("open").click();
  await vi.waitFor(() => expect(dialog.isConnected).toBe(false));
  await ready();
  await vi.waitFor(() => expect(item("open")).toBeNull());
  expect(item("edit")).toBeTruthy();
  expect(item("fixture-account")).toBeTruthy();
  document.querySelector("dialog")!.dispatchEvent(new Event("cancel"));
  await vi.waitFor(() => expect(document.querySelector("dialog")).toBeNull());
  row.dispatchEvent(new KeyboardEvent("keydown", { key: "F10", shiftKey: true, bubbles: true }));
  await ready();
  row.dispatchEvent(new Event("scroll"));
  await vi.waitFor(() => expect(document.querySelector("dialog")).toBeNull());
  screen.container.querySelector<HTMLButtonElement>("[data-agent-menu]")!.click();
  await ready();
  expect(item("important")).toBeNull();
  row.dispatchEvent(new Event("scroll"));
  await vi.waitFor(() => expect(document.querySelector("dialog")).toBeNull());
  row.dispatchEvent(new PointerEvent("pointerdown", { pointerType: "touch", bubbles: true }));
  await ready();
  expect(item("important")).toBeTruthy();
  expect(request).toHaveBeenCalled();
});

it("[parity:A6] excludes descendants, keeps a refused cycle editable and saves an explicit root", async () => {
  const writes: unknown[] = [];
  using request = vi.spyOn(window, "fetch").mockImplementation(async (url, init) => {
    if (init?.method !== "PATCH") return Response.json(fixture);
    expect(String(url)).toBe("/api/agentville/overrides/" + encodeURIComponent(lead.id));
    writes.push(JSON.parse(String(init.body)));
    return writes.length === 1
      ? Response.json({ error: "That parent would create a cycle" }, { status: 400 })
      : Response.json({});
  });
  await using screen = await render(<AgentMenu />);
  openAgentSheet(lead.id);
  await ready();
  item("edit").click();
  await vi.waitFor(() => expect(screen.container.querySelector("form")).toBeTruthy());
  const form = screen.container.querySelector("form")!;
  const parent = form.querySelector<HTMLSelectElement>('[name="parent"]')!;
  expect(Array.from(parent.options, (option) => option.value)).toEqual(["__auto", "", "other"]);
  await userEvent.selectOptions(parent, "other");
  await userEvent.fill(form.querySelector('[name="name"]')!, " New name ");
  form.requestSubmit();
  await vi.waitFor(() => expect(form.parentElement?.textContent).toContain("create a cycle"));
  await userEvent.selectOptions(parent, "");
  form.requestSubmit();
  await vi.waitFor(() => expect(form.isConnected).toBe(false));
  expect(writes).toEqual([
    { name: "New name", role: null, parentId: "other" },
    { name: "New name", role: null, parentId: "" },
  ]);
  expect(request).toHaveBeenCalled();
});

let answers = 0;
/** The Edit form of the lead, over an engine whose answers change, and which refuses every save. */
async function editForm(start: ReadonlyArray<object>) {
  let answer = { ...fixture, agents: start };
  const writes: unknown[] = [];
  const request = vi.spyOn(window, "fetch").mockImplementation(async (_, init) => {
    if (init?.method !== "PATCH") return Response.json(answer);
    writes.push(JSON.parse(String(init.body)));
    return Response.json({ error: "That parent would create a cycle" }, { status: 400 });
  });
  const poll = async (next: ReadonlyArray<object>) => {
    const serverTime = payload.serverTime + ++answers;
    answer = { ...answer, agents: next, serverTime };
    await vi.waitFor(() => {
      villageStore.refresh();
      expect(villageStore.getState().snapshot?.serverTime).toBe(serverTime);
    });
  };
  // Without a window open as well, as the list has it.
  const leave = villageStore.subscribe(() => {});
  const screen = await render(<AgentMenu />);
  await poll(start);
  const field = <T extends HTMLElement>(name: string) =>
    screen.container.querySelector<T>(`form [name="${name}"]`)!;
  const parent = () => field<HTMLSelectElement>("parent");
  return {
    writes,
    poll,
    parent,
    chosen: () => [parent().value, parent().selectedOptions[0]?.textContent],
    async open() {
      openAgentSheet(lead.id);
      await ready();
      item("edit").click();
      await vi.waitFor(() => expect(parent()).toBeTruthy());
    },
    async rename() {
      await userEvent.fill(field("name"), "New name");
      parent().form!.requestSubmit();
      await vi.waitFor(() => expect(parent().form!.parentElement!.textContent).toContain("cycle"));
    },
    async [Symbol.asyncDispose]() {
      await screen.unmount();
      leave();
      request.mockRestore();
    },
  };
}
const others = fixture.agents.filter((agent) => agent.id !== "other");
const other = fixture.agents.find((agent) => agent.id === "other")!;
/** What can become of a parent, so that it is not among those on offer. */
const became = [
  ["a report of the agent", [...others, { ...other, parentId: lead.id }]],
  ["hidden", [...others, { ...other, hidden: true }]],
  ["resting", [...others, { ...other, bucket: "resting" }]],
  ["gone", others],
] as const;

it.each(became)(
  "[parity:A6] a parent chosen in the form stays chosen when it is %s meanwhile; the engine decides",
  async (_, after) => {
    await using form = await editForm(fixture.agents);
    await form.open();
    await userEvent.selectOptions(form.parent(), "other");
    const chosen = ["other", `Other · ${other.project}`];
    expect(form.chosen()).toEqual(chosen);
    await form.poll(after);
    expect(form.chosen()).toEqual(chosen);
    await form.rename();
    expect(form.writes).toEqual([{ name: "New name", role: null, parentId: "other" }]);
    expect(form.chosen()).toEqual(chosen);
  },
);

it.each(became)(
  "[parity:A6] a parent set earlier that is %s by now stays when only the name is saved",
  async (what, after) => {
    const [first, ...rest] = after;
    await using form = await editForm([{ ...first, overrides: { parentId: "other" } }, ...rest]);
    await form.open();
    // Nothing but its id is left of one that is gone, as in Agentville.
    const saved = ["other", what === "gone" ? "other" : `Other · ${other.project}`];
    expect(form.chosen()).toEqual(saved);
    // Still there to go back to after another choice.
    await userEvent.selectOptions(form.parent(), "");
    await userEvent.selectOptions(form.parent(), "other");
    await form.rename();
    expect(form.writes).toEqual([{ name: "New name", role: null, parentId: "other" }]);
  },
);

it("a parent chosen before a palette command closed the form is chosen when it opens again", async () => {
  await using form = await editForm(fixture.agents);
  await form.open();
  await userEvent.selectOptions(form.parent(), "other");
  await runPaletteCommand(async () => {
    document.querySelector("dialog")!.dispatchEvent(new Event("cancel"));
    await vi.waitFor(() => expect(form.parent()).toBeNull());
  });
  await form.poll(became[0][1]);
  await form.open();
  expect(form.chosen()).toEqual(["other", `Other · ${other.project}`]);
});

it("[parity:D6] [parity:D7] persists important and colour overrides", async () => {
  const writes: unknown[] = [];
  using request = vi.spyOn(window, "fetch").mockImplementation(async (_, init) => {
    if (init?.method === "PATCH") writes.push(JSON.parse(String(init.body)));
    return Response.json(fixture);
  });
  await using screen = await render(<AgentMenu />);
  openAgentSheet(lead.id);
  await ready();
  // The second click of a double click on whatever opened the menu picks nothing in it.
  strayClick(item("important"));
  await expect.element(page.getByRole("menuitem", { name: "Mark important" })).toBeEnabled();
  expect(writes).toEqual([]);
  item("important").click();
  await vi.waitFor(() => expect(item("important")).toBeNull());
  openAgentSheet(lead.id);
  await ready();
  screen.container.querySelector<HTMLButtonElement>('[role="radio"][aria-label="Blue"]')!.click();
  await vi.waitFor(() => expect(writes).toEqual([{ important: true }, { color: "blue" }]));
  expect(request).toHaveBeenCalled();
});

it("[parity:D13] round-trips encoded agent deep links and ignores malformed escapes", () => {
  const url = location.href;
  try {
    selectAgent("session:a+b/%");
    expect(location.hash).toBe("#agent=session%3Aa%2Bb%2F%25");
    expect(readAgentHash()).toBe("session:a+b/%");
    history.replaceState(history.state, "", "#agent=%zz");
    expect(readAgentHash()).toBeNull();
  } finally {
    history.replaceState(history.state, "", url);
  }
});

it("[parity:D13] selects the initial deep link, follows hash changes and opens the canvas menu", async () => {
  const url = location.href;
  const original = window.fetch.bind(window);
  using request = vi
    .spyOn(window, "fetch")
    .mockImplementation((path, init) =>
      String(path) === "/api/agentville/agents"
        ? Promise.resolve(Response.json(payload))
        : original(path, init),
    );
  try {
    // The Team panel opens full, as in legacy; dock it so the village is on screen.
    await page.viewport(1440, 900);
    usePanelStore.getState().setPanelMode("docked");
    selectAgent(lead.id);
    await using screen = await render(<VillagePage />);
    const canvas = screen.container.querySelector("canvas") as HTMLCanvasElement &
      Pick<ReturnType<typeof createVillage>, "describe">;
    await vi.waitFor(() => expect(canvas.describe().selected).toBe(lead.id));
    selectAgent(null);
    window.dispatchEvent(new HashChangeEvent("hashchange"));
    await vi.waitFor(() => expect(canvas.describe().selected).toBeNull());
    await vi.waitFor(() => expect(canvas.describe().agents[0]?.rect).toBeTruthy(), {
      timeout: 3000,
    });
    // While its pictures load, a click can still go through the villager.
    await settled(canvas as Canvas);
    const rect = canvas.describe().agents[0]!.rect!;
    const bounds = canvas.getBoundingClientRect();
    canvas.dispatchEvent(
      new MouseEvent("contextmenu", {
        bubbles: true,
        clientX: bounds.left + rect.x + rect.w / 2,
        clientY: bounds.top + rect.y + rect.h / 2,
      }),
    );
    await ready();
    expect(document.querySelector("dialog[open]")?.textContent).toContain(lead.name);
    expect(request).toHaveBeenCalled();
  } finally {
    usePanelStore.getState().setPanelMode("full");
    history.replaceState(history.state, "", url);
  }
});

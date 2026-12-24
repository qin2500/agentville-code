/**
 * What a chat of this app is called in the whole app. The threads here are a spy; panel.e2e.ts goes
 * the whole way, from a real chat through the bridge and the engine back to the page.
 */
import { Atom } from "effect/reactivity";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import { AGENTVILLE_CODE_UNNAMED_CHAT } from "@t3tools/shared/agentvilleCodeIdentity";
import { installFakeEnvironment } from "../../test/fakeEnvironment";
import { openApp } from "../../test/openApp";
import { environmentThreadShells } from "../state/threads";
import { usePanelStore } from "./panel/panelStore";
// Loaded with the file, so the first test does not wait for the routes' code.
import "../components/ThreadRouteView";
import "./shell/VillagePage";
import { replaySnapshot } from "./village/replay.fixture";
import "../index.css";

const slow = { timeout: 6000 };
const FIRST_MESSAGE = "tidy the ledger tests";
const known = "t3:known";
const row = (id: string) =>
  document.querySelector<HTMLElement>(`[data-av-row][data-id="${CSS.escape(id)}"]`);

/** The app with one chat of its own, and an engine that lists it as the bridge names it. */
async function app() {
  const environment = installFakeEnvironment([]);
  const threads = vi
    .spyOn(environmentThreadShells, "threadShellAtom")
    .mockImplementation(({ environmentId }) =>
      Atom.make(environmentId === "local" ? ({ title: FIRST_MESSAGE } as never) : null),
    );
  const base = replaySnapshot();
  const chat = (id: string, more: object = {}) => ({
    ...base.agents[0]!,
    id,
    name: AGENTVILLE_CODE_UNNAMED_CHAT,
    title: AGENTVILLE_CODE_UNNAMED_CHAT,
    messageWhy: "",
    ...more,
  });
  const elsewhere = { environmentId: "another-computer", threadId: "replay-1" };
  const agents = [
    chat(known),
    chat("t3:elsewhere", { t3: elsewhere }),
    // Idle subagents and older settled chats are not in the page's list, but can have a name.
    chat("t3:settled", { t3: elsewhere, name: "Release notes", title: "Release notes" }),
    chat("t3:renamed", { name: "Ledger keeper", overrides: { name: "Ledger keeper" } }),
  ];
  const fleet = { mode: "send", blocked: "", last: null, pending: null, restore: null };
  const sent: string[] = [];
  const original = window.fetch.bind(window);
  const spy = vi.spyOn(window, "fetch").mockImplementation(async (url, init) => {
    const path = String(url).replace("/api/agentville/", "");
    if (path === String(url)) return original(url, init);
    sent.push(path + " " + String(init?.body ?? ""));
    if (path === "agents") return Response.json({ ...base, agents, fleet });
    if (path === "world-plan") return Response.json({ v: 1, keys: {} });
    if (path === "broadcast/preview") {
      const { ids, text } = JSON.parse(String(init?.body));
      const recipients = agents.filter(({ id }) => ids.includes(id));
      return Response.json({ confirm: "x", text, sent: text, recipients });
    }
    return Response.json({ ok: true });
  });
  localStorage.setItem("va.panel", '"docked"');
  localStorage.setItem("agentville.still", "true");
  usePanelStore.getState().hydrateFromStorage();
  await page.viewport(1440, 900);
  const screen = await openApp("/village");
  await vi.waitFor(() => expect(row(known)).toBeTruthy(), slow);
  return {
    agents,
    sent,
    async [Symbol.asyncDispose]() {
      usePanelStore.getState().setQuery("");
      usePanelStore.getState().selectAgent(null);
      await screen[Symbol.asyncDispose]();
      spy.mockRestore();
      threads.mockRestore();
      environment[Symbol.dispose]();
    },
  };
}

it("finding M119: the list calls a chat what the sidebar calls it, and finds it by that [parity:C14]", async () => {
  await using _app = await app();
  await vi.waitFor(() => expect(row(known)!.textContent).toContain(FIRST_MESSAGE), slow);
  expect(row("t3:elsewhere")!.textContent).toContain("New thread");
  expect(row("t3:settled")!.textContent).toContain("Release notes");
  expect(row("t3:renamed")!.textContent).toContain("Ledger keeper");

  usePanelStore.getState().setQuery("tidy");
  await vi.waitFor(() => expect(row("t3:elsewhere")).toBeNull());
  expect(row(known)).toBeTruthy();
});

it("finding M119: so does the village [parity:C14]", async () => {
  await using _app = await app();
  const tag = () => document.querySelector("[data-village-labels] .tag.sel")?.textContent;
  usePanelStore.getState().selectAgent(known);
  await vi.waitFor(() => expect(tag()).toContain(FIRST_MESSAGE), slow);
  usePanelStore.getState().selectAgent("t3:elsewhere");
  await vi.waitFor(() => expect(tag()).toContain("New thread"), slow);
});

it("finding M119: so do a notice and Message agents, and the engine never hears it [parity:C14]", async () => {
  await using fleet = await app();
  await vi.waitFor(() => expect(row(known)!.textContent).toContain(FIRST_MESSAGE), slow);
  Object.assign(fleet.agents[0]!, { bucket: "stalled", severity: "attention", prompt: "question" });
  await expect.element(page.getByText(`${FIRST_MESSAGE} needs a click`)).toBeInTheDocument();

  await page.getByRole("button", { name: "Message agents…" }).click();
  const dialog = page.getByRole("dialog", { name: "Message agents" });
  await dialog.getByRole("searchbox", { name: "Name contains" }).fill("tidy");
  await expect.element(dialog.getByRole("checkbox")).toHaveLength(1);
  await dialog.getByRole("textbox", { name: "Message" }).fill("Hello");
  await dialog.getByRole("button", { name: "Review" }).click();
  const review = page.getByRole("dialog", { name: "Send this to 1 agent?" });
  await expect.element(review.getByRole("listitem")).toHaveTextContent(`${FIRST_MESSAGE} ${known}`);
  expect(fleet.sent.join("\n")).toContain("broadcast/preview");
  expect(fleet.sent.join("\n")).not.toContain("ledger");
});

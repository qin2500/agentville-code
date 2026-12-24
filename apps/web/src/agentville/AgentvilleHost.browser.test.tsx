/** The whole app, with a stand-in for the engine: what reaches the person on every page. */
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

// The first import of the pages takes seconds, which would count towards the first tests.
import "~/components/ChatView";
import "~/components/settings/SettingsPanels";
import { ENVIRONMENT_ID, installFakeEnvironment } from "../../test/fakeEnvironment";
import { openApp } from "../../test/openApp";
import { stubGlobal } from "../../test/render";
import { openCommandPalette } from "../commandPaletteBus";
import { usePopup } from "./gateway/popup";
import { replaySnapshot } from "./village/replay.fixture";

const CHAT_PATH = `/${ENVIRONMENT_ID}/gateway-thread`;

/** The app's store outlives a test, so each message is a new one, as the engine's are. */
let messages = 0;

/** An app whose engine gets these messages, and what it told the person. */
function startEngine() {
  const environment = installFakeEnvironment([]);
  const app = globalThis.fetch;
  const outbox: object[] = [];
  const awaiting: object[] = [];
  const held: unknown[] = [];
  const told: string[] = [];
  let answers = 0;
  localStorage.setItem("agentville.home", "false");
  localStorage.removeItem("va.gwSeen");
  usePopup.setState({ collapsed: false, settings: false, decided: [] });
  globalThis.fetch = async (input, init) => {
    const path = String(input);
    if (path === "/api/agentville/agents") {
      const gateway = {
        configured: true,
        name: "Example gateway",
        unread: 0,
        pending: 0,
        recent: [],
        agents: [],
        awaiting: [...awaiting],
        outbox: [...outbox],
      };
      // As the engine: right after it starts, its first answer has no gateway yet.
      const ready = answers++ > 0;
      return Response.json({ ...replaySnapshot(), agents: [], gateway: ready ? gateway : null });
    }
    if (path === "/api/agentville/gateway/outbox/pause") return Response.json({ ok: true });
    if (path === "/api/agentville/gateway/outbox/hold") {
      held.push(JSON.parse(String(init?.body)));
      return Response.json({ held: true });
    }
    return app(input, init);
  };
  const notification = stubGlobal(
    "Notification",
    class {
      static permission = "granted";
      constructor(title: string) {
        told.push(title);
      }
      addEventListener() {}
      close() {}
    },
  );
  // Until the page has asked once, a message is not a new one. It asks every two seconds.
  const asked = () => vi.waitFor(() => expect(answers).toBeGreaterThan(0), { timeout: 5_000 });
  return {
    held,
    told,
    async receive() {
      await asked();
      const key = `message-${++messages}`;
      awaiting.push({
        key,
        from: "robin",
        subject: key,
        body: `Body of ${key}`,
        agentId: null,
        decision: "keep",
        deadline: Date.UTC(2100, 0, 1),
      });
    },
    async send() {
      await asked();
      const id = `message-${++messages}`;
      outbox.push({
        id,
        agentName: "Lead",
        kind: "ask",
        to: "robin",
        subject: id,
        body: `Body of ${id}`,
        held: false,
        autoAt: Date.UTC(2100, 0, 1),
      });
      return id;
    },
    [Symbol.dispose]() {
      notification[Symbol.dispose]();
      localStorage.removeItem("agentville.home");
      environment[Symbol.dispose]();
    },
  };
}

const card = page.getByRole("dialog", { name: "Lead wants to send to robin" });
const secondsLeft = () => Number(/in (\d+) s/.exec(card.element().textContent)?.[1]);

it.each([
  ["a chat page", CHAT_PATH],
  ["Settings", "/settings/general"],
  ["Agentville's settings", "/settings/agentville"],
  ["Usage", "/usage"],
  ["the welcome page", "/welcome"],
  ["the page to connect a device", "/connect"],
  ["a page that doesn't exist", "/no/such/page/here"],
])(
  "[parity:H4] finding D24: a message that arrives on %s shows once and can be held",
  async (_name, path) => {
    await page.viewport(1100, 780);
    using engine = startEngine();
    await using _app = await openApp(path);
    const id = await engine.send();
    await expect.element(card).toBeVisible();
    await userEvent.click(card.getByRole("button", { name: "Hold" }));
    await expect.element(card).toMatchTextContent(/Held: waits for you/);
    expect(engine.held).toEqual([{ id }]);
    expect(engine.told).toEqual(["Lead wants to send"]);
  },
);

it("[parity:H4] finding D24: going to another page keeps the one card, its time and its one notification", async () => {
  await page.viewport(1100, 780);
  using engine = startEngine();
  await using app = await openApp(CHAT_PATH);
  await engine.send();
  await expect.element(card).toBeVisible();
  const element = card.element();
  const started = secondsLeft();
  for (const to of ["/settings/general", "/welcome", "/usage", CHAT_PATH]) {
    await app.router.navigate({ href: to });
    await expect.element(card).toBeVisible();
    expect(card.element()).toBe(element);
  }
  expect(secondsLeft()).toBeLessThanOrEqual(started);
  expect(engine.told).toHaveLength(1);
});

it("[parity:H6] finding D24: an incoming message that needs a decision shows on another page", async () => {
  await page.viewport(1100, 780);
  using engine = startEngine();
  await using _app = await openApp("/settings/general");
  await engine.receive();
  const incoming = page.getByRole("dialog", { name: "Message from robin" });
  await expect.element(incoming).toBeVisible();
  await userEvent.fill(incoming.getByRole("textbox"), "Ask Atlas");
  await expect.element(incoming.getByRole("textbox")).toHaveValue("Ask Atlas");
  expect(engine.told).toHaveLength(1);
});

it("[parity:H4] finding D24: a message that arrives over the command palette can be held, and the palette stays", async () => {
  await page.viewport(1100, 780);
  using engine = startEngine();
  await using _app = await openApp(CHAT_PATH);
  openCommandPalette();
  const search = page.getByRole("dialog").getByRole("combobox");
  await expect.element(search).toBeVisible();
  const id = await engine.send();
  await expect.element(card).toBeVisible();
  await userEvent.click(card.getByRole("button", { name: "Hold" }));
  await expect.element(card).toMatchTextContent(/Held: waits for you/);
  expect(engine.held).toEqual([{ id }]);
  await expect.element(search).toBeVisible();
});

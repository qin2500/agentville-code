import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import { render } from "../../../test/render";
import { LOOKED, strayClick } from "../clicks.fixture";
import { replaySnapshot } from "../village/replay.fixture";
import Fleet from "./Fleet";
// The dialog is only clickable above its backdrop when the app styles are loaded.
import "../../index.css";

const button = (name: string | RegExp) =>
  page.getByRole("button", { name, exact: typeof name === "string" });
const frame = (text: string) =>
  `<cross-session-message from-name="Agentville">\n${text}\n</cross-session-message>`;

// No passthrough. Even unexpected requests can only reach this in-memory fixture.
function fixture(restoreRun?: () => Response) {
  const base = replaySnapshot();
  const agents = ["Orchid", "Willow", "Cedar", "Self", "Closed"].map((name, i) => ({
    ...base.agents[0]!,
    name,
    id: name,
    owner: "engine",
    t3: undefined,
    harness: "claude-code",
    role: i === 0 ? "boss" : i === 1 ? "lead" : "solo",
    bucket: i === 1 ? "stalled" : "building",
    self: i === 3,
    messageWhy: i === 4 ? "Not running" : "",
  }));
  const fleet = {
    mode: "send",
    blocked: "",
    last: null,
    pending: null,
    restore: { lost: 1, sessions: 0, boot: 10, at: 1, dismissed: false },
  };
  const writes: { path: string; body: unknown }[] = [];
  const engine = { restored: false };
  const request = vi.spyOn(window, "fetch").mockImplementation(async (url, init) => {
    const path = String(url).replace("/api/agentville/", "");
    const body = JSON.parse(String(init?.body ?? "{}"));
    if (path === "agents") return Response.json({ ...base, agents, fleet });
    if (path === "restore")
      return Response.json({
        crashBoot: 10,
        boot: Date.now(),
        jobs: engine.restored ? [] : [{ id: "lost", name: "Lost job", crown: true }],
        sessions: [],
        codex: [],
        excluded: {},
      });
    writes.push({ path, body });
    const common = { text: body.text, sent: frame(body.text), confirm: "fixture" };
    switch (path) {
      case "message/preview":
        return Response.json({ ...common, id: body.id, name: body.id });
      case "message/send":
        return Response.json({ id: "Orchid", status: "delivered" });
      case "broadcast/preview":
        return Response.json({
          ...common,
          recipients: body.ids.map((id: string) => ({ id, name: id })),
        });
      case "broadcast/send":
        return new Response(
          [
            ...body.ids.map((id: string) => ({
              id,
              status: id === "Cedar" ? "sent-unconfirmed" : "delivered",
            })),
            { done: true },
          ]
            .map((e) => JSON.stringify(e) + "\n")
            .join(""),
        );
      case "fleet/send":
        return Response.json({ results: [{ id: "Orchid", status: "delivered" }] });
      case "fleet/preview":
        return Response.json({
          confirm: "prep",
          template: "Pause",
          targets: [
            { id: "Orchid", name: "Orchid", text: "Pause", problem: "" },
            { id: "Closed", name: "Closed", problem: "Not running", reach: {} },
          ],
          excluded: { hidden: 0, resting: 0 },
          relayed: [],
          commands: [],
        });
      case "restore/run":
        return restoreRun!();
      case "restore/preview":
        return Response.json({
          confirm: "restart",
          jobs: [
            {
              id: "lost",
              name: "Lost job",
              command: "example restart",
              fallback: { unavailable: "Unavailable" },
            },
          ],
          message: { to: ["lost"], text: "Example recovery message" },
        });
      default:
        throw new Error("Unexpected request " + path);
    }
  });
  return { agents, writes, engine, [Symbol.dispose]: () => request.mockRestore() };
}
async function menu(name: string) {
  await button(/^Fleet/).click();
  await button(name).click();
}
it("[parity:B17] filters, reviews exact recipients and frame, and renders individual receipts", async () => {
  using engine = fixture();
  await using _screen = await render(<Fleet />);
  await menu("Message agents");
  await expect.element(page.getByText("3 agents will get it")).toBeVisible();
  await page.getByText(/Unavailable/).click();
  await expect.element(page.getByText(/This is the session/)).toBeVisible();
  await expect.element(page.getByText(/Not running/)).toBeVisible();
  await button(/^Lead/).click();
  await button(/^Boss/).click();
  await expect.element(page.getByText("2 agents will get it")).toBeVisible();
  await button(/^Needs you/).click();
  await expect.element(page.getByRole("checkbox", { name: /Willow/ })).toBeVisible();
  await expect.element(page.getByRole("checkbox")).toHaveLength(1);
  await button("Everyone").click();
  await page.getByRole("searchbox").fill("RCH");
  await expect.element(page.getByRole("checkbox", { name: /Orchid/ })).toBeVisible();
  await button("Everyone").click();
  await button("Review").click();
  await expect.element(page.getByText("Write the message first.")).toBeVisible();
  await page.getByRole("textbox").fill("Example");
  await button("Review").click();
  await expect.element(page.getByRole("heading", { name: "Send this to 3 agents?" })).toBeVisible();
  expect(document.querySelector("[data-fleet] pre")?.textContent).toBe(frame("Example"));
  expect(engine.writes.map((w) => w.path)).toEqual(["broadcast/preview"]);
  await button("Send to 3 agents").click(LOOKED);
  await expect.element(page.getByText("Delivered to 2 of 3")).toBeVisible();
  await expect.element(page.getByText("1 sent without a receipt.")).toBeVisible();
  await expect.element(page.getByText(/no receipt in 10 s/)).toBeVisible();
  expect(engine.writes.at(-1)).toEqual({
    path: "broadcast/send",
    body: { confirm: "fixture", ids: ["Cedar", "Orchid", "Willow"], text: "Example" },
  });
});
it("an answer that isn't JSON is told without the parser's own words", async () => {
  using _engine = fixture();
  const request = vi.mocked(window.fetch);
  const others = request.getMockImplementation()!;
  request.mockImplementation(async (url, init) =>
    String(url).endsWith("broadcast/preview") ? new Response("<html>") : others(url, init),
  );
  await using _screen = await render(<Fleet />);
  await menu("Message agents");
  await page.getByRole("textbox").fill("Example");
  await button("Review").click();
  const alert = page.getByRole("alert");
  await expect.element(alert).toBeVisible();
  expect(alert.element().textContent).toBe("The engine's answer couldn't be read.");
});
it("[parity:B17] unticked and departed agents require review of the reduced set", async () => {
  using engine = fixture();
  await using _screen = await render(<Fleet />);
  await menu("Message agents");
  await page.getByRole("checkbox", { name: /Cedar/ }).click();
  await page.getByRole("textbox").fill("Example");
  await button("Review").click();
  await expect.element(page.getByText("Send this to 2 agents?")).toBeVisible();
  engine.agents.splice(1, 1);
  await expect.element(button("Review again"), { timeout: 10000 }).toBeVisible();
  await expect.element(button(/^Send to/)).not.toBeInTheDocument();
  await button("Review again").click();
  await button("Send to 1 agent").click(LOOKED);
  expect(engine.writes.at(-1)?.body).toEqual({
    ids: ["Orchid"],
    text: "Example",
    confirm: "fixture",
  });
});
it("[parity:B17] Escape in the review goes back to the text, then closes; a held one only goes back", async () => {
  using _engine = fixture();
  await using _screen = await render(<Fleet />);
  await menu("Message agents");
  const text = page.getByRole("textbox");
  const review = page.getByText("Send this to 3 agents?");
  for (const back of ["{Escape}", "{Escape>3/}"]) {
    await text.fill("Example");
    await button("Review").click();
    await expect.element(review).toBeVisible();
    await userEvent.keyboard(back);
    await expect.element(text).toHaveValue("Example");
    await expect.element(text).toHaveFocus();
  }
  await button("Review").click();
  await button("Back").click();
  await expect.element(text).toHaveFocus();
  await userEvent.keyboard("{Escape}");
  await expect.element(text).not.toBeInTheDocument();
});
it("[parity:B16] sends only the reviewed single-session token", async () => {
  using engine = fixture();
  await using _screen = await render(<Fleet />);
  await menu("Message one agent");
  await page.getByRole("radio", { name: /Orchid/ }).click();
  await page.getByRole("textbox").fill("Example");
  await button("Review").click();
  expect(engine.writes).toHaveLength(1);
  await button("Send to 1 agent").click(LOOKED);
  await expect.element(page.getByText("Delivered to 1 of 1")).toBeVisible();
  expect(engine.writes.at(-1)).toEqual({ path: "message/send", body: { confirm: "fixture" } });
});
it("[parity:B18] excludes unreachable targets and retires the preview on edit", async () => {
  using engine = fixture();
  await using _screen = await render(<Fleet />);
  await menu("Resume");
  await expect.element(page.getByRole("checkbox", { name: /Closed/ })).toBeDisabled();
  await page.getByRole("textbox").fill("");
  await expect.element(button(/^Send/)).toBeDisabled();
  expect(engine.writes.every((w) => w.path === "fleet/preview")).toBe(true);
  await button("Reset to default").click();
});
it("[parity:B18] Send takes no second click of a double click that began elsewhere", async () => {
  using engine = fixture();
  await using _screen = await render(<Fleet />);
  await menu("Resume");
  await expect.element(button("Send (1)")).toBeEnabled();
  strayClick(button("Send (1)").element());
  await expect.element(button("Send (1)")).toBeEnabled();
  expect(engine.writes.every((w) => w.path === "fleet/preview")).toBe(true);
  await button("Send (1)").click(LOOKED);
  await expect.element(page.getByText(/^Delivered · 1/)).toBeVisible();
});
it("[parity:B19] reviews restart commands and crown message before running", async () => {
  using engine = fixture();
  await using _screen = await render(<Fleet />);
  await expect.element(page.getByText(/Your Mac restarted: 1 agent was running\./)).toBeVisible();
  await menu("Restore after crash (1)");
  await expect
    .element(page.getByText(/Your Mac restarted moments ago. These were running before it/))
    .toBeVisible();
  await button(/^Review/).click();
  await expect.element(page.getByText("example restart")).toBeVisible();
  await expect.element(page.getByText("Example recovery message")).toBeVisible();
  expect(engine.writes).toEqual([{ path: "restore/preview", body: { ids: ["lost"] } }]);
});
it("[parity:B19] a restore that times out stays pending until the jobs are back", async () => {
  using engine = fixture(() => Response.json({ health: "down" }, { status: 503 }));
  await using _screen = await render(<Fleet />);
  await menu("Restore after crash (1)");
  await button(/^Review/).click();
  await button("Restart (1)").click(LOOKED);
  await expect.element(page.getByText(/Still restoring/)).toBeVisible();
  await expect.element(page.getByRole("alert")).not.toBeInTheDocument();
  await button("Close").click();
  await menu("Restore after crash (1)");
  await expect.element(page.getByText(/Still restoring/)).toBeVisible();
  await expect.element(button(/^(Review|Restart)/)).not.toBeInTheDocument();
  engine.engine.restored = true;
  await expect
    .element(page.getByText("Every chosen job is running again."), { timeout: 10000 })
    .toBeVisible();
  expect(engine.writes.filter((w) => w.path === "restore/run")).toHaveLength(1);
});

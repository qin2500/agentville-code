import { expect, it, vi } from "vite-plus/test";
import { render } from "../../../test/render";
import { LOOKED } from "../clicks.fixture";
import { replaySnapshot } from "../village/replay.fixture";
import { GatewaySettings } from "./Settings";
import { Card } from "./Card";
import type { Outgoing } from "./mail";
import { expectReadable } from "../panel/contrast.fixture";
import "../../index.css";

const item: Outgoing = {
  id: "out-1",
  agentName: "Example",
  body: "Hello",
  kind: "ask",
  to: "Test",
  held: false,
  autoAt: 4_102_444_800_000,
};
it("[parity:H3] holds once, ignores a stale poll, then approves explicitly", async () => {
  using request = vi
    .spyOn(window, "fetch")
    .mockResolvedValueOnce(Response.json({ held: true }))
    .mockResolvedValueOnce(Response.json({ status: "sent" }));
  const onDone = vi.fn();
  const card = <Card item={item} agents={[]} active onDone={onDone} />;
  await using screen = await render(card);
  const reject = screen.getByRole("button", { name: "Reject" });
  const place = reject.element().getBoundingClientRect().x;
  await screen.getByRole("button", { name: "Hold" }).click();
  await screen.rerender(<Card item={{ ...item }} agents={[]} active onDone={onDone} />);
  await expect.element(screen.getByText("Held: waits for you")).toBeVisible();
  const label = screen.getByRole("button", { name: "Held", exact: true });
  await expect.element(label).toBeDisabled();
  await expectReadable(label.getByText("Held").element());
  await expect.element(screen.getByRole("button", { name: "Hold" })).not.toBeInTheDocument();
  expect(reject.element().getBoundingClientRect().x).toBe(place);
  expect(request).toHaveBeenCalledExactlyOnceWith(
    "/api/agentville/gateway/outbox/hold",
    expect.objectContaining({ method: "POST", body: JSON.stringify({ id: item.id }) }),
  );
  expect(onDone).not.toHaveBeenCalled();
  await screen.getByRole("button", { name: "Approve and send" }).click(LOOKED);
  expect(request).toHaveBeenLastCalledWith(
    "/api/agentville/gateway/outbox/decide",
    expect.objectContaining({ body: JSON.stringify({ id: item.id, decision: "approve" }) }),
  );
  await vi.waitFor(() => expect(onDone).toHaveBeenCalledOnce());
});
it("[parity:H3] says Held only of a message that had a countdown", async () => {
  const show = (change: Partial<Outgoing>) => (
    <Card item={{ ...item, ...change }} agents={[]} active onDone={vi.fn()} />
  );
  await using screen = await render(show({ autoAt: null, held: true }));
  const held = screen.getByRole("button", { name: "Held", exact: true });
  await expect.element(screen.getByText("Held: waits for you")).toBeVisible();
  await expect.element(held).not.toBeInTheDocument();
  // Sending by itself was turned on, held elsewhere, and turned off.
  await screen.rerender(show({}));
  await expect.element(screen.getByRole("button", { name: "Hold" })).toBeEnabled();
  await screen.rerender(show({ autoAt: null, held: true }));
  await expect.element(held).toBeVisible();
  await screen.rerender(show({ autoAt: null }));
  await expect.element(held).not.toBeInTheDocument();
});
it.each(["Hold", "Held"] as const)(
  "[parity:H3] Reject keeps its place where %s is the wider word",
  async (wider) => {
    using _request = vi.spyOn(window, "fetch").mockResolvedValue(Response.json({ held: true }));
    await using screen = await render(<Card item={item} agents={[]} active onDone={vi.fn()} />);
    const style = document.createElement("style");
    const word = { Hold: "span:first-child", Held: "span + span" }[wider];
    style.textContent = `[data-hold] ${word} { padding-right: 20px }`;
    screen.container.append(style);
    const reject = screen.getByRole("button", { name: "Reject" });
    const place = reject.element().getBoundingClientRect().x;
    await screen.getByRole("button", { name: "Hold" }).click();
    await expect.element(screen.getByRole("button", { name: "Held", exact: true })).toBeVisible();
    expect(reject.element().getBoundingClientRect().x).toBe(place);
  },
);
it("[parity:H4] expiry displays sending without sending a browser decision", async () => {
  using request = vi.spyOn(window, "fetch").mockRejectedValue(new Error("Unexpected request"));
  await using screen = await render(
    <Card item={{ ...item, autoAt: 1 }} agents={[]} active onDone={vi.fn()} />,
  );
  await expect.element(screen.getByText("Sending…")).toBeVisible();
  expect(request).not.toHaveBeenCalled();
});
it("[parity:H3] failed hold leaves reject available and preserves the request", async () => {
  using request = vi
    .spyOn(window, "fetch")
    .mockResolvedValueOnce(Response.json({ error: "Already decided" }, { status: 409 }))
    .mockResolvedValueOnce(Response.json({ status: "rejected" }));
  const done = vi.fn();
  await using screen = await render(<Card item={item} agents={[]} active onDone={done} />);
  await screen.getByRole("button", { name: "Hold" }).click();
  await expect.element(screen.getByRole("alert")).toHaveTextContent("Already decided");
  await expectReadable(screen.getByRole("alert").element());
  await expectReadable(screen.getByRole("button", { name: "Reject" }).element());
  expect(done).not.toHaveBeenCalled();
  await screen.getByRole("button", { name: "Reject" }).click(LOOKED);
  expect(request).toHaveBeenLastCalledWith(
    "/api/agentville/gateway/outbox/decide",
    expect.objectContaining({ body: JSON.stringify({ id: item.id, decision: "reject" }) }),
  );
});
it.each([
  ["isn't JSON", () => new Response("<html>")],
  ["isn't what was asked for", () => Response.json({ status: "odd" })],
])("an answer that %s is told on the card without the parser's own words", async (_, answer) => {
  using _request = vi.spyOn(window, "fetch").mockImplementation(async () => answer());
  const done = vi.fn();
  await using screen = await render(<Card item={item} agents={[]} active onDone={done} />);
  await screen.getByRole("button", { name: "Reject" }).click(LOOKED);
  const alert = screen.getByRole("alert");
  await expect.element(alert).toBeVisible();
  expect(alert.element().textContent).toBe("The engine's answer couldn't be read.");
  expect(done).not.toHaveBeenCalled();
});
it("[parity:H6] sends an override with the selected agent and owner note", async () => {
  using request = vi
    .spyOn(window, "fetch")
    .mockResolvedValueOnce(Response.json({ status: "sent" }));
  const agent = { id: "agent-a", name: "Sample", talk: 3, important: false, live: true };
  const incoming = {
    key: "message-1",
    from: "Example",
    body: "Question",
    decision: "keep" as const,
  };
  await using screen = await render(
    <Card item={incoming} agents={[agent]} active onDone={vi.fn()} />,
  );
  const send = screen.getByRole("button", { name: "Send to agent" });
  await expect.element(send).toBeDisabled();
  await screen.getByRole("combobox").selectOptions(agent.id);
  await screen.getByRole("textbox").fill("Please review");
  await send.click(LOOKED);
  expect(request).toHaveBeenCalledExactlyOnceWith(
    "/api/agentville/gateway/route/decide",
    expect.objectContaining({
      method: "POST",
      body: JSON.stringify({
        key: incoming.key,
        decision: "send",
        agentId: agent.id,
        comment: "Please review",
      }),
    }),
  );
});

it("[parity:H1] shows the gateway's state and routing, and says what a route still needs", async () => {
  const gateway = {
    name: "Example gateway",
    agents: [{ id: "a", name: "Sample", live: true, important: false, talk: 1 }],
    configured: true,
    unread: 2,
    pending: 0,
    recent: [],
    awaiting: [],
    outbox: [],
  };
  using request = vi.spyOn(window, "fetch").mockImplementation(async (url) => {
    const path = String(url).replace("/api/agentville/", "");
    if (path === "agents") return Response.json({ ...replaySnapshot(), gateway });
    if (path === "gateway/status")
      return Response.json({ live: false, unread: 2, autoMinutes: 5, autoSendSeconds: 15 });
    if (path === "gateway/routes") return Response.json({ routes: [] });
    if (path === "gateway/outbox") return Response.json({ items: [] });
    throw new Error("Unexpected request " + path);
  });
  await using screen = await render(<GatewaySettings />);
  await expect
    .element(screen.getByText("Example gateway · not running · 2 unread · receives only"))
    .toBeVisible();
  await expect.element(screen.getByRole("button", { name: "Open terminal" })).toBeVisible();
  await expect
    .element(screen.getByText("No routes yet: messages still pop up, and you choose the agent."))
    .toBeVisible();
  await screen.getByRole("button", { name: "Add" }).click();
  await expect
    .element(screen.getByRole("alert"))
    .toHaveTextContent("Choose an agent and say what it handles.");
  expect(request.mock.calls.every(([, init]) => init?.method !== "POST")).toBe(true);
});

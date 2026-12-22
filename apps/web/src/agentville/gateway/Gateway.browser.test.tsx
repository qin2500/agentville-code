import { expect, it, vi } from "vite-plus/test";
import { render } from "../../../test/render";
import { Card } from "./Card";
import type { Outgoing } from "./mail";

const item: Outgoing = {
  id: "out-1",
  agentName: "Example",
  body: "Hello",
  kind: "ask",
  to: "Test",
  held: false,
  autoAt: Date.now() + 15000,
};
it("[parity:H3] holds once, ignores a stale poll, then approves explicitly", async () => {
  using request = vi
    .spyOn(window, "fetch")
    .mockResolvedValueOnce(Response.json({ held: true }))
    .mockResolvedValueOnce(Response.json({ status: "sent" }));
  const onDone = vi.fn();
  const card = <Card item={item} agents={[]} active onDone={onDone} />;
  await using screen = await render(card);
  await screen.getByRole("button", { name: "Hold" }).click();
  await screen.rerender(<Card item={{ ...item }} agents={[]} active onDone={onDone} />);
  await expect.element(screen.getByText("Held: waits for you")).toBeVisible();
  expect(request).toHaveBeenCalledExactlyOnceWith(
    "/api/agentville/gateway/outbox/hold",
    expect.objectContaining({ method: "POST", body: JSON.stringify({ id: item.id }) }),
  );
  expect(onDone).not.toHaveBeenCalled();
  await screen.getByRole("button", { name: "Approve and send" }).click();
  expect(request).toHaveBeenLastCalledWith(
    "/api/agentville/gateway/outbox/decide",
    expect.objectContaining({ body: JSON.stringify({ id: item.id, decision: "approve" }) }),
  );
  await vi.waitFor(() => expect(onDone).toHaveBeenCalledOnce());
});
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
  expect(done).not.toHaveBeenCalled();
  await screen.getByRole("button", { name: "Reject" }).click();
  expect(request).toHaveBeenLastCalledWith(
    "/api/agentville/gateway/outbox/decide",
    expect.objectContaining({ body: JSON.stringify({ id: item.id, decision: "reject" }) }),
  );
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
  await send.click();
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

import "../../index.css";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import { act, render } from "../../../test/render";
import { Dialog, DialogPopup, DialogTitle } from "../../components/ui/dialog";
import { GatewayHost } from "./GatewayHost";
import { mockEngine, outgoing, START } from "./mockEngine.fixture";
import { expectReadable } from "../panel/contrast.fixture";

const incoming = {
  key: "in-1",
  from: "robin",
  subject: "Late invoices",
  body: "Which ones?",
  agentId: null,
  decision: "keep",
  deadline: START + 600_000,
};
const card = page.getByRole("dialog", { name: "Message from robin" });
const note = card.getByRole("textbox");

/** A native dialog, as the agent menu, the dock and Artifacts are. */
const NativeModal = ({ name }: { name: string }) => (
  <dialog aria-label={name} ref={(node) => void (node?.isConnected && node.showModal())}>
    <input aria-label={name + " field"} />
  </dialog>
);

it("[parity:H2] finding D24: the card can be used over an app dialog, which stays open", async () => {
  using _engine = mockEngine({ awaiting: [incoming] });
  const view = (open: boolean) => (
    <>
      <Dialog open={open}>
        <DialogPopup>
          <DialogTitle>Rename</DialogTitle>
          <input aria-label="Name" />
        </DialogPopup>
      </Dialog>
      <GatewayHost />
    </>
  );
  await using screen = await render(view(false));
  await userEvent.fill(note, "Ask ");
  await screen.rerender(view(true));
  await expect.element(page.getByRole("dialog", { name: "Rename" })).toBeVisible();
  // Found by role, so a screen reader finds it too, and clicked, so nothing lies over it.
  await userEvent.click(note);
  await userEvent.type(note, "Atlas");
  await expect.element(note).toHaveValue("Ask Atlas");
  await expect.element(page.getByRole("dialog", { name: "Rename" })).toBeVisible();
});

it("[parity:H2] finding D24: the card can be used over native dialogs, and keeps what was typed", async () => {
  using _engine = mockEngine({ awaiting: [incoming] });
  const view = (names: readonly string[]) => (
    <>
      {names.map((name) => (
        <NativeModal key={name} name={name} />
      ))}
      <GatewayHost />
    </>
  );
  await using screen = await render(view([]));
  await userEvent.fill(note, "one");
  const element = note.element();
  for (const open of [["Menu"], ["Menu", "Artifacts"], ["Menu"], []]) {
    await screen.rerender(view(open));
    await userEvent.type(note, ".");
    await expect.element(note).toHaveFocus();
  }
  expect(note.element()).toBe(element);
  await expect.element(note).toHaveValue("one....");
});

it("[parity:H2] a card that arrives while a native dialog is open does not take its focus", async () => {
  using engine = mockEngine({});
  await using _screen = await render(
    <>
      <NativeModal name="Menu" />
      <GatewayHost />
    </>,
  );
  const field = page.getByRole("textbox", { name: "Menu field" });
  await userEvent.click(field);
  engine.state.outbox = [outgoing("one", 600)];
  await vi.advanceTimersByTimeAsync(2_000);
  await expect.element(page.getByText("Body of one")).toBeVisible();
  await expect.element(field).toHaveFocus();
  await userEvent.click(page.getByRole("button", { name: "Minimise" }));
  await expect.element(page.getByRole("button", { name: /1 waiting/ })).toHaveFocus();
});

it("[parity:H2] finding D24: the card shows over an element in full screen", async () => {
  using _engine = mockEngine({ awaiting: [incoming] });
  await using _screen = await render(
    <>
      <div style={{ background: "black" }}>
        <button onClick={(event) => void event.currentTarget.parentElement!.requestFullscreen()}>
          Full screen
        </button>
      </div>
      <GatewayHost />
    </>,
  );
  await expect.element(card).toBeVisible();
  await userEvent.click(page.getByRole("button", { name: "Full screen" }));
  // A click lands only on what is in front.
  await userEvent.click(note);
  expect(document.fullscreenElement).not.toBeNull();
  await userEvent.fill(note, "Still here");
  await act(() => document.exitFullscreen());
  await userEvent.click(note);
  await userEvent.type(note, "!");
  await expect.element(note).toHaveValue("Still here!");
});

it("[parity:H2] finding D24: a message that arrives over a full-screen video ends full screen", async () => {
  using engine = mockEngine({});
  await using _screen = await render(
    <>
      <video aria-label="Clip" />
      <button onClick={() => void document.querySelector("video")!.requestFullscreen()}>
        Play
      </button>
      <GatewayHost />
    </>,
  );
  await userEvent.click(page.getByRole("button", { name: "Play" }));
  await vi.waitFor(() => expect(document.fullscreenElement).not.toBeNull());
  engine.state.awaiting = [incoming];
  await vi.advanceTimersByTimeAsync(2_000);
  await userEvent.click(note);
  await expect.element(note).toHaveFocus();
  expect(document.fullscreenElement).toBeNull();
});

it("[parity:H4] a dialog that opens over the hovered card does not keep its message waiting", async () => {
  using engine = mockEngine({ outbox: [outgoing("one", 600)] });
  const view = (open: boolean) => (
    <>
      <h1>Elsewhere</h1>
      {open && <NativeModal name="Menu" />}
      <GatewayHost />
    </>
  );
  await using screen = await render(view(false));
  await userEvent.hover(page.getByText("Body of one"));
  await vi.waitFor(() => expect(engine.pauses.at(-1)?.paused).toBe(true));
  await screen.rerender(view(true));
  await userEvent.hover(page.getByRole("textbox", { name: "Menu field" }));
  await vi.waitFor(() => expect(engine.pauses.at(-1)?.paused).toBe(false));
});

it("[parity:H2] messages this page can't read are reported, not hidden", async () => {
  using _engine = mockEngine({ outbox: [{ ...outgoing("one", 600), body: 7 }] });
  await using _screen = await render(<GatewayHost />);
  await expect
    .element(page.getByRole("alert"))
    .toHaveTextContent(
      "Agentville can't show the messages waiting for you. An outgoing one may still send by itself.",
    );
  await expectReadable(page.getByRole("alert").element());
});

it("[parity:H2] the minimised pop-up leaves the bottom of a chat, with its Send button, free", async () => {
  using _engine = mockEngine({ awaiting: [incoming] });
  await using _screen = await render(<GatewayHost />);
  await userEvent.click(page.getByRole("button", { name: "Minimise" }));
  const pill = page.getByRole("button", { name: /1 waiting/ });
  await expect.element(pill).toBeVisible();
  expect(window.innerHeight - pill.element().getBoundingClientRect().bottom).toBeGreaterThan(120);
});

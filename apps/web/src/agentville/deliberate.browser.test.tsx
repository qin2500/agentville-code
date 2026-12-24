import { useState } from "react";
import { describe, expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";

import { fakeTimers, render } from "../../test/render";
import { passes, until } from "./clicks.fixture";
import { Deliberate } from "./deliberate";
import "../index.css";

/** A mouse click where the button is now, `detail` being its number in a multiple click. */
function click(button: HTMLElement, detail = 1) {
  const box = button.getBoundingClientRect();
  button.dispatchEvent(
    new MouseEvent("click", {
      bubbles: true,
      cancelable: true,
      detail,
      clientX: box.left + box.width / 2,
      clientY: box.top + box.height / 2,
    }),
  );
}
const button = (name: string) =>
  [...document.querySelectorAll("button")].find((node) => node.textContent === name)!;

/** Each decision takes its row away, so the next one's button comes to the same place. */
function Rows({ done, atOnce }: { done: (name: string) => void; atOnce?: string }) {
  const [rows, setRows] = useState(["first", "second", "third"]);
  return rows.map((name) => (
    <article key={name}>
      <Deliberate act={name} {...(atOnce && { atOnce })}>
        <button
          type="button"
          onClick={() => {
            done(name);
            setRows((old) => old.filter((row) => row !== name));
          }}
        >
          {name}
        </button>
      </Deliberate>
    </article>
  ));
}

describe("a button that acts", () => {
  it.each([0, 250, 300, 450])(
    "takes the first click only, when the second of a double click lands on the next one after %i ms",
    async (gap) => {
      using _timers = fakeTimers();
      const done = vi.fn();
      await using _screen = await render(<Rows done={done} />);
      await passes(600);
      click(button("first"));
      await passes(gap);
      click(button("second"), 2);
      expect(done.mock.calls).toEqual([["first"]]);
      // A new click there, once it has been in its place for a while, counts.
      await passes(600);
      click(button("second"));
      expect(done.mock.calls).toEqual([["first"], ["second"]]);
    },
  );

  it.each([
    [0, false],
    [250, false],
    [300, false],
    [450, false],
    [600, true],
  ])("a single click %i ms after it moved there counts: %s", async (gap, counts) => {
    using _timers = fakeTimers();
    const done = vi.fn();
    await using _screen = await render(<Rows done={done} />);
    await passes(600);
    click(button("first"));
    await passes(gap);
    click(button("second"));
    expect(done).toHaveBeenCalledTimes(counts ? 2 : 1);
  });

  it("the second click of a double click never counts on another button, however long it was there", async () => {
    using _timers = fakeTimers();
    const done = vi.fn();
    await using _screen = await render(<Rows done={done} />);
    await passes(5_000);
    document.body.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 1 }));
    click(button("second"), 2);
    expect(done).not.toHaveBeenCalled();
  });

  it("nor does the third of a triple click, though the second was on that button too", async () => {
    using _timers = fakeTimers();
    const done = vi.fn();
    await using _screen = await render(<Rows done={done} />);
    await passes(600);
    click(button("first"));
    await passes(300);
    click(button("second"), 2);
    await passes(300);
    click(button("second"), 3);
    expect(done.mock.calls).toEqual([["first"]]);
    click(button("second"));
    expect(done.mock.calls).toEqual([["first"], ["second"]]);
  });

  it("twice on the same button acts once, also when the first click came too early", async () => {
    using _timers = fakeTimers();
    const act = vi.fn();
    await using _screen = await render(
      <Deliberate act="send">
        <button type="button" onClick={act}>
          Send
        </button>
      </Deliberate>,
    );
    await passes(300);
    click(button("Send"));
    expect(act).not.toHaveBeenCalled();
    await passes(250);
    click(button("Send"), 2);
    expect(act).toHaveBeenCalledTimes(1);
    click(button("Send"), 3);
    expect(act).toHaveBeenCalledTimes(1);
    await passes(600);
    click(button("Send"));
    expect(act).toHaveBeenCalledTimes(2);
  });

  it("counts as new when it starts to do something else, for the pointer and for a key held down", async () => {
    using _timers = fakeTimers();
    const sent = vi.fn();
    function Form() {
      const [ready, setReady] = useState(false);
      return (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            if (ready) sent();
            else setReady(true);
          }}
        >
          <Deliberate act={ready ? "send" : undefined}>
            <button>{ready ? "Send" : "Review"}</button>
          </Deliberate>
        </form>
      );
    }
    await using screen = await render(<Form />);
    click(button("Review"));
    await until(() => button("Send"));
    await passes(300);
    click(button("Send"), 2);
    click(button("Send"));
    expect(sent).not.toHaveBeenCalled();
    await passes(600);
    click(button("Send"));
    expect(sent).toHaveBeenCalledTimes(1);

    await screen.rerender(<Form key="again" />);
    button("Review").focus();
    await userEvent.keyboard("{Enter>3}");
    await until(() => button("Send"));
    expect(sent).toHaveBeenCalledTimes(1);
    await userEvent.keyboard("{Enter>3}");
    expect(sent).toHaveBeenCalledTimes(2);
  });

  it("at once: the first click counts wherever it lands, the second of another one's does not", async () => {
    using _timers = fakeTimers();
    const done = vi.fn();
    await using _screen = await render(<Rows done={done} atOnce="article" />);
    click(button("first"));
    await passes(250);
    click(button("second"), 2);
    expect(done.mock.calls).toEqual([["first"]]);
    click(button("second"));
    expect(done.mock.calls).toEqual([["first"], ["second"]]);
  });

  it("a small shift under the pointer, or a move long ago, takes no click away", async () => {
    using _timers = fakeTimers();
    const done = vi.fn();
    function Shifting({ above }: { above: number }) {
      return (
        <div className="h-40 overflow-auto" data-scroller="">
          <div style={{ height: above }} />
          <Rows done={done} />
          <div className="h-300" />
        </div>
      );
    }
    await using screen = await render(<Shifting above={10} />);
    await passes(600);
    await screen.rerender(<Shifting above={14} />);
    click(button("first"));
    expect(done).toHaveBeenCalledTimes(1);

    // Out of sight and back: only the page itself can tell that it moved.
    const scroller = document.querySelector("[data-scroller]")!;
    scroller.scrollTop = 600;
    await screen.rerender(<Shifting above={60} />);
    scroller.scrollTop = 0;
    const observed = vi.fn();
    new IntersectionObserver(observed).observe(button("second"));
    await vi.waitFor(() => expect(observed).toHaveBeenCalled());
    await passes(600);
    click(button("second"));
    expect(done).toHaveBeenCalledTimes(2);
  });
});

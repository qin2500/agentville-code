import { describe, expect, it } from "vite-plus/test";

import { readPageActivity } from "./pageReload";

function page(options: { readonly fields?: ReadonlyArray<object>; readonly present?: string }) {
  return {
    querySelector: (selector: string) =>
      options.present !== undefined && selector.includes(options.present) ? {} : null,
    querySelectorAll: () => options.fields ?? [],
  } as unknown as Document;
}

describe("readPageActivity", () => {
  it("[parity:I11] sees typed drafts, dialogs and open terminals", () => {
    expect(readPageActivity(page({ fields: [{ value: "  " }, { textContent: "" }] }))).toEqual({
      typing: false,
      hasDrafts: false,
      hasOpenDialog: false,
      hasOpenTerminal: false,
    });
    expect(readPageActivity(page({ fields: [{ textContent: "draft" }] })).hasDrafts).toBe(true);
    expect(readPageActivity(page({ fields: [{ value: "draft" }] })).hasDrafts).toBe(true);
    expect(readPageActivity(page({ present: "dialog[open]" })).hasOpenDialog).toBe(true);
    expect(
      readPageActivity(page({ present: "data-agentville-terminal-pane" })).hasOpenTerminal,
    ).toBe(true);
  });
});

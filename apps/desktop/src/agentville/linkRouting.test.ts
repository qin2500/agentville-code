import { assert, describe, it } from "@effect/vitest";

import { hasBrowserPanel, openInBrowserPanel, routeLink } from "./linkRouting.ts";

const APP_URL = "agentville-code://app/";

describe("Agentville link routing", () => {
  it("[parity:I6] sends each kind of link where the legacy shell did", () => {
    for (const [url, route] of [
      ["agentville-code://app/village", "local"],
      ["https://example.com/docs", "panel"],
      ["http://localhost:3000/", "panel"],
      ["mailto:hello@example.com", "external"],
      ["tel:+15550100", "external"],
      ["agentville-code://other/", "deny"],
      ["file:///etc/hosts", "deny"],
      ["javascript:alert(1)", "deny"],
      ["vscode://file/etc/hosts", "deny"],
      ["not a url", "deny"],
    ] as const) {
      assert.strictEqual(routeLink(url, APP_URL), route, url);
    }
  });

  it("[parity:I6] sends a web link outside when the page asks for that", () => {
    assert.strictEqual(
      routeLink("https://example.com/", APP_URL, "noopener, va-external"),
      "external",
    );
    assert.strictEqual(routeLink("https://example.com/", APP_URL, "not-va-external"), "panel");
    assert.strictEqual(routeLink("file:///etc/hosts", APP_URL, "va-external"), "deny");
  });

  it("[parity:I6] passes a link to the page as data and reports a missing panel", async () => {
    const code: string[] = [];
    const page = (answer: () => Promise<unknown>, destroyed = false) => ({
      isDestroyed: () => destroyed,
      executeJavaScript: (script: string) => {
        code.push(script);
        return answer();
      },
    });
    const url = 'https://example.com/?q=");alert(1);("';
    assert.strictEqual(
      await openInBrowserPanel(
        page(async () => true),
        url,
        "tab",
      ),
      true,
    );
    const opened: unknown[] = [];
    new Function("window", code[0]!)({ vaBrowser: { open: (link: string) => opened.push(link) } });
    assert.deepStrictEqual(opened, [url]);

    assert.strictEqual(
      await openInBrowserPanel(
        page(async () => false),
        url,
        "link",
      ),
      false,
    );
    assert.strictEqual(await hasBrowserPanel(page(() => Promise.reject(new Error("gone")))), false);
    code.length = 0;
    assert.strictEqual(await hasBrowserPanel(page(async () => true, true)), false);
    assert.deepStrictEqual(code, []);
  });
});

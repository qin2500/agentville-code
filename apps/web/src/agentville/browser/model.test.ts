import { expect, it } from "vite-plus/test";
import { mapPoint, normalizeUrl, webUrl } from "./model";

it("[parity:E6] resolves addresses and searches", () => {
  expect(normalizeUrl("localhost:3000")).toBe("http://localhost:3000");
  expect(normalizeUrl("example.org")).toBe("https://example.org");
  expect(normalizeUrl("a b")).toBe("https://www.google.com/search?q=a%20b");
  expect(normalizeUrl("javascript:alert(1)")).toBeNull();
});
it("[parity:E7] maps the displayed frame to the agent viewport", () => {
  const rect = { left: 10, top: 20, width: 100, height: 60 } as DOMRect;
  expect(mapPoint(60, 50, rect, 1200, 720)).toEqual({ x: 600, y: 360 });
  expect(mapPoint(-5, 90, rect, 1200, 720)).toEqual({ x: 0, y: 720 });
});
it("[parity:E8] [parity:E9] admits only absolute web links from agents and terminals", () => {
  expect(webUrl("https://example.org/")).toBe(true);
  for (const url of ["file:///tmp/index.html", "javascript:alert(1)", "/village", "https://"])
    expect(webUrl(url)).toBe(false);
});

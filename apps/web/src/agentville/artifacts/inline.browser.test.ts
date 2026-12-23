import { expect, it } from "vite-plus/test";
import { inlineSnapshot } from "./inline";

it("[parity:E10] inlines a snapshot's own files and fetches nothing outside its folder", async () => {
  const files: Record<string, [string, string]> = {
    "/artifact-view/a/app.js": ["window.ran=1", "text/javascript"],
    "/artifact-view/a/css/style.css": ["h1{background:url(../dot.svg)}", "text/css"],
    "/artifact-view/a/dot.svg": ["<svg/>", "image/svg+xml"],
  };
  const fetched: string[] = [];
  const html = await inlineSnapshot(
    '<!doctype html><link rel="stylesheet" href="css/style.css"><script src="./app.js"></script>' +
      '<img src="../b/secret.png"><img src="https://example.org/x.png"><img src="/api/secret">',
    "/artifact-view/a/index.html",
    async (path) => {
      fetched.push(path);
      const [body, type] = files[path]!;
      return new Response(body, { headers: { "content-type": type } });
    },
  );
  expect(fetched.toSorted()).toEqual(Object.keys(files).toSorted());
  const doc = new DOMParser().parseFromString(html, "text/html");
  // Inline text, not data URLs: the desktop policy refuses those for scripts and stylesheets.
  expect(doc.querySelector("script")!.textContent).toBe("window.ran=1");
  expect(doc.querySelector("style")!.textContent).toContain('url("data:image/svg+xml');
  expect([...doc.querySelectorAll("img")].map((img) => img.getAttribute("src"))).toEqual([
    "../b/secret.png",
    "https://example.org/x.png",
    "/api/secret",
  ]);
});

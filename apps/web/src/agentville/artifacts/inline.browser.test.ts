import { expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";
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

// Real files: 0.1 ms of silence, and two red frames of H.264.
const media: Record<string, string> = {
  "tone.wav": "UklGRiUAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQEAAACA",
  "clip.mov":
    "AAAAFGZ0eXBxdCAgAAACAHF0ICAAAAAId2lkZQAAAC1tZGF0AAAAFWWIhAA7//7jq/gU0a+hz3ekUTewQQAAAAhBmiFsQ3/+4AAAAudtb292AAAAbG12aGQAAAAAAAAAAAAAAAAAAAPoAAAAyAABAAABAAAAAAAAAAAAAAAAAQAAAAAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAACAAACc3RyYWsAAABcdGtoZAAAAAMAAAAAAAAAAAAAAAEAAAAAAAAAyAAAAAAAAAAAAAAAAAAAAAAAAQAAAAAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAEAAAAAAEAAAABAAAAAAACRlZHRzAAAAHGVsc3QAAAAAAAAAAQAAAMgAAAAAAAEAAAAAAettZGlhAAAAIG1kaGQAAAAAAAAAAAAAAAAAACgAAAAIAH//AAAAAAAtaGRscgAAAABtaGxydmlkZQAAAAAAAAAAAAAAAAxWaWRlb0hhbmRsZXIAAAGWbWluZgAAABR2bWhkAAAAAQAAAAAAAAAAAAAALGhkbHIAAAAAZGhscnVybCAAAAAAAAAAAAAAAAALRGF0YUhhbmRsZXIAAAAkZGluZgAAABxkcmVmAAAAAAAAAAEAAAAMdXJsIAAAAAEAAAEqc3RibAAAAKpzdHNkAAAAAAAAAAEAAACaYXZjMQAAAAAAAAABAAAAAEZGTVAAAAIAAAACAAAQABAASAAAAEgAAAAAAAAAAQxMYXZjIGxpYngyNjQAAAAAAAAAAAAAAAAAAAAAAAAAABj//wAAADRhdmNDAWQACv/hABdnZAAKrNlewEQAAAMABAAAAwBQPEiWWAEABmjr48siwP34+AAAAAAQcGFzcAAAAAEAAAABAAAAGHN0dHMAAAAAAAAAAQAAAAIAAAQAAAAAFHN0c3MAAAAAAAAAAQAAAAEAAAAcc3RzYwAAAAAAAAABAAAAAQAAAAIAAAABAAAAHHN0c3oAAAAAAAAAAAAAAAIAAAAZAAAADAAAABRzdGNvAAAAAAAAAAEAAAAk",
};

it("[parity:E10] plays an artifact's own sound and film, which the engine sends without a type", async () => {
  // Chromium plays sound only after a click in the page.
  const html = await inlineSnapshot(
    `<!doctype html><audio src="tone.wav"></audio><video muted src="clip.mov"></video>
    <script>
      onclick = () => {
        for (const element of document.querySelectorAll("audio, video")) {
          const tell = (result) => parent.postMessage([element.tagName, result], "*");
          element.onended = () => tell("played");
          element.play().catch((error) => tell(element.error?.message ?? error.name));
        }
      };
    </script>`,
    "/artifact-view/a/index.html",
    async (path) => {
      const bytes = await fetch(`data:;base64,${media[path.split("/").at(-1)!]!}`);
      return new Response(await bytes.arrayBuffer(), {
        headers: { "content-type": "application/octet-stream" },
      });
    },
  );
  const results: Record<string, string> = {};
  const listening = new AbortController();
  const frame = document.createElement("iframe");
  window.addEventListener(
    "message",
    (event) => {
      if (event.source !== frame.contentWindow) return;
      const [element, result] = event.data as [string, string];
      results[element] = result;
    },
    { signal: listening.signal },
  );
  frame.sandbox.add("allow-scripts");
  frame.srcdoc = html;
  const loaded = new Promise((resolve) => frame.addEventListener("load", resolve));
  document.body.append(frame);
  try {
    await loaded;
    await userEvent.click(frame);
    await vi.waitFor(() => expect(Object.keys(results)).toHaveLength(2), { timeout: 10_000 });
    expect(results).toEqual({ AUDIO: "played", VIDEO: "played" });
  } finally {
    listening.abort();
    frame.remove();
  }
});

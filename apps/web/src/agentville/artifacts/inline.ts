import { hostPreviewMimeTypeFromExtension } from "@t3tools/shared/filePreview";

/**
 * A snapshot's opaque origin gets no session cookie, so the app fetches its own files and puts them
 * into the page: scripts and stylesheets as text (the desktop policy refuses data URLs for scripts),
 * the rest as data URLs, also a stylesheet that another one imports.
 */
export type SnapshotFetch = (path: string) => Promise<Response>;

const REFERENCES = [
  ["img[src]", "src"],
  ["audio[src]", "src"],
  ["video[src]", "src"],
  ["source[src]", "src"],
  ["video[poster]", "poster"],
  ['link[rel~="icon"][href]', "href"],
] as const;

const CSS_URL = /url\(\s*(["']?)([^"')]+)\1\s*\)|@import\s+(["'])([^"']+)\3/g;

function dataUrl(blob: Blob) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.addEventListener("load", () => resolve(String(reader.result)));
    reader.addEventListener("error", () => reject(new Error("Unreadable snapshot file")));
    reader.readAsDataURL(blob);
  });
}

/**
 * The engine sends most sounds and some films as plain bytes. Chromium finds out what those are when
 * they come from a server, but refuses them in a data URL.
 */
function typeOf(path: string, sent: string) {
  if (sent !== "" && sent !== "application/octet-stream") return sent;
  const type = hostPreviewMimeTypeFromExtension(path.slice(path.lastIndexOf("."))) ?? sent;
  // In a data URL it plays a .mov only under the name of the format next to it.
  return type === "video/quicktime" ? "video/mp4" : type;
}

export async function inlineSnapshot(html: string, path: string, fetchFile: SnapshotFetch) {
  const base = new URL(path, "http://snapshot.invalid");
  const folder = base.pathname.slice(0, base.pathname.lastIndexOf("/") + 1);

  /** One of this snapshot's files, or null to leave the reference alone. */
  async function load(ref: string, from: URL, seen: ReadonlySet<string> = new Set()) {
    if (!URL.canParse(ref, from)) return null;
    const url = new URL(ref, from);
    // Credentials only ever go to this snapshot's own folder.
    if (url.origin !== base.origin || !url.pathname.startsWith(folder)) return null;
    if (seen.has(url.pathname)) return null;
    const response = await fetchFile(url.pathname);
    return response.ok ? { url, blob: await response.blob() } : null;
  }

  /** The data URL of a file referenced from a stylesheet or an attribute. */
  async function embed(ref: string, from: URL, seen?: ReadonlySet<string>): Promise<string | null> {
    const file = await load(ref, from, seen);
    if (!file) return null;
    let blob = file.blob.slice(0, file.blob.size, typeOf(file.url.pathname, file.blob.type));
    if (blob.type.startsWith("text/css")) {
      const inside = new Set([...(seen ?? []), file.url.pathname]);
      blob = new Blob([await styles(await blob.text(), file.url, inside)], { type: blob.type });
    }
    return (await dataUrl(blob)) + file.url.hash;
  }

  async function styles(css: string, from: URL, seen: ReadonlySet<string>): Promise<string> {
    const found = await Promise.all(
      [...css.matchAll(CSS_URL)].map(async (match) => {
        const data = await embed(match[2] ?? match[4]!, from, seen);
        const text = data && (match[4] ? `@import "${data}"` : `url("${data}")`);
        return { match, text };
      }),
    );
    let result = "";
    let end = 0;
    for (const { match, text } of found) {
      result += css.slice(end, match.index) + (text ?? match[0]);
      end = match.index + match[0].length;
    }
    return result + css.slice(end);
  }

  // A parsed document is inert: nothing in it runs or loads here.
  const doc = new DOMParser().parseFromString(html, "text/html");
  await Promise.all([
    ...REFERENCES.flatMap(([selector, attribute]) =>
      [...doc.querySelectorAll(selector)].map(async (element) => {
        const data = await embed(element.getAttribute(attribute)!, base);
        if (data) element.setAttribute(attribute, data);
      }),
    ),
    ...[...doc.querySelectorAll("style")].map(async (element) => {
      element.textContent = await styles(element.textContent ?? "", base, new Set());
    }),
  ]);

  // After the <style> pass, so these are not rewritten against the document's folder.
  await Promise.all(
    [...doc.querySelectorAll('link[rel~="stylesheet"][href]')].map(async (link) => {
      const file = await load(link.getAttribute("href")!, base);
      if (!file) return;
      const style = doc.createElement("style");
      const media = link.getAttribute("media");
      if (media) style.setAttribute("media", media);
      const css = await styles(await file.blob.text(), file.url, new Set([file.url.pathname]));
      style.textContent = css.replaceAll(/<\/style/gi, "<\\/style");
      link.replaceWith(style);
    }),
  );
  const scripts = await Promise.all(
    [...doc.querySelectorAll("script[src]")].map(async (script) => {
      const file = await load(script.getAttribute("src")!, base);
      return { script, text: file && (await file.blob.text()) };
    }),
  );
  for (const { script, text } of scripts) {
    if (text === null) continue;
    // An inline script runs where it stands, so one that waited for the page goes to the end.
    const late = script.hasAttribute("defer") || script.hasAttribute("async");
    for (const name of ["src", "integrity", "defer", "async"]) script.removeAttribute(name);
    script.textContent = text.replaceAll(/<\/script/gi, "<\\/script");
    if (late) doc.body.append(script);
  }
  return (doc.doctype ? "<!doctype html>" : "") + doc.documentElement.outerHTML;
}

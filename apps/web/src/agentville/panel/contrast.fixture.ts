import { expect } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

type Colour = readonly [red: number, green: number, blue: number];

function luminance(colour: Colour) {
  const [r, g, b] = colour.map((part) => {
    const c = part / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}

/** A CSS colour, laid over what is behind it. */
function over(css: string, [r, g, b]: Colour): Colour {
  const context = new OffscreenCanvas(1, 1).getContext("2d")!;
  for (const colour of [`rgb(${r} ${g} ${b})`, css]) {
    context.fillStyle = colour;
    context.fillRect(0, 0, 1, 1);
  }
  const [red, green, blue] = context.getImageData(0, 0, 1, 1).data;
  return [red!, green!, blue!];
}

/** Where an element's own text shows, without what the window or a box around it cuts off. */
function textBoxes(element: Element) {
  const range = document.createRange();
  const clips = [new DOMRect(0, 0, window.innerWidth, window.innerHeight)];
  for (let el: Element | null = element; el; el = el.parentElement)
    if (getComputedStyle(el).overflow !== "visible") clips.push(el.getBoundingClientRect());
  return Array.from(element.childNodes)
    .filter((node) => node.nodeType === Node.TEXT_NODE && node.textContent!.trim())
    .flatMap((node) => {
      range.selectNode(node);
      return Array.from(range.getClientRects());
    })
    .map((box) => ({
      left: Math.max(box.left, ...clips.map((clip) => clip.left)),
      right: Math.min(box.right, ...clips.map((clip) => clip.right)),
      top: Math.max(box.top + box.height / 4, ...clips.map((clip) => clip.top)),
      bottom: Math.min(box.bottom - box.height / 4, ...clips.map((clip) => clip.bottom)),
    }));
}

/** The lowest WCAG contrast of any text shown in `root`, on the pixels painted behind it. */
export async function lowestContrast(root: Element) {
  const bare = document.createElement("style");
  bare.textContent = "* { -webkit-text-fill-color: transparent !important; }";
  document.head.append(bare);
  const png = await page.screenshot({ element: root, base64: true, save: false });
  bare.remove();
  const image = new Image();
  image.src = `data:image/png;base64,${png}`;
  await image.decode();
  const context = new OffscreenCanvas(image.width, image.height).getContext("2d")!;
  context.drawImage(image, 0, 0);
  const frame = root.getBoundingClientRect();
  const scale = image.width / frame.width;

  let lowest: { ratio: number; element: Element } = { ratio: Infinity, element: root };
  for (const element of [root, ...root.querySelectorAll("*")]) {
    if (element.closest(".sr-only") || !element.checkVisibility({ opacityProperty: true }))
      continue;
    const behind = new Map<string, Colour>();
    for (const { left, right, top, bottom } of textBoxes(element)) {
      const width = Math.floor((right - left) * scale);
      const height = Math.floor((bottom - top) * scale);
      if (width < 1 || height < 1) continue;
      const { data } = context.getImageData(
        Math.round((left - frame.left) * scale),
        Math.round((top - frame.top) * scale),
        width,
        height,
      );
      for (let i = 0; i < data.length; i += 4) {
        const colour = [data[i]!, data[i + 1]!, data[i + 2]!] as const;
        behind.set(colour.join(), colour);
      }
    }
    for (const colour of behind.values()) {
      const text = luminance(over(getComputedStyle(element).color, colour)) + 0.05;
      const back = luminance(colour) + 0.05;
      const ratio = Math.max(text, back) / Math.min(text, back);
      if (ratio < lowest.ratio) lowest = { ratio, element };
    }
  }
  if (lowest.ratio === Infinity) throw new Error("No text is in view to measure.");
  return { ...lowest, text: lowest.element.textContent };
}

/** Shows the page in one theme until disposed, with no colour still on its way from the other one. */
export function inTheme(theme: "light" | "dark"): Disposable {
  const { classList } = document.documentElement;
  const before = classList.contains("dark");
  function show(dark: boolean) {
    classList.toggle("dark", dark);
    for (const animation of document.getAnimations())
      if (animation instanceof CSSTransition) animation.finish();
  }
  show(theme === "dark");
  return { [Symbol.dispose]: () => show(before) };
}

/** Every word in `root` can be read in both themes. */
export async function expectReadable(root: Element) {
  for (const theme of ["light", "dark"] as const) {
    using _theme = inTheme(theme);
    const { ratio, text } = await lowestContrast(root);
    expect(ratio, `${theme}: ${text}`).toBeGreaterThan(4.5);
  }
}

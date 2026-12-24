/** WCAG contrast of a text colour on layers painted one over the other. */
function contrast(text: string, ...layers: string[]) {
  const context = document.createElement("canvas").getContext("2d", { willReadFrequently: true })!;
  const luminance = () => {
    const [r, g, b] = Array.from(context.getImageData(0, 0, 1, 1).data, (part) => {
      const c = part / 255;
      return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
  };
  const paint = (colour: string) => {
    context.fillStyle = colour;
    context.fillRect(0, 0, 1, 1);
  };
  layers.forEach(paint);
  const behind = luminance();
  paint(text);
  const front = luminance();
  return (Math.max(front, behind) + 0.05) / (Math.min(front, behind) + 0.05);
}

/** The lowest contrast of any text shown in `root`, on the backgrounds of everything around it. */
export function lowestContrast(root: Element) {
  const found = [root, ...root.querySelectorAll("*")]
    .filter(
      (element) =>
        !element.closest(".sr-only") &&
        Array.from(element.childNodes).some(
          (node) => node.nodeType === Node.TEXT_NODE && node.textContent!.trim(),
        ),
    )
    .map((element) => {
      const layers: string[] = [];
      for (let el: Element | null = element; el; el = el.parentElement)
        layers.unshift(getComputedStyle(el).backgroundColor);
      return {
        ratio: contrast(getComputedStyle(element).color, ...layers),
        text: element.textContent,
      };
    });
  return found.reduce((low, next) => (next.ratio < low.ratio ? next : low));
}

/** Shows the page in one theme until disposed. */
export function inTheme(theme: "light" | "dark"): Disposable {
  const { classList } = document.documentElement;
  const dark = classList.contains("dark");
  classList.toggle("dark", theme === "dark");
  return { [Symbol.dispose]: () => void classList.toggle("dark", dark) };
}

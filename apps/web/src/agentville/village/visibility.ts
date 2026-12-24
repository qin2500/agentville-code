export function villageFps(still: boolean, reduced: boolean, peek = false) {
  return still || reduced || peek ? 0 : 8;
}

export function watchVisibility(
  root: HTMLElement,
  uncovered: () => boolean,
  village: { setActive(on: boolean): void; release(): void },
) {
  let intersects = false;
  let timer: number | undefined;
  function sync() {
    const active = intersects && uncovered() && document.visibilityState === "visible";
    village.setActive(active);
    if (active) {
      window.clearTimeout(timer);
      timer = undefined;
    } else {
      timer ??= window.setTimeout(() => village.release(), 60_000);
    }
  }
  // The second threshold matters: a village laid out before it has room, or right at an edge, is
  // reported as touching with none of it in view. With only 0, coming into view is no news after that.
  const observer = new IntersectionObserver(
    (entries) => {
      intersects = (entries.at(-1)?.intersectionRatio ?? 0) > 0;
      sync();
    },
    { threshold: [0, 1e-6] },
  );
  observer.observe(root);
  const cover = new MutationObserver(sync);
  cover.observe(root, { childList: true });
  document.addEventListener("visibilitychange", sync);
  sync();
  return () => {
    cover.disconnect();
    observer.disconnect();
    document.removeEventListener("visibilitychange", sync);
    window.clearTimeout(timer);
    village.setActive(false);
  };
}

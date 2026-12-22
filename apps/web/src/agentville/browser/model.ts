export function webUrl(value: string) {
  return /^https?:\/\//i.test(value) && URL.canParse(value);
}

export function normalizeUrl(input: string) {
  const value = input.trim();
  if (!value) return null;
  if (webUrl(value)) return value;
  const local = /^(localhost|127\.0\.0\.1)(:\d+)?([/?#]|$)/i.test(value);
  if (!local && !/^[\w.-]+\.[\w-]+:\d+([/?#]|$)/.test(value) && /^[a-z][\w+.-]*:/i.test(value))
    return null;
  if (/\s/.test(value) || (!local && !value.includes("."))) {
    return "https://www.google.com/search?q=" + encodeURIComponent(value);
  }
  const url = (local ? "http://" : "https://") + value;
  return webUrl(url) ? url : null;
}

export function mapPoint(x: number, y: number, rect: DOMRect, width: number, height: number) {
  const scale = (offset: number, size: number, device: number) =>
    Math.max(0, Math.min(device, Math.round(((offset * device) / size) * 10) / 10));
  return {
    x: scale(x - rect.left, rect.width, width),
    y: scale(y - rect.top, rect.height, height),
  };
}

/**
 * The page's address, in either of its forms. A browser keeps the route in the path
 * (`/village#agent=x`), the desktop app after the first "#" (`#/village#agent=x`): there, writing
 * `location.hash` as in a browser would leave the page.
 */
const AGENT = "#agent=";

export const routeIsInHash = () => location.hash.startsWith("#/");

/** The address as the router reads it. Only its path, search and hash mean anything. */
function readAddress() {
  const { pathname, search, hash } = location;
  return new URL(routeIsInHash() ? hash.slice(1) : pathname + search + hash, "http://app");
}

export const onVillage = () => readAddress().pathname === "/village";

/** Rewrites the current history entry. The router hears of every write, so an equal one is skipped. */
function writeAddress({ pathname, search, hash }: URL) {
  const route = pathname + search + hash;
  const next = routeIsInHash() ? `${location.pathname}${location.search}#${route}` : route;
  if (next === location.pathname + location.search + location.hash) return;
  history.replaceState(history.state, "", next);
}

/** The agent the address selects. */
export function readAgentHash() {
  const { hash } = readAddress();
  if (!hash.startsWith(AGENT)) return null;
  try {
    return decodeURIComponent(hash.slice(AGENT.length)) || null;
  } catch {
    return null;
  }
}

export function selectAgent(id: string | null) {
  const address = readAddress();
  address.hash = id ? AGENT + encodeURIComponent(id) : "";
  writeAddress(address);
}

/** Follows links to an agent. In the desktop app going to another page changes the hash too. */
export function onAgentHash(listener: () => void, signal: AbortSignal) {
  const { pathname } = readAddress();
  window.addEventListener(
    "hashchange",
    () => {
      if (readAddress().pathname === pathname) listener();
    },
    { signal },
  );
}

/** The world a `?world=` link asks for. */
export const readWorldLink = () => readAddress().searchParams.get("world");

export function clearWorldLink() {
  const address = readAddress();
  address.searchParams.delete("world");
  writeAddress(address);
}

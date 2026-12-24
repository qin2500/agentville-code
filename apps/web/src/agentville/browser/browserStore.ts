/**
 * The browser panel's tabs (E6), kept while the village isn't on screen: the panel stands in its
 * page only. They last until this page is reloaded; they are never stored, nor sent to the engine.
 * An agent's live tab isn't among them: the agents snapshot has those, so one that ended is gone.
 */
import { create } from "zustand";

export interface Page {
  readonly id: string;
  readonly url: string;
  readonly title: string;
  /** Titled after the agent that opened it, until it goes to another address. */
  readonly named: boolean;
  /** The agent that opened it, whose next page comes here too. */
  readonly agent: string | null;
  /** Its way back and forward. The desktop app's view keeps its own, and loses it with the page. */
  readonly trail?: { readonly urls: readonly string[]; readonly at: number } | undefined;
}

interface BrowserState {
  readonly pages: readonly Page[];
  /** Agents' live tabs that the person closed. */
  readonly dismissed: readonly string[];
  readonly selected: string;
  /** "waiting": an agent opened a page while someone was using the list that would give way to it. */
  readonly state: "closed" | "waiting" | "open";
}

export const useBrowser = create<BrowserState>(() => ({
  pages: [],
  dismissed: [],
  selected: "",
  state: "closed",
}));

export function setPages(change: (pages: readonly Page[]) => readonly Page[]): void {
  useBrowser.setState(({ pages }) => ({ pages: change(pages) }));
}

let nextId = 0;

/** A new tab at the end of the row; the caller decides whether it is shown. */
export function addPage(page: Omit<Page, "id" | "trail">): string {
  const id = "page-" + nextId++;
  setPages((old) => [...old, { ...page, id }]);
  return id;
}

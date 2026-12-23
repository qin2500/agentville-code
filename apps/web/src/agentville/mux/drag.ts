/**
 * Dragging an agent onto the terminal splits the pane under the pointer (B12). Lists and the
 * village start the drag with `setAgentDragData`; only the id travels.
 */
const AGENT_DRAG_TYPE = "application/x-agentville-agent";

let dragged: string | null = null;

/** The agent last dragged on this page. A drag's own data is readable only at its drop. */
export const draggedAgentId = (): string | null => dragged;

export function setAgentDragData(data: DataTransfer, agentId: string): void {
  dragged = agentId;
  data.setData(AGENT_DRAG_TYPE, agentId);
  data.effectAllowed = "copyMove";
}

/** Whether a drag carries an agent; its id is readable only on drop. */
export const isAgentDrag = (data: DataTransfer | null): boolean =>
  !!data && [...data.types].includes(AGENT_DRAG_TYPE);

export const agentDragId = (data: DataTransfer | null): string | null =>
  data?.getData(AGENT_DRAG_TYPE) || null;

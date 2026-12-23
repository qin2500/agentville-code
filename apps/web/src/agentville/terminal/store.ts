/**
 * Which engine terminal the village shows. The agent menu, a villager's double-click and the
 * panel call `openAgentTerminal`; Close (or Shift+Esc) calls `closeAgentTerminal`. Closing only
 * hides: the session stays live (registry.ts) and its PTY keeps running on the engine.
 */
import { create } from "zustand";

interface TerminalStageState {
  /** The agent whose terminal is on screen, or null. */
  readonly agentId: string | null;
  /** Its name when opened, until the agents snapshot has it. */
  readonly name: string | null;
}

export const useTerminalStage = create<TerminalStageState>(() => ({ agentId: null, name: null }));

export function openAgentTerminal(agentId: string, name?: string): void {
  useTerminalStage.setState({ agentId, name: name ?? null });
}

export function closeAgentTerminal(): void {
  useTerminalStage.setState({ agentId: null, name: null });
}

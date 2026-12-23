import { useGT } from "gt-react";
import { usePanelStore } from "../../panel/panelStore";
import { usePeekStore } from "../../village/peekStore";

/** Agentville's peek toggle: in the top bar, only while the full panel hides the village. */
export default function VillagePeekToggle() {
  const gt = useGT();
  const full = usePanelStore((s) => s.panelMode === "full");
  const { open, setOpen } = usePeekStore();
  if (!full) return null;
  const label = open ? gt`Hide the village` : gt`Peek at the village`;
  return (
    <button
      type="button"
      data-village-peek-toggle=""
      aria-pressed={open}
      className="ml-auto cursor-pointer rounded-md border px-2 py-1 text-xs aria-pressed:bg-muted"
      onClick={() => setOpen(!open)}
    >
      {label}
    </button>
  );
}

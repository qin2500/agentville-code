import { toastManager } from "../../components/ui/toast";

/**
 * @public One toast with at most one action (Undo, Details), for the work packages that act on
 * agents and accounts. Legacy shows it for 6 s; pass longer for an Undo worth thinking about.
 */
export function showAgentvilleToast(
  text: string,
  action?: { readonly label: string; readonly run: () => void },
  timeout = 6_000,
) {
  const id = toastManager.add({
    type: "info",
    title: text,
    timeout,
    ...(action && {
      actionProps: {
        children: action.label,
        onClick: () => {
          toastManager.close(id);
          action.run();
        },
      },
    }),
  });
  return id;
}

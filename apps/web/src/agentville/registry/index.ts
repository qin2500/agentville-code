import type { Msg } from "gt-react";
import type { ComponentType } from "react";

export const topbar = Object.entries(
  import.meta.glob<ComponentType>("./topbar/*.tsx", { eager: true, import: "default" }),
);
/** @public Read by the work package that adds the first file here. */
export const settingsSections = import.meta.glob("./settingsSections/*.tsx");
/** @public Read by the work package that adds the first file here. */
export const agentActions = import.meta.glob("./agentActions/*.ts");
export const commands = Object.values(
  import.meta.glob<{
    title: Msg;
    to: "/village";
    shortcutCommand: "village.open";
  }>("./commands/*.ts", { eager: true, import: "default" }),
);

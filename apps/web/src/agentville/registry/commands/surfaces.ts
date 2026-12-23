import { msg } from "gt-react";

import { openSurface, showLaunch, showPanelView } from "../../settings/surfaces";
import type { AgentvilleCommand } from "../index";

const press = (selector: string) => () => openSurface(selector);

export default [
  { id: "new-agent", title: msg("New agent"), to: "/village", open: showLaunch },
  {
    id: "message-agents",
    title: msg("Message agents"),
    to: "/village",
    open: press('[data-agentville-open="message-agents"]'),
  },
  {
    id: "fleet",
    title: msg("Fleet actions"),
    to: "/village",
    open: press('[data-agentville-open="fleet"]'),
  },
  {
    id: "gateway",
    title: msg("Gateway messages"),
    to: "/village",
    open: press('[aria-controls="gw-popup"]'),
  },
  {
    id: "artifacts",
    title: msg("Artifacts"),
    to: "/village",
    open: press('[data-agentville-open="artifacts"]'),
  },
  {
    id: "browser",
    title: msg("Browser"),
    to: "/village",
    open: press('[data-agentville-open="browser"]'),
  },
  {
    id: "accounts",
    title: msg("Accounts"),
    to: "/village",
    open: press("[data-acct-trigger]"),
  },
  { id: "tree", title: msg("Agent tree"), to: "/village", open: () => showPanelView("tree") },
  { id: "models", title: msg("Models"), to: "/village", open: () => showPanelView("models") },
  { id: "settings", title: msg("Agentville settings"), to: "/settings/agentville" },
] satisfies ReadonlyArray<AgentvilleCommand>;

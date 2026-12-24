import { describe, expect, it } from "vite-plus/test";

import { MCP_APPS } from "./mcpApps";

describe("MCP app hand-offs", () => {
  // Someone who also runs T3 Code has it in the same app: one name for both would replace it.
  it.each(MCP_APPS)("gives $name our name, never T3 Code's", ({ handoff, steps }) => {
    const url = "https://host.example/mcp";
    const given = [
      "link" in handoff && typeof handoff.link === "string" ? handoff.link : "",
      handoff.kind === "open" ? decodeURIComponent(handoff.link(url)) : "",
      handoff.kind === "copy-message" ? handoff.message(url) : "",
      ...(handoff.kind === "commands" ? handoff.commands(url) : []),
      ...steps,
    ].join("\n");
    expect(given).not.toMatch(/t3/i);
    if (handoff.kind === "open") expect(given).toContain("Agentville Code");
    if (handoff.kind === "commands") expect(given).toContain("mcp add avcode ");
  });
});

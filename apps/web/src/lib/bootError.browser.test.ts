import {
  AGENTVILLE_CODE_UPSTREAM_REPO,
  setAgentvilleCodeReportRepoForTesting,
} from "@t3tools/shared/agentvilleCodeIdentity";
import { expect, it, onTestFinished, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import { showBootError } from "./bootError";

function show(reportRepo: string | null) {
  setAgentvilleCodeReportRepoForTesting(reportRepo);
  const shell = document.createElement("div");
  shell.id = "boot-shell";
  document.body.append(shell);
  const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
  onTestFinished(() => {
    setAgentvilleCodeReportRepoForTesting(null);
    shell.remove();
    logged.mockRestore();
  });
  showBootError(new Error("no database"));
  shell.querySelector("details")!.open = true;
  return shell;
}

it("shows the error to copy, and no way to report it to T3 Code", async () => {
  const shell = show(null);

  await expect.element(page.getByRole("button", { name: "Reload" })).toBeVisible();
  await expect.element(page.getByRole("button", { name: "Copy error details" })).toBeVisible();
  expect(shell.querySelector("#boot-error-details")?.textContent).toContain("no database");
  expect(shell.querySelectorAll("a")).toHaveLength(0);
  expect(shell.textContent).not.toMatch(/triage|bug report|github/i);
});

it("links to the app's own issues once it has a repository for them", () => {
  const shell = show("example/agentville-code");

  const links = [...shell.querySelectorAll("a")].map((link) => link.href);
  expect(links).toHaveLength(1);
  expect(links[0]).toMatch(/^https:\/\/github\.com\/example\/agentville-code\/issues\/new\?/);
  expect(shell.innerHTML).not.toContain(AGENTVILLE_CODE_UPSTREAM_REPO);
  expect(shell.querySelector("#boot-error-command")?.textContent).toContain("avcode triage");
});

# FAQ

## Is T3 Code a harness?

No. A harness turns an LLM into an agent (tools, execution loop, and results)—like Claude Code's Agent SDK or Codex App Server. T3 Code drives those harnesses through one fast interface; it does not work without at least one installed agent.

Bring your own: Claude Code, Codex, Grok Build, OpenCode, Google Antigravity, Kiro, Pi, Muse Code, fx, or any [ACP agent](./providers-acp.md). See [Provider setup](./install.md#providers). (Longer read: [What is a harness?](https://t3.gg/blog/post/what-is-a-harness))

## Why use T3 Code instead of Claude Code or the Codex app?

- **Bring your own subscription**: Use Claude, Codex, and every other agent you already have installed in one place.
- **Remote-first**: Run it on any box and drive it from your other devices.
- **On your phone**: Approve steps, review PRs, and steer threads from its browser.
- **Open source (MIT)**: Fork the source code under your own branding if you ever want something different.

## Can I use T3 Code with my Claude Code subscription?

Yes.

## How much does T3 Code cost?

Nothing. You pay your own model/agent providers.

## Can I fork or redistribute T3 Code?

Yes, for the source code. The [MIT License](https://github.com/pingdotgg/t3code/blob/main/LICENSE) covers source code only—not T3 Code's trademarks, name, wordmark, logos, or icons. Any public fork or build must use its own branding and clearly state that it is unofficial and not affiliated with T3 Tools, Inc. See [TRADEMARK.md](https://github.com/pingdotgg/t3code/blob/main/TRADEMARK.md).

## Why is my Claude 5-hour limit draining so fast?

Since v0.1.7, Claude in T3 Code drains your 5-hour limit at the same rate as Claude Code directly (an earlier Anthropic Agent SDK discrepancy has been resolved). If you still see it, [update T3 Code](./updating.md) on the machine running your agents.

## How do I use T3 Code remotely?

Your agents run wherever the T3 Code server runs (desktop, server, or VPS). Run `avcode serve --lan` on that machine and connect over your LAN, Tailscale or SSH. See [Remote access](./remote-access.md).

## How do I use T3 Code on my phone?

Open it in your phone's browser. Agentville Code has no phone app, and T3 Code's is not made for it. Pair the phone over your LAN or Tailscale: see [Remote access](./remote-access.md#pair-over-a-lan-or-private-network). The phone is a remote control: your computer runs the agents and must stay on.

## Does it have T3 Connect?

No. T3 Connect is T3 Code's own service, and Agentville Code doesn't use it. Where a guide describes T3 Connect, use your LAN, Tailscale or SSH instead.

## Will I get banned for using my subscription?

No. T3 Code stays within the TOS of Claude Code, Codex, Google Antigravity, Grok Build, and official ACP bindings. That is about one subscription; for several, see [the next answer](#can-i-add-a-bunch-of-accounts-for-one-provider).

## Can I add a bunch of accounts for one provider?

Yes, for Claude. The **Account** menu at the top of the Village saves several Claude logins, shows what is left of each one's limits, and changes which login your computer uses. **Auto-switch**, in the same menu, changes it by itself when an account runs out. It is on until you turn it off. A provider's terms can forbid using several accounts to get past its limits, and the provider can suspend them for it, so read the terms first.

To use a separate work or personal account for only some threads, add a second provider in **Settings → Providers** ([Codex](./providers-codex.md#use-multiple-accounts), [Claude](./providers-claude.md#multiple-accounts-and-presets)). The Account menu leaves a provider with its own configuration folder alone. For larger pools managed elsewhere, such as with [CLIProxyAPI](https://github.com/router-for-me/CLIProxyAPI), the app can show the pooled limits under Usage ([Connect a hub](./usage.md#connect-a-cliproxyapi-hub)).

## Can I use an API key or OpenRouter instead of a subscription?

Yes. Add another provider instance in **Settings → Providers** with its own environment variables and endpoint (your subscription setup stays untouched). See [OpenRouter for Claude](./providers-claude.md#openrouter-and-local-routers) and [Providers](./install.md#providers).

## Does T3 Code support local models?

No. T3 Code focuses on frontier coding agents.

## Does my code go to T3 servers?

No. Code and prompts go directly from your machine to your chosen provider.

Agentville Code sends no usage events or error reports. See [Product usage data](./telemetry.md).

## Worktrees are eating my disk. How do I clean them up?

Enable automatic cleanup in **Settings → Worktrees → Cleanup**, or run **Delete now** in **Settings → Maintenance → Cleanup**. See [Storage cleanup](./project-settings.md#storage-cleanup).

## Is there voice input?

Yes—on-device speech on iOS, Android, and macOS 26+ desktop, or via a paired environment on web/desktop/mobile. See [Voice input](./voice-input.md).

## Does it work on Windows, Mac, and Linux?

Yes, all three (desktop app and CLI). Windows users can also run agents inside WSL. See [Install](./install.md).

## Why is my provider not showing up?

Usually the provider CLI is not installed, not signed in, or not on the `PATH` of the **server machine** (especially with version managers). Authenticate on the server machine first (e.g. `codex login` or `claude auth login`) and set **Binary path** in **Settings → Providers** if needed.

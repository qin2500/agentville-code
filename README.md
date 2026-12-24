# Agentville Code

Agentville Code is a desktop and web interface for working with coding agents across projects and threads.

An unofficial fork based on the T3 Code source code. Not affiliated with, endorsed by, or maintained by T3 Tools, Inc.

See the [upstream repository](https://github.com/pingdotgg/t3code). The source code is available under the [MIT License](LICENSE).

## Privacy

- Agentville Code sends no usage data, error reports or feedback. Telemetry is off, and it has no address to send to unless you set one with `T3CODE_TELEMETRY_HOST`. Only then does Settings offer a telemetry level.
- Your threads, settings and sign-ins stay on your computer, in `~/.agentville-code`.
- The app talks to the AI providers and code hosts that you sign in to, with your own accounts. Their policies apply, and so do the settings of the agents you run.
- On its own it checks this repository for updates and downloads public lists: AI models, their prices, and the newest versions of the agents. These requests carry nothing about you. To stop the checks for models and agent versions, turn off **Settings → Maintenance → Provider update checks**.

## Release notes

There are no numbered releases yet. After an update from an earlier build:

- **The default port moved from 3773 to 4773**, so that Agentville Code and T3 Code can run side by side. An address you saved with the old port, such as on a paired phone, needs the new one. A port you set yourself with `--port` or `T3CODE_PORT` stays.
- **You sign in once more** in the browser and the app, because the session cookies have our own names now.
- **`AGENTVILLE_CODE_HOME` chooses the data folder.** `T3CODE_HOME` is T3 Code's, and Agentville Code no longer reads it.
- **Don't copy `~/.t3` into `~/.agentville-code`.** Both apps would then manage the same threads, and this app's cleanup could delete the checkpoints that T3 Code keeps in your repositories.
- **No background service yet.** It runs a published release, and there is none, so `avcode up`, `avcode service install` and `avcode update` do nothing but say so. Leave the app open, or run `avcode serve` in a terminal.
- **SSH hosts need `avcode`**, in the same version as the app. See [SSH hosts](docs/agentville/DEV.md#ssh-hosts).
- **On Linux**, set up capturing the active window again in **Settings → SnapShots**. The helper is a separate one from T3 Code's now.
- **An earlier build's background service left things behind that have T3 Code's name.** Remove them only if you don't use T3 Code's own service. On Windows, run `schtasks /Delete /TN "t3code-%USERDOMAIN%-%USERNAME%"` in a Command Prompt. On Linux, if you turned on its memory protection, run `sudo find /etc/systemd/system ~/.config/systemd -name 90-t3code-protect.conf -delete` and restart the computer. A service of ours from an earlier build may not start again, because its installed copy has the old launcher. Remove it with `avcode service uninstall`.

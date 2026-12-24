# Agentville Code

Agentville Code is a desktop and web interface for working with coding agents across projects and threads.

An unofficial fork based on the T3 Code source code. Not affiliated with, endorsed by, or maintained by T3 Tools, Inc.

See the [upstream repository](https://github.com/pingdotgg/t3code). The source code is available under the [MIT License](LICENSE).

## Privacy

- Agentville Code sends no usage data, error reports or feedback. Telemetry is off, and it has no address to send to unless you set one with `T3CODE_TELEMETRY_HOST`. Only then does Settings offer a telemetry level.
- Your threads, settings and sign-ins stay on your computer, in `~/.agentville-code`.
- The app talks to the AI providers and code hosts that you sign in to, with your own accounts. Their policies apply, and so do the settings of the agents you run.
- On its own it checks this repository for updates and downloads public lists: AI models, their prices, and the newest versions of the agents. These requests carry nothing about you. To stop the checks for models and agent versions, turn off **Settings → Maintenance → Provider update checks**.

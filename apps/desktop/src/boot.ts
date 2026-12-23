// An off-screen test run reports a failed start and ends; Electron would show an alert and wait.
if (process.env.AGENTVILLE_HEADLESS_TEST === "1") {
  process.on("uncaughtException", (error) => {
    process.stderr.write(`${error.stack ?? String(error)}\n`);
    process.exit(1);
  });
}
require("./compileCache.cjs");
require("./main.cjs");

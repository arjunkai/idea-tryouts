// Start the server and the dashboard together. Works on Windows without a shell.
//
//   npm run dev        every enabled tower
//   npm run dev:mock   the practice tower only, real providers off, its own data folder
//   npm run replay -- season-one --speed 20    a recorded fixture, played back in a throwaway world
//
// Ports: AGENT_CITY_PORT (server, default 8787), AGENT_CITY_CLIENT_PORT (dashboard, default 5173).
import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const mock = process.argv.includes("--mock");
// Everything after --replay goes to the replay command: the fixture's name and its options.
const replayAt = process.argv.indexOf("--replay");
const replayArgs = replayAt === -1 ? null : process.argv.slice(replayAt + 1);
const env = { ...process.env };
if (mock) {
  env.AGENT_CITY_REAL_PROVIDERS = "off";
  env.AGENT_CITY_MOCK_ONLY = "1";
  // Practice rounds get their own world, so they never mix with the real town.
  env.AGENT_CITY_DATA_DIR = env.AGENT_CITY_DATA_DIR ?? path.join(root, "data", "mock");
}

const bin = (name) => path.join(root, "node_modules", name);
const children = [
  spawn(
    process.execPath,
    replayArgs
      ? [path.join(bin("tsx"), "dist", "cli.mjs"), "server/src/cli/replay.ts", ...replayArgs]
      : [path.join(bin("tsx"), "dist", "cli.mjs"), "watch", "--clear-screen=false", "server/src/main.ts"],
    {
      cwd: root,
      env,
      stdio: "inherit",
    },
  ),
  spawn(process.execPath, [path.join(bin("vite"), "bin", "vite.js"), "--host", "127.0.0.1"], {
    cwd: path.join(root, "client"),
    env,
    stdio: "inherit",
  }),
];

let stopping = false;
const stop = (code = 0) => {
  if (stopping) return;
  stopping = true;
  for (const child of children) child.kill();
  process.exit(code);
};
for (const child of children) child.on("exit", (code) => stop(code ?? 0));
process.on("SIGINT", () => stop(0));
process.on("SIGTERM", () => stop(0));

// Makes the file a release of Idea Tryouts is (decisions 584 and 630): the app built and packed for this computer's kind, in one
// zip. On Windows Node comes with it, so nothing has to be installed first. It publishes nothing: the zip is put on a GitHub
// release by hand, and GitHub lists its checksum itself.
//
//   npm run release [-- 1.1.0 [folder]]     writes release/idea-tryouts-windows-x64.zip; the version is package.json's own
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { licencesOf } from "./licences.mjs";
import { packServer } from "./pack-server.mjs";
import { zipNameFor } from "./release-parts.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const own = JSON.parse(readFileSync(path.join(root, "package.json"), "utf8")).version;
const [version = own, asked] = process.argv.slice(2);
// Whole: Vite reads a relative one from the folder of the pages, and a zip went out without them (2026-12-27).
const folder = path.resolve(asked ?? path.join(root, "release"));

function stop(why) {
  process.stderr.write(`${why}\n`);
  process.exit(1);
}
if (!/^\d+(\.\d+){1,3}$/.test(version)) stop("Say which version, as in: npm run release -- 1.1.0");

const windows = process.platform === "win32";
const kind = `${process.platform}-${process.arch}`;
const zip = path.join(folder, zipNameFor(process.platform, process.arch));
const at = zip.slice(0, -".zip".length);
/** Windows' own tar reads and writes zips; one that is found first in Git's folder does not. */
const TAR = windows ? path.join(process.env.SystemRoot ?? "C:\\Windows", "System32", "tar.exe") : "tar";

/** Runs a program, and ends here when it fails. Gives back what it printed. */
function must(program, args, options = {}) {
  const { status, stdout, stderr, error } = spawnSync(program, args, {
    encoding: "utf8",
    maxBuffer: 1e8,
    ...options,
  });
  if (status !== 0)
    stop(`${path.basename(program)} ${args.join(" ")} failed. ${error?.message ?? stderr ?? ""}`);
  return stdout ?? "";
}

/** The newest Node 24 for Windows, held to the checksum nodejs.org lists for it. Kept beside the releases for the next time. */
async function bringNode(to) {
  const from = "https://nodejs.org/dist/latest-v24.x";
  const get = async (name) => {
    const res = await fetch(`${from}/${name}`);
    if (!res.ok) stop(`nodejs.org answered ${res.status} for ${name}.`);
    return Buffer.from(await res.arrayBuffer());
  };
  const listed = (await get("SHASUMS256.txt")).toString("utf8");
  const [, sum, name] =
    new RegExp(`^([0-9a-f]{64})  (node-v24\\.[0-9.]+-win-${process.arch}\\.zip)$`, "m").exec(listed) ?? [];
  if (!name) stop("nodejs.org lists no Node 24 for this computer.");
  const kept = path.join(folder, name);
  const right = () => createHash("sha256").update(readFileSync(kept)).digest("hex") === sum;
  if (!existsSync(kept) || !right()) {
    writeFileSync(kept, await get(name));
    if (!right()) {
      rmSync(kept, { force: true });
      stop("The Node that was downloaded isn't what nodejs.org says it is.");
    }
  }
  const inside = name.slice(0, -".zip".length);
  const temp = mkdtempSync(path.join(folder, "node-"));
  must(TAR, ["-xf", kept, "-C", temp, `${inside}/node.exe`, `${inside}/LICENSE`]);
  renameSync(path.join(temp, inside), to);
  rmSync(temp, { recursive: true, force: true });
  return inside;
}

rmSync(at, { recursive: true, force: true });
rmSync(zip, { force: true });
mkdirSync(at, { recursive: true });

must(
  process.execPath,
  [
    path.join(root, "node_modules", "vite", "bin", "vite.js"),
    "build",
    "--outDir",
    path.join(at, "client", "dist"),
  ],
  { cwd: path.join(root, "client"), stdio: "inherit" },
);
await packServer(root, path.join(at, "server", "dist", "main.mjs"));

/** What runs, and nothing of anybody's own: no data, no .env, no notes. */
for (const what of [
  "Idea Tryouts.cmd",
  "LICENSE",
  "config",
  "scripts/start.mjs",
  "scripts/swap.mjs",
  "scripts/focus-window.ps1",
  "scripts/window-icon.ps1",
  "scripts/shortcut.ps1",
  "scripts/windows/AgentCityShell.cs",
  "client/public/agent-city.ico",
  "node_modules/better-sqlite3/package.json",
  "node_modules/better-sqlite3/LICENSE",
  "node_modules/better-sqlite3/lib",
  `node_modules/better-sqlite3/prebuilds/${kind}.node`,
]) {
  const from = path.join(root, what);
  if (!existsSync(from)) stop(`${what} isn't there, and a release needs it.`);
  cpSync(from, path.join(at, what), { recursive: true });
}
if (windows) cpSync(path.join(root, "scripts", "windows", "Read me.txt"), path.join(at, "Read me.txt"));
writeFileSync(path.join(at, "LICENSES.txt"), licencesOf(root));
writeFileSync(
  path.join(at, "package.json"),
  `${JSON.stringify({ name: "idea-tryouts", private: true, version, license: "MIT", type: "module", engines: { node: ">=24" }, scripts: { start: "node scripts/start.mjs" } }, null, 2)}\n`,
);
writeFileSync(path.join(at, "release.json"), `${JSON.stringify({ version, kind })}\n`);
const node = windows ? await bringNode(path.join(at, "node")) : null;

// The name of whoever made it stands in no file of it.
const home = os.homedir();
const spellings = [home, home.replaceAll("\\", "/"), home.replaceAll("\\", "\\\\")].map((s) =>
  Buffer.from(s.toLowerCase()),
);
for (const file of readdirSync(at, { recursive: true, withFileTypes: true })) {
  const whole = path.join(file.parentPath, file.name);
  if (!file.isFile() || file.name === "node.exe") continue;
  const text = Buffer.from(readFileSync(whole, "latin1").toLowerCase(), "latin1");
  if (spellings.some((s) => text.includes(s)))
    stop(`${path.relative(at, whole)} names a folder of this computer.`);
}

// The names one by one, not ".": some programs that unpack a zip stumble over names that begin with "./".
must(TAR, ["-a", "-cf", zip, "-C", at, ...readdirSync(at)]);
const names = new Set(must(TAR, ["-tf", zip]).split(/\r?\n/));
for (const needed of [
  "client/dist/index.html",
  "server/dist/main.mjs",
  "scripts/start.mjs",
  "config/towers.json",
  `node_modules/better-sqlite3/prebuilds/${kind}.node`,
  "LICENSES.txt",
  "release.json",
  ...(windows ? ["Idea Tryouts.cmd", "Read me.txt", "node/node.exe", "node/LICENSE"] : []),
])
  if (!names.has(needed)) {
    rmSync(zip, { force: true });
    stop(`${needed} isn't in the zip, so there is no zip.`);
  }

// It runs, with the Node it brings, and reads its settings and a town.
const trial = mkdtempSync(path.join(os.tmpdir(), "agent-city-release-"));
const said = must(
  windows ? path.join(at, "node", "node.exe") : process.execPath,
  ["server/dist/main.mjs", "--check"],
  {
    cwd: at,
    env: { ...process.env, AGENT_CITY_DATA_DIR: trial },
  },
);
rmSync(trial, { recursive: true, force: true });
if (!said.includes(`"version":"${version}"`)) stop(`It started as another version: ${said}`);

process.stdout.write(
  `${zip}\n${(statSync(zip).size / 1e6).toFixed(1)} MB, version ${version}${node ? `, with ${node}` : ""}\n`,
);

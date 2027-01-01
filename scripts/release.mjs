// Makes the file a release of Idea Tryouts is (decisions 584 and 630): the app built and packed for this computer's kind, in one
// zip. On Windows and on a Mac Node comes with it, so nothing has to be installed first. It publishes nothing: the zip is put
// on a GitHub release by hand, and GitHub lists its checksum itself. A Mac's can only be made on a Mac, with Apple's command
// line tools; .github/workflows/mac-app.yml does it on GitHub's.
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
import { MAC_APP, MAC_INSIDE, OWN_NODE, WINDOWS_PROGRAM, zipNameFor } from "./release-parts.mjs";
import { makeProgram } from "./windows/program.mjs";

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
const mac = process.platform === "darwin";
const kind = `${process.platform}-${process.arch}`;
const zip = path.join(folder, zipNameFor(process.platform, process.arch));
/** What goes into the zip, and in it the folder that holds the program: the same one, but on a Mac inside the app. */
const all = zip.slice(0, -".zip".length);
const at = mac ? path.join(all, MAC_INSIDE) : all;
/** Windows' own tar reads and writes zips; one that is found first in Git's folder does not. */
const TAR = windows ? path.join(process.env.SystemRoot ?? "C:\\Windows", "System32", "tar.exe") : "tar";

const NODE_KIND = windows ? `win-${process.arch}\\.zip` : `darwin-${process.arch}\\.tar\\.gz`;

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

/** The newest Node 24 for this system, held to the checksum nodejs.org lists for it. Kept beside the releases for the next time. */
async function bringNode(to) {
  const from = "https://nodejs.org/dist/latest-v24.x";
  const get = async (name) => {
    const res = await fetch(`${from}/${name}`);
    if (!res.ok) stop(`nodejs.org answered ${res.status} for ${name}.`);
    return Buffer.from(await res.arrayBuffer());
  };
  const listed = (await get("SHASUMS256.txt")).toString("utf8");
  const [, sum, name] =
    new RegExp(`^([0-9a-f]{64})  (node-v24\\.[0-9.]+-${NODE_KIND})$`, "m").exec(listed) ?? [];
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
  const inside = name.replace(/\.(zip|tar\.gz)$/, "");
  const temp = mkdtempSync(path.join(folder, "node-"));
  const program = windows ? "node.exe" : "bin/node";
  must(TAR, ["-xf", kept, "-C", temp, `${inside}/${program}`, `${inside}/LICENSE`]);
  mkdirSync(to);
  renameSync(path.join(temp, inside, program), path.join(to, path.basename(program)));
  renameSync(path.join(temp, inside, "LICENSE"), path.join(to, "LICENSE"));
  rmSync(temp, { recursive: true, force: true });
  return inside;
}

/** The app around the program: its window, its icon, what it says about itself, and a signature by nobody. */
function makeMacApp(contents) {
  const from = path.join(root, "scripts", "mac");
  const program = path.join(contents, "MacOS", "Idea Tryouts");
  mkdirSync(path.dirname(program), { recursive: true });
  const target = `${process.arch === "arm64" ? "arm64" : "x86_64"}-apple-macos13.5`;
  must("swiftc", ["-O", "-target", target, path.join(from, "IdeaTryouts.swift"), "-o", program]);
  writeFileSync(
    path.join(contents, "Info.plist"),
    readFileSync(path.join(from, "Info.plist"), "utf8").replaceAll("VERSION", version),
  );
  const icons = path.join(mkdtempSync(path.join(os.tmpdir(), "idea-tryouts-")), "icon.iconset");
  mkdirSync(icons);
  for (const size of [16, 32, 128, 256, 512])
    for (const twice of [1, 2]) {
      const to = path.join(icons, `icon_${size}x${size}${twice === 2 ? "@2x" : ""}.png`);
      const wide = String(size * twice);
      must("/usr/bin/sips", ["-z", wide, wide, path.join(from, "icon-1024.png"), "--out", to]);
    }
  must("/usr/bin/iconutil", ["-c", "icns", icons, "-o", path.join(contents, "Resources", "icon.icns")]);
  rmSync(path.dirname(icons), { recursive: true, force: true });
  // Signed by nobody ("-"), yet whole: without it a Mac calls a downloaded app damaged and offers no way to open it.
  // Never --deep: Node keeps the signature of those who made it.
  const app = path.dirname(contents);
  must("/usr/bin/codesign", ["--force", "--sign", "-", app]);
  must("/usr/bin/codesign", ["--verify", "--strict", app]);
}

rmSync(all, { recursive: true, force: true });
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
const FOR_WINDOWS = [
  "scripts/focus-window.ps1",
  "scripts/window-icon.ps1",
  "scripts/shortcut.ps1",
  "scripts/windows/AgentCityShell.cs",
  "client/public/agent-city.ico",
];
for (const what of [
  "LICENSE",
  "config",
  "scripts/start.mjs",
  "scripts/window-profile.mjs",
  "scripts/swap.mjs",
  ...(mac ? ["scripts/mac/app.mjs", "scripts/release-parts.mjs"] : FOR_WINDOWS),
  "node_modules/better-sqlite3/package.json",
  "node_modules/better-sqlite3/LICENSE",
  "node_modules/better-sqlite3/lib",
  `node_modules/better-sqlite3/prebuilds/${kind}.node`,
]) {
  const from = path.join(root, what);
  if (!existsSync(from)) stop(`${what} isn't there, and a release needs it.`);
  cpSync(from, path.join(at, what), { recursive: true });
}
if (windows) {
  makeProgram(at, version);
  cpSync(path.join(root, "scripts", "windows", "Read me.txt"), path.join(at, "Read me.txt"));
}
writeFileSync(path.join(at, "LICENSES.txt"), licencesOf(root));
writeFileSync(
  path.join(at, "package.json"),
  `${JSON.stringify({ name: "idea-tryouts", private: true, version, license: "MIT", type: "module", engines: { node: ">=24" }, scripts: { start: "node scripts/start.mjs" } }, null, 2)}\n`,
);
writeFileSync(path.join(at, "release.json"), `${JSON.stringify({ version, kind })}\n`);
const node = windows || mac ? await bringNode(path.join(at, "node")) : null;
if (mac) makeMacApp(path.join(all, MAC_APP, "Contents"));

// The name of whoever made it stands in no file of it.
const home = os.homedir();
const spellings = [home, home.replaceAll("\\", "/"), home.replaceAll("\\", "\\\\")].map((s) =>
  Buffer.from(s.toLowerCase()),
);
for (const file of readdirSync(all, { recursive: true, withFileTypes: true })) {
  const whole = path.join(file.parentPath, file.name);
  if (!file.isFile() || file.name === path.basename(OWN_NODE)) continue;
  const text = Buffer.from(readFileSync(whole, "latin1").toLowerCase(), "latin1");
  if (spellings.some((s) => text.includes(s)))
    stop(`${path.relative(all, whole)} names a folder of this computer.`);
}

// The names one by one, not ".": some programs that unpack a zip stumble over names that begin with "./".
// A Mac's own ditto keeps what may be started as such, which an app needs.
if (mac)
  must("/usr/bin/ditto", [
    "-c",
    "-k",
    "--norsrc",
    "--noextattr",
    "--keepParent",
    path.join(all, MAC_APP),
    zip,
  ]);
else must(TAR, ["-a", "-cf", zip, "-C", all, ...readdirSync(all)]);
const names = new Set(must(TAR, ["-tf", zip]).split(/\r?\n/));
for (const needed of [
  "client/dist/index.html",
  "server/dist/main.mjs",
  "scripts/start.mjs",
  "scripts/window-profile.mjs",
  "config/towers.json",
  `node_modules/better-sqlite3/prebuilds/${kind}.node`,
  "LICENSES.txt",
  "release.json",
  ...(windows ? [WINDOWS_PROGRAM, "Read me.txt"] : []),
  ...(node ? [OWN_NODE, "node/LICENSE"] : []),
  ...(mac ? ["scripts/mac/app.mjs"] : []),
])
  if (!names.has(mac ? `${MAC_INSIDE}/${needed}` : needed)) {
    rmSync(zip, { force: true });
    stop(`${needed} isn't in the zip, so there is no zip.`);
  }

// It runs, with the Node it brings, and reads its settings and a town.
const trial = mkdtempSync(path.join(os.tmpdir(), "agent-city-release-"));
const said = must(node ? path.join(at, OWN_NODE) : process.execPath, ["server/dist/main.mjs", "--check"], {
  cwd: at,
  env: { ...process.env, AGENT_CITY_DATA_DIR: trial },
});
rmSync(trial, { recursive: true, force: true });
if (!said.includes(`"version":"${version}"`)) stop(`It started as another version: ${said}`);

process.stdout.write(
  `${zip}\n${(statSync(zip).size / 1e6).toFixed(1)} MB, version ${version}${node ? `, with ${node}` : ""}\n`,
);

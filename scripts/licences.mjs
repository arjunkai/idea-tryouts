// The licences of everything a release brings along that others made, as one text (scripts/release.mjs). All that the app depends
// on is in it, also what the builder left out: better one too many than one forgotten.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";

const json = (file) => JSON.parse(readFileSync(file, "utf8"));

/** Where a package lies that another one asks for: beside it or in a folder above, as Node looks for it. */
function folderOf(name, from, root) {
  for (let at = from; ; at = path.dirname(at)) {
    const folder = path.join(at, "node_modules", name);
    if (existsSync(path.join(folder, "package.json"))) return folder;
    if (path.relative(root, at) === "" || path.dirname(at) === at) return null;
  }
}

export function packagesUsed(root) {
  const found = new Map();
  const walk = (folder) => {
    const own = json(path.join(folder, "package.json"));
    for (const [name, optional] of [
      ...Object.keys(own.dependencies ?? {}).map((n) => [n, false]),
      ...Object.keys(own.optionalDependencies ?? {}).map((n) => [n, true]),
    ]) {
      if (name.startsWith("@agent-city/")) continue;
      const at = folderOf(name, folder, root);
      if (at === null) {
        if (optional) continue;
        throw new Error(`${name}, which ${own.name} needs, isn't installed. Run npm install.`);
      }
      if (found.has(at)) continue;
      found.set(at, json(path.join(at, "package.json")));
      walk(at);
    }
  };
  for (const part of ["client", "server", "shared"]) walk(path.join(root, part));
  return [...found].sort(([, a], [, b]) => a.name.localeCompare(b.name));
}

export function licencesOf(root) {
  const line = "-".repeat(78);
  const parts = [];
  const bare = [];
  for (const [folder, own] of packagesUsed(root)) {
    const texts = readdirSync(folder)
      .filter((f) => /^(licen[cs]e|copying|notice)/i.test(f))
      .map((f) => readFileSync(path.join(folder, f), "utf8").trim());
    const licence = typeof own.license === "string" ? own.license : (own.license?.type ?? null);
    if (texts.length === 0 && !licence) bare.push(own.name);
    const by = typeof own.author === "string" ? own.author : (own.author?.name ?? "its authors");
    const said =
      texts.length > 0
        ? texts.join("\n\n")
        : `${licence}. Its package holds no text of the licence. By ${by}.`;
    parts.push(`${line}\n${own.name} ${own.version} (${licence ?? "see below"})\n\n${said}`);
  }
  if (bare.length > 0) throw new Error(`No licence is given for: ${bare.join(", ")}`);
  const fonts = path.join(root, "client", "src", "fonts");
  for (const f of readdirSync(fonts).filter((n) => /^OFL-.*\.txt$/.test(n)))
    parts.push(
      `${line}\nThe font ${f.slice(4, -4).replaceAll("-", " ")}\n\n${readFileSync(path.join(fonts, f), "utf8").trim()}`,
    );
  return `Idea Tryouts is under the MIT licence, in the file LICENSE. It brings along work of others, under these licences.
Node.js, which runs it, has its own in node/LICENSE.\n\n${parts.join("\n\n")}\n`;
}

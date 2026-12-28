import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import path from "node:path";
import { listDashboard } from "../api/dashboard";

/**
 * The phone page's own files out of the build, and no others: `phone.html`, what it names, what those name,
 * its icons and its service worker. The dashboard's code is in the same folder and is never served here.
 */
export interface PhoneFile {
  body: Buffer;
  type: string;
  immutable: boolean;
}

/** Address on the phone's server, and the file in the build it is. */
const BY_NAME: Readonly<Record<string, string>> = {
  "/": "/phone.html",
  "/manifest.webmanifest": "/phone/manifest.webmanifest",
  "/icon.svg": "/icon.svg",
  "/icon-192.png": "/icon-192.png",
  "/icon-512.png": "/icon-512.png",
  "/icon-maskable-512.png": "/icon-maskable-512.png",
};
const WORKER = "/phone/sw.js";

export const PHONE_CSP = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' data:",
  "font-src 'self'",
  "connect-src 'self'",
  "manifest-src 'self'",
  "worker-src 'self'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
].join("; ");

/** The phone's files in the build at `dir`, or null when the build has no phone page. */
export function phoneFiles(dir: string): { files: Map<string, PhoneFile>; build: string } | null {
  if (!existsSync(path.join(dir, "phone.html"))) return null;
  const all = listDashboard(dir);
  const files = new Map<string, PhoneFile>();
  for (const [url, from] of Object.entries(BY_NAME)) {
    const file = all.get(from);
    if (file) files.set(url, { body: file.body, type: file.type, immutable: false });
  }
  // What the page names, then what its scripts and sheets name (a font).
  const read = [files.get("/") as PhoneFile];
  while (read.length > 0) {
    const file = read.pop() as PhoneFile;
    if (!/html|javascript|css/.test(file.type)) continue;
    for (const [, name] of file.body.toString("utf8").matchAll(/(?:assets\/|\.\/)([A-Za-z0-9_.-]+)/g)) {
      const url = `/assets/${name}`;
      const next = all.get(url);
      if (!next || files.has(url)) continue;
      const served = { body: next.body, type: next.type, immutable: true };
      files.set(url, served);
      read.push(served);
    }
  }
  const hash = createHash("sha256");
  for (const [url, file] of [...files].sort(([a], [b]) => (a < b ? -1 : 1)))
    hash.update(url).update(file.body);
  const build = hash.digest("hex").slice(0, 12);
  // The worker is told which files are the page's: a new build is a new worker, so the phone takes it up.
  const worker = all.get(WORKER);
  if (worker) {
    const head = `const BUILD = ${JSON.stringify(build)};\nconst SHELL = ${JSON.stringify([...files.keys()])};\n`;
    files.set("/sw.js", {
      body: Buffer.concat([Buffer.from(head), worker.body]),
      type: worker.type,
      immutable: false,
    });
  }
  return { files, build };
}

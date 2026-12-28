// The server as one file (decision 530): scripts/start.mjs makes it again after a change, scripts/release.mjs for a release.
export async function packServer(root, outfile) {
  const { build } = await import("esbuild");
  await build({
    absWorkingDir: root,
    entryPoints: ["server/src/main.ts"],
    outfile,
    bundle: true,
    platform: "node",
    format: "esm",
    target: "node24",
    // A native module: it loads its own binary from node_modules.
    external: ["better-sqlite3"],
    banner: {
      js: "import { createRequire as nodeRequire } from 'node:module'; const require = nodeRequire(import.meta.url);",
    },
    logLevel: "silent",
  });
}

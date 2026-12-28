// What the script that makes a release and the app that takes one in must agree on (scripts/release.mjs, server/src/update.ts).
const SYSTEMS = { win32: "windows", darwin: "macos" };
/** What a release's file is called. */
export const zipNameFor = (platform, arch) => `idea-tryouts-${SYSTEMS[platform] ?? platform}-${arch}.zip`;

/** Where in its folder a release has the Node it brings along; a copy of the source has none (decision 630). */
export const OWN_NODE = process.platform === "win32" ? "node/node.exe" : "node/node";

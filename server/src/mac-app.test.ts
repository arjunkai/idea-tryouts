import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { bring } from "../../scripts/mac/app.mjs";
import { MAC_INSIDE } from "../../scripts/release-parts.mjs";
import { standingIn, takeOutOfApp } from "./update";

let home: string;
beforeEach(() => {
  home = mkdtempSync(path.join(os.tmpdir(), "agent-city-mac-"));
});
afterEach(() => rmSync(home, { recursive: true, force: true }));

const program = (at: string, version: string): string => {
  mkdirSync(at, { recursive: true });
  writeFileSync(path.join(at, "release.json"), JSON.stringify({ version }));
  writeFileSync(path.join(at, "what.txt"), version);
  return at;
};
const copy = (from: string, to: string): void => cpSync(from, to, { recursive: true });
const closed = async (): Promise<boolean> => false;
const read = (...at: string[]): string => readFileSync(path.join(...at), "utf8");

describe("the Mac app puts its program into the person's Library", () => {
  const places = (version: string) => ({
    from: program(path.join(home, `Idea Tryouts ${version}.app`), version),
    to: path.join(home, "Library", "Idea Tryouts", "app"),
    copy,
    running: closed,
  });

  it("the first time, and leaves it alone the next", async () => {
    const p = places("1.0.1");
    expect(await bring(p)).toBe("new");
    expect(standingIn(p.to)).toEqual({ version: "1.0.1", packed: true });
    writeFileSync(path.join(p.to, "what.txt"), "touched");
    expect(await bring(p)).toBe("kept");
    expect(read(p.to, "what.txt")).toBe("touched");
  });

  it("a newer app takes the place, with the town and the keys, and the way back stays", async () => {
    const p = places("1.9.0");
    await bring(p);
    mkdirSync(path.join(p.to, "data"));
    writeFileSync(path.join(p.to, "data", "town"), "mine");
    writeFileSync(path.join(p.to, ".env"), "AGENT_CITY_PORT=1");
    expect(await bring({ ...places("1.10.0"), to: p.to })).toBe("newer");
    expect([read(p.to, "what.txt"), read(p.to, "data", "town")]).toEqual(["1.10.0", "mine"]);
    expect(read(p.to, ".env")).toBe("AGENT_CITY_PORT=1");
    expect(standingIn(`${p.to}.before`).version).toBe("1.9.0");
    expect(existsSync(path.join(`${p.to}.before`, "data"))).toBe(false);
    expect(JSON.parse(read(p.to, "data", "update.json"))).toMatchObject({
      ok: true,
      from: "1.9.0",
      to: "1.10.0",
    });
  });

  it("an older app never takes the place of what updated itself, nor any while the program runs", async () => {
    const p = places("1.10.0");
    await bring(p);
    expect(await bring({ ...places("1.9.0"), to: p.to })).toBe("kept");
    expect(await bring({ ...places("1.11.0"), to: p.to, running: async () => true })).toBe("later");
    expect(read(p.to, "what.txt")).toBe("1.10.0");
  });

  it("stays on the version the person went back to, until there is a newer app (654)", async () => {
    const p = places("1.9.0");
    await bring(p);
    mkdirSync(path.join(p.to, "data"));
    const note = { ok: true, from: "1.10.0", to: "1.9.0", back: true };
    writeFileSync(path.join(p.to, "data", "update.json"), JSON.stringify(note));
    expect(await bring({ ...places("1.10.0"), to: p.to })).toBe("kept");
    expect(await bring({ ...places("1.11.0"), to: p.to })).toBe("newer");
  });

  it("touches nothing that isn't its own", async () => {
    const p = places("1.0.1");
    mkdirSync(p.to, { recursive: true });
    writeFileSync(path.join(p.to, "letters.txt"), "somebody's");
    await expect(bring(p)).rejects.toThrow(/Something else/);
    expect(read(p.to, "letters.txt")).toBe("somebody's");
  });
});

it("an update takes the program out of the Mac's app, and leaves any other release as it is", () => {
  const into = path.join(home, "next");
  program(path.join(into, MAC_INSIDE), "1.0.2");
  mkdirSync(path.join(into, MAC_INSIDE, "server", "dist"), { recursive: true });
  takeOutOfApp(into);
  expect(standingIn(into)).toEqual({ version: "1.0.2", packed: true });
  expect(existsSync(path.join(into, "server", "dist"))).toBe(true);
  expect(existsSync(path.join(into, "Idea Tryouts.app"))).toBe(false);
  takeOutOfApp(into);
  expect(read(into, "what.txt")).toBe("1.0.2");
});

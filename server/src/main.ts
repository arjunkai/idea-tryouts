import { spawn } from "node:child_process";
import os from "node:os";
import path from "node:path";
import { awakeChoice } from "@agent-city/shared";
import { AUTOPLAY_STOPPED, CHECK_EVERY_MS, watchStart, watchStep } from "./api/lifecycle";
import { buildServer } from "./api/server";
import { createApp } from "./app";
import { BACKUPS_KEPT, backUpWorld, backupDirIn, copyTroubleSaid, listCopies, restoreWorld } from "./backup";
import { loadConfig, loadDotEnv, REPO_ROOT, readEnv } from "./config";
import { frontDoor } from "./frontdoor";
import { packedBuild } from "./kept-state";
import { checkTown, type Place, whyNotOpened } from "./opening";
import { KeepAwake, openPowerSettings, readPower, whoSlept } from "./power";
import { ClaudeCliProvider } from "./providers/claude-cli";
import { clearRunning, noteRunning, openElsewhere } from "./running";
import { LOOK_EVERY_MS, noteSleep, sleptBetween } from "./slept";
import { startMenu } from "./start-menu";
import { CannotSave, TROUBLE_SAID, troubleKind, unlessTrouble } from "./trouble";
import { clearSwaps, standingIn, Updates } from "./update";

/**
 * Start the API server.
 *
 *   npm run dev        every enabled tower (Vite serves the dashboard)
 *   npm run dev:mock   the practice tower only, real providers off
 *   npm start          the built dashboard from this server, on one port (scripts/start.mjs)
 *
 * Binds to 127.0.0.1 only. The port comes from AGENT_CITY_PORT (default 8787).
 * AGENT_CITY_DASHBOARD=1 serves client/dist (or the folder it names).
 * AGENT_CITY_CLOSE_WITH_WINDOWS=1 ends the server once its windows have closed (api/lifecycle.ts).
 */
function say(text: string): void {
  // A timestamp on every line: the one-click start writes these to data/app.log, which is
  // where "why did it close?" gets answered afterwards.
  const d = new Date();
  const two = (n: number): string => String(n).padStart(2, "0");
  const at = `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}:${two(d.getMinutes())}:${two(d.getSeconds())}`;
  process.stdout.write(`${at} ${text}\n`);
}

/**
 * Windows: Edge gives an app window a 32 px icon, which the taskbar stretches, and groups it under
 * Edge. A hidden helper gives each Idea Tryouts window its own taskbar button and sharp icons
 * (scripts/window-icon.ps1). It runs as this process's child, ends when this process does, and
 * each server has one of its own. Not detached: PowerShell started with no console quits at once.
 */
function keepWindowIcons(port: number): void {
  const script = path.join(REPO_ROOT, "scripts", "window-icon.ps1");
  const args = ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", script];
  args.push("-Port", String(port), "-ServerPid", String(process.pid));
  const helper = spawn("powershell", args, { cwd: os.homedir(), windowsHide: true, stdio: "ignore" });
  helper.on("error", () => say("the window icon helper didn't start; windows keep Edge's icon"));
  helper.unref();
  process.on("exit", () => helper.kill());
}

const placeOf = (dataDir: string): Place => ({ dataDir, copies: backupDirIn(dataDir), root: REPO_ROOT });

/** Started only to see whether it can run here and read this town (update.ts): it changes nothing and ends. */
function onlyCheck(): void {
  const env = readEnv();
  loadConfig();
  checkTown(placeOf(env.dataDir));
  process.stdout.write(`${JSON.stringify({ ok: true, version: standingIn(REPO_ROOT).version })}\n`);
  process.exit(0);
}

async function main(): Promise<void> {
  // Keys for the cloud towers live in .env at the repository root.
  loadDotEnv();
  if (process.argv.includes("--check")) return onlyCheck();
  const env = readEnv();
  const mockOnly = process.env.AGENT_CITY_MOCK_ONLY === "1";
  const dashboard = process.env.AGENT_CITY_DASHBOARD;
  const dashboardDir =
    dashboard === undefined || dashboard === "" || dashboard === "0"
      ? undefined
      : dashboard === "1"
        ? path.join(REPO_ROOT, "client", "dist")
        : path.resolve(dashboard);
  const elsewhere = await openElsewhere(env.dataDir);
  if (elsewhere !== null)
    throw new Error(
      `This town is already open in another copy of Idea Tryouts, on port ${elsewhere}. Use that one, or close it first.`,
    );
  // Practice towns are not copied, so one that has gone is simply made again.
  if (!mockOnly) checkTown(placeOf(env.dataDir));
  // The port first: scripts/start.mjs opens the window as soon as somebody is at the door.
  const door = await frontDoor(env.port);
  const app = createApp({ env, keepState: packedBuild() ?? undefined });
  // A file marked read-only opens like any other, and then each thing done in the town fails.
  if (!app.store.canSave()) throw new CannotSave(app.store.trouble ?? "refused");
  // Told apart from a test's own copy: only a real start asks GitHub, and practice never does.
  const updates: Updates | null = mockOnly
    ? null
    : new Updates({
        root: REPO_ROOT,
        dataDir: env.dataDir,
        busy: () => presence.busy() || autoplay.running,
        copy: () =>
          backUpWorld({
            sqlite: app.open.sqlite,
            dir: backupDirIn(env.dataDir),
            now: Date.now(),
            everyMs: 0,
            keep: BACKUPS_KEPT + 1,
          }),
        restore: async (stamp) => {
          const copy = listCopies(backupDirIn(env.dataDir)).find((c) => c.stamp === stamp);
          if (copy) await restoreWorld({ dataDir: env.dataDir, copy, now: Date.now() });
        },
        close: (then) => stop("a new version takes its place", then),
        say,
        // A test's own release page, on this computer only.
        ...(/^http:\/\/127\.0\.0\.1:\d+\//.test(process.env.AGENT_CITY_UPDATE_URL ?? "")
          ? { url: process.env.AGENT_CITY_UPDATE_URL }
          : {}),
      });
  const { server, autoplay, presence, trouble } = await buildServer(app, {
    ...(updates ? { updates } : {}),
    mockOnly,
    dashboardDir,
    say,
    serverFactory: door.serverFactory,
    fitAfterMs: 15_000,
    power: { read: () => readPower(), open: () => openPowerSettings() },
    ...(mockOnly ? {} : { startMenu: startMenu(REPO_ROOT) }),
  });
  const awake = new KeepAwake();
  // A disk that takes nothing must not end the app: what failed has not happened, and the windows say so.
  process.on("uncaughtException", (err) => {
    const kind = troubleKind(err);
    if (kind !== null) return say(`couldn't save: ${TROUBLE_SAID[kind]}`);
    process.stderr.write(`${err instanceof Error ? (err.stack ?? err.message) : String(err)}\n`);
    process.exit(1);
  });
  let stopping = false;
  const stop = async (why: string, then?: () => void | Promise<void>): Promise<void> => {
    if (stopping) return;
    stopping = true;
    say(`closing: ${why}`);
    clearRunning(env.dataDir);
    awake.stop();
    await server.close();
    await app.close();
    try {
      await then?.();
    } catch (err) {
      say(`after closing: ${err instanceof Error ? err.message : String(err)}`);
    }
    process.exit(0);
  };
  process.on("SIGINT", () => void stop("stopped from the terminal"));
  process.on("SIGTERM", () => void stop("asked to stop"));
  await server.listen({ host: "127.0.0.1", port: env.port });
  door.open();
  try {
    noteRunning(env.dataDir, env.port);
  } catch (err) {
    say(`couldn't note the port beside the town: ${err instanceof Error ? err.message : String(err)}`);
  }
  const mode = mockOnly
    ? " (practice tower only, real providers off)"
    : env.realProvidersOff
      ? " (real providers off)"
      : "";
  say(
    `Idea Tryouts server on http://127.0.0.1:${env.port}${mode}${dashboardDir ? ", serving the dashboard" : ""}`,
  );
  if (dashboardDir && process.platform === "win32") keepWindowIcons(env.port);
  if (updates) setTimeout(() => clearSwaps(), 30_000).unref();
  // A tower's limit sign comes down once its time has passed, also after a restart (UsageGate.sweep).
  unlessTrouble(() => {
    app.gate.sweep();
    app.gate.recheckCaps();
  });
  // A Claude tower its plan holds: is there room again? Free to ask, and only while it is shut.
  const lookAtPlan = (): void => {
    if (mockOnly || env.realProvidersOff) return;
    void app.gate
      .lookAtPlan(async (id) => {
        const provider = app.providers.get(id);
        return provider instanceof ClaudeCliProvider && provider.onPlan ? provider.readPlanUsage() : null;
      })
      .catch(() => undefined);
  };
  lookAtPlan();
  setInterval(() => {
    unlessTrouble(() => {
      app.gate.sweep();
      app.gate.recheckCaps();
    });
    lookAtPlan();
    void app.gate
      .lookAgain(async (id) => (await app.providers.get(id)?.health()) ?? null)
      .catch(() => undefined);
  }, 60_000).unref();

  // The hours the computer sleeps are not the round's.
  let looked = Date.now();
  setInterval(() => {
    const now = Date.now();
    const from = looked;
    looked = now;
    const gap = sleptBetween(from, now);
    if (gap === 0) return;
    void whoSlept(gap)
      .catch(() => null)
      .then((by) =>
        unlessTrouble(() => {
          const slept = noteSleep(app.store, from, now, by);
          if (slept)
            say(
              `the computer slept for ${Math.round(slept / 60_000)} min of the round${by ? `; ${by} asked` : ""}`,
            );
        }),
      );
  }, LOOK_EVERY_MS).unref();

  // Awake while there is work, unless the owner says otherwise (Settings, Sleep and closing).
  setInterval(() => {
    awake.look(!mockOnly && (presence.busy() || autoplay.running), awakeChoice(app.store.state.settings));
  }, 5_000).unref();

  // One copy of the world a day (decision 487), looked for soon after the start and every hour, so a
  // short visit makes one and an app left open for days does too. A copy that fails is said in the
  // log and never stops the app.
  const dir = backupDirIn(env.dataDir);
  const backUp = async (): Promise<void> => {
    try {
      const copy = await backUpWorld({
        sqlite: app.open.sqlite,
        dir,
        now: Date.now(),
      });
      if (copy) say(`copied the world: ${path.basename(copy.file)}, ${(copy.bytes / 1e6).toFixed(1)} MB`);
      trouble.copy(null);
    } catch (err) {
      say(`the world's daily copy failed: ${err instanceof Error ? err.message : String(err)}`);
      trouble.copy(copyTroubleSaid(err, dir, Date.now()));
    }
  };
  if (!mockOnly) {
    setTimeout(() => void backUp(), 30_000).unref();
    setInterval(() => void backUp(), 3_600_000).unref();
  }

  // At each start and once a day, and only while the owner wants to be told (Settings, Updates; decision 584).
  const askForNew = (): void => {
    if (updates && app.store.state.settings["update.tell"] !== false && updates.due()) void updates.look();
  };
  // Early: the box about it belongs to the opening of the app, not to the middle of something (637).
  setTimeout(askForNew, 1_000).unref();
  setInterval(askForNew, 3_600_000).unref();

  if (process.env.AGENT_CITY_CLOSE_WITH_WINDOWS === "1") {
    const watch = watchStart(Date.now());
    const timer = setInterval(() => {
      const result = watchStep(watch, {
        now: Date.now(),
        windows: presence.windows(),
        // An update as well: with its window closed it was cut off in the middle of the download, and nobody was told (649).
        busy: presence.busy() || (updates?.view().doing ?? null) !== null,
        autoplay: autoplay.running,
        phone: presence.phone(),
      });
      if (result.close) {
        clearInterval(timer);
        void stop(result.reason);
        return;
      }
      if (result.slept) say("woke after the computer slept");
      if (result.stopAutoplay) autoplay.stop(AUTOPLAY_STOPPED);
    }, CHECK_EVERY_MS);
  }
}

main().catch((err) => {
  const message = err instanceof Error ? err.message : String(err);
  const why = whyNotOpened(err, placeOf(readEnv().dataDir));
  if (why !== null) process.stderr.write(`${why}\n`);
  else if (/EADDRINUSE/.test(message)) {
    process.stderr.write(
      `Port ${readEnv().port} is in use. Stop the other server, or set AGENT_CITY_PORT to another port.\n`,
    );
  } else {
    process.stderr.write(`${err instanceof Error ? (err.stack ?? message) : message}\n`);
  }
  process.exit(1);
});

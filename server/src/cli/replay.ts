import { parseArgs } from "node:util";
import { readEnv } from "../config";
import { FIXTURE_NAMES } from "../game/fixtures";
import { startReplay } from "../game/replay";

/**
 * Play a recorded fixture back through the server.
 *
 *   npm run replay -- season-one               at 20 times recorded speed
 *   npm run replay -- season-one --speed 60 --from 9
 *   npm run replay -- cloud-towers --speed 5
 *
 * Starts the API server on its usual port and the dashboard beside it, in a
 * throwaway world. No model is called. Stop `npm run dev` first: both use
 * the same ports.
 */
async function main(): Promise<void> {
  const { values, positionals } = parseArgs({
    options: { speed: { type: "string", default: "20" }, from: { type: "string" } },
    allowPositionals: true,
  });
  const name = positionals[0] ?? "season-one";
  if (!(FIXTURE_NAMES as readonly string[]).includes(name)) {
    process.stderr.write(`There is no fixture called "${name}". Try one of: ${FIXTURE_NAMES.join(", ")}.\n`);
    process.exit(1);
  }
  const speed = values.speed === "max" ? Number.POSITIVE_INFINITY : Math.max(0.1, Number(values.speed) || 20);
  const env = readEnv();
  const replay = await startReplay({
    name,
    speed,
    fromRound: values.from ? Number(values.from) : undefined,
    log: (line) => process.stdout.write(`${line}\n`),
  });
  await replay.server.listen({ host: "127.0.0.1", port: env.port });
  process.stdout.write(
    `Replaying ${name} (${replay.events.length} events) on http://127.0.0.1:${env.port}, ${Number.isFinite(speed) ? `${speed} times recorded speed` : "all at once"}.\n`,
  );
  const stop = async (): Promise<void> => {
    await replay.close();
    process.exit(0);
  };
  process.on("SIGINT", () => void stop());
  process.on("SIGTERM", () => void stop());
}

main().catch((err) => {
  const message = err instanceof Error ? err.message : String(err);
  process.stderr.write(
    /EADDRINUSE/.test(message)
      ? `Port ${readEnv().port} is in use. Stop the other server, or set AGENT_CITY_PORT to another port.\n`
      : `${message}\n`,
  );
  process.exit(1);
});

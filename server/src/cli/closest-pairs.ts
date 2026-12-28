import { parseArgs } from "node:util";
import { type IdeaState, ideaCoreText } from "@agent-city/shared";
import { createApp } from "../app";
import { readEnv } from "../config";
import { hashEmbed } from "../providers/mock";
import { cosine } from "../providers/types";
import { RoundRunner } from "../round/run";
import { refuseIfOpen } from "../running";

/**
 * Calibrate duplicate thresholds: print the closest pairs of ideas for an
 * embedder, so the merge line and the middle band in config/embedders.json
 * can be set from real rounds.
 *
 *   npm run closest-pairs                          ideas in the saved world, local embedder if Ollama is up
 *   npm run closest-pairs -- --embedder mock-hash  the hashed embedder
 *   npm run closest-pairs -- --practice 3          three practice rounds in a throwaway world
 */
async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      embedder: { type: "string" },
      practice: { type: "string" },
      top: { type: "string", default: "15" },
    },
  });
  const out = (line: string): void => void process.stdout.write(`${line}\n`);
  const practice = values.practice ? Number(values.practice) : 0;
  if (practice === 0) await refuseIfOpen(readEnv().dataDir);
  const app = createApp({
    newTown: {},
    dbFile: practice > 0 ? ":memory:" : undefined,
    env: { realProvidersOff: true },
  });
  if (practice > 0) {
    const runner = new RoundRunner(app);
    for (let i = 0; i < practice; i++) await runner.run({ towers: ["mock"] });
  }
  const ideas = Object.values(app.store.state.ideas) as IdeaState[];
  if (ideas.length < 2) {
    out("Fewer than two ideas in this world. Run a round first, or use --practice 3.");
    await app.close();
    return;
  }
  const ollama = app.providers.get("ollama");
  const wantLocal = values.embedder
    ? values.embedder === "embeddinggemma"
    : (await ollama?.health())?.ok === true;
  const texts = ideas.map((i) => ideaCoreText(i.original));
  let embedder = "mock-hash";
  let vectors = texts.map(hashEmbed);
  if (wantLocal && ollama?.embed) {
    try {
      vectors = await ollama.embed(texts);
      embedder = "embeddinggemma";
    } catch (err) {
      out(
        `The local embedder didn't answer, so the hashed one was used. ${err instanceof Error ? err.message : ""}`,
      );
    }
  }
  const pairs: Array<{ a: IdeaState; b: IdeaState; similarity: number }> = [];
  for (let i = 0; i < ideas.length; i++) {
    for (let j = i + 1; j < ideas.length; j++) {
      pairs.push({
        a: ideas[i] as IdeaState,
        b: ideas[j] as IdeaState,
        similarity: cosine(vectors[i] as number[], vectors[j] as number[]),
      });
    }
  }
  pairs.sort((x, y) => y.similarity - x.similarity);
  const current = app.config.embedders[embedder];
  out(`Embedder: ${embedder}. ${ideas.length} ideas, ${pairs.length} pairs.`);
  if (current) out(`Thresholds now: merge at ${current.merge}, ask a model from ${current.middle}.`);
  const sims = pairs.map((p) => p.similarity).sort((x, y) => x - y);
  const q = (f: number): string => (sims[Math.floor((sims.length - 1) * f)] ?? 0).toFixed(2);
  out(`Similarity: median ${q(0.5)}, 90th percentile ${q(0.9)}, 99th ${q(0.99)}, highest ${q(1)}.`);
  out("");
  for (const pair of pairs.slice(0, Number(values.top))) {
    const merged = pair.b.mergedInto === pair.a.id || pair.a.mergedInto === pair.b.id ? "  (merged)" : "";
    out(`${pair.similarity.toFixed(2)}  ${pair.a.original.title}  |  ${pair.b.original.title}${merged}`);
    out(`      ${pair.a.original.oneLiner}`);
    out(`      ${pair.b.original.oneLiner}`);
  }
  out("");
  out("Read down the list: put the merge line just above the last pair that is plainly the same idea,");
  out("and the middle band's lower edge just below the first pair you would call different.");
  out("Then set them in config/embedders.json.");
  await app.close();
}

main().catch((err) => {
  process.stderr.write(`${err instanceof Error ? (err.stack ?? err.message) : String(err)}\n`);
  process.exitCode = 1;
});

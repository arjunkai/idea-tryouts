import { createHash } from "node:crypto";
import { existsSync, readFileSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { type IdeaState, ideaCoreText } from "@agent-city/shared";
import { z } from "zod";
import { cosine } from "../providers/types";
import type { EvidenceContext } from "./run";

/**
 * Stage B: reference cases (docs/grading-design.md items 5 and 7). The most
 * similar real products from a local corpus, with how they turned out, and
 * an "already exists" flag when the nearest one is very close.
 *
 * The corpus is built by the Grader lab from the benchmark sources and
 * stays in `data/ideabench/` (never committed: the licences are unclear).
 * Similar cases add about one point over random ones, so the row is "thin".
 */

export const CorpusCase = z.object({
  id: z.string(),
  source: z.string(),
  title: z.string(),
  summary: z.string(),
  outcome: z.string(),
  success: z.boolean().nullable(),
  date: z.string().nullable(),
});
export type CorpusCase = z.infer<typeof CorpusCase>;

export function corpusFile(dataDir: string): string {
  return path.join(dataDir, "ideabench", "corpus.jsonl");
}

const loaded = new Map<string, { stamp: string; cases: CorpusCase[] }>();

/** A fingerprint of some text, for telling whether a file's content has changed. */
const fingerprint = (text: string): string => createHash("sha256").update(text).digest("hex").slice(0, 16);

/** The reference corpus, or an empty list when the lab hasn't built one. */
export function loadCorpus(dataDir: string): CorpusCase[] {
  const file = corpusFile(dataDir);
  if (!existsSync(file)) return [];
  // The file's size and time say whether to read it again; the length alone would miss a rebuild
  // that happened to come out the same size.
  const stat = statSync(file);
  const stamp = `${stat.size}|${stat.mtimeMs}`;
  const hit = loaded.get(file);
  if (hit && hit.stamp === stamp) return hit.cases;
  const text = readFileSync(file, "utf8");
  const cases: CorpusCase[] = [];
  for (const line of text.split("\n")) {
    if (line.trim().length === 0) continue;
    try {
      const parsed = CorpusCase.safeParse(JSON.parse(line));
      if (parsed.success) cases.push(parsed.data);
    } catch {
      // A broken line in a local data file is skipped, not fatal.
    }
  }
  loaded.set(file, { stamp, cases });
  return cases;
}

/**
 * The corpus as vectors. Embedding a few thousand cases takes a minute or two on the GPU, so the
 * local embedder's vectors are kept in a file beside the corpus and reused until it changes.
 */
async function corpusVectors(
  ctx: EvidenceContext,
  corpus: readonly CorpusCase[],
  practice: boolean,
): Promise<{ vectors: number[][]; embedder: string }> {
  const texts = corpus.map((c) => `${c.title}. ${c.summary}`);
  if (practice || !ctx.ollamaUp) return ctx.embed(texts, practice);
  const file = path.join(ctx.app.env.dataDir, "ideabench", "corpus.embeddinggemma.f32");
  const meta = `${file}.json`;
  // The stored vectors belong to these exact cases, in this order.
  const stamp = `${corpus.length}|${fingerprint(texts.join("\n"))}`;
  if (existsSync(file) && existsSync(meta)) {
    try {
      const info = JSON.parse(readFileSync(meta, "utf8")) as { stamp: string; dims: number };
      const raw = info.stamp === stamp ? readFileSync(file) : null;
      // A file cut short (a stopped write) is rebuilt, not read past its end.
      if (raw && info.dims > 0 && raw.byteLength === corpus.length * info.dims * 4) {
        const floats = new Float32Array(raw.buffer, raw.byteOffset, raw.byteLength / 4);
        const vectors = corpus.map((_, i) => Array.from(floats.subarray(i * info.dims, (i + 1) * info.dims)));
        return { vectors, embedder: "embeddinggemma" };
      }
    } catch {
      // An unreadable cache is rebuilt.
    }
  }
  const fresh = await ctx.embed(texts, false);
  if (fresh.vectors.length === corpus.length && fresh.embedder === "embeddinggemma") {
    const dims = fresh.vectors[0]?.length ?? 0;
    const floats = new Float32Array(corpus.length * dims);
    fresh.vectors.forEach((v, i) => {
      floats.set(v, i * dims);
    });
    writeFileSync(file, Buffer.from(floats.buffer));
    writeFileSync(meta, JSON.stringify({ stamp, dims }));
  }
  return fresh;
}

export async function runReferenceStage(ctx: EvidenceContext, ideas: readonly IdeaState[]): Promise<void> {
  const corpus = loadCorpus(ctx.app.env.dataDir);
  for (const practice of [false, true]) {
    // Done once per idea, and again when the corpus has changed since.
    // ... or when a real idea's cases were found with the practice embedder while Ollama was down.
    const group = ideas.filter(
      (i) =>
        i.mock === practice &&
        (i.evidence.reference === null ||
          i.evidence.reference.corpusSize !== corpus.length ||
          (!practice && ctx.ollamaUp && i.evidence.reference.embedder === "mock-hash")),
    );
    if (group.length === 0) continue;
    if (corpus.length === 0) {
      for (const idea of group) {
        ctx.emit({
          type: "evidence.reference_found",
          actorId: idea.agentId,
          towerId: idea.towerId,
          payload: {
            ideaId: idea.id,
            corpusSize: 0,
            embedder: "none",
            cases: [],
            alreadyExists: false,
            practice,
          },
        });
      }
      continue;
    }
    const cases = await corpusVectors(ctx, corpus, practice);
    const own = await ctx.embed(
      group.map((i) => ideaCoreText(i.neutral ?? i.current)),
      practice,
    );
    if (cases.vectors.length !== corpus.length || own.vectors.length !== group.length) continue;
    const existsAt = ctx.app.config.embedders[cases.embedder]?.exists ?? ctx.app.grading.alreadyExistsAt;
    group.forEach((idea, n) => {
      const scored = corpus
        .map((c, i) => ({ c, similarity: cosine(own.vectors[n] as number[], cases.vectors[i] as number[]) }))
        .sort((a, b) => b.similarity - a.similarity)
        .slice(0, ctx.app.grading.referenceCases);
      ctx.emit({
        type: "evidence.reference_found",
        actorId: idea.agentId,
        towerId: idea.towerId,
        payload: {
          ideaId: idea.id,
          corpusSize: corpus.length,
          embedder: cases.embedder,
          cases: scored.map(({ c, similarity }) => ({
            source: c.source,
            title: c.title,
            summary: c.summary.slice(0, 220),
            outcome: c.outcome,
            success: c.success,
            similarity: Math.round(similarity * 1000) / 1000,
            date: c.date,
          })),
          alreadyExists: (scored[0]?.similarity ?? 0) >= existsAt,
          practice,
        },
      });
    });
  }
}

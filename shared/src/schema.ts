import { z } from "zod";
import { CAP_TOLERANCE, capOf } from "./idea";
import { hash32 } from "./rng";

/**
 * The JSON Schema a model is given for a structured call. Built from the Zod
 * schema's input side, with the real length caps (not the tolerant ones),
 * every property required and no extra properties, which is what strict
 * structured-output modes expect. The Zod schema still validates the reply.
 */
export function toModelJsonSchema(schema: z.ZodType): Record<string, unknown> {
  const json = z.toJSONSchema(schema, {
    io: "input",
    unrepresentable: "any",
    override: (ctx) => {
      const cap = capOf(ctx.zodSchema as object);
      if (cap !== undefined) ctx.jsonSchema.maxLength = cap;
    },
  }) as Record<string, unknown>;
  delete json.$schema;
  tighten(json);
  return json;
}

/** Characters a token covers at the least, in the answers' kind of text (cautious: English runs near 4). */
const CHARS_PER_TOKEN = 2.5;

/**
 * The most output tokens an answer to this schema could need, with room to spare, or null when
 * the schema leaves something unbounded (a string with no cap, a list with no limit). It is a
 * guard against a runaway answer, not a target: every string at its tolerance, every list full,
 * then a quarter more and 64 tokens (research 68, fix 6). Output is nearly all of a local call's
 * time, and an uncapped answer can run to the whole context.
 */
export function outputTokenCap(schema: Record<string, unknown>): number | null {
  const defs = (schema.$defs ?? schema.definitions ?? {}) as Record<string, unknown>;
  const words = (text: string): number => Math.ceil(text.length / CHARS_PER_TOKEN);
  const size = (node: unknown, depth: number): number | null => {
    if (depth > 20 || node === null || typeof node !== "object") return null;
    const n = node as Record<string, unknown>;
    if (typeof n.$ref === "string") {
      const name = n.$ref.split("/").pop() ?? "";
      return size(defs[name], depth + 1);
    }
    const options = (n.anyOf ?? n.oneOf) as unknown[] | undefined;
    if (Array.isArray(options)) {
      let most = 0;
      for (const option of options) {
        const s = size(option, depth + 1);
        if (s === null) return null;
        most = Math.max(most, s);
      }
      return most;
    }
    if (Array.isArray(n.enum)) return 2 + Math.max(1, ...n.enum.map((v) => words(JSON.stringify(v))));
    if (n.const !== undefined) return 2 + words(JSON.stringify(n.const));
    const type = Array.isArray(n.type) ? n.type.find((t) => t !== "null") : n.type;
    switch (type) {
      case "string":
        return typeof n.maxLength === "number"
          ? 2 + words("x".repeat(Math.ceil(n.maxLength * CAP_TOLERANCE)))
          : null;
      case "number":
      case "integer":
        return 8;
      case "boolean":
      case "null":
        return 2;
      case "array": {
        if (typeof n.maxItems !== "number") return null;
        const item = size(n.items, depth + 1);
        return item === null ? null : 2 + n.maxItems * (item + 1);
      }
      case "object": {
        // Keys the form doesn't name (a record) can come in any number: no bound.
        const extra = n.additionalProperties;
        if ((extra !== undefined && extra !== false) || n.patternProperties !== undefined) return null;
        let total = 2;
        for (const [key, value] of Object.entries((n.properties ?? {}) as Record<string, unknown>)) {
          const s = size(value, depth + 1);
          if (s === null) return null;
          total += words(key) + 3 + s;
        }
        return total;
      }
      default:
        return null;
    }
  };
  const total = size(schema, 0);
  return total === null ? null : Math.ceil(total * 1.25) + 64;
}

function tighten(node: unknown): void {
  if (Array.isArray(node)) {
    for (const item of node) tighten(item);
    return;
  }
  if (node === null || typeof node !== "object") return;
  const obj = node as Record<string, unknown>;
  if (obj.type === "object" && obj.properties && typeof obj.properties === "object") {
    obj.required = Object.keys(obj.properties as object);
    obj.additionalProperties = false;
    delete obj.propertyNames;
  }
  for (const value of Object.values(obj)) tighten(value);
}

/**
 * A smallest valid-looking instance of a JSON Schema: first enum value, minimum
 * numbers, strings long enough for `minLength`. The fake Ollama server and the
 * fake Claude CLI answer with it, so tests exercise real parsing and
 * validation without a model. With a `salt` (say, the persona's name) the
 * strings differ from one caller to the next, so four agents don't all hand in
 * the same idea.
 */
const FILLER = [
  "ferry",
  "ladder",
  "bakery",
  "choir",
  "kettle",
  "tailor",
  "harbour",
  "orchard",
  "lantern",
  "pigeon",
  "quarry",
  "saddle",
  "thimble",
  "umbrella",
  "violin",
  "walnut",
  "anchor",
  "bicycle",
  "candle",
  "drum",
  "engine",
  "fiddle",
  "garden",
  "hammer",
  "island",
  "jacket",
  "kitchen",
  "lemon",
  "market",
  "needle",
  "oven",
  "pencil",
  "quilt",
  "river",
  "station",
  "ticket",
  "village",
  "window",
  "yard",
  "zipper",
];

export function minimalInstance(schema: unknown, hint = "sample", salt = ""): unknown {
  if (schema === null || typeof schema !== "object") return null;
  const s = schema as Record<string, unknown>;
  if (Array.isArray(s.enum) && s.enum.length > 0) return s.enum[0];
  if ("const" in s) return s.const;
  if (Array.isArray(s.anyOf) && s.anyOf.length > 0) return minimalInstance(s.anyOf[0], hint, salt);
  if (Array.isArray(s.oneOf) && s.oneOf.length > 0) return minimalInstance(s.oneOf[0], hint, salt);
  const type = Array.isArray(s.type) ? s.type[0] : s.type;
  switch (type) {
    case "object": {
      const out: Record<string, unknown> = {};
      const props = (s.properties ?? {}) as Record<string, unknown>;
      for (const [key, child] of Object.entries(props)) out[key] = minimalInstance(child, key, salt);
      return out;
    }
    case "array": {
      const min = typeof s.minItems === "number" ? s.minItems : 0;
      const items: unknown[] = [];
      for (let i = 0; i < min; i++) items.push(minimalInstance(s.items, `${hint} ${i + 1}`, salt));
      return items;
    }
    case "string": {
      const min = typeof s.minLength === "number" ? s.minLength : 1;
      const max = typeof s.maxLength === "number" ? s.maxLength : 200;
      const word = (n: number): string => FILLER[hash32(`${salt}|${hint}|${n}`) % FILLER.length] as string;
      let text = salt
        ? `${word(1)} ${word(2)} ${word(3)} ${word(4)} ${word(5)} ${word(6)}`
        : `A plain ${hint} line for a test`;
      while (text.length < min) text += " and a few more words";
      return text.slice(0, Math.max(min, Math.min(max, text.length)));
    }
    case "integer":
    case "number": {
      const min = typeof s.minimum === "number" ? s.minimum : 0;
      return min;
    }
    case "boolean":
      return false;
    case "null":
      return null;
    default:
      return hint;
  }
}

import { createWriteStream, renameSync, rmSync } from "node:fs";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";

/**
 * Limits for what the Grader lab downloads. The files come from public hosts the app doesn't
 * control, so a changed page or a hostile file must not fill the disk or the memory: a download
 * stops at a size, is kept only when it finished, and a line too long to be a record is skipped.
 */

/** One Kickstarter monthly file is about 120 MB; four times that is not a Kickstarter file. */
export const MAX_DOWNLOAD_BYTES = 500 * 1024 * 1024;
/** Decompressed, the same file is a few GB of JSON lines. */
export const MAX_UNPACKED_BYTES = 8 * 1024 ** 3;
/** One project record is a few KB. */
export const MAX_LINE_BYTES = 1024 * 1024;

/** Where the Kickstarter page may send the download: Web Robots' own site and its S3 bucket. */
export function kickstarterUrlAllowed(url: string): boolean {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "https:") return false;
    const host = parsed.hostname.toLowerCase();
    return (
      host === "webrobots.io" ||
      host.endsWith(".webrobots.io") ||
      // Theirs alone: anybody can have a bucket at Amazon.
      (host === "s3.amazonaws.com" && parsed.pathname.startsWith("/weruns/")) ||
      /^weruns\.s3[a-z0-9.-]*\.amazonaws\.com$/.test(host)
    );
  } catch {
    return false;
  }
}

/** A pass-through that fails once more than `max` bytes have gone by. */
export function byteLimit(max: number, what: string): Transform {
  let seen = 0;
  return new Transform({
    transform(chunk: Buffer, _encoding, done) {
      seen += chunk.length;
      if (seen > max) done(new Error(`${what} passed ${Math.round(max / 1024 / 1024)} MB and was stopped.`));
      else done(null, chunk);
    },
  });
}

/**
 * Download to `file` through a size limit. The bytes go to `file.part` first and take the real
 * name only when the download finished, so a cut-off file is never read as a whole one later.
 */
export async function downloadTo(
  url: string,
  file: string,
  options: { timeoutMs: number; maxBytes?: number; fetch?: typeof fetch },
): Promise<boolean> {
  const part = `${file}.part`;
  try {
    const response = await (options.fetch ?? fetch)(url, { signal: AbortSignal.timeout(options.timeoutMs) });
    if (!response.ok || !response.body) return false;
    await pipeline(
      Readable.fromWeb(response.body as never),
      byteLimit(options.maxBytes ?? MAX_DOWNLOAD_BYTES, "The download"),
      createWriteStream(part),
    );
    renameSync(part, file);
    return true;
  } catch {
    rmSync(part, { force: true });
    return false;
  }
}

/**
 * The lines of a stream, as text. A line longer than `maxLine` bytes is skipped rather than held
 * in memory, and the whole stream stops past `maxTotal` bytes.
 */
export async function* boundedLines(
  input: AsyncIterable<Buffer | string>,
  maxLine = MAX_LINE_BYTES,
  maxTotal = MAX_UNPACKED_BYTES,
): AsyncGenerator<string> {
  let total = 0;
  let pending: Buffer[] = [];
  let pendingBytes = 0;
  let skipping = false;
  for await (const raw of input) {
    const chunk = typeof raw === "string" ? Buffer.from(raw, "utf8") : raw;
    total += chunk.length;
    if (total > maxTotal) throw new Error(`The file passed ${Math.round(maxTotal / 1024 ** 3)} GB unpacked.`);
    let start = 0;
    for (let at = chunk.indexOf(10); at !== -1; at = chunk.indexOf(10, start)) {
      if (!skipping && pendingBytes + (at - start) <= maxLine) {
        pending.push(chunk.subarray(start, at));
        yield Buffer.concat(pending).toString("utf8").replace(/\r$/, "");
      }
      pending = [];
      pendingBytes = 0;
      skipping = false;
      start = at + 1;
    }
    if (start < chunk.length && !skipping) {
      pendingBytes += chunk.length - start;
      if (pendingBytes > maxLine) {
        skipping = true;
        pending = [];
        pendingBytes = 0;
      } else pending.push(chunk.subarray(start));
    }
  }
  if (!skipping && pendingBytes > 0) yield Buffer.concat(pending).toString("utf8").replace(/\r$/, "");
}

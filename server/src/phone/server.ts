import { NOTE_MAX, phoneView } from "@agent-city/shared";
import Fastify, { type FastifyInstance, type FastifyRequest } from "fastify";
import { z } from "zod";
import { idsAreSafe } from "../api/ids";
import type { App } from "../app";
import { localDay } from "../day";
import type { Tryouts } from "../tryout";
import { PHONE_LAPSES_MS, type PhoneAccess, phoneKind } from "./access";
import { PHONE_CSP, type PhoneFile } from "./files";

/**
 * The phone's own server (research 101): a second listener on 127.0.0.1 with the few routes below, reached
 * only through Tailscale Serve on this machine. The dashboard's server is never served to a phone, so keys,
 * settings, history, towers and staff are not refused here: they are not here.
 *
 * Serve is a program on this computer, so every request comes from 127.0.0.1. That is never permission.
 * Each request is checked for the paired address, for not being public, for the owner's Tailscale
 * account and for a paired phone's token, and one that writes for coming from the page itself.
 *
 * Nothing here starts a round or calls a model: a note is kept, a thumb is noted, an answer is counted, a
 * round is stopped.
 */

export const PHONE_COOKIE = "__Host-agent-city-phone";
/** Requests one phone may make in a minute: a person counting fast makes about forty. */
const REQUESTS_A_MINUTE = 240;
/** Notes that may wait at once. */
const NOTES_MOST = 100;

const id = z.string().regex(/^[a-z0-9][a-z0-9-]{7,63}$/);
const NoteBody = z.object({
  noteId: id,
  kind: z.enum(["question", "idea"]),
  text: z.string().max(NOTE_MAX * 2),
});
const PairBody = z.object({ code: z.string().max(40) });
const Thumb = z.enum(["up", "down", "none"]);
/** `was`: the thumbs this phone knows of. A phone's clock may be wrong, so what it last saw says what is newer. */
const VoteBody = z.object({ vote: Thumb, was: z.array(Thumb).max(3).optional() });
const CountBody = z.object({
  countId: id,
  criterion: z.number().int().min(0).max(3),
  answer: z.enum(["yes", "no", "undone"]),
});
const StopBody = z.object({ roundId: z.string().max(160) });

/** A question is a brief, so it is no longer than one. */
const LONGEST = { question: 400, idea: NOTE_MAX } as const;

/** Text as a person writes it: no control characters, nothing that turns the line's direction, no half letters. */
export function cleanNote(text: string): string {
  return (
    text
      .replace(/\p{Surrogate}/gu, " ")
      .replace(/\r\n?/g, "\n")
      // biome-ignore lint/suspicious/noControlCharactersInRegex: taking them out is the point.
      .replace(/[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u200e\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g, " ")
      .trim()
  );
}

/** Why a request is not answered, for the log; the phone is told one sentence whatever it is. */
export type Refusal = "off" | "address" | "public" | "not https" | "account" | "another site";

export function refusal(
  request: { method: string; url: string; headers: Readonly<Record<string, string | string[] | undefined>> },
  access: Pick<PhoneAccess, "on" | "address" | "loginFits">,
): Refusal | null {
  const { headers } = request;
  if (!access.on || access.address === null) return "off";
  // The Host the phone asked for. Another name that leads here (DNS rebinding) is not it, nor is 127.0.0.1.
  if (headers.host !== access.address) return "address";
  // Funnel puts a page on the public internet; Serve marks what came that way.
  if (headers["tailscale-funnel-request"] !== undefined) return "public";
  if (headers["x-forwarded-proto"] !== "https") return "not https";
  // Serve takes a sender's own copy of this off and writes the account the phone is signed in to.
  const login = headers["tailscale-user-login"];
  if (typeof login !== "string" || login === "" || login.length > 320 || !access.loginFits(login))
    return "account";
  const own = `https://${access.address}`;
  const reads = request.method === "GET" || request.method === "HEAD";
  if (headers.origin === undefined ? !reads : headers.origin !== own) return "another site";
  // A browser says who asked. Another page may lead here as a link does, and only to the page itself.
  const from = headers["sec-fetch-site"];
  const opened = reads && request.url === "/" && headers["sec-fetch-mode"] === "navigate";
  if (from !== undefined && from !== "same-origin" && from !== "none" && !opened) return "another site";
  return null;
}

function tokenIn(request: FastifyRequest): string | undefined {
  const found = (request.headers.cookie ?? "")
    .split(";")
    .map((part) => part.trim())
    .filter((part) => part.startsWith(`${PHONE_COOKIE}=`));
  return found.length === 1 ? found[0]?.slice(PHONE_COOKIE.length + 1) : undefined;
}

const cookie = (value: string, seconds: number): string =>
  `${PHONE_COOKIE}=${value}; Path=/; Max-Age=${seconds}; Secure; HttpOnly; SameSite=Strict`;

export interface PhoneServerOptions {
  app: App;
  access: PhoneAccess;
  files: ReadonlyMap<string, PhoneFile> | null;
  build: string | null;
  /** The dashboard's own stop, so the two can't differ. */
  stopRound: () => boolean;
  /** Counts an answer by the dashboard's own rules (`Tryouts`), so the two can't differ; null for a test there isn't. */
  answer: Tryouts["answer"];
  say: (text: string) => void;
}

export function buildPhoneServer(options: PhoneServerOptions): FastifyInstance {
  const { app, access, files, say } = options;
  const { store } = app;
  const server = Fastify({
    logger: false,
    bodyLimit: 16 * 1024,
    requestTimeout: 15_000,
    forceCloseConnections: true,
  });
  // Only JSON is read; a form or plain text from another page is not even parsed.
  server.removeContentTypeParser("text/plain");

  const lines = new Map<string, number>();
  /** The log has what happened and never what was written; a line that repeats stops after twenty. */
  const note = (text: string): void => {
    const times = (lines.get(text) ?? 0) + 1;
    lines.set(text, times);
    if (times <= 20) say(`phone: ${text}${times === 20 ? " (not said again)" : ""}`);
  };

  const asked = new Map<string, { minute: number; count: number }>();
  const tooMany = (who: string): boolean => {
    const minute = Math.floor(app.clock.now() / 60_000);
    const before = asked.get(who);
    const count = before?.minute === minute ? before.count + 1 : 1;
    asked.set(who, { minute, count });
    return count > REQUESTS_A_MINUTE;
  };

  /** What a phone may have before it is paired: the page's own files, and pairing. Everything else asks. */
  const open = new Set(["/p/pair", "/", ...(files?.keys() ?? [])]);
  server.addHook("onRequest", async (request, reply) => {
    reply
      .header("cache-control", "no-store")
      .header("content-security-policy", PHONE_CSP)
      .header("x-content-type-options", "nosniff")
      .header("referrer-policy", "no-referrer")
      .header("x-frame-options", "DENY")
      .header("cross-origin-resource-policy", "same-origin")
      .header("cross-origin-opener-policy", "same-origin");
    // Node reads the first of two Hosts; the program in front may have read the other.
    const hosts = request.raw.headersDistinct?.host?.length ?? 1;
    const why = hosts > 1 ? "address" : refusal(request, access);
    if (why !== null) {
      note(`refused (${why})`);
      return reply.code(403).send({ ok: false, reason: "This address answers the owner's own phone only." });
    }
    // By the route that will answer, never by the address as written: "/%70/view" is "/p/view" too.
    if (request.is404 || open.has(request.routeOptions.url ?? "")) return;
    const phone = access.phoneOf(tokenIn(request));
    if (phone === null) {
      note("refused (not paired)");
      return reply.code(401).header("set-cookie", cookie("", 0)).send({
        ok: false,
        reason: "This phone isn't paired. Make a code on your computer, then try again.",
      });
    }
    if (tooMany(phone.id)) return reply.code(429).send({ ok: false, reason: "Too fast. Try again soon." });
  });
  server.addHook("preValidation", async (request, reply) => {
    if (!request.is404 && !idsAreSafe(request.params, request.body))
      return reply.code(400).send({ ok: false, reason: "That isn't in this town. Reload, then try again." });
  });
  server.setNotFoundHandler((_request, reply) =>
    reply.code(404).send({ ok: false, reason: "There is nothing at that address." }),
  );
  server.setErrorHandler((error: { statusCode?: number }, _request, reply) => {
    const code = error.statusCode !== undefined && error.statusCode < 500 ? error.statusCode : 500;
    if (code === 500) note("a request failed");
    return reply.code(code).send({ ok: false, reason: "That didn't work. Try again." });
  });

  for (const [url, file] of files ?? [])
    server.get(url, async (_request, reply) =>
      reply
        .header("content-type", file.type)
        .header("cache-control", file.immutable ? "public, max-age=31536000, immutable" : "no-cache")
        .send(file.body),
    );
  if (files === null)
    server.get("/", async (_request, reply) =>
      reply
        .code(503)
        .type("text/plain; charset=utf-8")
        .send("The phone page isn't built. Start Idea Tryouts from its shortcut, then try again."),
    );

  server.post("/p/pair", async (request, reply) => {
    const body = PairBody.safeParse(request.body);
    const login = String(request.headers["tailscale-user-login"]);
    const paired = body.success
      ? access.pair(body.data.code, phoneKind(request.headers["user-agent"]), login)
      : null;
    if (!paired) {
      note("a code was refused");
      return reply.code(400).send({
        ok: false,
        reason: "That code didn't work. Check it, or make a new one on your computer.",
      });
    }
    say(`phone: paired ${paired.name}`);
    reply.header("set-cookie", cookie(paired.token, PHONE_LAPSES_MS / 1000));
    return { ok: true, name: paired.name };
  });

  /** Everything the phone draws, in one answer. `seq` in the address leaves out what it already has. */
  server.get("/p/view", async (request, reply) => {
    const { seq } = z.object({ seq: z.coerce.number().optional().catch(undefined) }).parse(request.query);
    const now = app.clock.now();
    const view = phoneView(store.state, now, (at) => localDay(at) === localDay(now));
    // The cookie lasts as long as the server's own count: a month from the last use.
    const token = tokenIn(request);
    if (seq === undefined && token) reply.header("set-cookie", cookie(token, PHONE_LAPSES_MS / 1000));
    if (seq === store.lastSeq) return { ok: true, seq, build: options.build, round: view.round, same: true };
    return { ok: true, seq: store.lastSeq, build: options.build, view };
  });

  server.post("/p/notes", async (request, reply) => {
    const body = NoteBody.safeParse(request.body);
    const text = body.success ? cleanNote(body.data.text) : "";
    if (!body.success || text === "" || text.length > LONGEST[body.data.kind])
      return reply.code(400).send({
        ok: false,
        reason: "A note needs some words, and no more than fit in the box. Check it, then try again.",
      });
    const { noteId, kind } = body.data;
    // Sent again because the phone never heard the answer: it is kept once.
    if (store.state.phoneNoteIds?.includes(noteId)) return { ok: true };
    if ((store.state.phoneNotes?.length ?? 0) >= NOTES_MOST)
      return reply.code(409).send({
        ok: false,
        full: true,
        reason: `${NOTES_MOST} notes are waiting. Use or remove some under New round on your computer, then try again.`,
      });
    store.append({ type: "note.captured", actorId: "user", payload: { noteId, kind, text, private: true } });
    say(`phone: saved a note (${kind})`);
    return { ok: true };
  });

  server.post("/p/ideas/:id/vote", async (request, reply) => {
    const { id: ideaId } = request.params as { id: string };
    const body = VoteBody.safeParse(request.body);
    const idea = store.state.ideas[ideaId];
    const round = idea ? store.state.rounds[idea.roundId] : undefined;
    if (!body.success || !idea || idea.mergedInto !== null || round?.status !== "finished")
      return reply
        .code(400)
        .send({ ok: false, gone: true, reason: "That idea can't be rated here. Reload, then try again." });
    const { vote, was } = body.data;
    if (idea.vote !== vote && was !== undefined && !was.includes(idea.vote))
      return reply.code(409).send({
        ok: false,
        gone: true,
        reason: "It was marked on your computer since, and that mark stays. Change it there if you like.",
      });
    if (idea.vote !== vote)
      store.append({
        type: "user.voted",
        actorId: "user",
        roundId: idea.roundId,
        payload: { ideaId, vote },
      });
    note("rated an idea");
    return { ok: true };
  });

  server.post("/p/tests/:id/count", async (request, reply) => {
    const { id: testLogId } = request.params as { id: string };
    const body = CountBody.safeParse(request.body);
    const said = body.success ? await options.answer(testLogId, body.data) : null;
    if (said === null)
      return reply
        .code(400)
        .send({ ok: false, gone: true, reason: "That test can't be counted here. Reload, then try again." });
    if (!said.ok) return reply.code(said.code).send({ ok: false, gone: true, reason: said.reason });
    note("counted an answer");
    return { ok: true };
  });

  server.post("/p/round/stop", async (request, reply) => {
    const body = StopBody.safeParse(request.body);
    // The round the phone was looking at: a press that arrives late never stops the next one.
    if (!body.success || body.data.roundId !== store.state.currentRoundId || !options.stopRound())
      return reply
        .code(409)
        .send({ ok: false, reason: "That round had already ended. Reload to see what is on now." });
    say("phone: stopped the round");
    return { ok: true };
  });

  return server;
}

import type { PhoneIdea, PhoneView } from "@agent-city/shared";
import {
  cameTo,
  counted,
  type HeldTest,
  onScreen,
  type Refused,
  refusedKept,
  testsKept,
  testsToKeep,
  waitingAnswers,
  withRefused,
  withTaken,
} from "./counting";
import { draw, h, icon, put } from "./dom";
import { type Item, Outbox, type Sent } from "./outbox";
import "./phone.css";
import { P } from "./strings";

/**
 * Idea Tryouts on the owner's phone (research 101): Write, Read, Test and Now. It is no dashboard made small. Ideas
 * are asked for each time and live in this page's memory. Kept on the phone: what the owner wrote, marked or
 * counted and could not send yet, and of a running test only what counting needs, until the phone is unpaired.
 */

const DRAFT = "agent-city.phone.draft";
const KIND = "agent-city.phone.kind";
/** Which answers this phone counted, so that "Undo the last one" takes back its own. */
const COUNTED = "agent-city.phone.counted";
/** The running tests, without a word of their ideas, so that counting goes on with no computer. */
const TESTS = "agent-city.phone.tests";
const REFUSED = "agent-city.phone.refused";
const LOOK_EVERY_MS = 15_000;
const ANSWER_WITHIN_MS = 8_000;
const LONGEST = { question: 400, idea: 600 } as const;

type Tab = "write" | "read" | "test" | "now";
type Kind = "question" | "idea";

function read(key: string): string {
  try {
    return localStorage.getItem(key) ?? "";
  } catch {
    return "";
  }
}
function keep(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    // The page still has it; Save says so when the phone can't keep a note.
  }
}

async function ask(
  method: "GET" | "POST",
  url: string,
  body?: object,
): Promise<{ status: number; body: Record<string, unknown> } | null> {
  try {
    const response = await fetch(url, {
      method,
      cache: "no-store",
      headers: body ? { "content-type": "application/json" } : undefined,
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(ANSWER_WITHIN_MS),
    });
    return { status: response.status, body: (await response.json()) as Record<string, unknown> };
  } catch {
    return null;
  }
}

const outbox = new Outbox(
  localStorage,
  async (url, body) => {
    const answer = await ask("POST", url, body);
    return answer
      ? { status: answer.status, reason: String(answer.body.reason ?? ""), gone: answer.body.gone === true }
      : null;
  },
  {
    taken: (item) => {
      if (item.do !== "count") return;
      setTests(withTaken(tests, item));
      // The next look brings the computer's own sum, whatever this one came to.
      seq = undefined;
    },
    refused: (item, reason) => {
      seq = undefined;
      if (item.do === "vote") {
        if (lastRated?.idea.id === item.ideaId) lastRated.refused = true;
      } else keep(COUNTED, JSON.stringify(mine().filter((c) => c.countId !== item.countId)));
      const name = item.do === "count" ? tests.find((t) => t.testLogId === item.testLogId)?.name : undefined;
      setRefused(withRefused(refused, item, reason, name ?? P.body.aTest));
      show();
    },
  },
);

// ── What the page knows ───────────────────────────────────────────────

let view: PhoneView | null = null;
/** The running tests: the computer's last word, and before its first what this phone kept. */
let tests: HeldTest[] = testsKept(read(TESTS));
function setTests(now: HeldTest[]): void {
  tests = now;
  keep(TESTS, JSON.stringify(testsToKeep(now)));
}
let refused: Refused[] = refusedKept(read(REFUSED));
function setRefused(now: Refused[]): void {
  refused = now;
  keep(REFUSED, JSON.stringify(now));
}
let seq: number | undefined;
/** "looking" until the first answer or the first silence. */
let link: "looking" | "here" | "away" | "unpaired" = "looking";
let wasPaired = false;
let sentNote = false;
let refusedWhy = "";
/** Rated here, and put off until later, in this visit. */
const rated = new Map<string, "up" | "down">();
let later: string[] = [];
let lastRated: { idea: PhoneIdea; vote: "up" | "down"; refused?: boolean } | null = null;
/** The idea on the screen, while Read is open. */
let held: PhoneIdea | null = null;
/** Titles seen in this visit, to say which mark was refused. In memory only. */
const titles = new Map<string, string>();
let stopping = false;

const newId = (): string => crypto.randomUUID();
const day = (of: string | number): string => {
  const at = new Date(typeof of === "string" ? `${of}T12:00:00` : of);
  return at.toLocaleDateString(undefined, {
    day: "numeric",
    month: "short",
    // Its year only when it isn't this one, as on the dashboard.
    ...(at.getFullYear() === new Date().getFullYear() ? {} : { year: "numeric" }),
  });
};
/** Today as a start date is written. */
const today = (): string => {
  const now = new Date();
  const two = (n: number): string => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}`;
};

// ── The page's fixed parts ────────────────────────────────────────────

const root = document.getElementById("phone") as HTMLElement;
const said = h("p", { class: "said", role: "status" });
const state = h("p", { class: "link", role: "status" });
/** In the foot, so that it moves nothing a thumb is over. */
const notTaken = h("div", { class: "refused", role: "alert" });
const screens: Record<Tab, HTMLElement> = {
  write: h("section", { "aria-labelledby": "write-title" }),
  read: h("section", { "aria-label": P.headings.read }),
  test: h("section", { "aria-label": P.headings.test }),
  now: h("section", { "aria-label": P.headings.now }),
};
const pairing = h("section", { "aria-label": P.headings.pair });
const main = h("main", {}, ...Object.values(screens), pairing);
const ICONS: Record<Tab, string[]> = {
  write: ["M12 20h9", "M16.4 3.6a2.1 2.1 0 0 1 3 3L7.5 18.5 3 20l1.5-4.5z"],
  read: ["M12 7v13", "M3 5h6a3 3 0 0 1 3 3 3 3 0 0 1 3-3h6v13h-7a2 2 0 0 0-2 2 2 2 0 0 0-2-2H3z"],
  test: [
    "M9 3h6v3H9z",
    "M15 4.500h3a1 1 0 0 1 1 1V20a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V5.500a1 1 0 0 1 1-1h3",
    "m9 14 2 2 4-4",
  ],
  now: ["M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18", "M12 7.500V12l3 2"],
};
const links = Object.fromEntries(
  (Object.keys(screens) as Tab[]).map((tab) => [
    tab,
    h("a", { href: `#${tab}` }, icon(...ICONS[tab]), h("span", {}, P.labels[tab])),
  ]),
) as Record<Tab, HTMLAnchorElement>;
const nav = h("nav", { "aria-label": P.labels.tabs }, ...Object.values(links));
root.append(
  h(
    "header",
    {},
    h("img", { src: "/icon.svg", alt: "", width: 28, height: 28 }),
    h("h1", {}, P.headings.app),
    state,
  ),
  main,
  h("div", { class: "foot" }, notTaken, said, nav),
);

function say(text: string): void {
  said.textContent = text;
}

const tabNow = (): Tab => {
  const at = location.hash.slice(1) as Tab;
  return at in screens ? at : "write";
};

// ── Write ─────────────────────────────────────────────────────────────

const kindNow = (): Kind => (read(KIND) === "idea" ? "idea" : "question");
const box = h("textarea", {
  id: "note",
  rows: 5,
  "aria-labelledby": "write-title",
  "aria-describedby": "note-private",
  autocapitalize: "sentences",
  enterkeyhint: "enter",
});
box.value = read(DRAFT);
const room = h("p", { class: "hint room", "aria-live": "polite" });
const wrong = h("p", { class: "error", role: "alert" });
const outcome = h("p", { class: "ok", role: "status" });
const waiting = h("div", { class: "waiting" });

/** The field itself has no limit: a browser cuts a longer paste to it without a word. */
function measure(): void {
  const length = box.value.trim().length;
  const left = LONGEST[kindNow()] - length;
  room.textContent = left < 0 ? tooLong(length) : left <= 80 ? P.labels.left(left) : "";
}
function tooLong(length: number): string {
  const over = length - LONGEST[kindNow()];
  return kindNow() === "question" && length <= LONGEST.idea
    ? P.errors.tooLongHere(over)
    : P.errors.tooLong(over);
}

const kinds = h(
  "fieldset",
  { class: "kinds" },
  h("legend", { class: "visually-hidden" }, P.labels.kind),
  ...(["question", "idea"] as const).map((kind) => {
    const pick = h("input", { type: "radio", name: "kind", value: kind });
    pick.checked = kindNow() === kind;
    pick.addEventListener("change", () => {
      keep(KIND, kind);
      wrong.textContent = "";
      measure();
    });
    return h("label", {}, pick, h("span", {}, P.labels[kind]));
  }),
);

box.addEventListener("input", () => {
  // Kept with every letter: the phone may put the page away at any moment.
  keep(DRAFT, box.value);
  wrong.textContent = "";
  outcome.textContent = "";
  sentNote = false;
  measure();
});

function save(event: Event): void {
  event.preventDefault();
  const text = box.value.trim();
  const kind = kindNow();
  if (text === "") {
    // The second half of a double press: the first saved it, and the line under the button says so.
    if (sentNote) return;
    wrong.textContent = P.errors.noWords;
    box.focus();
    return;
  }
  // A question has less room than an idea: what was typed as one and sent as the other is not cut.
  if (text.length > LONGEST[kind]) {
    wrong.textContent = tooLong(text.length);
    room.textContent = "";
    box.focus();
    return;
  }
  if (!outbox.add({ id: newId(), do: "note", kind, text })) {
    wrong.textContent = P.errors.notKept;
    return;
  }
  box.value = "";
  keep(DRAFT, "");
  wrong.textContent = "";
  sentNote = true;
  removed = null;
  measure();
  show();
  void look();
}

screens.write.append(
  h(
    "form",
    { onsubmit: save, novalidate: true },
    h("h2", { id: "write-title" }, h("label", { for: "note" }, P.headings.write)),
    box,
    room,
    kinds,
    h("p", { class: "hint", id: "note-private" }, P.body.private),
    wrong,
    h("button", { type: "submit", class: "btn gold" }, P.buttons.save),
    outcome,
  ),
  waiting,
);

/** The note just taken off the list, and where it stood, until something else is done. */
let removed: { note: Item; at: number } | null = null;

function remove(note: Extract<Item, { do: "note" }>): void {
  const at = outbox.items().findIndex((i) => i.id === note.id);
  outbox.drop(note.id);
  sentNote = false;
  // Taken back into the box when that is empty, so a slip loses no words. Else Undo has it.
  const back = box.value === "";
  removed = back || at < 0 ? null : { note, at };
  if (back) {
    box.value = note.text;
    keep(DRAFT, note.text);
    measure();
  }
  show();
  if (back) box.focus();
  else waiting.querySelector<HTMLElement>('[data-key="undo-remove"]')?.focus();
}

function putBack(): void {
  if (!removed) return;
  if (!outbox.putBack(removed.note, removed.at)) {
    say(P.errors.notKept);
    return;
  }
  removed = null;
  show();
  void look();
}

function showWrite(items: Item[]): void {
  const notes = items.filter((i) => i.do === "note");
  // Not "when it answers" of one the computer has just answered and not taken: what is under it says why.
  outcome.textContent = !sentNote
    ? ""
    : notes.length === 0
      ? P.body.sent
      : refusedWhy === ""
        ? P.body.kept
        : P.body.keptHere;
  draw(waiting, [notes, refusedWhy, removed], () => [
    removed
      ? h(
          "p",
          { class: "just", role: "status" },
          P.body.removed,
          " ",
          h(
            "button",
            { type: "button", class: "btn bare", "data-key": "undo-remove", onclick: putBack },
            P.buttons.undo,
          ),
        )
      : null,
    ...(notes.length === 0
      ? []
      : [
          h("h3", {}, P.headings.waiting),
          h("p", { class: "hint" }, refusedWhy === "" ? P.body.waiting : P.errors.refused(refusedWhy)),
          h(
            "ul",
            {},
            ...notes.map((note) =>
              h(
                "li",
                {},
                h("p", { class: "note" }, note.text),
                h(
                  "button",
                  {
                    type: "button",
                    class: "btn bare",
                    "aria-label": P.labels.removeNote(note.text.slice(0, 40)),
                    onclick: () => remove(note),
                  },
                  P.buttons.remove,
                ),
              ),
            ),
          ),
        ]),
  ]);
}

// ── Read ──────────────────────────────────────────────────────────────

function toRead(items: Item[]): PhoneIdea[] {
  const voted = new Set(items.flatMap((i) => (i.do === "vote" && i.vote !== "none" ? [i.ideaId] : [])));
  const ideas = (view?.ideas ?? []).filter((i) => !voted.has(i.id) && !rated.has(i.id));
  return [
    ...ideas.filter((i) => !later.includes(i.id)),
    ...later.flatMap((id) => ideas.filter((i) => i.id === id)),
  ];
}

/** How many there are to read: the computer's sum, less what was marked here since. */
function unreadNow(items: Item[]): number {
  if (view === null) return 0;
  return Math.max(0, view.unread - (view.ideas.length - toRead(items).length));
}

/** The next idea starts at its top, and a screen reader starts there too. */
function toTop(): void {
  main.scrollTop = 0;
  document.getElementById("idea-title")?.focus({ preventScroll: true });
}

function rate(idea: PhoneIdea, vote: "up" | "down"): void {
  // Only what has no mark is listed, so "none" is what this phone last saw.
  if (!outbox.add({ id: newId(), do: "vote", ideaId: idea.id, vote, was: ["none"] })) {
    say(P.errors.notKept);
    return;
  }
  titles.set(idea.id, idea.title);
  rated.set(idea.id, vote);
  lastRated = { idea, vote };
  held = null;
  show();
  toTop();
  void look();
}

function unrate(): void {
  if (!lastRated) return;
  const { idea, vote } = lastRated;
  // Sent already or not, "none" is what the computer should end with.
  if (!outbox.add({ id: newId(), do: "vote", ideaId: idea.id, vote: "none", was: [vote] })) return;
  rated.delete(idea.id);
  later = later.filter((id) => id !== idea.id);
  // The computer has dropped it from its list, so it is put back at the front here.
  if (view && !view.ideas.some((i) => i.id === idea.id)) {
    view.ideas.unshift(idea);
    view.unread += 1;
  }
  lastRated = null;
  held = idea;
  show();
  toTop();
  void look();
}

function showRead(items: Item[]): void {
  const ideas = toRead(items);
  const open = tabNow() === "read" && link !== "unpaired";
  const idea = onScreen(held, ideas, open);
  // One that nobody has looked at yet holds no place: a newer round may come before it.
  if (open || held?.id !== idea?.id) held = open ? idea : null;
  const unread = unreadNow(items);
  const nothing = idea
    ? ""
    : view === null
      ? link === "looking"
        ? P.body.looking
        : P.body.awayRead
      : unread > 0
        ? P.body.more(unread)
        : P.empty.read;
  const part = (name: string, text: string | null) =>
    text ? h("div", { class: "part" }, h("h3", {}, name), h("p", {}, text)) : null;
  // Drawn for an idea, and never again while it is read: what changes meanwhile is put in its place below.
  draw(screens.read, [idea, lastRated?.vote, lastRated?.idea.id, nothing], () => [
    lastRated
      ? h(
          "p",
          { class: "just", role: "status" },
          h("span", { "data-put": "rated" }),
          " ",
          h(
            "button",
            { type: "button", class: "btn bare", "data-put": "undo", onclick: unrate },
            P.buttons.undo,
          ),
        )
      : null,
    ...(idea
      ? [
          h(
            "article",
            {},
            h(
              "p",
              { class: "hint tags" },
              h("span", {}, P.labels.round(idea.round)),
              h("span", { "data-put": "unread" }),
              idea.private ? h("span", {}, P.labels.private) : null,
              idea.practice ? h("span", {}, P.labels.practice) : null,
            ),
            h("h2", { id: "idea-title", tabindex: -1 }, idea.title),
            h("p", { class: "pitch" }, idea.oneLiner),
            part(P.labels.problem, idea.problem),
            part(P.labels.whoFor, idea.whoFor),
            part(P.labels.how, idea.howItWorks),
            part(P.labels.doFirst, idea.firstTest),
          ),
          h(
            "div",
            { class: "judge", role: "group", "aria-labelledby": "judge-ask" },
            h("p", { id: "judge-ask", class: "ask" }, P.body.question),
            h(
              "div",
              { class: "pair" },
              h(
                "button",
                { type: "button", class: "btn", onclick: () => rate(idea, "up") },
                P.buttons.voteUp,
              ),
              h(
                "button",
                { type: "button", class: "btn", onclick: () => rate(idea, "down") },
                P.buttons.voteDown,
              ),
            ),
            idea.waits ? h("p", { class: "hint" }, P.body.waits) : null,
            h("button", {
              type: "button",
              class: "btn bare",
              "data-put": "later",
              onclick: () => {
                later = [...later.filter((id) => id !== idea.id), idea.id];
                lastRated = null;
                held = null;
                show();
                toTop();
              },
            }),
            h("p", { class: "hint", role: "status", "data-put": "gone" }),
          ),
        ]
      : [h("h2", { id: "idea-title", tabindex: -1 }, P.headings.read), h("p", { class: "hint" }, nothing)]),
  ]);
  const gone = idea !== null && !ideas.some((i) => i.id === idea.id);
  put(screens.read, "unread", P.labels.unread(unread));
  put(screens.read, "gone", gone ? P.body.gone : "");
  put(screens.read, "later", gone ? P.buttons.next : ideas.length > 1 ? P.buttons.later : "");
  if (lastRated) {
    const { refused: not, vote } = lastRated;
    put(screens.read, "rated", not ? P.body.ratedNot : vote === "up" ? P.body.ratedUp : P.body.ratedDown);
    put(screens.read, "undo", not ? "" : P.buttons.undo);
  }
}

// ── Test ──────────────────────────────────────────────────────────────

type Mine = Array<{ countId: string; testLogId: string; criterion: number; answer: "yes" | "no" }>;
const mine = (): Mine => {
  try {
    const kept: unknown = JSON.parse(read(COUNTED) || "[]");
    return Array.isArray(kept) ? (kept as Mine) : [];
  } catch {
    return [];
  }
};

function count(testLogId: string, criterion: number, answer: "yes" | "no"): void {
  const countId = newId();
  if (!outbox.add({ id: newId(), do: "count", testLogId, countId, criterion, answer })) {
    say(P.errors.notKept);
    return;
  }
  keep(COUNTED, JSON.stringify([...mine(), { countId, testLogId, criterion, answer }].slice(-200)));
  show();
  void look();
}

function undoCount(testLogId: string): void {
  const all = mine();
  const last = all.filter((c) => c.testLogId === testLogId).at(-1);
  if (!last) return;
  if (!outbox.add({ id: newId(), do: "count", ...last, answer: "undone", was: last.answer })) {
    say(P.errors.notKept);
    return;
  }
  keep(COUNTED, JSON.stringify(all.filter((c) => c !== last)));
  show();
  void look();
}

function showTest(items: Item[]): void {
  const own = mine();
  const now = today();
  const waits = waitingAnswers(items);
  const nothing =
    tests.length > 0
      ? ""
      : waits.length > 0
        ? P.body.countsOnly(waits.length)
        : view === null
          ? link === "looking"
            ? P.body.looking
            : P.body.away
          : P.empty.test;
  // The numbers are put in their place below: a screen drawn again between a thumb's down and up loses the press.
  const asked = tests.map((t) => ({
    ...t,
    idea: null,
    // With the last person in, the two buttons go and the way back stays.
    full: cameTo(t, items).full,
    conditions: t.conditions?.map(({ label, bar, of }) => [label, bar, of]),
  }));
  draw(screens.test, [asked, nothing, now], () =>
    tests.length === 0
      ? [h("h2", {}, P.headings.test), h("p", { class: "hint" }, nothing)]
      : [
          h("h2", {}, P.headings.test),
          ...tests.map((test) => {
            const toCome = test.startDate !== null && test.startDate > now;
            const { full } = cameTo(test, items);
            const alone = test.conditions?.length === 1;
            return h(
              "article",
              { class: "test" },
              // The idea first: two tests can have one name, and a yes on the wrong one changes its result.
              h("h3", { "data-put": `idea-${test.testLogId}` }),
              h("p", { class: "hint", "data-put": `kind-${test.testLogId}` }),
              // The words of the computer's page, so that the two never say different things of one test.
              test.words
                ? h(
                    "dl",
                    { class: "plan" },
                    ...(
                      [
                        [P.labels.doFirst, test.words.what],
                        [P.labels.buildIf, test.words.buildIf],
                        [P.labels.dropIf, test.words.dropIf],
                      ] as const
                    ).flatMap(([label, words]) =>
                      words === "" ? [] : [h("dt", {}, label), h("dd", {}, words)],
                    ),
                  )
                : null,
              toCome ? h("p", {}, P.body.starts(day(test.startDate ?? ""))) : null,
              ...(toCome
                ? []
                : test.conditions
                  ? [
                      ...test.conditions.map((c, i) => {
                        const key = `${test.testLogId}-${i}`;
                        return h(
                          "div",
                          { class: "condition", role: "group", "aria-labelledby": `c-${key}` },
                          h("h4", { id: `c-${key}` }, c.label),
                          test.words && alone ? null : h("p", { class: "hint" }, P.body.passes(c.bar, c.of)),
                          h("p", { class: "visually-hidden", role: "status", "data-put": `tally-${key}` }),
                          h(
                            "div",
                            { class: "pair" },
                            ...(["yes", "no"] as const).map((answer) =>
                              h(
                                "div",
                                { class: "half" },
                                // Each count over its own button, where the thumb and the eye are.
                                h("p", {
                                  class: "fig",
                                  "aria-hidden": "true",
                                  "data-put": `${answer}-${key}`,
                                }),
                                full
                                  ? h("p", { class: "hint" }, answer === "yes" ? P.labels.yes : P.labels.no)
                                  : h(
                                      "button",
                                      {
                                        type: "button",
                                        class: "btn",
                                        "data-key": `${key}-${answer}`,
                                        "aria-label":
                                          answer === "yes"
                                            ? P.labels.addYesTo(c.label)
                                            : P.labels.addNoTo(c.label),
                                        onclick: () => count(test.testLogId, i, answer),
                                      },
                                      answer === "yes" ? P.buttons.addYes : P.buttons.addNo,
                                    ),
                              ),
                            ),
                          ),
                        );
                      }),
                      test.combine === "any" ? h("p", { class: "hint" }, P.body.either) : null,
                      h("p", { class: "came", role: "status", "data-put": `came-${test.testLogId}` }),
                      h("button", {
                        type: "button",
                        class: "btn bare",
                        "data-key": `${test.testLogId}-undo`,
                        "data-put": `undo-${test.testLogId}`,
                        onclick: () => undoCount(test.testLogId),
                      }),
                      h("p", { class: "hint", role: "status", "data-put": `waits-${test.testLogId}` }),
                    ]
                  : [h("p", { class: "hint" }, P.body.pageCounts)]),
              h(
                "p",
                { class: "hint" },
                test.starts ? P.body.firstStarts : P.body.locked(day(test.barLockedAt)),
                // With one number to reach, the last answer saves the result by itself.
                toCome || alone || test.conditions === null ? "" : ` ${P.body.result}`,
              ),
            );
          }),
        ],
  );
  for (const test of tests) {
    // Away from the computer the phone doesn't hold the idea's name: the test's own leads then.
    put(screens.test, `idea-${test.testLogId}`, test.idea ?? test.name);
    put(screens.test, `kind-${test.testLogId}`, test.idea ? test.name : P.body.whichIdea);
    for (const [i] of (test.conditions ?? []).entries()) {
      const { yes, no } = counted(test, i, items);
      put(screens.test, `tally-${test.testLogId}-${i}`, P.body.counted(yes, no));
      put(screens.test, `yes-${test.testLogId}-${i}`, String(yes));
      put(screens.test, `no-${test.testLogId}-${i}`, String(no));
    }
    const came = cameTo(test, items);
    put(
      screens.test,
      `came-${test.testLogId}`,
      came.end === "" ? "" : { build: P.body.build, drop: P.body.drop, between: P.body.between }[came.end],
    );
    const undo = own.some((c) => c.testLogId === test.testLogId);
    put(screens.test, `undo-${test.testLogId}`, undo ? P.buttons.undoLast : "");
    const here = link === "away" ? waits.filter((id) => id === test.testLogId).length : 0;
    put(screens.test, `waits-${test.testLogId}`, here > 0 ? P.body.countsWait(here) : "");
  }
}

// ── What the computer would not take ──────────────────────────────────

function showRefused(): void {
  draw(notTaken, refused, () =>
    refused.length === 0
      ? []
      : [
          h("h2", {}, P.headings.refused),
          h(
            "ul",
            { tabindex: 0, "aria-label": P.headings.refused },
            ...refused.map((r) => h("li", {}, `${whatWas(r)} ${r.reason}`)),
          ),
          h(
            "button",
            {
              type: "button",
              class: "btn",
              onclick: () => {
                setRefused([]);
                show();
              },
            },
            P.buttons.hide,
          ),
        ],
  );
}
function whatWas(r: Refused): string {
  if (r.do === "vote") {
    const title = titles.get(r.ideaId) ?? P.body.anIdea;
    if (r.vote === "none") return P.body.refusedUndo(title);
    return r.vote === "up" ? P.body.refusedUp(title) : P.body.refusedDown(title);
  }
  const of = (answer: string): number => r.answers.filter((a) => a.answer === answer).length;
  return P.body.refusedCount(of("yes"), of("no"), of("undone"), r.name);
}

// ── Now ───────────────────────────────────────────────────────────────

const askStop = h(
  "dialog",
  { "aria-labelledby": "stop-title" },
  h("h2", { id: "stop-title" }, P.headings.stopAsk),
  h("p", { id: "stop-body" }),
  h("button", { type: "button", class: "btn lose", onclick: () => void stop() }, P.buttons.stop),
  h(
    "button",
    { type: "button", class: "btn", autofocus: true, onclick: () => askStop.close() },
    P.buttons.keepGoing,
  ),
);
root.append(askStop);
let stopRoundId = "";

async function stop(): Promise<void> {
  askStop.close();
  if (stopping) return;
  stopping = true;
  const answer = await ask("POST", "/p/round/stop", { roundId: stopRoundId });
  stopping = false;
  say(
    answer === null
      ? P.errors.away
      : answer.status === 200
        ? P.body.stopped
        : answer.status === 409
          ? P.errors.stop
          : P.errors.notStopped,
  );
  await look(true);
}

function showNow(items: Item[]): void {
  const round = view?.round ?? null;
  // It ended while the question stood open: there is nothing left to answer.
  if (askStop.open && view !== null && round?.id !== stopRoundId) {
    askStop.close();
    say(P.body.ended);
  }
  const unread = unreadNow(items);
  // Older rounds are in that sum, and it stands under what the last one wrote.
  const numbers = toRead(items).map((i) => i.round);
  const last = view?.last;
  const older = last && !round && (numbers.some((n) => n !== last.number) || unread > last.ideas);
  const both = older && numbers.includes(last.number);
  draw(
    screens.now,
    [round, unread, older, both, view?.running, view?.last, view?.notes, view === null, link],
    () => {
      if (link === "away" || view === null)
        return [
          h("h2", {}, P.headings.now),
          h("p", {}, link === "looking" ? P.body.looking : P.body.away),
          link === "looking"
            ? null
            : h(
                "button",
                { type: "button", class: "btn", "data-key": "again", onclick: () => void look(true) },
                P.buttons.again,
              ),
        ];
      const { last, notes, running } = view;
      return [
        h("h2", {}, round ? P.labels.round(round.number) : P.headings.now),
        ...(round
          ? [
              h(
                "div",
                { class: "far" },
                h("p", { class: "fig" }, P.body.percent(round.percent)),
                h(
                  "p",
                  { class: "hint" },
                  round.minutesLeft === null
                    ? ""
                    : round.minutesLeft > 0
                      ? P.body.left(round.minutesLeft)
                      : P.body.over,
                ),
                h(
                  "span",
                  { class: "bar", "aria-hidden": "true" },
                  h("i", { style: `width: ${round.percent}%` }),
                ),
                h("p", {}, P.steps[round.step ?? "brief"]),
              ),
              round.practice ? h("p", { class: "hint" }, P.body.practice) : null,
              h(
                "button",
                {
                  type: "button",
                  class: "btn",
                  "data-key": "stop",
                  onclick: () => {
                    stopRoundId = round.id;
                    (askStop.querySelector("#stop-body") as HTMLElement).textContent =
                      `${P.steps[round.step ?? "brief"] === P.steps.vote ? P.body.stopGraded : P.body.stopAsk}${running ? ` ${P.body.stopRun}` : ""}`;
                    askStop.showModal();
                  },
                },
                P.buttons.stop,
              ),
            ]
          : [h("p", {}, P.body.noRound)]),
        last && !round ? h("p", {}, P.body.last(last.number, last.ideas)) : null,
        older ? h("p", { class: "hint" }, both ? P.body.readBoth(unread) : P.body.readOlder) : null,
        unread > 0
          ? h("a", { href: "#read", class: round ? "btn" : "btn gold" }, P.buttons.readThem(unread))
          : null,
        notes > 0 ? h("p", { class: "hint" }, P.body.notes(notes)) : null,
      ];
    },
  );
}

// ── Pairing ───────────────────────────────────────────────────────────

/** An iPhone keeps a page in Safari and the same page on the Home Screen apart: pair the one that is kept. */
const inSafariOnIphone = (navigator as { standalone?: boolean }).standalone === false;
let pairHere = !inSafariOnIphone;

function showPairing(items: Item[]): void {
  const notes = items.filter((i) => i.do === "note").length;
  draw(pairing, [pairHere, wasPaired, notes > 0], () => {
    if (!pairHere)
      return [
        h("h2", {}, P.headings.home),
        h("p", {}, P.body.homeIphone),
        h(
          "button",
          {
            type: "button",
            class: "btn bare",
            onclick: () => {
              pairHere = true;
              show();
              document.getElementById("code")?.focus();
            },
          },
          P.buttons.pairHere,
        ),
      ];
    const code = h("input", {
      id: "code",
      autocomplete: "off",
      autocapitalize: "characters",
      autocorrect: "off",
      spellcheck: "false",
      enterkeyhint: "go",
      maxlength: 20,
      "aria-describedby": "pair-where",
    });
    const error = h("p", { class: "error", role: "alert" });
    const go = h("button", { type: "submit", class: "btn gold" }, P.buttons.pair);
    let busy = false;
    return [
      h(
        "form",
        {
          novalidate: true,
          onsubmit: (event) => {
            event.preventDefault();
            if (busy) return;
            if (code.value.trim() === "") {
              error.textContent = P.errors.noCode;
              code.focus();
              return;
            }
            busy = true;
            error.textContent = "";
            void ask("POST", "/p/pair", { code: code.value }).then((answer) => {
              busy = false;
              if (answer?.status === 200) {
                link = "here";
                wasPaired = true;
                location.hash = "#write";
                void look(true);
                return;
              }
              error.textContent =
                answer === null ? P.errors.away : answer.status === 400 ? P.errors.code : P.errors.notPaired;
              code.select();
            });
          },
        },
        h("h2", {}, P.headings.pair),
        wasPaired || notes > 0 ? h("p", {}, P.body.unpaired) : null,
        h("label", { for: "code" }, P.labels.code),
        code,
        h("p", { class: "hint", id: "pair-where" }, P.body.pairWhere),
        error,
        go,
      ),
    ];
  });
}

// ── Showing and asking ────────────────────────────────────────────────

function show(): void {
  // Said of a round that has gone, it stood over "No round is running".
  if (said.textContent === P.body.stopped && view !== null && view.round?.id !== stopRoundId) say("");
  const items = outbox.items();
  const unpaired = link === "unpaired";
  const tab = tabNow();
  // With no answer yet Write is there at once: an idea does not wait for a computer.
  root.classList.toggle("unpaired", unpaired);
  pairing.hidden = !unpaired;
  nav.hidden = unpaired;
  for (const [name, el] of Object.entries(screens)) el.hidden = unpaired || name !== tab;
  for (const [name, el] of Object.entries(links)) {
    if (name === tab) el.setAttribute("aria-current", "page");
    else el.removeAttribute("aria-current");
  }
  links.test.hidden = tests.length === 0 && !items.some((i) => i.do === "count") && tab !== "test";
  state.textContent = link === "here" ? P.labels.here : link === "away" ? P.labels.away : "";
  state.classList.toggle("link-away", link === "away");
  if (unpaired) showPairing(items);
  showWrite(items);
  showRead(items);
  showTest(items);
  showNow(items);
  showRefused();
}

/** Not this owner's phone any more: nothing of the town stays on it. What was written and not sent does. */
function unpair(): void {
  link = "unpaired";
  view = null;
  seq = undefined;
  held = null;
  lastRated = null;
  setTests([]);
  setRefused([]);
}

function heard(result: Sent): boolean {
  refusedWhy = typeof result === "object" ? result.refused : "";
  if (result === "unpaired") unpair();
  if (result === "away") link = "away";
  return result !== "unpaired" && result !== "away";
}

let looking: Promise<void> | null = null;
let again = false;

/** Send what waits, then ask what is new. One at a time; `whole` asks for everything afresh. */
function look(whole = false): Promise<void> {
  if (whole) seq = undefined;
  if (looking) {
    again = true;
    return looking;
  }
  looking = (async () => {
    do {
      again = false;
      if (outbox.items().length > 0 && !heard(await outbox.flush())) break;
      const answer = await ask("GET", seq === undefined ? "/p/view" : `/p/view?seq=${seq}`);
      if (answer?.status === 401) unpair();
      else if (answer?.status !== 200) link = "away";
      else {
        link = "here";
        wasPaired = true;
        seq = answer.body.seq as number;
        if (answer.body.same === true) {
          if (view) view.round = answer.body.round as PhoneView["round"];
        } else {
          view = answer.body.view as PhoneView;
          setTests(view.tests);
          for (const idea of view.ideas) titles.set(idea.id, idea.title);
          // It was asked for after every mark was sent, so it knows them, and the outbox has any made since.
          rated.clear();
        }
      }
    } while (again);
  })().finally(() => {
    looking = null;
    show();
  });
  return looking;
}

window.addEventListener("hashchange", () => {
  say("");
  lastRated = null;
  main.scrollTop = 0;
  show();
});
window.addEventListener("online", () => void look());
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") {
    void look();
    void worker?.update().catch(() => undefined);
  } else if (reloadWhenAway) location.reload();
});
window.setInterval(() => {
  if (document.visibilityState === "visible") void look();
}, LOOK_EVERY_MS);

// A newer page is taken up while nobody is looking; what is typed is kept, so nothing is lost by it.
let worker: ServiceWorkerRegistration | null = null;
let reloadWhenAway = false;
if ("serviceWorker" in navigator) {
  const had = navigator.serviceWorker.controller !== null;
  navigator.serviceWorker.addEventListener("controllerchange", () => {
    if (had) reloadWhenAway = true;
  });
  navigator.serviceWorker
    .register("/sw.js")
    .then((registration) => {
      worker = registration;
    })
    .catch(() => undefined);
}

measure();
show();
void look();

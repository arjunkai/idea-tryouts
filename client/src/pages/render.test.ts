import {
  type AgentState,
  type AppEvent,
  applyEvent,
  calendarFor,
  graderRows,
  type IdeaState,
  initialState,
  LINE_NAMES,
  OWN_TEST,
  OWN_WAIT,
  ROSTER_MIN,
  type RoundState,
  reduceEvents,
  rosterRows,
  shortlistedIdeas,
  type TowerState,
  type WorldState,
} from "@agent-city/shared";
import { type ComponentType, createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeAll, describe, expect, it, vi } from "vitest";
import cloudTowers from "../../../fixtures/events/cloud-towers.jsonl?raw";
import firstRound from "../../../fixtures/events/first-round.jsonl?raw";
import seasonOne from "../../../fixtures/events/season-one.jsonl?raw";
import { aisToAdd, connectedAis, keepsFailing } from "../ais";
import type { ConfigView } from "../api";
import { shortTower } from "../feedlines";
import { findIdeas, foundWords } from "../ideasearch";
import { ownIdeaOf } from "../ownidea";
import { SAYS } from "../says";
import { S } from "../strings";
import { shortName } from "../words";

/**
 * Every page of the dashboard drawn to text on recorded worlds, at every stage of one (decision
 * 488). It says that a page draws and that no gap in the data shows as "NaN" or "undefined". What
 * it can't see: anything that happens after the first drawing (what a press does, what the server
 * answers), and how a page looks. Those are still checked in a browser.
 */

const log = (raw: string): AppEvent[] =>
  raw
    .split("\n")
    .filter((line) => line.trim() !== "")
    .map((line) => JSON.parse(line) as AppEvent);

/** The world as it stood just before an event of this type, the last one if there are more. */
function justBefore(events: AppEvent[], type: AppEvent["type"]): WorldState {
  const at = events.filter((e) => e.type === type).at(-1);
  if (!at) throw new Error(`the fixture has no ${type}`);
  return reduceEvents(events.filter((e) => e.seq < at.seq));
}

const first = log(firstRound);
const season = log(seasonOne);
const cloud = log(cloudTowers);

const WORLDS = {
  "a world not founded yet": () => initialState(),
  "a new world": () => justBefore(first, "round.started"),
  "a round half done": () => {
    const start = first.find((e) => e.type === "round.started");
    const drafts = first.filter((e) => e.type === "idea.drafted");
    const middle = drafts[Math.floor(drafts.length / 2)];
    if (!start || !middle) throw new Error("the fixture has no drafts");
    return reduceEvents(first.filter((e) => e.seq <= middle.seq));
  },
  "a round being graded": () => justBefore(first, "idea.scored"),
  "a first round done": () => reduceEvents(first),
  "seven towers": () => reduceEvents(cloud),
  "a test under way": () => justBefore(season, "test.result_logged"),
  "a season done": () => reduceEvents(season),
} satisfies Record<string, () => WorldState>;

const PAGES: Record<string, () => Promise<Record<string, unknown>>> = {
  Agents: () => import("./Agents"),
  Board: () => import("./Board"),
  Briefs: () => import("./Briefs"),
  How: () => import("./How"),
  Lab: () => import("./Lab"),
  MyIdeas: () => import("./MyIdeas"),
  Round: () => import("./Round"),
  Settings: () => import("./Settings"),
  Town: () => import("./Town"),
  Usage: () => import("./Usage"),
};

/** The server's config as a page gets it, for the towers this world has. */
function configFor(state: WorldState): ConfigView {
  return {
    mockOnly: false,
    realProvidersOff: false,
    towers: Object.values(state.towers).map((t) => ({
      id: t.id,
      name: t.name,
      providerId: t.providerId,
      policy: t.policy,
      dataUse: t.dataUse,
      effectiveDataUse: t.dataUse,
      model: t.model,
      models: [t.model],
      modelByTitle: {},
      docs: "",
      limits: { callsPerRound: 60 },
    })) as unknown as ConfigView["towers"],
    judges: [],
    roundSettings: { ...(Object.values(state.rounds)[0]?.settings ?? {}) } as ConfigView["roundSettings"],
    grading: { name: "default", quickPersonas: 10, fullPersonas: 30, checklistSamples: 1 },
    evidenceJudges: [],
    heldoutJudges: [],
    headToHeadJudges: [],
    cloud: [],
    sites: [],
  };
}

const pages = new Map<string, ComponentType<Record<string, unknown>>>();

const draw = (page: string, state: WorldState, props: Record<string, unknown> = {}): string => {
  const Page = pages.get(page);
  if (!Page) throw new Error(`no page ${page}`);
  return renderToStaticMarkup(
    createElement(Page, {
      state,
      config: null,
      openId: null,
      focusId: null,
      section: null,
      onWatch: () => undefined,
      ...props,
    }),
  );
};

/** The words of a page as somebody reads them. */
const plain = (html: string): string =>
  html
    .replace(/<[^>]*>/g, " ")
    .replace(/&#x27;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ");

/** What a gap in the data looks like once it is on a page. */
const GAP = /\b(NaN|undefined|Infinity|Invalid Date)\b|\[object |\bnull\b/;

function expectWhole(html: string, where: string): void {
  // Between tags only: "undefined" may stand in a data attribute, never in the words.
  const words = html.replace(/<[^>]*>/g, "\n");
  const line = words.split("\n").find((l) => GAP.test(l));
  expect(line, where).toBeUndefined();
  // Every apostrophe and quote is set as in a book, whoever wrote the words.
  expect(
    words.split("\n").find((l) => /&#x27;|&quot;/.test(l)),
    where,
  ).toBeUndefined();
}

/** How a page is built, whatever is on it: it has one name, and never two next steps. */
function expectBuilt(html: string, where: string): void {
  expect(html.match(/<h1/g)?.length, `${where}: its name`).toBe(1);
  expect(html.match(/class="btn gold/g)?.length ?? 0, `${where}: gold buttons`).toBeLessThan(2);
}

/** Where each of these stands on a page, in that order; all of them have to be there. */
function expectInOrder(html: string, parts: readonly string[]): void {
  let from = 0;
  for (const part of parts) {
    const at = html.indexOf(part, from);
    expect(at, `${part}, after what stands before it`).toBeGreaterThan(-1);
    from = at;
  }
}

const count = (html: string, what: string | RegExp): number =>
  html.match(typeof what === "string" ? new RegExp(what, "g") : what)?.length ?? 0;
/** The two letters of a graded idea, wherever they stand. */
const LETTER = /class="gr g[A-F]"/g;

const newest = (state: WorldState): RoundState => state.rounds[state.roundOrder.at(-1) ?? ""] as RoundState;
const ideasOf = (state: WorldState, round: RoundState): IdeaState[] =>
  round.ideaIds.map((id) => state.ideas[id] as IdeaState).filter((i) => i.mergedInto === null);
/** The part of Rounds that is about its own round, without the lists under it. */
const itsOwn = (html: string): string => html.slice(0, html.indexOf('id="rounds"')) || html;
/** A town with all of its AIs connected. */
const everyAi = (): WorldState => {
  const state = WORLDS["seven towers"]();
  for (const t of Object.values(state.towers)) {
    t.totals.calls += 1;
    Object.assign(t, { status: "open", statusReason: "" });
  }
  return state;
};

beforeAll(async () => {
  // The few things of a browser the pages read while they are being drawn.
  const kept = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => kept.get(k) ?? null,
    setItem: (k: string, v: string) => void kept.set(k, v),
    removeItem: (k: string) => void kept.delete(k),
  });
  const quiet = { addEventListener: () => undefined, removeEventListener: () => undefined };
  const location = {
    hash: "",
    pathname: "/",
    search: "",
    hostname: "127.0.0.1",
    host: "127.0.0.1",
    protocol: "http:",
  };
  vi.stubGlobal("location", location);
  vi.stubGlobal("matchMedia", () => ({ matches: false, ...quiet }));
  vi.stubGlobal("window", {
    ...quiet,
    location,
    innerWidth: 1280,
    innerHeight: 800,
    devicePixelRatio: 2,
    matchMedia,
  });
  vi.stubGlobal("document", {
    ...quiet,
    documentElement: { dataset: {}, style: {}, clientWidth: 1280 },
    createElement: () => ({ getContext: () => null, style: {} }),
  });
  for (const [name, load] of Object.entries(PAGES)) {
    const page = (await load())[`${name}Page`];
    pages.set(name, page as ComponentType<Record<string, unknown>>);
  }
});

describe("every page draws", () => {
  for (const [world, make] of Object.entries(WORLDS)) {
    it(`on ${world}`, () => {
      const state = make();
      for (const page of Object.keys(PAGES)) {
        for (const config of [null, configFor(state)]) {
          const html = draw(page, state, { config });
          const where = `${page} on ${world}${config ? "" : ", before the config arrives"}`;
          expect(html.length, `${page} drew nothing`).toBeGreaterThan(40);
          expectWhole(html, where);
          expectBuilt(html, where);
        }
      }
    });
  }

  it("with each idea, person and report open", () => {
    for (const make of [WORLDS["a season done"], WORLDS["seven towers"], WORLDS["a round being graded"]]) {
      const state = make();
      const config = configFor(state);
      // A dozen spread over the world's rounds: each draws the whole list again.
      const step = Math.ceil(state.ideaOrder.length / 12);
      for (const id of state.ideaOrder.filter((_, i) => i % step === 0)) {
        const html = draw("Board", state, { config, openId: id });
        expectWhole(html, `idea ${id}`);
        expectBuilt(html, `idea ${id}`);
      }
      for (const agent of Object.values(state.agents)) {
        const html = draw("Agents", state, { config, openId: agent.id });
        expectWhole(html, `person ${agent.id}`);
        expectBuilt(html, `person ${agent.id}`);
      }
      for (const { reportId } of state.reports)
        expectWhole(draw("Round", state, { openId: `report:${reportId}` }), `report ${reportId}`);
    }
  });

  it("with an address that names nothing", () => {
    const state = WORLDS["a season done"]();
    const config = configFor(state);
    for (const page of ["Board", "Agents", "Round", "Town", "Settings", "Usage", "MyIdeas"]) {
      const html = draw(page, state, { openId: "gone", focusId: "gone", section: "gone", config });
      expect(html.length, page).toBeGreaterThan(40);
      expectWhole(html, page);
    }
    // An idea that isn't here: said, over the list of those that are.
    const lost = draw("Board", state, { config, openId: "idea-from-nowhere" });
    expect(plain(lost)).toContain(S.body.ideaNotHere);
    expect(count(lost, "data-idea=")).toBeGreaterThan(3);
  });
});

describe("New round (decision 580)", () => {
  it("asks one question, with the kinds and topics in sight, and beside it what a press gets", () => {
    const state = everyAi();
    const html = draw("Briefs", state, { config: configFor(state) });
    expect(count(html, 'type="submit"')).toBe(1);
    expectInOrder(html, [
      'id="brief-text"',
      S.labels.kindOfIdea,
      S.labels.topicsOptional,
      S.headings.whoWrites,
      S.headings.autoplay,
      S.labels.privateLine,
      S.labels.addOwnIdea,
      'class="box sumup"',
      S.buttons.startRound,
    ]);
  });

  it("asks somebody new for no more than a first round needs", () => {
    const state = WORLDS["a new world"]();
    const html = draw("Briefs", state, { config: configFor(state) });
    expect(html).toContain(S.buttons.startRound);
    expect(html).toContain(S.labels.moreChoices);
    expect(html).not.toContain('role="switch"');
    for (const later of [S.headings.autoplay, S.labels.privateLine, S.labels.addOwnIdea])
      expect(plain(html), later).not.toContain(later);
    // Anything at all is picked until they pick something else, and it is the first of them.
    const picked = /aria-pressed="true"[^>]*>([^<]+)</.exec(html)?.[1];
    expect(picked).toBe(S.labels.focusAnything);
    expect(html.indexOf(S.labels.focusAnything)).toBeLessThan(html.indexOf(S.labels.focusSoftware));
  });

  it("has one switch for each AI that writes, off where it is left out", () => {
    const state = everyAi();
    const config = configFor(state);
    const all = connectedAis(state, config).map((t) => t.id);
    const real = all.filter((id) => state.towers[id]?.policy !== "mock");
    const out = real[0] as string;
    state.settings["round.towers"] = { on: real.filter((id) => id !== out), known: all };
    const html = draw("Briefs", state, { config });
    const each = /class="sws".*?<\/div>/s.exec(html)?.[0] ?? "";
    expect(count(each, 'role="switch"')).toBe(real.length);
    expect(count(each, 'aria-checked="false"')).toBe(1);
    const off = each.split("<button").find((b) => b.includes('aria-checked="false"')) ?? "";
    expect(plain(`<${off}`)).toContain(shortTower(state.towers[out]?.name ?? ""));
  });

  it("says how much of the owner it uses, and leads to where that is changed", () => {
    const state = WORLDS["a season done"]();
    state.settings["idea.focus"] = {
      id: "worlds",
      own: "",
      worlds: ["a dental practice"],
      aims: ["bookshops", "parents", "carers"],
    };
    const html = draw("Briefs", state, { config: configFor(state) });
    expect(plain(html)).toContain(S.body.usesYou(1, 3));
    expect(html).toContain('href="#/settings/about"');
  });
});

describe("Ideas and an idea (decisions 516, 561 and 576)", () => {
  it("offers to search the web for an idea, and not for one from a private round (646)", () => {
    const state = WORLDS["a first round done"]();
    const round = newest(state);
    const open = (): string =>
      draw("Board", state, { config: configFor(state), openId: ideasOf(state, round)[0]?.id });
    expect(open().split('href="https://www.google.com/search?q=')).toHaveLength(2);
    expect(open()).toContain(S.labels.existsAlready);
    round.private = true;
    expect(open()).not.toContain("google.com");
    expect(open()).not.toContain(S.labels.existsAlready);
  });

  it("asks how many have to say yes where a saved idea has no number, and speaks of answers only where it has (647)", () => {
    const state = WORLDS["a first round done"]();
    const idea = ideasOf(state, newest(state))[0];
    if (!idea) throw new Error("no idea in the round");
    idea.status = "shortlist";
    const open = (): string => draw("Board", state, { config: configFor(state), openId: idea.id });
    idea.current.passIf = "3 of 5 do it again.";
    expect(open()).toContain(S.labels.answersSoFar);
    expect(open()).not.toContain(S.body.howManyYes);
    idea.current.passIf = "Most of them seem keen.";
    expect(open()).toContain(S.body.howManyYes);
    expect(open()).toContain(S.buttons.setNumber);
    expect(open()).not.toContain(S.labels.answersSoFar);
  });

  it("says that a round wasn't graded only where none of its ideas was, and keeps the others' letters", () => {
    const done = WORLDS["a first round done"]();
    const graded = draw("Board", done, { config: configFor(done) });
    expect(graded).not.toContain(`>${S.labels.notGraded}</span></div>`);
    expect(count(graded, LETTER)).toBeGreaterThan(5);
    // Before the first of them was graded, and its round over: it has them here, and says so once, on the round.
    const scored = first.find((e) => e.type === "idea.scored") as AppEvent;
    const before = reduceEvents(first.filter((e) => e.seq < scored.seq));
    newest(before).status = "finished";
    const none = draw("Board", before, { config: configFor(before) });
    expect(count(none, `<span class="sm">${S.labels.notGraded}</span>`)).toBe(1);
    expect(count(none, LETTER)).toBe(0);
  });

  it("opens an idea on what it is, what to do with it and its two grades, then its parts, and what still speaks against it", () => {
    const state = WORLDS["a season done"]();
    const idea = state.ideaOrder
      .map((id) => state.ideas[id] as IdeaState)
      .filter((i) => i.score && i.critiques.length > 0 && i.mergedInto === null && i.status === "none")
      .at(-1) as IdeaState;
    // Not changed for it: an objection the idea was changed for is told under How it was made (622).
    idea.revision = { ...(idea.revision as object), changes: [], reverted: false } as never;
    idea.riskiest = "Nobody will pay for it. Test: ask ten.";
    const open = (): string => {
      const html = draw("Board", state, { config: configFor(state), openId: idea.id });
      return html.slice(html.indexOf('<main id="main" class="read idea1"'));
    };
    const shown = open();
    expectInOrder(shown, [
      `>${shortName(idea.current.title).replace(/&.*|'.*/, "")}`,
      `>${S.labels.saveHead}</button>`,
      `>${S.buttons.reject}</button>`,
      `>${S.buttons.copyBrief}</button>`,
      'class="box marks1"',
      LINE_NAMES.originality,
      'class="gave1"',
      LINE_NAMES.usefulness,
      S.labels.onThisPage,
      `>${S.headings.theIdea}</h2>`,
      '<dl class="facts',
      "argued against",
      `>${S.labels.riskiestGuess}</dt><dd>Nobody will pay for it.</dd>`,
      `>${S.headings.tryingOut}</h2>`,
      `>${S.labels.doFirst}</dt>`,
      `>${S.headings.gradersSaid}</h2>`,
      `>${S.headings.checksFound}</h2>`,
      `>${S.headings.ideaMaking}</h2>`,
    ]);
    // All of it on one page (623): nothing takes turns, and nothing folds (607).
    expect(count(shown, 'role="tab"')).toBe(0);
    expect(count(shown, "data-fold")).toBe(0);
    const objection = (idea.critiques[0]?.objection ?? "").slice(0, 20);
    expect(shown).toContain(objection);
    // While the round waits for the owner's answers, neither the objection nor a letter shows.
    (state.rounds[idea.roundId] as { gradesHidden: boolean }).gradesHidden = true;
    const held = open();
    expectWhole(held, "a held idea");
    expect(held).not.toContain(objection);
    expect(held).not.toContain(S.labels.riskiestGuess);
    expect(count(held, LETTER) + count(held, /class="fig g[A-F]"/g)).toBe(0);
    expect(held).not.toContain('class="gave1"');
    expect(held).toContain(S.body.gradesLater);
    expect(held).not.toContain(S.headings.checksFound);
    expect(held).toContain(S.labels.yourVote);
  });

  it("gives an idea its two grades apart, and never one letter for the whole of it (decision 563)", () => {
    const state = WORLDS["a season done"]();
    const config = configFor(state);
    for (const page of ["Board", "Round", "MyIdeas"]) {
      const html = draw(page, state, { config });
      expect(html, page).not.toMatch(/combined|overall|average grade/i);
      // Every row of an idea that is drawn has both or neither.
      for (const row of html.split("<tr").filter((r) => r.includes("data-idea=")))
        expect([0, 2], page).toContain(count(row, LETTER));
    }
  });

  it("names nothing that isn't rated yet, but says how many wait", () => {
    const state = WORLDS["a season done"]();
    const round = newest(state);
    round.gradesHidden = true;
    const html = draw("Board", state, { config: configFor(state) });
    const waiting = ideasOf(state, round);
    expect(plain(html)).toContain(S.body.moreOnceRated(waiting.length));
    for (const idea of waiting) expect(html).not.toContain(`data-idea="${idea.id}"`);
  });

  it("counts what a search finds, and shows a held round's among them without a grade", () => {
    const state = WORLDS["a first round done"]();
    vi.stubGlobal("sessionStorage", {
      getItem: (k: string) => (k === "kept.board.text" ? "practice" : null),
      setItem: () => undefined,
      removeItem: () => undefined,
    });
    try {
      const found = ideasOf(state, newest(state)).length;
      const page = (): string => draw("Board", state, { config: configFor(state) });
      expect(plain(page())).toContain(S.body.foundIdeas(found, S.body.foundAt(S.labels.practice)));
      expect(count(page(), LETTER)).toBe(found * 2);
      newest(state).gradesHidden = true;
      // One more round, rated: else there is no list to search.
      const other = { ...newest(state), id: "other", number: 2, gradesHidden: false, ideaIds: ["one"] };
      state.rounds.other = other as RoundState;
      state.roundOrder.push("other");
      state.ideas.one = {
        ...(Object.values(state.ideas)[0] as IdeaState),
        id: "one",
        roundId: "other",
        mergedInto: null,
      };
      state.ideaOrder.push("one");
      expect(plain(page())).toContain(S.body.foundWaiting(found, false));
      expect(page()).toContain(`<b>${S.labels.notRated}</b>`);
      expect(count(page(), "data-idea=")).toBe(found + 1);
      expect(count(page(), LETTER)).toBe(2);
    } finally {
      vi.stubGlobal("sessionStorage", undefined);
    }
  });

  it("offers a building for a saved idea in one line at the end of its page, before a test and in one (36)", () => {
    const state = WORLDS["a season done"]();
    const fresh = Object.values(state.ideas).find(
      (i) => i.score && i.mergedInto === null && i.testLogIds.length === 0 && !i.buildingId,
    ) as IdeaState;
    const page = (): string => draw("Board", state, { openId: fresh.id });
    fresh.status = "none";
    expect(page()).not.toContain(S.buttons.addToTown);
    fresh.status = "shortlist";
    const html = page();
    expect(count(html, S.buttons.addToTown)).toBe(1);
    // At the end, and not a button beside Save and Reject.
    expectInOrder(html, [S.headings.ideaMaking, `class="link">${S.buttons.addToTown}`]);
    fresh.testLogIds = [Object.keys(state.tests)[0] ?? ""];
    expect(page()).toContain(S.buttons.addToTown);
    fresh.status = "build";
    expect(page()).toContain(S.body.inTown);
    expect(page()).toContain(S.buttons.takeItOut);
  });
});

describe("Rounds (decision 561)", () => {
  it("names every idea of a round that waits, with Yes and No and no grade", () => {
    const state = WORLDS["a season done"]();
    const round = newest(state);
    round.gradesHidden = true;
    const rows = itsOwn(draw("Round", state));
    const ideas = ideasOf(state, round);
    expect(ideas.length).toBeGreaterThan(1);
    for (const idea of ideas) expect(rows).toContain(`data-idea="${idea.id}"`);
    expect(count(rows, 'class="yn"')).toBe(ideas.length);
    // No grade of this round, nor a word of who won it.
    expect(count(rows, LETTER)).toBe(0);
    expect(rows).not.toContain('class="icon"');
    expect(rows).toContain(S.body.ratedOf(0, ideas.length));
    expect(rows).toContain(S.buttons.skipToGrades);
    expect(rows).not.toContain(S.buttons.seeGrades);
  });

  it("can be rated beside the grades in a town that doesn't hide them, on its page and on each idea's", () => {
    const state = WORLDS["a season done"]();
    const round = newest(state);
    const ideas = ideasOf(state, round);
    for (const i of ideas) i.vote = "none";
    const asked = (): boolean =>
      draw("Board", state, { openId: ideas[0]?.id }).includes(`>${S.labels.yourVote}<`);
    for (const hides of [undefined, false]) {
      if (hides === false) state.settings["marks.first"] = false;
      expect(count(itsOwn(draw("Round", state)), 'class="yn"')).toBe(ideas.length);
      expect(asked()).toBe(true);
    }
    // Kept back until they were all rated, they are done.
    state.settings["marks.first"] = true;
    expect(itsOwn(draw("Round", state))).not.toContain('class="yn"');
    expect(asked()).toBe(false);
  });

  it("gives each idea its two grades and the mark that saves it, once it is rated", () => {
    const state = WORLDS["a season done"]();
    state.settings["marks.first"] = true;
    const rows = itsOwn(draw("Round", state));
    const graded = ideasOf(state, newest(state)).length;
    expect(count(rows, LETTER)).toBe(graded * 2);
    expect(count(rows, /aria-pressed="(true|false)" aria-label="[^"]*" title="Saved?"/g)).toBe(graded);
    expect(rows).not.toContain('class="yn"');
  });

  it("keeps a button on a rejected idea's row that takes the rejection back", () => {
    const state = WORLDS["a season done"]();
    const idea = ideasOf(state, newest(state))[0];
    if (!idea) throw new Error("no idea");
    idea.status = "reject";
    const rows = itsOwn(draw("Round", state));
    const named = S.body.rejectedNamed(shortName(idea.current.title)).replaceAll("&", "&amp;");
    expect(rows).toContain(`aria-pressed="true" aria-label="${named}" title="${S.labels.rejected}"`);
  });

  it("keeps the owner's answers in sight once the grades have taken their place (2026-12-24)", () => {
    const state = WORLDS["a season done"]();
    const round = newest(state);
    for (const [k, i] of ideasOf(state, round).entries()) i.vote = k === 0 ? "up" : "down";
    const rows = itsOwn(draw("Round", state, { openId: round.id }));
    expectInOrder(rows, [`>${S.labels.youSaidYes}</b>`, `>${S.labels.youSaidNo}</b>`]);
  });

  it("keeps Yes and No on every row of a round whose grades were looked at early (27)", () => {
    const state = WORLDS["a season done"]();
    const round = newest(state);
    const ideas = ideasOf(state, round);
    const rows = (): string => itsOwn(draw("Round", state));
    const order = (): string[] => [...rows().matchAll(/data-idea="([^"]+)"/g)].map((m) => m[1] ?? "");
    state.settings["marks.first"] = true;
    for (const i of ideas) i.vote = "none";
    expect(rows()).not.toContain('class="yn"');
    // What the event of "Skip to the grades" leaves behind.
    round.gradesHidden = true;
    state.seq += 1;
    applyEvent(state, {
      seq: state.seq,
      ts: 1_800_000_000_000,
      type: "round.grades_shown",
      roundId: round.id,
      actorId: "user",
      v: 1,
      payload: { marked: 0, of: ideas.length },
    } as unknown as AppEvent);
    expect(count(rows(), 'class="yn"')).toBe(ideas.length);
    expect(count(rows(), LETTER)).toBe(ideas.length * 2);
    expect(order()).toHaveLength(ideas.length);
  });

  it("says which AI gave nothing while its round waits for answers, never '0 calls' nor a provider's own words", () => {
    const state = everyAi();
    const round = newest(state);
    const tower = Object.values(state.towers).find((t) => t.policy === "free" && t.opened)?.id ?? "";
    round.gradesHidden = true;
    round.brief = S.labels.briefPlaceholder;
    const summary = round.summary as NonNullable<typeof round.summary>;
    round.summary = {
      ...summary,
      stopped: [{ towerId: tower, reason: "Groq is rate limited. Back in 9 seconds. (org_123 says so)" }],
    };
    round.usage = {};
    const html = itsOwn(draw("Round", state));
    expect(plain(html)).toContain(S.body.nothingFromLead);
    expect(html).toContain(`href="#/usage/${tower}"`);
    expect(html).not.toMatch(/\b0 calls|org_123/);
  });

  it("says at once that nobody could grade a round, promises no grades, and offers to try again", () => {
    const state = WORLDS["a first round done"]();
    const round = newest(state);
    for (const id of round.ideaIds)
      Object.assign(state.ideas[id] as IdeaState, { score: null, grades: [], vote: "up" });
    if (round.summary)
      round.summary = { ...round.summary, topGroup: [], winnerIdeaId: null, winnerTitle: null };
    for (const hidden of [false, true]) {
      round.gradesHidden = hidden;
      const html = draw("Round", state, { config: configFor(state) });
      expect(plain(html)).toContain(S.body.nobodyCould);
      expect(plain(html)).toContain(S.body.yesCounts);
      expect(html).toContain(S.buttons.gradeAgain);
      expect(html).not.toContain(S.body.gradesAfter);
      expect(html).not.toContain(S.buttons.seeGrades);
      expect(html).not.toContain(S.buttons.skipToGrades);
    }
    round.gradesHidden = false;
    round.gradingAgain = true;
    const again = draw("Round", state, { config: configFor(state) });
    expect(again).toContain(S.body.gradingAgain);
    expect(again).toContain(S.buttons.stopIt);
    // Its ideas can be answered on their own page as well.
    delete round.gradingAgain;
    expect(draw("Board", state, { config: configFor(state), openId: round.ideaIds[0] })).toContain(
      `>${S.labels.yourVote}<`,
    );
  });

  it("says that a round is stopping as soon as Stop is pressed, with nothing left to press (23)", () => {
    const state = WORLDS["a round half done"]();
    const round = state.rounds[state.currentRoundId ?? ""] as RoundState;
    expect(draw("Round", state)).toContain(S.buttons.stopRound);
    round.stopping = true;
    const html = draw("Round", state);
    expect(html).toContain(`disabled="">${S.headings.stoppingRound}<`);
    expect(html).not.toContain(S.buttons.stopRound);
  });

  it("says while a round runs which of its AIs has stopped and why, and that the others go on", () => {
    const drafts = cloud.filter((e) => e.type === "idea.drafted");
    const at = drafts.at(-3)?.seq ?? 0;
    const state = reduceEvents(cloud.filter((e) => e.seq <= at));
    const round = state.rounds[state.currentRoundId ?? ""] as RoundState;
    expect(round.status).toBe("running");
    round.towers = [...new Set([...round.towers, "mock"])];
    expect(round.towers.length).toBeGreaterThan(1);
    for (const id of round.towers) Object.assign(state.towers[id] as TowerState, { status: "open" });
    const page = (): string => plain(itsOwn(draw("Round", state)));
    expect(page()).not.toContain(S.body.othersGoOn);
    const one = state.towers[round.towers[0] ?? ""] as TowerState;
    Object.assign(one, { opened: true, status: "for_lease", statusReason: "Groq refused the key. (401)" });
    expect(page()).toContain(`${shortTower(one.name)} : key refused. ${S.body.othersGoOn}`);
    // Held back by its own limit for a moment, it hasn't stopped.
    Object.assign(one, { status: "short_staffed", statusReason: OWN_WAIT });
    expect(page()).not.toContain(S.body.othersGoOn);
  });

  it("says no time left while everybody waits for an AI that may answer only so often", () => {
    const state = WORLDS["a round half done"]();
    const round = state.rounds[state.currentRoundId ?? ""] as RoundState;
    for (const [id, e] of Object.entries(round.estimate)) round.estimate[id] = { ...e, seconds: 60_000 };
    const page = (): string => plain(itsOwn(draw("Round", state)));
    // It began a month ago by the clock here: whom it still waits for, and no time.
    state.calls = {
      c: { callId: "c", roundId: round.id, towerId: round.towers[0], state: "running" },
    } as unknown as WorldState["calls"];
    expect(page()).not.toMatch(/ min left/);
    expect(page()).toContain(
      S.body.slowerThanUsual(shortTower(state.towers[round.towers[0] ?? ""]?.name ?? ""), 1),
    );
    Object.assign(round, { startedAt: Date.now() - 60_000, stepAt: Date.now() - 30_000 });
    expect(page()).toMatch(/ min left/);
    const [first, ...others] = round.roster;
    if (!first) throw new Error("nobody writes");
    for (const { agentId } of others)
      Object.assign(state.agents[agentId] as AgentState, {
        activity: { state: "idle", label: "", callId: null },
      });
    const waits = (label: string): void => {
      Object.assign(state.agents[first.agentId] as AgentState, {
        activity: { state: "waiting", label, callId: "c" },
      });
      state.calls = {
        c: { callId: "c", roundId: round.id, towerId: first.towerId, state: "queued" },
      } as unknown as WorldState["calls"];
    };
    waits("Waiting out a rate limit");
    expect(page()).not.toMatch(/ min left/);
    // Its turn on this computer's graphics card comes soon enough.
    waits("Waiting for the GPU");
    expect(page()).toMatch(/ min left/);
  });

  it("says how many of the ideas were the same as others while its rows wait for answers", () => {
    const state = WORLDS["a season done"]();
    const round = newest(state);
    round.gradesHidden = true;
    for (const i of ideasOf(state, round)) if (i.mergedInto) i.mergedInto = null;
    const page = (): string => plain(itsOwn(draw("Round", state)));
    expect(page()).not.toContain(S.body.moreWereSame(2));
    const [one, two, three] = ideasOf(state, round);
    if (!one || !two || !three) throw new Error("too few ideas");
    two.mergedInto = one.id;
    three.mergedInto = one.id;
    expect(page()).toContain(S.body.moreWereSame(2));
    // Once the grades are there, that is over.
    round.gradesHidden = false;
    expect(page()).not.toContain(S.body.moreWereSame(2));
  });

  it("has a row for everybody who writes from the round's first second, and it stays where it is", () => {
    const state = WORLDS["a round half done"]();
    const round = state.rounds[state.currentRoundId ?? ""] as RoundState;
    const names = (html: string): string[] =>
      [...html.matchAll(/class="t plain">([^<]+)</g)].map((m) => m[1] ?? "");
    const half = names(itsOwn(draw("Round", state)));
    expect(half).toHaveLength(round.roster.length);
    const later = WORLDS["a round being graded"]();
    expect(names(itsOwn(draw("Round", later)))).toEqual(half);
  });

  it("lists every other round once, all of them in sight: those to rate, and beside them the rated ones (607)", () => {
    const state = WORLDS["a season done"]();
    const last = state.roundOrder.slice(-3).map((id) => state.rounds[id] as RoundState);
    for (const r of last) r.gradesHidden = true;
    const under = (openId: string | null): string => {
      const html = draw("Round", state, { openId });
      return html.slice(html.indexOf('id="rounds"'));
    };
    const toRate = under(null);
    const rated = under("seasons");
    expect(plain(toRate)).toContain(`${S.headings.roundsToRate} 2`);
    // The round on top isn't in a list as well, and none of those that wait shows a letter.
    for (const r of last) {
      const its = `<a class="t" href="#/round/${r.id}"`;
      expect(count(toRate, its), `round ${r.number}`).toBe(r === last.at(-1) ? 0 : 1);
      expect(count(rated, its)).toBe(0);
    }
    expect(count(toRate, LETTER)).toBe(0);
    expect(count(rated, LETTER)).toBeGreaterThan(0);
    const others = state.roundOrder.filter(
      (id) => !last.some((r) => r.id === id) && ideasOf(state, state.rounds[id] as RoundState).length > 0,
    );
    expect(others.length).toBeGreaterThan(4);
    for (const id of others) expect(count(rated, `<a class="t" href="#/round/${id}"`), id).toBe(1);
    // Nothing folds, and nothing waits behind a button.
    for (const html of [toRate, rated]) expect(html).not.toMatch(/aria-expanded|class="more"/);
  });

  // Round 13 was in neither list, and a tester asked where it had gone (2026-12-27).
  it("says of a round that no idea came out of it, in its place among the rated ones and uncounted", () => {
    const state = WORLDS["a season done"]();
    const under = (): string => {
      const html = draw("Round", state, { openId: "seasons" });
      return html.slice(html.indexOf('id="rounds"'));
    };
    const rated = state.roundOrder
      .slice(0, -1)
      .filter((id) => ideasOf(state, state.rounds[id] as RoundState).length > 0);
    const gone = state.rounds[rated[2] ?? ""] as RoundState;
    expect(plain(under())).toContain(`${S.headings.ratedRounds} ${rated.length}`);
    expect(plain(under())).not.toContain(S.body.noIdeasCameIn);
    gone.ideaIds = [];
    const html = under();
    expect(count(html, `<a class="t" href="#/round/${gone.id}"`)).toBe(1);
    expect(plain(html)).toContain(S.body.noIdeasCameIn);
    expect(plain(html)).toContain(`${S.headings.ratedRounds} ${rated.length - 1}`);
  });

  it("puts every rated round under its season, and leads to the prizes only once all of it is rated (17)", () => {
    const state = WORLDS["a season done"]();
    const report = state.reports.find((r) => r.kind === "season");
    const rated = (): string => {
      const html = draw("Round", state, { openId: `report:${report?.reportId}` });
      return html.slice(html.indexOf('id="rounds"'));
    };
    const season = S.body.seasonNumber(report?.season ?? 0);
    expect(plain(rated())).toContain(season);
    expect(plain(rated())).toContain(S.buttons.watchPrizes);
    const its = Object.values(state.rounds).filter(
      (r) => calendarFor(r.number).season === report?.season && ideasOf(state, r).length > 0,
    );
    const waits = its.find((r) => r.id !== state.roundOrder.at(-1)) as RoundState;
    waits.gradesHidden = true;
    expect(rated()).not.toContain(`href="#/round/${waits.id}"`);
    expect(plain(rated())).not.toContain(S.buttons.watchPrizes);
  });

  it("shows the owner's own idea with its round's, under its own name", () => {
    const state = WORLDS["a season done"]();
    const round = Object.values(state.rounds).find((r) => ownIdeaOf(state, r.id) !== null);
    if (!round) return;
    const own = ownIdeaOf(state, round.id);
    round.gradesHidden = true;
    const html = draw("Round", state, { openId: round.id });
    expect(html).toContain(`href="#/board/${encodeURIComponent(own?.id ?? "")}"`);
  });
});

describe("Usage (decisions 569 and 579)", () => {
  const usage = (): { state: WorldState; config: ConfigView; tower: TowerState } => {
    const state = everyAi();
    const tower = Object.values(state.towers).find((t) => t.policy === "free" && t.opened);
    if (!tower) throw new Error("the fixture has no free AI");
    return { state, config: configFor(state), tower };
  };
  /** The row of an AI in the list under the picked one. */
  const rowOf = (html: string, tower: TowerState): string =>
    html
      .slice(html.indexOf('<table class="usage"'))
      .split("<tr")
      .find((r) => r.includes(`>${shortTower(tower.name)}</span>`)) ?? "";

  it("says when and why an AI last stopped, also once it is open again", () => {
    const { state, config, tower } = usage();
    const round = newest(state);
    if (!round.summary) throw new Error("the fixture has no finished round");
    round.summary.stopped = [
      { towerId: tower.id, reason: "Groq is rate limited. Back in 9 seconds. (org_123 says so)" },
    ];
    const html = draw("Usage", state, { config });
    expect(plain(rowOf(html, tower))).toContain(S.body.whyRate);
    // And whether it was tried since: "open again" alone read as "working again".
    expect(plain(rowOf(html, tower))).toContain(S.body.notTriedSince);
    expect(html).not.toContain("org_123");
    const next = { ...round, id: "later", number: round.number + 1 };
    state.rounds.later = {
      ...next,
      summary: { ...round.summary, stopped: [] },
      usage: { [tower.id]: { calls: 3, failedCalls: 0 } },
    } as unknown as RoundState;
    state.roundOrder.push("later");
    expect(plain(rowOf(draw("Usage", state, { config }), tower))).not.toContain(S.body.notTriedSince);
  });

  it("puts whoever has trouble first, and opens on them", () => {
    const { state, config, tower } = usage();
    Object.assign(tower, {
      status: "maintenance",
      statusReason: "Groq took too long and the call was stopped.",
    });
    const html = draw("Usage", state, { config });
    const name = shortTower(tower.name);
    expect(html).toContain(`class="box picked" aria-live="polite" aria-label="${name}"`);
    expect(/class="ai1" aria-pressed="true".*?<span>([^<]+)<\/span>/s.exec(html)?.[1]).toBe(name);
    expect(html.slice(html.indexOf("<tbody"))).toMatch(new RegExp(`^<tbody><tr class="go on".*?>${name}<`));
  });

  it("says who keeps failing, from what was answered in the last six rounds", () => {
    const { state, config, tower } = usage();
    for (const id of state.roundOrder) {
      const r = state.rounds[id];
      if (r) r.usage[tower.id] = { ...(r.usage[tower.id] as object), calls: 1, failedCalls: 9 } as never;
    }
    expect(keepsFailing(state, tower.id)).toBe(true);
    const asked = 10 * state.roundOrder.length;
    const row = rowOf(draw("Usage", state, { config }), tower);
    expect(plain(row)).toContain(S.body.answeredOf(String(asked)));
    expect(row).toContain('class="bad"');
    // Left out, it is said to be left out and no longer to fail.
    state.settings["round.towers"] = {
      on: connectedAis(state, config).flatMap((t) => (t.id === tower.id ? [] : [t.id])),
      known: config.towers.map((t) => t.id),
    };
    const out = rowOf(draw("Usage", state, { config }), tower);
    expect(plain(out)).toContain(S.labels.leftOut);
    expect(out).not.toContain('class="bad"');
  });

  it("has a row for each connected AI, and offers to connect only the others", () => {
    const { state, config, tower } = usage();
    // Practice only where it is all there is, or switched on in Settings.
    const real = connectedAis(state, config).filter((t) => t.policy !== "mock");
    const rows = (): number => count(draw("Usage", state, { config }), 'class="ai1"');
    expect(rows()).toBe(real.length);
    state.settings["round.towers"] = { on: ["mock"], known: ["mock"] };
    expect(rows()).toBe(real.length + 1);
    delete state.settings["round.towers"];
    const html = draw("Usage", state, { config });
    expect(html).not.toContain(S.buttons.connectAnother);
    // Never connected, it is on no page but the one that adds it.
    Object.assign(tower, { status: "for_lease" });
    tower.totals.calls = 0;
    expect(connectedAis(state, config).map((t) => t.id)).not.toContain(tower.id);
    expect(aisToAdd(state, config).map((a) => a.id)).toContain(tower.id);
    const less = draw("Usage", state, { config });
    expect(rows()).toBe(real.length - 1);
    expect(less).toContain(S.buttons.connectAnother);
    const settings = draw("Settings", state, { config, section: "ai" });
    expect(settings).toContain(`>${S.buttons.connect}</button>`);
    // A town with the practice AI alone has that one, and the way to a real one.
    const alone = WORLDS["a first round done"]();
    const only = draw("Usage", alone, { config: configFor(alone) });
    expect(only).toContain(`aria-label="${S.labels.practice}"`);
    expect(only).toContain(S.buttons.connectAnAi);
  });

  it("opens on somebody's requests or a round's, by its address", () => {
    const state = WORLDS["a season done"]();
    for (const openId of ["calls", `calls:${state.roundOrder[0]}`, `calls:${Object.keys(state.agents)[0]}`])
      expect(draw("Usage", state, { config: configFor(state), openId })).toMatch(
        new RegExp(`<h1[^>]*>${S.headings.calls}</h1>`),
      );
  });

  it("says that an AI waits a moment, and not that it has stopped (8)", () => {
    const { state, config, tower } = usage();
    for (const r of Object.values(state.rounds)) if (r.summary) r.summary.stopped = [];
    tower.totals.calls = 51;
    Object.assign(tower, { status: "short_staffed", statusReason: OWN_WAIT, backAt: Date.now() + 50_000 });
    const row = rowOf(draw("Usage", state, { config }), tower);
    expect(plain(row)).toContain(S.body.whyWaits);
    expect(row).not.toContain('class="bad"');
    expect(plain(draw("Briefs", state, { config }))).not.toMatch(/Short-staffed|has stopped/);
  });
});

describe("People (decision 568)", () => {
  it("lists everybody once, by AI, with two grades apart and none under three ideas", () => {
    const state = WORLDS["a season done"]();
    const config = configFor(state);
    const html = draw("Agents", state, { config });
    const here = new Set(connectedAis(state, config).map((t) => t.id));
    for (const agent of Object.values(state.agents).filter((a) => a.active && here.has(a.towerId)))
      expect(count(html, `href="#/agents/${agent.id}"`), agent.profile.name).toBe(1);
    expect(html).toMatch(/\d+ of \d+/);
    // One round's few ideas rest on too little: no letter, and the reason once.
    const few = WORLDS["a first round done"]();
    for (const i of Object.values(few.ideas).slice(2)) i.score = null;
    expect(count(draw("Agents", few, { config: configFor(few) }), LETTER)).toBe(0);
    const one = Object.values(few.ideas)[0]?.agentId ?? "";
    expect(plain(draw("Agents", few, { config: configFor(few), openId: one }))).toMatch(
      new RegExp(`${S.body.needsThree}|${S.body.rateMoreOf(ROSTER_MIN - 1, "X").replace("X", ".*")}`),
    );
  });

  it("offers nobody to hire or to let go, on any page, and leads an old address of hiring to People", () => {
    for (const make of Object.values(WORLDS)) {
      const state = make();
      const someone = Object.values(state.agents).find((a) => a.active)?.id ?? null;
      for (const [page, props] of [
        ["Agents", { openId: null }],
        ["Agents", { openId: "hire" }],
        ["Agents", { openId: someone }],
        ["How", {}],
      ] as const)
        expect(draw(page, state, { config: configFor(state), ...props })).not.toMatch(
          /\bhir(e|ing)\b|Let .{1,30} go\b/i,
        );
    }
  });

  it("lists every grader once, judges too, harshest first, with whose ideas they graded", () => {
    const state = WORLDS["a season done"]();
    const rows = graderRows(state);
    expect(rows.length).toBeGreaterThan(3);
    const gaps = rows.flatMap((r) => (r.gap === null ? [] : [r.gap]));
    expect(gaps).toEqual([...gaps].sort((a, b) => a - b));
    for (const r of rows) expect(r.of.reduce((n, o) => n + o.count, 0)).toBe(r.ideas);
    // The same person has the same figure here as in the roster.
    for (const own of rosterRows(state)) {
      const row = rows.find((r) => r.id === own.agentId);
      if (row && own.gap !== null) expect(row.gap).toBeCloseTo(own.gap, 10);
    }
    const html = draw("Agents", state, { config: configFor(state), openId: "graded" });
    expect(count(html, '<td class="person">')).toBe(rows.length);
  });

  it("opens a person with their card, who they are and their habits, what they always say, their grades, and their ideas first (608, 624)", () => {
    const state = WORLDS["a season done"]();
    const best = Object.values(state.agents).find((a) => a.active && a.notebook.length > 0) as AgentState;
    const html = draw("Agents", state, { config: configFor(state), openId: best.id });
    const words = plain(html);
    for (const part of [
      best.profile.name,
      S.body.levelIs(best.level),
      SAYS[best.id] as string,
      S.headings.background,
      S.headings.asAGrader,
      S.labels.typical(LINE_NAMES.originality),
      S.labels.typical(LINE_NAMES.usefulness),
      S.headings.habits,
      S.labels.looksFor,
      ...best.profile.traits,
      S.headings.ideas,
      S.headings.roundByRound,
    ])
      expect(words, part).toContain(part);
    expect(count(html, 'role="tab"')).toBe(2);
    expect(html).toMatch(/aria-selected="true"[^>]*>Ideas/);
    expect(count(html, 'href="#/board/')).toBeGreaterThan(0);
    // Nothing folds, and nobody is changed here: what stood in the form is what the AI is told (the owner, 2026-12-27).
    expect(html).not.toMatch(/aria-expanded|class="more"|<input|<textarea/);
  });

  it("shows no line for somebody the app didn't come with, and says why there are no grades", () => {
    const state = WORLDS["a season done"]();
    const agent = Object.values(state.agents).find((a) => a.active) as AgentState;
    const stranger = { ...agent, id: "someone-new", profile: { ...agent.profile, name: "Someone New" } };
    state.agents[stranger.id] = stranger;
    state.towers[agent.towerId]?.agentIds.push(stranger.id);
    const html = draw("Agents", state, { config: configFor(state), openId: stranger.id });
    expect(html).not.toContain("always says");
    expect(html).toContain(S.body.noIdeasBy);
  });
});

describe("Settings (decisions 570 and 581)", () => {
  it("shows one part at a time, and leads every old address to the part it is in now", () => {
    const state = everyAi();
    const config = configFor(state);
    for (const [section, part] of [
      [null, S.headings.general],
      ["sleep", S.headings.general],
      ["sound", S.headings.general],
      ["appearance", S.headings.general],
      ["look", S.headings.general],
      ["profile", S.headings.personal],
      ["towers", S.headings.yourAis],
      ["cloud", S.headings.yourAis],
      ["models-per-rank", S.headings.yourAis],
      ["claude-privacy", S.headings.privacy],
      ["round-settings", S.headings.roundSettings],
      ["note", S.headings.roundSettings],
      ["evidence-settings", S.headings.judges],
      ["privacy", S.headings.privacy],
      ["phone", S.headings.phone],
      ["updates", S.headings.updates],
    ] as const) {
      const html = draw("Settings", state, { config, section });
      expect(html, String(section)).toMatch(new RegExp(`<h1[^>]*>${part}</h1>`));
      expect(count(html, 'aria-current="page"')).toBe(1);
    }
  });

  it("has its own menu and the part's name before the town and its AIs are here, and no row yet", () => {
    const html = draw("Settings", initialState(), { config: null, section: "updates", ready: false });
    expect(html).toMatch(new RegExp(`<h1[^>]*>${S.headings.updates}</h1>`));
    expect(count(html, 'aria-current="page"')).toBe(1);
    expect(html).toContain(S.body.pageOpening);
    expect(html).not.toContain('class="setrows"');
    const ready = draw("Settings", everyAi(), { config: configFor(everyAi()), section: "updates" });
    expect(ready).toContain('class="setrows"');
    expect(ready).not.toContain(S.body.pageOpening);
  });

  it("leaves no line standing by itself: what General said of being away is one of the app's words (the owner, 2026-12-26)", () => {
    const state = everyAi();
    const config = configFor(state);
    expect(plain(draw("Settings", state, { config, section: "sleep" }))).not.toContain(S.body.wordAway);
    expect(plain(draw("How", state))).toContain(`${S.labels.wordAway} ${S.body.wordAway}`);
  });

  it("says of a used-up plan of Claude's what it is, and nothing of free requests", () => {
    const state = everyAi();
    const claude = state.towers.claude;
    if (!claude) throw new Error("no Claude");
    const resetsAt = Date.now() + 86_400_000;
    const message = "Your Claude plan's weekly limit is used up.";
    Object.assign(claude, {
      opened: true,
      status: "closed_week",
      statusReason: message,
      backAt: resetsAt,
      limitHit: { kind: "week", message, resetsAt, at: Date.now() },
    });
    const page = plain(draw("Usage", state, { config: configFor(state), openId: "claude" }));
    expect(page).toContain(S.body.helpPlan);
    expect(page).not.toContain(S.body.helpDay);
  });

  it("says when every judge is off, and that the agents still grade", () => {
    const state = everyAi();
    const judges = ["claude", "ollama", "mock"].map((towerId) => ({
      id: `judge-${towerId}`,
      name: `${towerId} judge`,
      family: "other",
      model: "m",
      towerId,
    }));
    const nobody = (off: string[], mockOnly = false): boolean => {
      state.settings = {};
      for (const id of off) state.settings[`jury.judge-${id}.off`] = true;
      const config = { ...configFor(state), judges, mockOnly };
      return draw("Settings", state, { config, section: "judges" }).includes(S.body.judgesOff);
    };
    expect(nobody(["claude"])).toBe(false);
    // The practice judge is still seated, and sits in no real round.
    expect(nobody(["claude", "ollama"])).toBe(true);
    expect(nobody(["claude", "ollama"], true)).toBe(false);
    expect(nobody(["claude", "ollama", "mock"], true)).toBe(true);
  });

  it("says of a judge whose AI is left out that it doesn't grade", () => {
    const state = everyAi();
    const config = configFor(state);
    config.judges = [
      { id: "judge-qwen", name: "Qwen judge", family: "qwen", model: "q", towerId: "ollama" },
    ] as ConfigView["judges"];
    const page = (): string => plain(draw("Settings", state, { config, section: "judges" }));
    expect(page()).toContain("Qwen");
    expect(page()).not.toContain(S.body.judgeLeftOut("Ollama"));
    state.settings["round.towers"] = { on: ["claude"], known: ["claude", "ollama"] };
    expect(page()).toContain(S.body.judgeLeftOut("Ollama"));
  });
});

describe("what is counted (decision 593)", () => {
  /** A town whose last round was stopped with its ideas in: they are there, and nobody graded them. */
  const stopped = () => {
    const state = WORLDS["a season done"]();
    const round = newest(state);
    Object.assign(round, { status: "aborted", summary: null, launched: [], abortReason: "You stopped it." });
    const its = ideasOf(state, round);
    for (const i of its) Object.assign(i, { score: null, grades: [], vote: "none", status: "none" });
    const all = Object.values(state.ideas).filter((i) => i.mergedInto === null);
    return { state, round, its, all, graded: all.filter((i) => i.score).length };
  };

  it("calls what the AIs did graded, and never more than there are (9, 10)", () => {
    const { state, round, its, all, graded } = stopped();
    const words = foundWords(state, findIdeas(state, all, `round ${round.number}`), `round ${round.number}`);
    expect(words).toBe(`${its.length} ideas without grades, from round ${round.number}`);
    expect(foundWords(state, findIdeas(state, all, "practice"), "practice")).toBe(
      `${graded} ideas by Practice, and ${all.length - graded} without grades`,
    );
    // A stopped round's ideas are in neither figure of whoever wrote them.
    const people = draw("Agents", state);
    for (const [, n, of] of people.matchAll(/>(\d+) of (\d+)</g)) expect(Number(n)).toBe(Number(of));
    // One merged into another's is no idea of its own.
    const [one, two] = its as [IdeaState, IdeaState];
    two.mergedInto = one.id;
    expect(plain(draw("Round", state, { openId: state.roundOrder[0] ?? "" }))).toContain(
      S.body.ideasUngraded(its.length - 1),
    );
    two.mergedInto = null;
    // Its ideas say so once, in the head over them, and in the list of ideas on the round.
    const page = draw("Round", state);
    expect(plain(page)).toMatch(
      new RegExp(`${S.body.haveNoGrades(its.length)}|${S.body.youStoppedAll}|${S.body.closedAll}`),
    );
    expect(count(itsOwn(page), LETTER)).toBe(0);
    expect(draw("Board", state)).toContain(`<span class="sm">${S.labels.stoppedShort}</span>`);
  });

  it("counts on How it works only the people who write here (18)", () => {
    const state = WORLDS["a new world"]();
    const [practice] = Object.values(state.towers).filter((t) => t.policy === "mock");
    const other = Object.values(state.towers).find((t) => t.policy !== "mock");
    if (other)
      Object.assign(other, { opened: true, status: "power_cut", statusReason: "Not connected yet." });
    expect(practice?.agentIds.length).toBe(4);
    expect(plain(draw("How", state))).toContain(S.body.howWriteLine(4, null));
  });

  it("calls nothing in the app a joke: no line is for fun, and no joke award shows (decision 516)", () => {
    const state = WORLDS["a season done"]();
    const joke = Object.values(state.agents)
      .flatMap((a) => a.awards)
      .find((a) => a.kind === "silly")?.award;
    expect(joke).toBeDefined();
    for (const page of Object.keys(PAGES)) {
      const html = draw(page, state, { config: configFor(state) });
      expect(html, page).not.toMatch(/for fun/i);
      expect(html, page).not.toContain(joke as string);
    }
    for (const id of Object.keys(state.agents))
      expect(draw("Agents", state, { config: configFor(state), openId: id })).not.toContain(joke as string);
  });
});

describe("Saved and Side by side (decision 577)", () => {
  /** A finished world with this many ideas saved and, if asked, the owner's own pick made. */
  function deciding(ideas: number, picked: boolean, events = season): { state: WorldState; ids: string[] } {
    const state = reduceEvents(events);
    let seq = state.seq;
    const add = (event: Partial<AppEvent>): void => {
      seq += 1;
      applyEvent(state, {
        seq,
        ts: 1_800_000_000_000 + seq,
        roundId: null,
        actorId: "user",
        v: 1,
        ...event,
      } as AppEvent);
    };
    const open = state.ideaOrder
      .map((id) => state.ideas[id] as IdeaState)
      .filter((i) => i.mergedInto === null && !shortlistedIdeas(state).includes(i));
    for (const idea of open.slice(0, Math.max(0, ideas - shortlistedIdeas(state).length)))
      add({
        type: "idea.status_changed",
        payload: { ideaId: idea.id, status: "shortlist" },
      } as Partial<AppEvent>);
    const ids = shortlistedIdeas(state)
      .slice(0, 5)
      .map((i) => i.id);
    if (picked)
      add({ type: "shortlist.picked", payload: { ideaIds: ids, pickedId: ids[0] } } as Partial<AppEvent>);
    return { state, ids };
  }

  it("sets what each is and how it is tried out side by side, with two grades apart and no single score", () => {
    const { state, ids } = deciding(3, true, first);
    const html = draw("MyIdeas", state, { openId: "compare" });
    expectWhole(html, "side by side");
    expectBuilt(html, "side by side");
    expectInOrder(html, [
      ...ids.slice(0, 1).map((id) => `href="#/board/${id}"`),
      `>${LINE_NAMES.originality}</td>`,
      `>${LINE_NAMES.usefulness}</td>`,
      `>${S.labels.whatItIs}</td>`,
      `>${S.labels.partFor}</td>`,
      `>${S.labels.doFirst}</td>`,
    ]);
    // Two grades apart, and nothing of the town's game.
    expect(html).not.toMatch(/combined|share price|overall|winner/i);
  });

  it("keeps what the checks found behind a line that opens", () => {
    const { state } = deciding(3, false, first);
    const html = draw("MyIdeas", state, { openId: "compare" });
    expect(plain(html)).not.toContain(S.labels.judgesDoubts);
  });

  it("puts four beside each other at most, and lets the owner pick which", () => {
    const { state } = deciding(5, false);
    const html = draw("MyIdeas", state, { openId: "compare" });
    expect(count(html, '<th scope="col" class="c">')).toBe(4);
    expect(html).toContain(S.body.pickFour);
    expect(count(html, /class="tok" aria-pressed="false" disabled=""/g)).toBeGreaterThan(0);
  });

  it("gives every saved idea its rows for trying it out, however many there are", () => {
    const few = draw("MyIdeas", deciding(2, false, first).state);
    expect(count(few, "data-idea=")).toBe(2);
    expect(count(few, 'class="trial"')).toBe(2);
    const { state } = deciding(5, false);
    const many = draw("MyIdeas", state);
    const all = count(many, "data-idea=");
    expect(all).toBeGreaterThan(3);
    expect(count(many, 'class="trial"')).toBe(all);
    expect(many).not.toContain("aria-expanded");
  });

  it("says how a test with numbers of its own ended, side by side, and never counts its visitors as people asked", () => {
    const { state, ids } = deciding(2, false, first);
    const idea = state.ideas[ids[0] ?? ""] as IdeaState;
    state.tests.ad = {
      testLogId: "ad",
      testId: "T2",
      ideaId: idea.id,
      result: "pass",
      resultAt: 1,
      combine: "all",
      criteria: [{ label: "sign up", bar: 0.04, minSample: 200, count: 1200, sample: 30_000 }],
      tally: [],
    } as unknown as (typeof state.tests)[string];
    idea.testLogIds = ["ad"];
    const html = plain(draw("MyIdeas", state, { openId: "compare" }));
    expect(html).toContain(S.body.resultIs(S.labels.resultPass));
    expect(html).not.toMatch(/1200 yes|28800 no/);
  });

  it("keeps a finished test on its idea's page once the idea is rejected or taken out of Saved", () => {
    const { state, ids } = deciding(2, false, first);
    const idea = state.ideas[ids[0] ?? ""] as IdeaState;
    state.tests.own = {
      testLogId: "own",
      testId: OWN_TEST,
      ideaId: idea.id,
      result: "fail",
      resultAt: 1,
      combine: "all",
      criteria: [{ label: "say yes", bar: 3, minSample: 4, count: 0, sample: 4, below: 1 }],
      tally: [],
    } as unknown as (typeof state.tests)[string];
    idea.testLogIds = ["own"];
    for (const status of ["shortlist", "reject", "none"] as const) {
      idea.status = status;
      const html = plain(draw("Board", state, { openId: idea.id }));
      expect(html, status).toContain(S.body.tryDrop);
      expect(html, status).toContain(S.body.tryTally(0, 4, 4));
    }
  });

  it("offers nothing to do with an idea that was the same as another, but the way to that one", () => {
    const { state, ids } = deciding(2, false, first);
    const [one, two] = ids.map((id) => state.ideas[id] as IdeaState);
    if (!one || !two) throw new Error("too few ideas");
    expect(draw("Board", state, { openId: two.id })).toContain("save1");
    two.mergedInto = one.id;
    const html = draw("Board", state, { openId: two.id });
    expect(plain(html)).toContain(S.body.sameAsLead);
    expect(html).toContain(`href="#/board/${one.id}"`);
    expect(html).not.toContain("save1");
    expect(html).not.toContain("reject1");
  });

  it("shows nothing that isn't saved: an empty page is a line and the way to the ideas", () => {
    const state = WORLDS["a first round done"]();
    for (const i of Object.values(state.ideas)) i.status = "none";
    const html = draw("MyIdeas", state);
    expect(plain(html)).toContain(S.body.savedNone);
    expect(count(html, "data-idea=")).toBe(0);
    expect(count(html, "btn gold")).toBe(1);
  });
});

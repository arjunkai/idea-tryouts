import {
  DELIVERY_PREFIX,
  deliveryFacts,
  type FieldOffice,
  findTownThing,
  type TowerSite,
  type TownThing,
  townScene,
  type WorldState,
} from "@agent-city/shared";
import { ChevronRight, X } from "lucide-react";
import { type ReactNode, useEffect, useRef } from "react";
import { lately, roundsBack } from "../ais";
import { lastAnswer } from "../answers";
import type { ConfigView, UsageView } from "../api";
import { shortTower } from "../feedlines";
import { formatCount, formatDuration } from "../format";
import { replaceAddress } from "../routes";
import { S } from "../strings";
import { aiNow, doesNow, isWaiting } from "../townwords";
import { LIMIT_WORDS, nearestLimit, usageMeters } from "../usagemeters";
import { calledBy, shortName, wholeLine } from "../words";
import { AiBuilding } from "./aibuilding";
import { aiState, costsOf } from "./aistate";
import { FaceOf } from "./face";
import { KeyForm } from "./keyfield";
import { Ic } from "./kit";
import { nameOf, useNow } from "./ui";

/**
 * What a panel in the town says of the thing that was pressed, built as a map shows a place (decision 606, after Apple Maps'
 * card): its name and one line, the ways on side by side, one or two short facts, then the rest.
 */
interface Told {
  title: string;
  /** Its picture beside the name. */
  sign?: ReactNode;
  /** Under the name: what it does at this moment, or whose it is. */
  under?: ReactNode;
  text?: ReactNode;
  links?: ReadonlyArray<{ text: string; href: string }>;
  facts?: ReadonlyArray<{ name: string; says: string }>;
  more?: ReactNode;
}

const at = (id: string): string => `#/town/${encodeURIComponent(id)}`;

function towerTold(state: WorldState, id: string, config: ConfigView | null, now: number): Told | null {
  const tower = state.towers[id];
  if (!tower) return null;
  const title = shortTower(tower.name);
  const sign = <AiBuilding state={state} id={id} off={isWaiting(tower)} />;
  // One of this computer that has never answered: what it costs, and the way to where it is connected.
  if (isWaiting(tower))
    return config?.mockOnly
      ? { title, sign, text: S.body.noKeysInPractice }
      : {
          title,
          sign,
          text: S.body.notConnectedYet(costsOf(tower.policy)),
          links: [{ text: S.buttons.connect, href: "#/settings/ai" }],
        };
  const is = aiState(state, tower, config, false, now);
  const people = tower.agentIds.filter((a) => state.agents[a]?.active);
  const round = state.rounds[state.currentRoundId ?? ""];
  const working = !is.trouble && round?.status === "running" && round.towers.includes(tower.id);
  // The practice AI asks nobody anything: it has nothing to count.
  const pretend = tower.policy === "mock";
  return {
    title,
    sign,
    under: <span className={is.trouble ? "bad" : undefined}>{aiNow(state, tower, is)}</span>,
    text: is.trouble && is.help ? is.help : null,
    links: [
      { text: S.headings.people, href: `#/agents/${encodeURIComponent(`at:${id}`)}` },
      ...(pretend ? [] : [{ text: S.headings.usage, href: `#/usage/${encodeURIComponent(id)}` }]),
    ],
    facts: pretend ? [] : figuresOf(state, id),
    more: people.map((a) => (
      <a key={a} className="item go1" href={at(a)}>
        <span className="who">
          <FaceOf state={state} id={a} />
          <span>
            <span className="t plain">{nameOf(state, a)}</span>
          </span>
        </span>
        {working ? <span className="sm">{doesNow(state, a)}</span> : null}
        <Ic of={ChevronRight} />
      </a>
    )),
  };
}

/** The two figures Usage leads with, as it had them last: how much of its limit an AI used, and how much it answered. */
function figuresOf(state: WorldState, id: string): Array<{ name: string; says: string }> {
  const use = lastAnswer<UsageView>("usage")?.towers.find((t) => t.towerId === id);
  const near = use ? nearestLimit(usageMeters(use)) : null;
  const amount = (n: number): string => (near?.unit === "usd" ? `$${n.toFixed(2)}` : formatCount(n));
  const { ok, asked } = lately(state, id);
  return [
    ...(use
      ? [
          near?.limit
            ? {
                name: LIMIT_WORDS[near.key]?.head ?? S.labels.usedToday,
                says: S.body.usedOf(amount(near.used), amount(near.limit)),
              }
            : { name: S.labels.usedToday, says: S.body.usedNoLimit(formatCount(use.day.calls)) },
        ]
      : []),
    ...(asked > 0
      ? [
          {
            name: S.body.lastRounds(roundsBack(state)),
            says: `${formatCount(ok)} ${S.body.answeredOf(formatCount(asked))}`,
          },
        ]
      : []),
  ];
}

/** The ideas being tried out, each on a line that opens its place in Saved. */
const triedOut = (offices: readonly FieldOffice[]): ReactNode =>
  offices.map((o) => (
    <a key={o.ideaId} className="item go1" href={`#/myideas/${encodeURIComponent(o.ideaId)}`}>
      <span className="t plain">{shortName(o.title)}</span>
      <Ic of={ChevronRight} />
    </a>
  ));

function told(state: WorldState, thing: TownThing, config: ConfigView | null, now: number): Told | null {
  switch (thing.kind) {
    case "site": {
      // An AI still to come: its panel is where its key goes (decision 450).
      const provider = config?.cloud.find((c) => c.towerId === thing.refId);
      const title = shortTower(thing.name);
      const sign = <AiBuilding state={state} id={thing.refId} off />;
      if (config?.mockOnly || !provider) return { title, sign, text: S.body.noKeysInPractice };
      return {
        title,
        sign,
        text: provider.access === "paid" ? S.body.costsPaid : S.body.costsFree,
        more: <KeyForm provider={provider} onSaved={() => replaceAddress(at(thing.refId))} />,
      };
    }
    case "tower":
      return towerTold(state, thing.refId, config, now);
    case "agent": {
      const agent = state.agents[thing.refId];
      if (!agent) return null;
      const name = agent.profile.name;
      return {
        title: name,
        sign: <FaceOf state={state} id={agent.id} size={48} />,
        under: (
          <>
            <a className="link" href={at(agent.towerId)}>
              {shortTower(state.towers[agent.towerId]?.name ?? "")}
            </a>
            , {agent.profile.title.toLowerCase()}
          </>
        ),
        links: [{ text: S.body.pageOf(calledBy(name)), href: `#/agents/${encodeURIComponent(agent.id)}` }],
        facts: [
          { name: S.labels.nowWord, says: doesNow(state, agent.id) ?? S.body.waitsForRound },
          { name: S.labels.level, says: String(agent.level) },
        ],
      };
    }
    case "whiteboard":
    case "building": {
      const building = thing.kind === "building" ? state.buildings[thing.refId] : undefined;
      const idea = state.ideas[building?.spec.sourceIdeaId ?? thing.refId];
      if (!idea) return null;
      const name = shortName(idea.current.title);
      return {
        title: name,
        text: !building
          ? wholeLine(idea.current.oneLiner)
          : building.stage === "complete"
            ? S.body.builtFor(name)
            : S.body.beingBuilt(Math.round(building.progress * 100)),
        links: [{ text: S.labels.theIdea, href: `#/board/${encodeURIComponent(idea.id)}` }],
      };
    }
    case "field_office": {
      const idea = state.ideas[thing.refId];
      return idea
        ? {
            title: shortName(idea.current.title),
            text: S.body.triedOutNow,
            links: [{ text: S.headings.saved, href: `#/myideas/${encodeURIComponent(idea.id)}` }],
          }
        : null;
    }
    case "pizzeria":
      return {
        title: S.headings.pizzeria,
        text: S.body.pizzeriaIs,
        links: [{ text: S.headings.usage, href: "#/usage" }],
      };
    case "noticeboard":
    case "landmark": {
      if (thing.kind === "landmark" && thing.refId === "grader-lab")
        return {
          title: thing.name,
          text: S.body.labIs,
          links: [{ text: S.headings.judgesTested, href: "#/lab/tests" }],
        };
      const scene = townScene(state);
      const here = scene.fieldOfficesOn === (thing.kind === "noticeboard" ? "noticeboard" : "test_site");
      const offices = here ? scene.fieldOffices : [];
      return {
        title: thing.kind === "noticeboard" ? S.headings.noticeboard : thing.name,
        text: offices.length > 0 ? S.body.boardIs : S.body.boardEmpty,
        more: triedOut(offices),
        links: [{ text: S.headings.saved, href: "#/myideas" }],
      };
    }
    case "delivery": {
      const facts = deliveryFacts(state, thing.refId);
      if (!facts) return null;
      const ms = facts.startedAt === null ? null : now - facts.startedAt;
      // The clock here and the event's don't agree in a replay: then no time is said.
      const since = ms !== null && ms >= 0 && ms < 3_600_000 ? formatDuration(ms) : null;
      const how =
        facts.stage === "delivered"
          ? S.body.orderThere
          : facts.stage === "waiting"
            ? S.body.orderWaits
            : since
              ? S.body.orderOut(since)
              : S.body.orderRides;
      const its = facts.roundId !== null && facts.roundId === state.currentRoundId;
      return {
        title: S.headings.deliveryTo(shortTower(facts.tower)),
        text: `${facts.agent ? `${S.body.orderedBy(facts.agent)} ` : ""}${how}`,
        links: [
          its ? { text: S.labels.theRound, href: "#/round" } : { text: S.headings.usage, href: "#/usage" },
        ],
      };
    }
  }
}

/** The panel at the right of the town: what was pressed, a sentence on it, its people or its key, and one or two ways on. */
export function TownPanel({
  state,
  config,
  sites,
  id,
  onClose,
}: {
  state: WorldState;
  config: ConfigView | null;
  sites: readonly TowerSite[];
  /** The thing's address in the town. */
  id: string;
  onClose: () => void;
}) {
  const heading = useRef<HTMLHeadingElement | null>(null);
  const delivery = id.startsWith(DELIVERY_PREFIX);
  // A delivery is over in seconds: its panel counts them.
  const now = useNow(delivery ? 1000 : 15_000);
  // biome-ignore lint/correctness/useExhaustiveDependencies: another thing in the panel is the trigger.
  useEffect(() => {
    heading.current?.focus({ preventScroll: true });
  }, [id]);
  const thing = findTownThing(state, id, sites);
  const says: Told =
    (thing ? told(state, thing, config, now) : null) ??
    (delivery ? { title: S.headings.delivery, text: S.body.orderThere } : { title: S.body.notInTown });
  return (
    <section className="panel place1 in-soft" data-over-town aria-label={says.title}>
      <div className="hd">
        {says.sign}
        <span>
          <h2 ref={heading} tabIndex={-1}>
            {says.title}
          </h2>
          {says.under ? <span className="under2">{says.under}</span> : null}
        </span>
        <button type="button" className="icon" aria-label={S.buttons.closeSheet} onClick={onClose}>
          <Ic of={X} />
        </button>
      </div>
      {says.text ? <p>{says.text}</p> : null}
      {says.links && says.links.length > 0 ? (
        <div className="ways1">
          {says.links.map((l) => (
            <a key={l.text} className="btn" href={l.href}>
              {l.text}
            </a>
          ))}
        </div>
      ) : null}
      {says.facts && says.facts.length > 0 ? (
        <dl className="facts1">
          {says.facts.map((f) => (
            <div key={f.name}>
              <dt>{f.name}</dt>
              <dd className="num">{f.says}</dd>
            </div>
          ))}
        </dl>
      ) : null}
      {says.more ? <div className="more1">{says.more}</div> : null}
    </section>
  );
}

import { IdeaFields } from "@agent-city/shared";
import { describe, expect, it } from "vitest";
import { blurbIdea, type KickstarterProject, matchPairs, parseProject, stripName } from "./kickstarter-pairs";

const DAY = 86_400_000;
const since = Date.UTC(2025, 6, 1);
let n = 0;
const project = (over: Partial<KickstarterProject>): KickstarterProject => {
  n += 1;
  return {
    id: String(1000 + n),
    name: `Project ${n}`,
    blurb: "A small device that keeps a plant watered while you travel for two weeks.",
    category: "technology/gadgets",
    country: "US",
    goalUsd: 10_000,
    launchedAt: since + 10 * DAY,
    staffPick: false,
    creatorId: `c${n}`,
    funded: true,
    ...over,
  };
};

describe("Kickstarter matched pairs (decision 313)", () => {
  it("pairs a funded project with the closest match and uses each project once", () => {
    const f = project({ funded: true });
    const near = project({ funded: false, goalUsd: 10_500 });
    const far = project({ funded: false, goalUsd: 12_400 });
    const pairs = matchPairs([f, far, near], since);
    expect(pairs).toHaveLength(1);
    expect(pairs[0]?.unfunded.id).toBe(near.id);
  });

  it("keeps apart other subcategories, countries, staff picks, far goals, far launches and early launches", () => {
    const f = project({ funded: true });
    const misses = [
      project({ funded: false, category: "technology/apps" }),
      project({ funded: false, country: "GB" }),
      project({ funded: false, staffPick: true }),
      project({ funded: false, goalUsd: 13_000 }),
      project({ funded: false, launchedAt: f.launchedAt + 31 * DAY }),
    ];
    expect(matchPairs([f, ...misses], since)).toEqual([]);
    const early = project({ funded: true, launchedAt: since - DAY });
    const its = project({ funded: false, launchedAt: since - DAY });
    expect(matchPairs([early, its], since)).toEqual([]);
    const art = project({ funded: true, category: "art/painting" });
    expect(matchPairs([art, project({ funded: false, category: "art/painting" })], since)).toEqual([]);
  });

  it("leaves out creators seen more than once", () => {
    const f = project({ funded: true, creatorId: "repeat" });
    const other = project({ funded: false, creatorId: "repeat" });
    const u = project({ funded: false });
    expect(matchPairs([f, other, u], since)).toEqual([]);
  });

  it("takes the project's name out of its blurb", () => {
    expect(
      stripName("Oaketa hides storage behind your sofa. Oaketa lifts.", "Oaketa: Electric Lift Storage"),
    ).toBe("it hides storage behind your sofa. it lifts.");
    expect(stripName("The CALIV M1 keeps phones cool.", "CALIV M1 - Passive Case")).toBe(
      "The it keeps phones cool.",
    );
  });

  it("takes the name out as whole words only", () => {
    expect(stripName("A charging station for Ion lamps.", "Ion: smart lamp")).toBe(
      "A charging station for it lamps.",
    );
    expect(stripName("Search faster with Arc.", "Arc - a better search")).toBe("Search faster with it.");
  });

  it("reads a webrobots line and makes a valid idea from it", () => {
    const line = JSON.stringify({
      data: {
        id: 7,
        name: "Brew Buddy",
        blurb: "Brew Buddy times your tea and tells you when it is ready to drink.",
        state: "successful",
        goal: 5000,
        static_usd_rate: 1.2,
        country: "GB",
        category: { slug: "food/drinks" },
        launched_at: 1_760_000_000,
        staff_pick: false,
        creator: { id: 9 },
      },
    });
    const p = parseProject(line);
    expect(p).toMatchObject({
      id: "7",
      goalUsd: 6000,
      category: "food/drinks",
      funded: true,
      creatorId: "9",
    });
    expect(parseProject(line.replace('"successful"', '"live"'))).toBeNull();
    const idea = blurbIdea(p as KickstarterProject);
    expect(IdeaFields.safeParse(idea).success).toBe(true);
    expect(idea.oneLiner).not.toContain("Brew Buddy");
    expect(idea.title).toBe("A drinks project");
  });
});

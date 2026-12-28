import { describe, expect, it } from "vitest";
import { S } from "./strings";
import { fallsShort, usageMeters } from "./usagemeters";

const w = (calls: number, tokens = 0, costUsd = 0) => ({ calls, tokens, costUsd });
const view = (limits: Record<string, number>, extra: object = {}) => ({
  round: w(0),
  hour: w(487),
  day: w(997, 150_000, 0.42),
  week: w(997),
  limits,
  ...extra,
});

describe("whether an AI has enough left for a round", () => {
  const asks = { calls: 21, tokens: 9000 };
  it("says how many requests it has left today, and how many are needed", () => {
    expect(fallsShort(view({ requestsPerDay: 1003 }), asks, 1)).toEqual({
      left: 6,
      needs: 21,
      always: false,
    });
    expect(fallsShort(view({ requestsPerDay: 1018 }), asks, 1)).toBeNull();
    expect(fallsShort(view({ requestsPerDay: 1018 }), asks, 2)).toMatchObject({ left: 21, needs: 42 });
    expect(fallsShort(view({}), asks, 5)).toBeNull();
  });

  it("counts what every model of an AI has left, since it goes on with the next", () => {
    const byModel = (calls: number[]) => ({
      dayByModel: calls.map((n, k) => ({ model: `m${k}`, calls: n, tokens: 0 })),
    });
    expect(fallsShort(view({ requestsPerDay: 16 }, byModel([16, 9])), asks, 1)).toEqual({
      left: 7,
      needs: 21,
      always: false,
    });
    expect(fallsShort(view({ requestsPerDay: 16 }, byModel([2, 3])), asks, 1)).toBeNull();
  });

  it("tells what is so every day from what is so today", () => {
    const fresh = { day: w(0), week: w(0) };
    // Gemini gives 16 requests a day for each of two models, and a round wants more than both.
    const both = { dayByModel: ["a", "b"].map((model) => ({ model, calls: 0, tokens: 0 })) };
    const big = { calls: 49, tokens: 9000 };
    expect(fallsShort(view({ requestsPerDay: 16 }, { ...fresh, ...both }), big, 1)).toEqual({
      left: 32,
      needs: 49,
      always: true,
    });
    // Three rounds are more than a day has, one isn't.
    expect(fallsShort(view({ requestsPerDay: 50 }, fresh), big, 3)).toMatchObject({
      left: 50,
      always: false,
    });
  });

  it("knows the other limits as well, without a number of requests", () => {
    expect(fallsShort(view({ callsPerRound: 20 }), asks, 1)).toMatchObject({ left: null, needs: 21 });
    expect(fallsShort(view({ callsPerWeek: 1010 }), asks, 1)).toMatchObject({ left: null, needs: 21 });
    expect(fallsShort(view({ tokensPerDay: 155_000 }), asks, 1)).toMatchObject({ left: null, needs: 21 });
    expect(
      fallsShort(view({ tokensPerDay: 160_000, callsPerWeek: 2000, callsPerRound: 40 }), asks, 1),
    ).toBeNull();
  });
});

describe("a tower's usage meters (decisions 303, 304)", () => {
  it("shows the day's requests against a free tower's daily limit, not empty rows", () => {
    const meters = usageMeters(view({ requestsPerMinute: 30, requestsPerDay: 3000 }));
    expect(meters.map((m) => [m.label, m.used, m.limit])).toEqual([[S.labels.lastDay, 997, 3000]]);
  });

  it("shows token and dollar caps, with dollars in cents", () => {
    const meters = usageMeters(view({ requestsPerDay: 80, tokensPerDay: 160_000, usdPerDay: 1 }));
    expect(meters.map((m) => m.label)).toEqual([
      S.labels.lastDay,
      S.labels.lastDayTokens,
      S.labels.lastDayUsd,
    ]);
    expect([meters[2]?.used, meters[2]?.limit]).toEqual([0.42, 1]);
  });

  it("counts a fallback tower's day per model, as the gate does", () => {
    const meters = usageMeters(
      view(
        { requestsPerDay: 16 },
        {
          dayByModel: [
            { model: "gemini-3.8-flash", calls: 16, tokens: 0 },
            { model: "gemini-3.5-flash-lite", calls: 9, tokens: 0 },
          ],
        },
      ),
    );
    expect(meters.map((m) => [m.label, m.used, m.limit])).toEqual([
      [S.labels.lastDayModel("gemini-3.8-flash"), 16, 16],
      [S.labels.lastDayModel("gemini-3.5-flash-lite"), 9, 16],
    ]);
  });

  it("shows each limit a subscription sets", () => {
    const meters = usageMeters(
      view({ callsPerRound: 30, callsPerHour: 60, callsPerWeek: 300, tokensPerRound: 200_000 }),
    );
    expect(meters.map((m) => m.limit)).toEqual([30, 200_000, 60, 300]);
  });

  it("with no limit set, counts the round, hour and week", () => {
    expect(usageMeters(view({})).map((m) => m.label)).toEqual([
      S.labels.thisRound,
      S.labels.thisHour,
      S.labels.thisWeek,
    ]);
  });
});

import type { PowerView, WorldState } from "@agent-city/shared";
import { useEffect } from "react";
import { keepAnswer } from "./answers";
import { api, type ConfigView, failed } from "./api";
import { shownInSteps } from "./components/steps";
import { faceName } from "./faces";
import { figuresFor, isBusy, planNow, warmFigures } from "./roundfigures";
import { world } from "./store";
import { themeStore } from "./theme";

/** What changes with every round: the figures of New round and of Usage, and the newest requests. */
export async function warmFiguresAndCalls(state: WorldState, config: ConfigView | null): Promise<void> {
  // Nothing to work out for a next round while one runs; what the other pages ask for is wanted all the same.
  if (!isBusy(state)) await warmFigures(state, config);
  const usage = await api.usage();
  if (!failed(usage)) keepAnswer("usage", usage);
  const calls = await api.calls({ failed: false, limit: 500 });
  if (!failed(calls)) keepAnswer("calls", calls);
}

/** What stays as it is while the app is open: how Windows is set, the graphics card, the linked phones, the judges' tests. */
async function warmRest(): Promise<void> {
  const phone = await api.phone();
  if (!failed(phone)) keepAnswer("phone", phone);
  const machine = await api.machine();
  if (!failed(machine)) keepAnswer("card", machine.gpu, true);
  const power = await api.power();
  if (!failed(power)) keepAnswer<PowerView | null>("power", power.power, true);
  const lab = await api.lab();
  if (!failed(lab)) keepAnswer("lab", lab);
}

/** The small pictures of the people here and of the AIs, held so that the browser never has to fetch one while a page stands. */
const held = new Map<string, HTMLImageElement>();
function warmPictures(state: WorldState, theme: "light" | "dark"): void {
  const sky = theme === "light" ? "day" : "night";
  const people = Object.values(state.agents)
    .filter((a) => a.active)
    .map((a) => `/people/${faceName(a.id, a.profile.look.palette[0])}-${theme}-s.webp`);
  const ais = state.towerOrder.flatMap((id) => [
    `/town/ai-${id}-${sky}.webp`,
    `/town/ai-${id}-off-${sky}.webp`,
  ]);
  const steps = shownInSteps.map((id) => `/people/${faceName(id)}-${theme}.webp`);
  for (const src of [...people, ...ais, ...steps]) {
    if (held.has(src)) continue;
    const picture = new Image();
    picture.src = src;
    held.set(src, picture);
  }
}

/** Once the first screen has had its turn; a change of a setting is followed sooner. */
const FIRST_MS = 3500;
const NEXT_MS = 1200;
let restAsked = false;

/** Asks for what the pages ask for as they open, before anybody opens one, and again after each round. */
export function useWarmAnswers(state: WorldState, config: ConfigView | null): void {
  const here = state.world !== null && config !== null;
  const theme = themeStore.theme();
  useEffect(() => {
    if (!here) return;
    const timer = window.setTimeout(() => warmPictures(world.state, theme), FIRST_MS);
    return () => window.clearTimeout(timer);
  }, [here, theme]);
  // What New round would ask for now: a round that ended, an AI switched off or a new limit makes it another.
  const asksFor = here ? figuresFor(state, planNow(state, config, true)) : "";
  useEffect(() => {
    if (asksFor === "") return;
    const timer = window.setTimeout(
      () => {
        void warmFiguresAndCalls(world.state, config).then(() => {
          if (restAsked) return;
          restAsked = true;
          return warmRest();
        });
      },
      restAsked ? NEXT_MS : FIRST_MS,
    );
    return () => window.clearTimeout(timer);
  }, [asksFor, config]);
}

import type { PowerView } from "@agent-city/shared";
import { useEffect, useState } from "react";
import { keepAnswer, lastAnswer } from "../answers";
import { api, failed } from "../api";
import { S } from "../strings";

/** How the computer is set to sleep, asked again when the window comes back: it may have been changed meanwhile. */
export function usePower(): PowerView | null {
  const [power, setPower] = useState<PowerView | null>(() => lastAnswer("power"));
  useEffect(() => {
    let live = true;
    const read = (): void =>
      void api.power().then((result) => {
        if (failed(result)) return;
        keepAnswer("power", result.power, true);
        if (live) setPower(result.power);
      });
    read();
    window.addEventListener("focus", read);
    return () => {
      live = false;
      window.removeEventListener("focus", read);
    };
  }, []);
  return power;
}

const LID_DOES = {
  nothing: S.labels.lidNothing,
  sleep: S.labels.lidSleep,
  hibernate: S.labels.lidHibernate,
  shutdown: S.labels.lidShutdown,
} as const;

/** What Windows does with this computer when it is left alone, in sentences: only what could be read. */
export function powerFacts({ battery, sleepAfter, lid }: PowerView): string {
  if (!sleepAfter) return "";
  const fact = (from: string, on: "mains" | "battery"): string => {
    const seconds = sleepAfter[on];
    return S.body.powerFact(
      from,
      seconds > 0 ? Math.max(1, Math.round(seconds / 60)) : null,
      lid ? LID_DOES[lid[on]] : null,
    );
  };
  const same = sleepAfter.mains === sleepAfter.battery && lid?.mains === lid?.battery;
  if (!battery || same) return fact(S.labels.leftAlone, "mains");
  return `${fact(S.labels.pluggedIn, "mains")} ${fact(S.labels.onBattery, "battery")}`;
}

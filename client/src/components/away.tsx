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

/** When Windows puts this computer to sleep, in one line: only what could be read (640). */
export function powerFacts({ battery, sleepAfter, lid }: PowerView): string {
  if (!sleepAfter) return "";
  const when = (on: "mains" | "battery"): string => {
    const seconds = sleepAfter[on];
    return S.body.sleepsWhen(
      seconds > 0 ? Math.max(1, Math.round(seconds / 60)) : null,
      lid?.[on] ?? "nothing",
    );
  };
  const [mains, onBattery] = [when("mains"), when("battery")];
  if (!battery || mains === onBattery) return `${mains.charAt(0).toUpperCase()}${mains.slice(1)}`;
  return S.body.sleepsBoth(mains, onBattery);
}

import { findTownThing, type WorldState } from "@agent-city/shared";
import { useEffect, useMemo, useState } from "react";
import type { ConfigView } from "../api";
import { Page, Top } from "../components/kit";
import { TownCard } from "../components/towncard";
import { TownMap } from "../components/townmap";
import { TownPanel } from "../components/townpanel";
import { navigate, useTheme } from "../components/ui";
import { S } from "../strings";

/**
 * The town in a window too narrow for it, or with no mouse: its 2D map on a page, under it what was pressed, and how large
 * the town is. In a wide window with a mouse this address is the town itself (Home.tsx).
 */
export function TownPage({
  state,
  focusId,
  config,
}: {
  state: WorldState;
  focusId: string | null;
  config: ConfigView | null;
}) {
  const { theme } = useTheme();
  const thing = focusId ? findTownThing(state, focusId) : null;
  // What was pressed says what it is under the map: out of sight, a press seemed to do nothing.
  const [spot, setSpot] = useState<HTMLElement | null>(null);
  // In braces: Chrome gives a promise back, and React took it for the clean-up (effects.test.ts).
  // biome-ignore lint/correctness/useExhaustiveDependencies: another thing pressed is the trigger.
  useEffect(() => {
    spot?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [spot, focusId]);
  const none = useMemo(() => [], []);
  return (
    <Page>
      <Top title={S.headings.town} />
      <div className="box mapbox">
        <TownMap
          state={state}
          marked={thing?.markId ?? null}
          onSelect={(id) => navigate("town", encodeURIComponent(id))}
          fill
          label={`${S.headings.town}. ${S.body.mapMoves}`}
        />
      </div>
      {focusId ? (
        <div className="under1 inpage" ref={setSpot}>
          <TownPanel
            state={state}
            config={config}
            sites={none}
            id={focusId}
            onClose={() => navigate("town", "")}
          />
        </div>
      ) : null}
      {state.settings["town.noScore"] === true ? null : (
        <div className="gap inpage">
          <section className="panel grown">
            <TownCard state={state} night={theme === "dark"} />
          </section>
        </div>
      )}
    </Page>
  );
}

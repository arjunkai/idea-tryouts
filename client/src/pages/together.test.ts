import { expect, test } from "vitest";
import { together } from "../components/settingrow";
import { world } from "../store";

test("two rows of one setting, changed one after the other, keep each other", () => {
  world.state.settings["round.settings"] = { critics: 1 };
  expect(together("round.settings", { critics: 2 })).toEqual({ critics: 2 });
  // The first save has not come back yet.
  expect(together("round.settings", { ideasPerAgent: 2 })).toEqual({ critics: 2, ideasPerAgent: 2 });
  // Another setting knows nothing of it.
  expect(together("tower.x.modelByTitle", { Intern: "m" })).toEqual({ Intern: "m" });
});

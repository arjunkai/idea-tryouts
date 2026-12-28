import { describe, expect, it } from "vitest";
import app from "../App.tsx?raw";
import { confirmAction } from "./confirm";

const ask = (title: string) => ({ title, body: "", confirm: "Stop it", cancel: "Keep it running" });

describe("a second question", () => {
  it("answers the first with a no", async () => {
    const first = confirmAction(ask("Stop the round?"));
    void confirmAction(ask("Clear the kept requests?"));
    await expect(first).resolves.toBe(false);
  });
});

describe("where questions show", () => {
  it("is over the town as well as over the pages: a question asked in the town opened on the next page", () => {
    const hosts = /const overAll = \([\s\S]*?\);/.exec(app)?.[0] ?? "";
    for (const host of ["<Said ", "<LeaveDialog />", "<ConfirmDialog />", "<Ceremony"])
      expect(hosts).toContain(host);
    const home = app.slice(app.indexOf('if (route.view === "home")'), app.indexOf("const marked = "));
    expect(home).toContain("{overAll}");
  });
});

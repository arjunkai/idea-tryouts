import { afterEach, describe, expect, it } from "vitest";
import { buildServer } from "./api/server";
import { type FrontDoor, frontDoor } from "./frontdoor";
import { testApp } from "./testing/harness";

const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => {
  while (cleanups.length > 0) await cleanups.pop()?.();
});
const portOf = (door: FrontDoor): number => (door.server.address() as { port: number }).port;

describe("the front door", () => {
  it("keeps who comes early waiting, answers them with the app's own checks, and closes with it", async () => {
    const door = await frontDoor(0);
    const port = portOf(door);
    let answered = 0;
    const early = fetch(`http://127.0.0.1:${port}/api/health`).then((r) => {
      answered += 1;
      return r.json() as Promise<{ app: string }>;
    });
    // Another site's page is refused by the app's own rule, early or late.
    const foreign = fetch(`http://127.0.0.1:${port}/api/settings`, {
      method: "POST",
      headers: { origin: "http://evil.example", "content-type": "application/json" },
      body: "{}",
    }).then((r) => r.status);
    const app = testApp({ env: { port } as never });
    const { server } = await buildServer(app, { serverFactory: door.serverFactory });
    await new Promise((r) => setTimeout(r, 50));
    expect(answered).toBe(0);
    await server.listen({ host: "127.0.0.1", port });
    door.open();
    cleanups.push(async () => app.dispose());
    expect((await early).app).toBe("agent-city");
    expect(await foreign).toBe(403);
    expect((await fetch(`http://127.0.0.1:${port}/api/health`)).status).toBe(200);
    // The page's socket goes through the same server.
    const socket = new WebSocket(`ws://127.0.0.1:${port}/ws`);
    const first = await new Promise<string>((done, fail) => {
      socket.onmessage = (m) => done(String(m.data).slice(0, 20));
      socket.onerror = () => fail(new Error("no socket"));
    });
    expect(first).toContain("snapshot");
    socket.close();
    await server.close();
    expect(door.server.listening).toBe(false);
  });

  it("says at once that the port is taken", async () => {
    const door = await frontDoor(0);
    cleanups.push(async () => void door.server.close());
    await expect(frontDoor(portOf(door))).rejects.toThrow(/EADDRINUSE/);
  });
});

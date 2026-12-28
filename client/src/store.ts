import { type AppEvent, applyEvent, initialState, type WorldState } from "@agent-city/shared";
import { useSyncExternalStore } from "react";
import { refreshConfig } from "./refresh";

/**
 * The dashboard's copy of the world. It gets a snapshot when the WebSocket
 * connects, then every event, and runs the same pure reducer as the server.
 * Nothing on screen is made up client-side: it is all derived from events.
 */

export type Connection = "connecting" | "connected" | "offline";

type EventListener = (event: AppEvent) => void;

/** How long a new socket may take to open before it is given up and retried. */
const HANDSHAKE_MS = 5000;
/** Once open, how long the snapshot may take: a long-lived world's snapshot is over a megabyte. */
const SNAPSHOT_MS = 30_000;
/** The longest a change waits to be drawn: about a frame. */
const RENDER_EVERY_MS = 16;

class WorldStore {
  state: WorldState = initialState();
  connection: Connection = "connecting";
  /**
   * Why nothing can be saved, or why the town has no recent copy: the server's own sentence. No event can say
   * it, since an event is what can't be saved (decision 549).
   */
  trouble: string | null = null;
  /** Bumped on every change, so React re-renders. */
  version = 0;
  private listeners = new Set<() => void>();
  private eventListeners = new Set<EventListener>();
  /** How many times the page has dialled. Each try is a sign of life the screen can show. */
  attempt = 0;
  private socket: WebSocket | null = null;
  private retry = 0;
  private scheduled = false;
  /**
   * The built dashboard the server first said it serves (`npm start`; null from Vite). A window
   * left open across a restart onto a newer build reloads, so it never runs old code.
   */
  private build: string | null | undefined = undefined;

  connect(): void {
    if (this.socket) return;
    this.attempt += 1;
    this.changed();
    const protocol = location.protocol === "https:" ? "wss" : "ws";
    const socket = new WebSocket(`${protocol}://${location.host}/ws`);
    this.socket = socket;
    // A socket can hang without ever opening or closing: Vite's dev proxy leaves the page's half
    // open when the server is restarting, and then no retry would ever come. One that hasn't
    // opened within HANDSHAKE_MS, or opened and sent no snapshot within SNAPSHOT_MS, is given up.
    // The retry is started here, not left to a close event a hung socket may never fire.
    const giveUp = (): void => {
      if (this.socket !== socket) return;
      socket.close();
      reconnect();
    };
    let handshake = setTimeout(giveUp, HANDSHAKE_MS);
    socket.addEventListener("open", () => {
      clearTimeout(handshake);
      handshake = setTimeout(giveUp, SNAPSHOT_MS);
    });
    socket.addEventListener("message", (message) => {
      const data = JSON.parse(String(message.data)) as
        | { type: "snapshot"; state: WorldState; build?: string | null; trouble?: string | null }
        | { type: "trouble"; text: string | null }
        | { type: "event"; event: AppEvent }
        | { type: "config" };
      if (data.type === "config") {
        // A key was saved or taken out, here or in another window: no event says so.
        refreshConfig();
        return;
      }
      if (data.type === "trouble") {
        this.trouble = data.text;
        this.changed();
        return;
      }
      if (data.type === "snapshot") {
        clearTimeout(handshake);
        const build = data.build ?? null;
        if (this.build !== undefined && build !== null && build !== this.build) {
          location.reload();
          return;
        }
        this.build = build;
        this.state = data.state;
        this.trouble = data.trouble ?? null;
        this.setConnection("connected");
        this.retry = 0;
      } else if (data.event.seq > this.state.seq) {
        applyEvent(this.state, data.event);
        for (const listener of this.eventListeners) listener(data.event);
      }
      this.changed();
    });
    const reconnect = (): void => {
      clearTimeout(handshake);
      if (this.socket !== socket) return;
      this.socket = null;
      this.setConnection("offline");
      this.retry += 1;
      setTimeout(() => this.connect(), Math.min(5000, 400 * this.retry));
    };
    socket.addEventListener("close", reconnect);
    socket.addEventListener("error", () => socket.close());
  }

  private setConnection(next: Connection): void {
    if (this.connection === next) return;
    this.connection = next;
    this.changed();
  }

  /**
   * Many events can arrive close together; one render a frame is enough. Each socket message is a
   * task of its own, so a microtask rendered once per event: a burst of a thousand events a second
   * held frames near 100 ms. A timer also slows to once a second in a hidden tab, where nobody is
   * looking, instead of rendering every event there.
   */
  private changed(): void {
    // The version moves with the state, never a timer later: React keeps the first of two renders that
    // read one version, so a page that dialled a small new town could draw "connected" and never run
    // what waits for it. Its towers were not fetched and its first round never started, in 3 openings
    // of 40 (the pass of 2026-12-23). Only the news of it waits.
    this.version += 1;
    if (this.scheduled) return;
    this.scheduled = true;
    setTimeout(() => {
      this.scheduled = false;
      for (const listener of this.listeners) listener();
    }, RENDER_EVERY_MS);
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  /** Hear each event as it arrives (the map uses this to send out deliveries). */
  onEvent(listener: EventListener): () => void {
    this.eventListeners.add(listener);
    return () => this.eventListeners.delete(listener);
  }

  getVersion = (): number => this.version;
}

export const world = new WorldStore();

// A hot update of anything this file imports (the shared reducer, for one) runs this file again
// and makes a second store that nothing would ever tell to connect: the app dials once, when it
// mounts. It showed as a town stuck on "Connecting." in a page left open while the code changed.
// Only a development server sends hot updates; the page starts again with the new code.
if (import.meta.hot) import.meta.hot.accept(() => location.reload());

/** The world state, re-rendering on every change. */
export function useWorld(): WorldState {
  useSyncExternalStore(world.subscribe, world.getVersion);
  return world.state;
}

/**
 * For a part of the page that is handed the world, keeps state of its own and has effects that follow the
 * world. The world is one object changed in place, so a draw such a part asks for itself can read news its
 * parent has not passed on yet. React compares what it was handed, finds it the same, throws the draw's
 * effects away and keeps what they depend on: they never run. The town stayed in summer's colours after a
 * tower was founded in December (the pass of 2026-12-23). Reading the version here tells React that something
 * did change.
 */
export function useWorldChanges(follow = true): void {
  // A part kept out of sight sleeps through the world's changes and reads them all when it is shown again.
  const version = follow ? world.getVersion : asleep;
  useSyncExternalStore(world.subscribe, version, version);
}
const asleep = (): number => -1;

export function useConnection(): Connection {
  useSyncExternalStore(world.subscribe, world.getVersion, world.getVersion);
  return world.connection;
}

export function useTrouble(): string | null {
  useSyncExternalStore(world.subscribe, world.getVersion);
  return world.trouble;
}

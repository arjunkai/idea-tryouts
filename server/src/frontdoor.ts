import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";

/**
 * The port is taken as soon as this process runs, before the town is read, and whoever knocks waits until the app is up
 * (decision 546). The window can be started then: it takes the browser about as long as the server needs, and
 * the two used to follow one another with nothing on the screen (the owner, 2026-12-24). Nothing is answered here: every
 * request goes, in the order it came, to the app's own server with all its checks.
 */
export type Handler = (request: IncomingMessage, response: ServerResponse) => void;

export interface FrontDoor {
  /** Handed to Fastify in place of a server of its own. */
  serverFactory: (handler: Handler) => Server;
  /** The app is up: those who wait are let in, and everyone after them at once. */
  open: () => void;
  server: Server;
}

export async function frontDoor(port: number, host = "127.0.0.1"): Promise<FrontDoor> {
  let handler: Handler | null = null;
  let up = false;
  const waiting: Array<[IncomingMessage, ServerResponse]> = [];
  const server = createServer((request, response) => {
    if (up && handler) handler(request, response);
    else waiting.push([request, response]);
  });
  await new Promise<void>((done, fail) => {
    server.once("error", fail);
    server.listen(port, host, () => {
      server.off("error", fail);
      done();
    });
  });
  // Fastify asks the server it is given to listen, and that would fail on one that does: it is told "listening" instead,
  // so its own start, its hooks and its close go as with any other.
  server.listen = ((..._asked: unknown[]) => {
    setImmediate(() => server.emit("listening"));
    return server;
  }) as Server["listen"];
  return {
    server,
    serverFactory: (given) => {
      handler = given;
      return server;
    },
    open: () => {
      up = true;
      // Gave up while it waited.
      for (const [request, response] of waiting.splice(0))
        if (!response.destroyed) handler?.(request, response);
    },
  };
}

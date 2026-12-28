import type { FastifyInstance } from "fastify";
import type { PhoneAccess } from "./access";

/**
 * The phone server's door: open while phone access is on and has an address, and shut otherwise. It listens on
 * 127.0.0.1 alone, like the dashboard's server; what carries a phone's requests to it is Tailscale Serve, which
 * the owner sets up by hand (Settings, Phone). A shut door is no listener at all, not a page that says no.
 */
export class PhoneDoor {
  private open: { server: FastifyInstance; port: number } | null = null;
  private turn: Promise<void> = Promise.resolve();
  /** What stopped it from opening, in words for Settings. */
  problem: string | null = null;

  constructor(
    private readonly access: PhoneAccess,
    readonly port: number,
    private readonly build: () => FastifyInstance,
    private readonly say: (text: string) => void,
  ) {}

  get listening(): boolean {
    return this.open !== null;
  }

  /** Make the door what the settings say. One at a time: two quick switches never leave two listeners. */
  sync(): Promise<void> {
    this.turn = this.turn.then(() => this.settle());
    return this.turn;
  }

  private async settle(): Promise<void> {
    const wanted = this.access.on && this.access.address !== null;
    if (!wanted) {
      this.problem = null;
      await this.shut();
      return;
    }
    if (this.open) return;
    const server = this.build();
    try {
      await server.listen({ host: "127.0.0.1", port: this.port });
      this.open = { server, port: this.port };
      this.problem = null;
      this.say(`phone: listening on http://127.0.0.1:${this.port} for ${this.access.address}`);
    } catch (error) {
      await server.close();
      this.problem = /EADDRINUSE/.test(String(error))
        ? `Port ${this.port} is used by another program. Close it, then turn this off and on again.`
        : "The phone page couldn't start. Turn this off and on again.";
      this.say(`phone: couldn't listen on port ${this.port}`);
    }
  }

  private async shut(): Promise<void> {
    const open = this.open;
    this.open = null;
    if (!open) return;
    await open.server.close();
    this.say("phone: stopped listening");
  }

  /** The app is closing. */
  close(): Promise<void> {
    this.turn = this.turn.then(() => this.shut());
    return this.turn;
  }
}

import { config } from "zod";

// Zod tries at each start whether it may make code out of text. The page's own rules forbid it (server/src/api/dashboard.ts), and every
// browser then writes an error for it. So it doesn't try. Loaded before everything that describes data with Zod.
config({ jitless: true });

/**
 * The one piece of Node a client test uses: `theme.test.ts` runs the script in the page's head
 * against stand-ins for the browser. Declared here, and nothing else of Node, so the client's code
 * cannot lean on Node by accident.
 */
declare module "node:vm" {
  export function runInNewContext(code: string, context: Record<string, unknown>): unknown;
}

/**
 * Ask the browser not to freeze this page while its window is hidden (decision 473).
 *
 * Edge puts a page it cannot see to sleep after a few minutes: its scripts stop and its
 * connection to the server is dropped. The app's own recorder caught what that costs on the
 * owner's window: brought back after seven minutes, four of them frozen, the page dialled the
 * server again, took the whole world again and drew nothing for 1.5 s. A page that holds a Web Lock is left awake: browsers
 * take a held lock as work in hand. A hidden page still draws no frames and its timers still
 * slow to one a second or less, so the graphics card stays free for the models; it only keeps
 * its connection and its place.
 *
 * The lock is shared, so every window of the app holds it at once, and it is never given back:
 * the browser frees it when the page goes.
 */
export function stayAwake(): void {
  const locks = (globalThis.navigator as Navigator | undefined)?.locks;
  if (!locks) return;
  void locks
    .request("agent-city:awake", { mode: "shared" }, () => new Promise<never>(() => undefined))
    .catch(() => undefined);
}

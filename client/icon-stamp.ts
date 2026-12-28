/**
 * Put each icon's content in its address (`/agent-city.ico?v=4f20e5f26a88`). Edge keeps an icon by
 * its address in the app window's profile and does not ask again, so a new logo under the old name
 * left the old one in the title bar and on the taskbar (seen on 2026-12-22). `scripts/window-icon.ps1`
 * does the same with the file it hands Windows. Used by vite.config.ts.
 */
export function stampIcons(html: string, hashOf: (file: string) => string): string {
  return html.replace(
    /(<link rel="(?:icon|apple-touch-icon)" href=")\/([^"?]+)"/g,
    (_whole, start: string, file: string) => `${start}/${file}?v=${hashOf(file)}"`,
  );
}

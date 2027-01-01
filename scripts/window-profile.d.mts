export const QUIET: { readonly edge: readonly string[]; readonly chrome: readonly string[] };
export function windowProfile(browser: "edge" | "chrome", plain: string, mark: string): string;
export function clearSignedIn(plain: string, dir: string): Promise<void>;

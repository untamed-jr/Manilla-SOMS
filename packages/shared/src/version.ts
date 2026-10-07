/** Turns a package.json version into the text shown to people: `0.1.0-beta` becomes `Beta 0.1.0`. */
export function displayVersion(v: string): string {
  const beta = '-beta';
  return v.endsWith(beta) ? `Beta ${v.slice(0, -beta.length)}` : v;
}

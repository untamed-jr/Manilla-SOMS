/**
 * Turns a package.json version into the text shown to people. Versions before 1.0 are betas
 * (owner's versioning rules, VERSIONING.md): `0.3.0` becomes `Beta 0.3.0`. The older
 * `0.1.0-beta` style reads the same, `Beta 0.1.0`.
 */
export function displayVersion(v: string): string {
  const core = v.endsWith('-beta') ? v.slice(0, -'-beta'.length) : v;
  return core.startsWith('0.') ? `Beta ${core}` : core;
}

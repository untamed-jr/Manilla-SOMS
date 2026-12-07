/**
 * Turns a package.json version into the text shown to people. Versions before 1.0 are betas
 * (owner's versioning rules, VERSIONING.md): `0.3.0` becomes `Beta 0.3.0`, and the numbered betas of the launch version read
 * `1.0 Beta 1`. The older
 * `0.1.0-beta` style reads the same, `Beta 0.1.0`.
 */
export function displayVersion(v: string): string {
  // Before go-live: 1.0.0-beta.1 is "1.0 Beta 1" and 1.0.0-rc.1 is "1.0 Release candidate 1" (package.json needs three numbers).
  const launch = /^(\d+)\.(\d+)\.0-(beta|rc)\.(\d+(?:\.\d+)?)$/.exec(v);
  if (launch) return `${launch[1]}.${launch[2]} ${launch[3] === 'beta' ? 'Beta' : 'Release candidate'} ${launch[4]}`;
  const core = v.endsWith('-beta') ? v.slice(0, -'-beta'.length) : v;
  return core.startsWith('0.') ? `Beta ${core}` : core;
}

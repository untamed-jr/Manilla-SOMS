// Measures Manila's page finder on the synthetic photo corpus (src/scan/testCorpus.ts). Run by hand, never by a build:
//   node scripts/measure-page-finder.ts [trials per scenario, default 300] [first seed, default 1000000] [part of a name]
// Each trial draws a 960 by 720 (or 720 by 960) photo with known corners, saves it as a JPEG and runs the whole finder.
import { measure, SCENARIOS } from '../src/scan/testCorpus.ts';

const trials = Number(process.argv[2] ?? 300);
const firstSeed = Number(process.argv[3] ?? 1_000_000);
const only = process.argv[4] ?? '';
const pct = (v: number | null) => (v === null ? '-' : `${(v * 100).toFixed(3)}%`);
const share = (n: number) => `${((n / trials) * 100).toFixed(1)}%`;

console.log(`${trials} trials per scenario, seeds from ${firstSeed}`);
console.log('scenario | expect | right | wrong | not found | cut-off hint | turned | mean error | 95th pct error | worst wrong | ms');
for (const s of SCENARIOS.filter((s) => s.name.includes(only))) {
  const r = await measure(s, trials, firstSeed);
  console.log(
    [
      r.name,
      r.expect,
      share(r.right),
      `${share(r.wrong)} (${r.wrong})`,
      share(r.notFound),
      share(r.cutOff),
      r.turned,
      pct(r.meanError),
      pct(r.p95Error),
      pct(r.worstWrong),
      r.meanMs.toFixed(1),
    ].join(' | '),
  );
}

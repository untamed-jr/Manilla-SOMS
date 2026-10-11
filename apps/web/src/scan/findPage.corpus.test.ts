// @vitest-environment node
// The page finder on synthetic phone photos (testCorpus.ts): each scenario's photos are drawn from fixed seeds, saved as
// JPEGs and run through the whole finder, so every run sees the same photos. The plan's rule (Review Focus 3) is
// checked on every photo: when the finder gives an outline, every corner is within 3 per cent of the diagonal of the
// true one. The other numbers are floors set from what was measured on these same photos, a little below it, so a
// change that makes the finder worse fails here. scripts/measure-page-finder.ts measures many more photos.
import { describe, expect, it } from 'vitest';
import { measure, SCENARIOS, type Summary } from './testCorpus.ts';

const TRIALS = 12;
const SIZE = { width: 800, height: 600 };

/** Per scenario: at least this many of the 12 found right (or, for "cut-off", given the cut-off hint). */
const AT_LEAST: Record<string, number> = {
  'white page, dark plain table': 12,
  'white page, wooden table': 11,
  'light falling off across the photo': 12,
  'shadow of the phone across the page': 11,
  'glare across one edge': 11,
  'curled page (one side bowed 1 to 3 per cent)': 10,
  'hand holding one edge': 11,
  'grey page with black print': 12,
  'thermal receipt on a lighter table (20 to 40 levels)': 11,
  'busy patterned cloth': 6,
  'white page on a light desk (12 to 30 levels)': 7,
  'invoice with a printed box round its table': 11,
  'letter folded in three (creases across the page)': 10,
  'page on a clipboard (found right, or not found)': 0,
  'two pages side by side': 9,
  'a page partly outside the photo': 10,
  'no page: an empty table, desk or cloth': 0,
  'a page under 13 per cent of the photo': 0,
  'white page on a white table (3 to 8 levels)': 0,
};

/** The largest corner error allowed for the 95th percentile of the pages found right, as a share of the diagonal. */
const P95_AT_MOST = 0.01;

describe('the page finder on synthetic phone photos', () => {
  it('has a floor for every scenario', () => {
    expect(Object.keys(AT_LEAST).sort()).toEqual(SCENARIOS.map((s) => s.name).sort());
  });

  for (const [index, scenario] of SCENARIOS.entries()) {
    it(`${scenario.name}: never a wrong outline`, async () => {
      const r: Summary = await measure(scenario, TRIALS, 1 + index * 1000, SIZE);
      expect(r.wrong, 'outlines more than 3 per cent off').toBe(0);
      const floor = AT_LEAST[scenario.name]!;
      if (scenario.expect === 'cut-off') {
        expect(r.cutOff).toBeGreaterThanOrEqual(floor);
        expect(r.right).toBe(0);
      } else if (scenario.expect === 'nothing') {
        expect(r.right + r.wrong).toBe(0);
      } else {
        expect(r.right).toBeGreaterThanOrEqual(floor);
        if (r.p95Error !== null) expect(r.p95Error).toBeLessThanOrEqual(P95_AT_MOST);
      }
      // The corners are named as on the page (top left first), so a page never comes out turned.
      expect(r.turned).toBe(0);
    }, 120_000);
  }
});

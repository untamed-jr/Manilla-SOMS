import { normalizeVendorName } from '@manila/shared';
import type { Line } from './layout.ts';

// Which known vendor a document is from (plan 3, D5 "Vendor"). Only a vendor Manila already knows is ever filled in:
// by its name or a spelling printed as whole words, or by a web or email address learned for it. Never the
// organization's own name (it is in every Bill To). When two vendors are equally likely, blank.

export type KnownVendor = { id: string; name: string; spellings: string[] };

/** The top half of a letter-size page, in points: a name printed there is most likely the vendor's own. */
const TOP_HALF_PT = 396;

/** Text as whole words: lower case letters and digits, one space apart ("AR@Cedar-Ridge.example" is "ar cedar ridge example"). */
function wordsOf(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

/** A vendor's names as whole words, company endings left out; "X d/b/a Y" gives both X and Y. */
function namesOf(v: KnownVendor): string[] {
  const out: string[] = [];
  for (const name of [v.name, ...v.spellings])
    for (const part of name.split(/\bd\s*\/\s*b\s*\/\s*a\b/i)) {
      const words = wordsOf(normalizeVendorName(part));
      if (words !== '') out.push(words);
    }
  return out;
}

/**
 * The id of the vendor the lines are from, or null. A name found on the first page's top half beats one lower on the
 * first page, which beats one on a later page; two vendors found equally high give null. With no name found, a
 * learned address (`markers`, domain to vendor id) is used when the addresses printed point at exactly one vendor.
 */
export function findVendor(lines: Line[], ctx: { vendors: KnownVendor[]; markers: Map<string, string>; orgName: string }): string | null {
  if (lines.length === 0) return null;
  const firstPage = lines[0]!.page;
  const org = wordsOf(normalizeVendorName(ctx.orgName));
  const texts = lines.map((l) => {
    const words = ` ${wordsOf(l.cells.map((c) => c.text).join(' '))} `;
    return org === '' ? words : words.split(` ${org} `).join(' | ');
  });
  const present = new Set(texts.flatMap((t) => t.split(' ')));
  let bestScore = 0;
  let bestIds = new Set<string>();
  for (const vendor of ctx.vendors) {
    const names = namesOf(vendor);
    if (names.includes(org)) continue;
    let score = 0;
    for (const name of names) {
      if (!name.split(' ').every((w) => present.has(w))) continue;
      texts.forEach((text, i) => {
        if (!text.includes(` ${name} `)) return;
        const line = lines[i]!;
        score = Math.max(score, line.page !== firstPage ? 1 : line.y < TOP_HALF_PT ? 3 : 2);
      });
    }
    if (score > bestScore) {
      bestScore = score;
      bestIds = new Set([vendor.id]);
    } else if (score > 0 && score === bestScore) bestIds.add(vendor.id);
  }
  if (bestScore > 0) return bestIds.size === 1 ? [...bestIds][0]! : null;
  const marked = new Set(domainsIn(lines.map((l) => l.cells.map((c) => c.text).join(' ')).join(' ')).flatMap((d) => ctx.markers.get(d) ?? []));
  return marked.size === 1 ? [...marked][0]! : null;
}

/**
 * The domains of the web and email addresses in a text, in lower case and without "www.", each once
 * ("billing@Cedar-Ridge.example" and "https://www.cedar-ridge.example/pay" both give "cedar-ridge.example").
 */
export function domainsIn(text: string): string[] {
  const out = new Set<string>();
  for (const raw of text.split(/[\s,;()<>"'[\]]+/)) {
    if (raw.length > 200) continue;
    let t = raw.toLowerCase().replace(/^(?:https?:)?\/\//, '');
    t = t.slice(t.lastIndexOf('@') + 1).replace(/^www\./, '');
    t = t.split(/[/?#:]/)[0]!.replace(/\.+$/, '');
    if (/^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/.test(t) && /\.[a-z]{2,24}$/.test(t)) out.add(t);
  }
  return [...out];
}

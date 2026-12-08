import { convert } from 'html-to-text';

export const MAX_TEXT_CHARS = 256 * 1024;
export const PREVIEW_CHARS = 2000;

/** An HTML email as plain text: no tag, no picture, no script or style, no link address (D8). */
export function htmlToPlain(html: string): string {
  return convert(html, {
    wordwrap: false,
    selectors: [
      { selector: 'a', options: { ignoreHref: true } },
      { selector: 'img', format: 'skip' },
      { selector: 'script', format: 'skip' },
      { selector: 'style', format: 'skip' },
    ],
  });
}

export function cutText(text: string): { text: string; cut: boolean } {
  return text.length > MAX_TEXT_CHARS ? { text: text.slice(0, MAX_TEXT_CHARS), cut: true } : { text, cut: false };
}

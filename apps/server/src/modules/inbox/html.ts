import sanitizeHtml from 'sanitize-html';
import type { EmailHtml } from '@manila/shared';

/** For the frame that shows the email: no scripts, no same-origin access, no forms; links may open in a new tab. */
const SANDBOX = 'allow-popups allow-popups-to-escape-sandbox';

const TAGS = [
  'a',
  'abbr',
  'b',
  'blockquote',
  'br',
  'caption',
  'center',
  'code',
  'col',
  'colgroup',
  'dd',
  'div',
  'dl',
  'dt',
  'em',
  'font',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'hr',
  'i',
  'img',
  'li',
  'ol',
  'p',
  'pre',
  's',
  'small',
  'span',
  'strike',
  'strong',
  'sub',
  'sup',
  'table',
  'tbody',
  'td',
  'tfoot',
  'th',
  'thead',
  'tr',
  'u',
  'ul',
];
// Tags whose inner content is dropped too (the library's defaults plus the ones that can hide content or requests).
const DROP_CONTENT = ['script', 'style', 'textarea', 'option', 'noscript', 'template', 'title', 'iframe', 'object', 'embed', 'svg', 'math'];

// A style value may hold colours, lengths and words; never url(), @import, expression(), escapes or comments.
const SAFE_VALUE = /^(?!.*(?:url|expression|import|javascript|behavior|binding|\\|\/\*))[#\w\s.,%()\-+"'!]*$/i;
const STYLE_PROPS = [
  'color',
  'background-color',
  'text-align',
  'font-size',
  'font-weight',
  'font-style',
  'font-family',
  'text-decoration',
  'line-height',
  'vertical-align',
  'white-space',
  'width',
  'height',
  'max-width',
  'padding',
  'padding-top',
  'padding-right',
  'padding-bottom',
  'padding-left',
  'margin',
  'margin-top',
  'margin-right',
  'margin-bottom',
  'margin-left',
  'border',
  'border-top',
  'border-right',
  'border-bottom',
  'border-left',
  'border-collapse',
  'border-color',
  'border-style',
  'border-width',
];
const allowedStyles = { '*': Object.fromEntries(STYLE_PROPS.map((p) => [p, [SAFE_VALUE]])) };

const IMAGE_DATA = /^data:image\/(?:png|jpe?g|gif|webp);base64,[A-Za-z0-9+/]+=*$/i;
const REMOTE = /^https?:\/\/[^\s]+$/i;
const LINK = /^(?:https?:|mailto:|tel:)/i;

/**
 * An email's HTML made safe to show: cleaned with sanitize-html (an allow-list, never patterns of our own), then wrapped in a
 * page with a strict content policy for a sandboxed frame. Pictures from the internet are left out unless `showPictures`;
 * pictures attached inside the email (`cid:`) come from `inline` (data: addresses made by the caller from sniffed images).
 */
export function cleanEmailHtml(html: string, o: { showPictures: boolean; inline: Map<string, string> }): EmailHtml {
  let remotePictures = 0;
  const body = sanitizeHtml(html, {
    allowedTags: TAGS,
    allowedAttributes: {
      a: ['href', 'title', 'target', 'rel'],
      img: ['src', 'alt', 'title', 'width', 'height'],
      table: ['width', 'border', 'cellpadding', 'cellspacing', 'align', 'bgcolor'],
      td: ['colspan', 'rowspan', 'align', 'valign', 'width', 'height', 'bgcolor'],
      th: ['colspan', 'rowspan', 'align', 'valign', 'width', 'height', 'bgcolor'],
      font: ['color', 'size', 'face'],
      '*': ['style', 'dir', 'lang'],
    },
    allowedStyles,
    allowedSchemes: ['http', 'https', 'mailto', 'tel'],
    allowedSchemesByTag: { img: ['http', 'https', 'data'] },
    allowProtocolRelative: false,
    nonTextTags: DROP_CONTENT,
    transformTags: {
      a: (tagName, attribs) => {
        const href = (attribs.href ?? '').trim();
        const kept: Record<string, string> = LINK.test(href) ? { href, target: '_blank', rel: 'noopener noreferrer' } : {};
        return { tagName, attribs: { ...kept, ...(attribs.title ? { title: attribs.title } : {}) } };
      },
      img: (tagName, attribs) => {
        const { src: raw = '', ...rest } = attribs;
        const src = raw.trim();
        const tiny = [attribs.width, attribs.height].some((v) => v !== undefined && /^\s*[01]\s*(px)?\s*$/.test(v));
        let keep: string | null = null;
        const cid = /^cid:(.+)$/i.exec(src);
        if (cid) keep = o.inline.get(cid[1]!.trim().toLowerCase()) ?? null;
        else if (IMAGE_DATA.test(src)) keep = src;
        else if (REMOTE.test(src) && !tiny) {
          if (o.showPictures) keep = src;
          else remotePictures++;
        }
        return { tagName, attribs: keep ? { ...rest, src: keep } : rest };
      },
    },
    // A picture left without an address (blocked, unknown or not allowed) is removed, not shown as a broken box.
    exclusiveFilter: (frame) => frame.tag === 'img' && !frame.attribs.src,
  });

  const csp = [
    "default-src 'none'",
    `img-src data:${o.showPictures ? ' https: http:' : ''}`,
    "style-src 'unsafe-inline'",
    "form-action 'none'",
    "base-uri 'none'",
  ].join('; ');
  const srcdoc =
    `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${csp}">` +
    '<meta name="referrer" content="no-referrer"><style>body{margin:8px;font-family:Arial,Helvetica,sans-serif;overflow-wrap:anywhere}img{max-width:100%;height:auto}</style>' +
    `</head><body>${body}</body></html>`;
  return { srcdoc, sandbox: SANDBOX, csp, remotePictures, picturesShown: o.showPictures };
}

/** The type of a picture an email may show, from its first bytes only (never from its name or declared type). SVG is never one. */
export function pictureMime(b: Buffer): 'image/png' | 'image/jpeg' | 'image/gif' | 'image/webp' | null {
  if (b.length >= 8 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b.length >= 6 && ['GIF87a', 'GIF89a'].includes(b.toString('latin1', 0, 6))) return 'image/gif';
  if (b.length >= 12 && b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP') return 'image/webp';
  return null;
}

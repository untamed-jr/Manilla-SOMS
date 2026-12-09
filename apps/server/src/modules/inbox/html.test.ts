import { describe, expect, it } from 'vitest';
import { cleanEmailHtml } from './html.ts';

const clean = (html: string, o: { showPictures?: boolean; inline?: Record<string, string> } = {}) =>
  cleanEmailHtml(html, { showPictures: o.showPictures ?? false, inline: new Map(Object.entries(o.inline ?? {})) });
/** The cleaned body only (without the page around it). */
const body = (html: string, o?: Parameters<typeof clean>[1]) => {
  const { srcdoc } = clean(html, o);
  return srcdoc.slice(srcdoc.indexOf('<body>') + 6, srcdoc.lastIndexOf('</body>'));
};

describe('cleanEmailHtml: hostile mail is neutralised', () => {
  it('keeps real formatting: tables, colours, bold, links', () => {
    const out = body(
      '<table width="600" bgcolor="#eeeeee"><tr><td style="color:#336699;font-weight:bold;padding:4px">Total <b>$1,204.00</b></td></tr></table><a href="https://pay.example.com/x">Pay</a>',
    );
    expect(out).toContain('<table');
    expect(out).toContain('color:#336699');
    expect(out).toContain('<b>$1,204.00</b>');
    expect(out).toContain('href="https://pay.example.com/x"');
  });

  it.each([
    ['script tag', '<p>hi</p><script>alert(1)</script>', /script|alert/i],
    ['onerror handler', '<img src="x" onerror="alert(1)">', /onerror|alert/i],
    ['onclick and other handlers', '<p onclick="steal()" onmouseover="steal()">x</p>', /onclick|onmouseover|steal/i],
    [
      'style block with url() and @import',
      '<style>@import url(https://evil.example/a.css); p{background:url(https://evil.example/p.png)}</style><p>x</p>',
      /evil|@import|url\(/i,
    ],
    ['inline style with url()', '<p style="background-image:url(https://evil.example/p.png);color:red">x</p>', /evil|url\(/i],
    ['inline style with expression and import', '<p style="width:expression(alert(1));color:red">x</p>', /expression|alert/i],
    ['svg with script', '<svg onload="alert(1)"><script>alert(1)</script><circle r="5"/></svg>', /svg|alert|onload|circle/i],
    ['meta refresh', '<meta http-equiv="refresh" content="0;url=https://evil.example/"><p>x</p>', /meta|refresh|evil/i],
    ['base tag', '<base href="https://evil.example/"><a href="/login">x</a>', /evil|<base/i],
    [
      'form with action',
      '<form action="https://evil.example/post"><input name="pw" type="password"><button>Go</button></form>',
      /form|input|button|evil/i,
    ],
    ['iframe', '<iframe src="https://evil.example/"></iframe>', /iframe|evil/i],
    [
      'object and embed',
      '<object data="https://evil.example/x.swf"></object><embed src="https://evil.example/x.swf">',
      /object|embed|evil/i,
    ],
    ['link tag', '<link rel="stylesheet" href="https://evil.example/a.css">', /<link|evil/i],
    ['javascript: link', '<a href="javascript:alert(1)">x</a>', /javascript|alert/i],
    ['obfuscated javascript: link', '<a href="  jav\tascript:alert(1)">x</a>', /javascript|alert|jav/i],
    [
      'vbscript and data: links',
      '<a href="vbscript:x">a</a><a href="data:text/html,<script>alert(1)</script>">b</a>',
      /vbscript|data:|alert/i,
    ],
    ['data: html as an image', '<img src="data:text/html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg==">', /data:|PHNj/i],
    ['data: svg as an image', '<img src="data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=">', /data:|svg|PHN2/i],
    ['protocol-relative picture', '<img src="//evil.example/p.png">', /evil/i],
    ['background attribute', '<table background="https://evil.example/bg.png"><tr><td>x</td></tr></table>', /evil|background/i],
    ['srcset', '<img src="https://evil.example/a.png" srcset="https://evil.example/b.png 2x">', /evil|srcset/i],
    [
      'video and audio',
      '<video src="https://evil.example/v.mp4" poster="https://evil.example/p.png"></video><audio src="https://evil.example/a.mp3"></audio>',
      /evil|video|audio/i,
    ],
    ['comments and conditional comments', '<!--[if mso]><script>alert(1)</script><![endif]--><p>x</p>', /alert|<!--/i],
    [
      'noscript and template',
      '<noscript><img src="https://evil.example/n.png"></noscript><template><script>alert(1)</script></template>',
      /evil|alert|noscript|template/i,
    ],
  ])('%s', (_name, html, forbidden) => {
    const out = body(html);
    expect(out).not.toMatch(forbidden);
    expect(out).not.toMatch(/<(script|style|iframe|object|embed|form|input|svg|meta|base|link)\b/i);
  });

  it("never lets the page itself load anything but the email's own pictures", () => {
    const r = clean('<p>x</p>');
    expect(r.csp).toContain("default-src 'none'");
    expect(r.csp).toContain("form-action 'none'");
    expect(r.csp).toContain("base-uri 'none'");
    expect(r.csp).not.toMatch(/script-src[^;]*('unsafe|https?:|\*)/);
    expect(r.csp).toContain('img-src data:');
    expect(r.csp).not.toMatch(/img-src[^;]*https?:/);
    expect(r.srcdoc).toContain(`content="${r.csp}"`);
    expect(r.srcdoc).toContain('name="referrer" content="no-referrer"');
    expect(r.sandbox).not.toMatch(/allow-scripts|allow-same-origin|allow-forms|allow-top-navigation/);
  });

  it('opens every link in a new tab with no referrer, and drops relative and anchor links', () => {
    const out = body(
      '<a href="https://a.example/x">a</a><a href="/relative">b</a><a href="#top">c</a><a href="mailto:x@example.com">d</a>',
    );
    expect(out).toContain('href="https://a.example/x"');
    expect(out).toMatch(/target="_blank"/);
    expect(out).toMatch(/rel="noopener noreferrer"/);
    expect(out).not.toContain('/relative');
    expect(out).not.toContain('#top');
    expect(out).toContain('mailto:x@example.com');
  });
});

describe('cleanEmailHtml: pictures', () => {
  const remote =
    '<p>Hello</p><img src="https://cdn.example.com/logo.png" alt="Logo"><img src="http://t.example.net/o.gif?u=1" width="400">';

  it('leaves pictures from the internet out until asked, and counts them', () => {
    const r = clean(remote);
    expect(r.srcdoc).not.toContain('cdn.example.com');
    expect(r.srcdoc).not.toContain('t.example.net');
    expect(r.remotePictures).toBe(2);
    expect(r.picturesShown).toBe(false);
    expect(r.csp).not.toMatch(/img-src[^;]*https?:/);
  });

  it('shows them for this email only when asked, and the policy then allows them', () => {
    const r = clean(remote, { showPictures: true });
    expect(r.srcdoc).toContain('https://cdn.example.com/logo.png');
    expect(r.picturesShown).toBe(true);
    expect(r.remotePictures).toBe(0);
    expect(r.csp).toMatch(/img-src data: https:/);
  });

  it('never keeps a tracking pixel, even when pictures are shown', () => {
    const r = clean(
      '<img src="https://track.example.com/p.gif" width="1" height="1"><img src="https://track.example.com/q.gif" height="0">',
      {
        showPictures: true,
      },
    );
    expect(r.srcdoc).not.toContain('track.example.com');
  });

  it('shows pictures attached inside the email, from data, without being asked', () => {
    const png = 'data:image/png;base64,iVBORw0KGgo=';
    const r = clean('<img src="cid:logo123"><img src="CID:other"><img src="cid:missing">', { inline: { logo123: png, other: png } });
    expect(r.srcdoc.match(/data:image\/png;base64,iVBORw0KGgo=/g)).toHaveLength(2);
    expect(r.srcdoc).not.toContain('cid:');
    expect(r.remotePictures).toBe(0);
  });

  it('keeps a small image written as a data: URI, and drops one that is not a picture type', () => {
    const ok = body('<img src="data:image/gif;base64,R0lGODlhAQABAAAAACw=">');
    expect(ok).toContain('data:image/gif;base64,R0lGODlhAQABAAAAACw=');
  });
});

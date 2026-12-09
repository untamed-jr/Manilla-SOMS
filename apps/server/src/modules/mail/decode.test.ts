import { describe, expect, it } from 'vitest';
import { decodeTransfer } from './decode.ts';

const b = (s: string) => Buffer.from(s, 'latin1');

describe('decodeTransfer', () => {
  it('decodes base64, ignoring line breaks, in any letter case', () => {
    const bytes = Buffer.from(Array.from({ length: 300 }, (_, i) => (i * 13) % 256));
    const wrapped = bytes.toString('base64').replace(/(.{76})/g, '$1\r\n');
    expect(decodeTransfer(b(wrapped), 'base64').equals(bytes)).toBe(true);
    expect(decodeTransfer(b(wrapped), 'BASE64').equals(bytes)).toBe(true);
  });

  it('decodes quoted-printable: escapes, soft line breaks, a lone = kept', () => {
    expect(decodeTransfer(b('caf=C3=A9 =3D x=\r\nyz=\nend'), 'quoted-printable').toString('utf8')).toBe('café = xyzend');
    expect(decodeTransfer(b('a=ZZb=4'), 'quoted-printable').toString('latin1')).toBe('a=ZZb=4');
  });

  it('leaves 7bit, 8bit, binary and an unstated encoding as they are', () => {
    for (const e of ['7bit', '8bit', 'binary', '', undefined]) expect(decodeTransfer(b('a=3Db'), e).toString()).toBe('a=3Db');
  });
});

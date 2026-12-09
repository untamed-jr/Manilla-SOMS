/**
 * The bytes of a mail part as sent, turned back into the file, by the part's Content-Transfer-Encoding
 * (from the email's structure). The connector decodes by itself because some servers answer a request for a nested
 * part's headers with the top-level headers, so a library that decodes for us cannot be trusted to know the encoding.
 */
export function decodeTransfer(raw: Buffer, encoding: string | undefined): Buffer {
  switch ((encoding ?? '').trim().toLowerCase()) {
    case 'base64':
      return Buffer.from(raw.toString('latin1'), 'base64'); // spaces and line breaks are skipped
    case 'quoted-printable':
      return decodeQuotedPrintable(raw);
    default:
      return raw; // 7bit, 8bit, binary, or not stated: already the file
  }
}

function hex(b: number): number {
  if (b >= 0x30 && b <= 0x39) return b - 0x30;
  if (b >= 0x41 && b <= 0x46) return b - 0x41 + 10;
  if (b >= 0x61 && b <= 0x66) return b - 0x61 + 10;
  return -1;
}

function decodeQuotedPrintable(raw: Buffer): Buffer {
  const out: number[] = [];
  for (let i = 0; i < raw.length; i++) {
    const b = raw[i]!;
    if (b !== 0x3d) {
      out.push(b);
      continue;
    }
    if (raw[i + 1] === 0x0d && raw[i + 2] === 0x0a)
      i += 2; // "=" at the end of a line joins it to the next
    else if (raw[i + 1] === 0x0a) i += 1;
    else {
      const hi = hex(raw[i + 1] ?? -1);
      const lo = hex(raw[i + 2] ?? -1);
      if (hi >= 0 && lo >= 0) {
        out.push(hi * 16 + lo);
        i += 2;
      } else out.push(b); // not an escape: keep the "="
    }
  }
  return Buffer.from(out);
}

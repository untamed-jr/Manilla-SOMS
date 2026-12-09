// Hand-made PDFs for tests: hostile files that must not freeze the server, and files whose declared page count lies.
// Written byte by byte (not with pdf-lib), with a classic cross-reference table, so each one is exactly what it says.
import { constants, deflateRawSync, deflateSync } from 'node:zlib';

/** Joins numbered objects into a PDF with a classic xref table. Object 1 must be the catalog. */
function assemble(objects: (string | Buffer)[], extraTrailer = ''): Buffer {
  const parts: Buffer[] = [Buffer.from('%PDF-1.7\n%\xe2\xe3\xcf\xd3\n', 'latin1')];
  let offset = parts[0]!.length;
  const offsets: number[] = [];
  objects.forEach((body, i) => {
    offsets.push(offset);
    const chunk = Buffer.concat([
      Buffer.from(`${i + 1} 0 obj\n`),
      Buffer.isBuffer(body) ? body : Buffer.from(body, 'latin1'),
      Buffer.from('\nendobj\n'),
    ]);
    parts.push(chunk);
    offset += chunk.length;
  });
  const xref = [
    `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`,
    ...offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`),
  ].join('');
  parts.push(
    Buffer.from(`${xref}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R ${extraTrailer}>>\nstartxref\n${offset}\n%%EOF\n`, 'latin1'),
  );
  return Buffer.concat(parts);
}

const leaf = (parent: number) => `<< /Type /Page /Parent ${parent} 0 R /MediaBox [0 0 612 792] >>`;

/** `real` pages under one page-tree node that declares `/Count declared`. */
export function pdfWithDeclaredCount(real: number, declared: number): Buffer {
  const kids = Array.from({ length: real }, (_, i) => `${i + 3} 0 R`).join(' ');
  return assemble([
    '<< /Type /Catalog /Pages 2 0 R >>',
    `<< /Type /Pages /Kids [${kids}] /Count ${declared} >>`,
    ...Array.from({ length: real }, () => leaf(2)),
  ]);
}

/**
 * A page tree whose every level lists the next level twice, so `levels` levels name 2^levels pages while the file
 * stays under 2 KB. It declares one page.
 */
export function selfRepeatingPageTree(levels: number): Buffer {
  // Objects: 1 catalog, 2..levels+1 tree levels, levels+2 the one real page.
  const objects: string[] = ['<< /Type /Catalog /Pages 2 0 R >>'];
  for (let l = 0; l < levels; l++) {
    const next = l + 3;
    objects.push(`<< /Type /Pages /Kids [${next} 0 R ${next} 0 R] /Count 1 >>`);
  }
  objects.push(leaf(levels + 1));
  return assemble(objects);
}

/** A one-page PDF that also holds `count` tiny objects nobody uses. */
export function manyTinyObjects(count: number): Buffer {
  const filler = Array.from({ length: count }, () => 'null');
  return assemble(['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>', leaf(2), ...filler]);
}

/**
 * A one-page PDF with an object stream that unpacks to `megabytes` MB (about 1 KB on disk per MB): a compressed bomb.
 * `zeros` unpacks to an array of millions of zeros (heavy on the parser's own memory and time); `spaces` unpacks to
 * plain spaces (heavy on raw memory only).
 */
export function objectStreamBomb(megabytes: number, fill: 'zeros' | 'spaces' = 'zeros', opts: { escapedName?: boolean } = {}): Buffer {
  // The object stream holds one object (number 5) at the start of the unpacked bytes.
  const header = '5 0 ';
  const unpacked = Buffer.alloc(megabytes * 1024 * 1024, fill === 'zeros' ? '0 ' : ' ', 'latin1');
  if (fill === 'zeros') {
    unpacked.write(`${header}[`, 0, 'latin1');
    unpacked.write(']', unpacked.length - 1, 'latin1');
  } else {
    unpacked.write(`${header}null`, 0, 'latin1');
  }
  const packed = deflateSync(unpacked, { level: 9 });
  const stream = Buffer.concat([
    // "/Obj#53tm" is the same name written with an escape (#53 is "S"), which a plain byte search would miss.
    Buffer.from(
      `<< /Type /${opts.escapedName ? 'Obj#53tm' : 'ObjStm'} /N 1 /First ${header.length} /Filter /FlateDecode /Length ${packed.length} >>\nstream\n`,
      'latin1',
    ),
    packed,
    Buffer.from('\nendstream', 'latin1'),
  ]);
  return assemble(['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>', leaf(2), stream]);
}

/**
 * A one-page PDF built the way a scan is (no object streams, few objects) that also holds one plain array of
 * `megabytes` MB of zeros: it passes every cheap byte check, and only parsing it is slow.
 */
export function hugePlainArray(megabytes: number, tag = ''): Buffer {
  const array = Buffer.alloc(megabytes * 1024 * 1024, '0 ', 'latin1');
  array.write('[', 0, 'latin1');
  array.write(']', array.length - 1, 'latin1');
  // The tag makes otherwise identical files different (a different fingerprint).
  return assemble(['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>', leaf(2), array, `(${tag})`]);
}

/**
 * A one-page PDF with a classic xref table that also holds a cross-reference stream object, its type written with an
 * escape ("/X#52ef" is "/XRef"). The stream lists no entries and names the same catalog, so a parser that reads it
 * still opens the file fine: only a check of the object's real type notices it.
 */
export function crossReferenceStreamDecoy(): Buffer {
  const stream = '<< /Type /X#52ef /Size 5 /W [1 1 1] /Index [0 0] /Root 1 0 R /Length 0 >>\nstream\n\nendstream';
  return assemble(['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>', leaf(2), stream]);
}

/** A page tree with `count` empty branches and no pages at all. */
export function emptyBranches(count: number): Buffer {
  const kids = Array.from({ length: count }, (_, i) => `${i + 3} 0 R`).join(' ');
  return assemble([
    '<< /Type /Catalog /Pages 2 0 R >>',
    `<< /Type /Pages /Kids [${kids}] /Count 0 >>`,
    ...Array.from({ length: count }, () => '<< /Type /Pages /Parent 2 0 R /Kids [] /Count 0 >>'),
  ]);
}

/**
 * A one-page PDF whose page content is a compressed stream of `megabytes` MB of drawing commands (1536 is about 1.5 GB). A few hundred KB on disk; reading the page means unpacking and parsing all of it. Made block by block so the
 * test itself never holds more than 32 MB.
 */
export function contentStreamBomb(megabytes: number): Buffer {
  const chunk = Buffer.alloc(32 * 1024 * 1024, 'q Q ', 'latin1');
  const blocks: Buffer[] = [Buffer.from([0x78, 0x9c])];
  const block = deflateRawSync(chunk, { level: 9, finishFlush: constants.Z_SYNC_FLUSH });
  for (let i = 0; i < megabytes / 32; i++) blocks.push(block);
  blocks.push(Buffer.from([0x01, 0x00, 0x00, 0xff, 0xff]));
  const packed = Buffer.concat(blocks);
  const stream = Buffer.concat([
    Buffer.from(`<< /Filter /FlateDecode /Length ${packed.length} >>\nstream\n`, 'latin1'),
    packed,
    Buffer.from('\nendstream', 'latin1'),
  ]);
  const page = '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>';
  return assemble([
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    page,
    stream,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ]);
}

/** A one-page PDF whose page draws `count` separate pieces of text (a few MB on disk once compressed). */
export function manyTextItems(count: number): Buffer {
  const content = deflateSync(Buffer.from(`BT /F1 8 Tf 10 700 Td ${'(a) Tj 3 0 Td '.repeat(count)} ET`, 'latin1'), { level: 9 });
  const stream = Buffer.concat([
    Buffer.from(`<< /Filter /FlateDecode /Length ${content.length} >>\nstream\n`, 'latin1'),
    content,
    Buffer.from('\nendstream', 'latin1'),
  ]);
  const page = '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>';
  return assemble([
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    page,
    stream,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ]);
}

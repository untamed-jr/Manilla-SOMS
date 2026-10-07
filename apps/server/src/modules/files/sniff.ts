export type StoredMime = 'application/pdf' | 'image/jpeg' | 'image/png' | 'image/heic';

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const HEIC_BRANDS = new Set(['heic', 'heix', 'mif1', 'msf1']);

function isHeic(buf: Buffer): boolean {
  // ISO base media file: [4 bytes box size]['ftyp'][major brand][4 bytes minor version]...
  if (buf.length < 12 || buf.toString('latin1', 4, 8) !== 'ftyp') return false;
  // Major brand only. Compatible brands are not read, so AVIF and other ISO-BMFF formats are refused.
  return HEIC_BRANDS.has(buf.toString('latin1', 8, 12));
}

/** Works out the file type from the first bytes only. The file name is never used. */
export function sniffMime(buf: Buffer): StoredMime | null {
  if (buf.length >= 5 && buf.toString('latin1', 0, 5) === '%PDF-') return 'application/pdf';
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf.length >= 8 && buf.subarray(0, 8).equals(PNG_SIGNATURE)) return 'image/png';
  if (isHeic(buf)) return 'image/heic';
  return null;
}

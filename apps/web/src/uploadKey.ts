/**
 * A random key for one upload (a chosen file, or one part of a scan), sent with every attempt to save it, so the server
 * can tell a repeat from a new file and never files the same thing twice (plan 2, D9).
 *
 * A version-4 UUID made from crypto.getRandomValues, because crypto.randomUUID exists only on secure (HTTPS) pages and
 * Manila is opened over plain HTTP in the office.
 */
export function newUploadKey(): string {
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6]! & 0x0f) | 0x40; // version 4
  b[8] = (b[8]! & 0x3f) | 0x80; // the RFC 4122 variant
  const hex = Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

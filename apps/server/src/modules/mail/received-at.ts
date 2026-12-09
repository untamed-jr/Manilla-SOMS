/** When an email arrived: its Date header, else the server's own date for it, else the epoch. A malformed header must never throw. */
export function receivedAt(date: unknown, internalDate: unknown): string {
  for (const d of [date, internalDate]) {
    if (d == null) continue;
    const t = new Date(d as string | number | Date);
    if (!Number.isNaN(t.getTime())) return t.toISOString();
  }
  return new Date(0).toISOString();
}

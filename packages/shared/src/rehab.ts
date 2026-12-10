// Forward to rehab (spec 6.4, plan D11 as amended by the owner on December 8, 2026). Pure rules, no dates, no storage.

/** The PO of an invoice for the rehab centre: five digits, an optional dash, two letters (`12345-PM` or `12345pm`). Spaces around it are ignored. */
export function isRehabPo(po: string | null): boolean {
  return po !== null && /^\d{5}-?[A-Za-z]{2}$/.test(po.trim());
}

/** The subject of the forward, all capitals: `VENDOR INVOICE # <invoice number>`. The PO is never part of it. */
export function rehabSubject(vendorName: string, invoiceNumber: string): string {
  return `${vendorName} INVOICE # ${invoiceNumber}`.toUpperCase();
}

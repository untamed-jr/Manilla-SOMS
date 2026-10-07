export const ROLES = ['admin', 'filer', 'viewer'] as const;

export type Role = (typeof ROLES)[number];

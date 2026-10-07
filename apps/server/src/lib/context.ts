import type { Role } from '@manila/shared';

/** Who is asking and for which organization. Built by the sign-in guard, passed to every service. */
export type Ctx = { orgId: string; user: { id: string; name: string; role: Role } };

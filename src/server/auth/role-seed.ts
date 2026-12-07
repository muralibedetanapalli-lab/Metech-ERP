import type { PrismaClient } from "@/generated/prisma/client";
import { DEFAULT_ROLES } from "@/lib/permissions";

/** Ids the migration gives the seeded roles, so seeding here and there agrees. */
export const seededRoleId = (r: { key: string | null; name: string }) => (r.key ? `ar_${r.key.toLowerCase()}` : `ar_${r.name.toLowerCase().replace(/[^a-z0-9]+/g, "_")}`);

/** Create the built-in and template access roles that are missing (never changes existing ones). */
export async function ensureAccessRoles(db: Pick<PrismaClient, "accessRole">) {
  for (const r of DEFAULT_ROLES) {
    const exists = await db.accessRole.findFirst({ where: r.key ? { key: r.key } : { name: r.name } });
    if (exists) continue;
    await db.accessRole.create({ data: { id: seededRoleId(r), key: r.key, name: r.name, description: r.description, permissions: r.perms, designations: r.designations ?? [] } });
  }
}

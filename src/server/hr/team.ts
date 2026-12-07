import "server-only";
import { db } from "@/server/db";

/**
 * An employee's team: people who report to them directly, and members of departments they head. Managers and
 * department heads see their team's attendance and approve its leave from their own workspace.
 */
export async function teamIds(employeeId: string): Promise<string[]> {
  const rows = await db.employee.findMany({
    where: { active: true, id: { not: employeeId }, OR: [{ managerId: employeeId }, { department: { headId: employeeId } }] },
    select: { id: true },
  });
  return rows.map((r) => r.id);
}

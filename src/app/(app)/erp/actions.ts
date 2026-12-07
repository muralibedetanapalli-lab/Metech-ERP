"use server";

import { db } from "@/server/db";
import { requirePermission } from "@/server/auth/session";
import { req, run, str } from "@/server/action";
import { AppError } from "@/server/errors";
import { parseRupees } from "@/lib/money";
import { dayDate } from "@/lib/dates";
import type { ActionState } from "@/lib/action-state";

const num = (fd: FormData, k: string, d = 0) => {
  const v = str(fd, k);
  const n = v === null ? d : Number(v);
  if (!Number.isFinite(n)) throw new AppError(400, "NUMBER", `${k} must be a number`);
  return n;
};

export async function saveItem(_p: ActionState, fd: FormData): Promise<ActionState> {
  return run(async () => {
    await requirePermission("erp.items.edit");
    const opening = num(fd, "openingStock");
    const item = await db.item.create({
      data: {
        sku: req(fd, "sku", "SKU").toUpperCase(),
        name: req(fd, "name", "Name"),
        kind: str(fd, "kind") === "SERVICE" ? "SERVICE" : "GOODS",
        hsnSac: str(fd, "hsnSac"),
        unit: str(fd, "unit") ?? "nos",
        salePrice: parseRupees(fd.get("salePrice")),
        purchasePrice: parseRupees(fd.get("purchasePrice")),
        taxRateBps: num(fd, "taxRateBps", 1800),
        trackStock: str(fd, "kind") !== "SERVICE",
        reorderLevel: num(fd, "reorderLevel"),
        stock: opening,
      },
    });
    if (opening) await db.stockMovement.create({ data: { itemId: item.id, quantity: opening, reason: "OPENING" } });
    return "Item added";
  }, ["/erp/items"]);
}

export async function adjustStock(_p: ActionState, fd: FormData): Promise<ActionState> {
  return run(async () => {
    await requirePermission("erp.items.edit");
    const itemId = req(fd, "itemId");
    const qty = num(fd, "quantity");
    if (!qty) throw new AppError(400, "QTY", "Enter a non-zero quantity (negative to reduce)");
    await db.$transaction([
      db.item.update({ where: { id: itemId }, data: { stock: { increment: qty } } }),
      db.stockMovement.create({ data: { itemId, quantity: qty, reason: "ADJUSTMENT", reference: str(fd, "reference") } }),
    ]);
    return "Stock adjusted";
  }, ["/erp/items"]);
}

export async function saveAsset(_p: ActionState, fd: FormData): Promise<ActionState> {
  return run(async () => {
    await requirePermission("erp.assets.edit");
    await db.asset.create({
      data: {
        code: req(fd, "code", "Asset code").toUpperCase(),
        name: req(fd, "name", "Name"),
        category: req(fd, "category", "Category"),
        purchaseDate: dayDate(req(fd, "purchaseDate", "Purchase date")),
        cost: parseRupees(fd.get("cost")),
        usefulLifeMonths: num(fd, "usefulLifeMonths", 36),
        salvageValue: parseRupees(fd.get("salvageValue")),
        location: str(fd, "location"),
        assignedTo: str(fd, "assignedTo"),
        notes: str(fd, "notes"),
      },
    });
    return "Asset added";
  }, ["/erp/assets"]);
}

export async function saveCostCentre(_p: ActionState, fd: FormData): Promise<ActionState> {
  return run(async () => {
    await requirePermission("erp.projects.edit");
    const start = str(fd, "startDate");
    const end = str(fd, "endDate");
    await db.costCentre.create({
      data: {
        code: req(fd, "code", "Code").toUpperCase(),
        name: req(fd, "name", "Name"),
        kind: ["PROJECT", "DEPARTMENT", "BRANCH"].includes(str(fd, "kind") ?? "") ? str(fd, "kind")! : "PROJECT",
        budget: str(fd, "budget") ? parseRupees(fd.get("budget")) : null,
        startDate: start ? dayDate(start) : null,
        endDate: end ? dayDate(end) : null,
      },
    });
    return "Saved";
  }, ["/erp/projects"]);
}

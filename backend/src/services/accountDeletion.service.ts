import { prisma } from "../config/prisma";
import { ApiError } from "../utils/ApiError";

/**
 * Platform admin: delete a business for good — all its data, and the logins
 * of its owner and staff that belong to no other business. Irreversible
 * (only the nightly backup has it after this).
 *
 * Many links are RESTRICT (a sale line → its product, a sale → its cashier),
 * so one `business.delete` cascade is refused; the rows that point at goods,
 * people and sales go first, in this order.
 */
export async function deleteBusinessAccount(adminUserId: string, businessId: string) {
  const business = await prisma.business.findUnique({
    where: { id: businessId },
    select: { ownerId: true, employees: { select: { userId: true } } },
  });
  if (!business) throw ApiError.notFound("Бизнес табылган жок.");
  const userIds = [...new Set([business.ownerId, ...business.employees.map((e) => e.userId)])];
  if (userIds.includes(adminUserId)) throw ApiError.badRequest("Өзүңүз мүчө болгон бизнести өчүрө албайсыз.");

  const where = { businessId };
  return prisma.$transaction(
    async (tx) => {
      await tx.stockMovement.deleteMany({ where });
      await tx.saleReturn.deleteMany({ where });
      await tx.debt.deleteMany({ where });
      await tx.sale.deleteMany({ where });
      await tx.purchaseReceipt.deleteMany({ where });
      await tx.inventoryCount.deleteMany({ where });
      await tx.stockTransfer.deleteMany({ where });
      await tx.reservation.deleteMany({ where });
      await tx.repairOrder.deleteMany({ where });
      await tx.cashShift.deleteMany({ where });
      await tx.expense.deleteMany({ where });
      await tx.task.deleteMany({ where });
      await tx.supplierDebt.deleteMany({ where });
      await tx.product.deleteMany({ where });
      await tx.business.delete({ where: { id: businessId } });

      // Logins left with no business at all go too.
      const { count } = await tx.user.deleteMany({
        where: { id: { in: userIds }, employeeOf: { none: {} }, ownedBusinesses: { none: {} } },
      });
      return { deletedUsers: count };
    },
    { timeout: 60_000 },
  );
}

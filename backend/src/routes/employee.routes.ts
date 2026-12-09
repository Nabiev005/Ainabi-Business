import { Router } from "express";
import { requireAuth } from "../middleware/auth";
import { businessRateLimit } from "../middleware/businessRateLimit";
import { requirePermission } from "../middleware/requireRole";
import { z } from "zod";
import { asyncHandler } from "../utils/asyncHandler";
import { monthPayroll } from "../services/payroll.service";
import { deleteHandler, inviteHandler, listHandler, resetPasswordHandler, updateHandler } from "../controllers/employee.controller";

const router = Router();

router.use(requireAuth, businessRateLimit, requirePermission("employees.manage"));
router.get("/", listHandler);
// Salary + commission for a month ("2026-11").
router.get(
  "/payroll",
  asyncHandler(async (req, res) => {
    const { month } = z.object({ month: z.string().regex(/^\d{4}-\d{2}$/) }).parse(req.query);
    res.json(await monthPayroll(req.auth!.businessId, month));
  }),
);
router.post("/", inviteHandler);
router.put("/:id", updateHandler);
router.post("/:id/password", resetPasswordHandler);
router.delete("/:id", deleteHandler);

export default router;

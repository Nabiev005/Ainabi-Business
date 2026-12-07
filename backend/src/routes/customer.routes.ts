import { Router } from "express";
import { requireAuth } from "../middleware/auth";
import { businessRateLimit } from "../middleware/businessRateLimit";
import { createHandler, deleteHandler, getHandler, listHandler, updateHandler } from "../controllers/customer.controller";
import { requirePermission } from "../middleware/requireRole";
import { asyncHandler } from "../utils/asyncHandler";
import { customerTrust } from "../services/debt.service";

const router = Router();

router.use(requireAuth, businessRateLimit);
router.get("/", requirePermission("customers.view"), listHandler);
router.get("/:id", requirePermission("customers.view"), getHandler);
// Credit trust score: shown at the till before selling on debt.
router.get(
  "/:id/trust",
  requirePermission("customers.view"),
  asyncHandler(async (req, res) => {
    res.json(await customerTrust(req.auth!.businessId, req.params.id));
  }),
);
router.post("/", requirePermission("customers.manage"), createHandler);
router.put("/:id", requirePermission("customers.manage"), updateHandler);
router.delete("/:id", requirePermission("customers.delete"), deleteHandler);

export default router;

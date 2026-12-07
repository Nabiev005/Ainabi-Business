import { Router } from "express";
import { z } from "zod";
import { requireAuth } from "../middleware/auth";
import { businessRateLimit } from "../middleware/businessRateLimit";
import { requirePermission } from "../middleware/requireRole";
import { requireFeature } from "../middleware/subscription";
import { asyncHandler } from "../utils/asyncHandler";
import { activitySchema, createLeadSchema, crmProfileSchema, followUpQuerySchema, leadQuerySchema, leadUpdateSchema, segmentQuerySchema } from "../validators/crm.validator";
import * as crm from "../services/crm.service";
import { crmSettingsSchema } from "../config/crmSettings";

// CRM is a Max module. Reading follows the customers page; writing needs customers.manage.
const router = Router();
router.use(requireAuth, businessRateLimit, requireFeature("crm"), requirePermission("customers.view"));
const manage = requirePermission("customers.manage");

// CRM setup: everyone working with CRM reads it (templates, tags, fields); owner / manager change it.
router.get(
  "/settings",
  asyncHandler(async (req, res) => {
    res.json(await crm.getSettings(req.auth!.businessId));
  }),
);
router.put(
  "/settings",
  requirePermission("crm.settings"),
  asyncHandler(async (req, res) => {
    res.json(await crm.saveSettings(req.auth!.businessId, crmSettingsSchema.parse(req.body)));
  }),
);

router.get(
  "/overview",
  asyncHandler(async (req, res) => {
    const { days } = z.object({ days: z.coerce.number().int().min(7).max(365).optional() }).parse(req.query);
    res.json(await crm.overview(req.auth!.businessId, days));
  }),
);

router.get(
  "/customers",
  asyncHandler(async (req, res) => {
    res.json(await crm.listSegment(req.auth!.businessId, segmentQuerySchema.parse(req.query)));
  }),
);

router.get(
  "/follow-ups",
  asyncHandler(async (req, res) => {
    res.json(await crm.listFollowUps(req.auth!.businessId, followUpQuerySchema.parse(req.query).when));
  }),
);

router.get(
  "/customers/:id/activities",
  asyncHandler(async (req, res) => {
    res.json(await crm.listActivities(req.auth!.businessId, req.params.id));
  }),
);

router.post(
  "/customers/:id/activities",
  manage,
  asyncHandler(async (req, res) => {
    res.status(201).json(await crm.addActivity(req.auth!.businessId, req.auth!.employeeId, req.params.id, activitySchema.parse(req.body), req.auth!.role));
  }),
);

router.put(
  "/customers/:id/profile",
  manage,
  asyncHandler(async (req, res) => {
    res.json(await crm.updateProfile(req.auth!.businessId, req.params.id, crmProfileSchema.parse(req.body), req.auth!.role));
  }),
);

router.post(
  "/activities/:id/done",
  manage,
  asyncHandler(async (req, res) => {
    const { done } = z.object({ done: z.boolean().default(true) }).parse(req.body ?? {});
    res.json(await crm.setFollowUpDone(req.auth!.businessId, req.params.id, done));
  }),
);

router.delete(
  "/activities/:id",
  manage,
  asyncHandler(async (req, res) => {
    await crm.deleteActivity(req.auth!.businessId, req.params.id);
    res.status(204).send();
  }),
);

// What needs doing today (the header bell).
router.get(
  "/alerts",
  asyncHandler(async (req, res) => {
    res.json(await crm.alerts(req.auth!.businessId));
  }),
);

// Short card of a customer for the seller at the till.
router.get(
  "/customers/:id/brief",
  asyncHandler(async (req, res) => {
    res.json(await crm.brief(req.auth!.businessId, req.params.id));
  }),
);

// Leads: customers waiting for a product.
router.get(
  "/leads",
  asyncHandler(async (req, res) => {
    res.json(await crm.listLeads(req.auth!.businessId, leadQuerySchema.parse(req.query).status));
  }),
);
router.post(
  "/leads",
  manage,
  asyncHandler(async (req, res) => {
    res.status(201).json(await crm.createLead(req.auth!.businessId, req.auth!.employeeId, createLeadSchema.parse(req.body), req.auth!.role));
  }),
);
router.patch(
  "/leads/:id",
  manage,
  asyncHandler(async (req, res) => {
    res.json(await crm.updateLead(req.auth!.businessId, req.params.id, leadUpdateSchema.parse(req.body), req.auth!.role));
  }),
);
router.delete(
  "/leads/:id",
  manage,
  asyncHandler(async (req, res) => {
    await crm.deleteLead(req.auth!.businessId, req.params.id, req.auth!.role);
    res.status(204).send();
  }),
);

// Opportunities: the next gift holiday and warranties running out.
router.get(
  "/holiday",
  asyncHandler(async (req, res) => {
    res.json(await crm.holidayPrep(req.auth!.businessId));
  }),
);
router.get(
  "/referrals",
  asyncHandler(async (req, res) => {
    res.json(await crm.referralBoard(req.auth!.businessId));
  }),
);
router.get(
  "/warranty-ending",
  asyncHandler(async (req, res) => {
    res.json(await crm.warrantyEnding(req.auth!.businessId));
  }),
);

export default router;

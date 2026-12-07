import { api } from "./api";

export type CrmSegment = "lapsed" | "top" | "newcomers" | "birthdays" | "tag" | "all";
export type ActivityKind = "NOTE" | "CALL" | "MESSAGE" | "FOLLOW_UP";

export interface CrmOverview {
  customers: number;
  buyers: number;
  repeatRate: number;
  segments: { lapsed: number; top: number; newcomers: number; birthdays: number };
  /** The "lapsed after N days" the numbers above use. */
  days: number;
  tags: { tag: string; count: number }[];
  followUpsDue: number;
}

export interface CrmCustomerRow {
  id: string;
  name: string;
  phone: string | null;
  tags: string[];
  birthday: string | null;
  customFields: Record<string, string | number>;
  purchaseCount: number;
  totalSpent: number;
  averageCheck: number;
  firstPurchaseAt: string | null;
  lastPurchaseAt: string | null;
  daysSinceLastPurchase: number | null;
  daysToBirthday: number | null;
}

export interface CrmActivity {
  id: string;
  customerId: string;
  kind: ActivityKind;
  text: string;
  dueAt: string | null;
  doneAt: string | null;
  createdAt: string;
  employeeName: string | null;
}

export interface FollowUp extends CrmActivity {
  customerName: string;
  customerPhone: string | null;
  overdue: boolean;
}

export async function getOverview(days?: number) {
  const { data } = await api.get<CrmOverview>("/crm/overview", { params: { days } });
  return data;
}

export async function listCustomers(params: { segment: CrmSegment; days?: number; tag?: string; search?: string }) {
  const { data } = await api.get<CrmCustomerRow[]>("/crm/customers", { params });
  return data;
}

export async function listFollowUps(when: "due" | "upcoming") {
  const { data } = await api.get<FollowUp[]>("/crm/follow-ups", { params: { when } });
  return data;
}

export async function getTimeline(customerId: string) {
  const { data } = await api.get<{ tags: string[]; birthday: string | null; customFields: Record<string, string | number>; items: CrmActivity[] }>(
    `/crm/customers/${customerId}/activities`,
  );
  return data;
}

export async function addActivity(customerId: string, payload: { kind: ActivityKind; text: string; dueAt?: string | null }) {
  const { data } = await api.post<CrmActivity>(`/crm/customers/${customerId}/activities`, payload);
  return data;
}

export async function saveProfile(customerId: string, payload: { tags: string[]; birthday: string | null; customFields?: Record<string, string | number | null> }) {
  const { data } = await api.put<{ id: string; tags: string[]; birthday: string | null; customFields: Record<string, string | number> }>(
    `/crm/customers/${customerId}/profile`,
    payload,
  );
  return data;
}

export async function setDone(activityId: string, done: boolean) {
  const { data } = await api.post<CrmActivity>(`/crm/activities/${activityId}/done`, { done });
  return data;
}

export async function deleteActivity(activityId: string) {
  await api.delete(`/crm/activities/${activityId}`);
}

// ---------- leads ----------

export type LeadStatus = "OPEN" | "WON" | "LOST";

export interface Lead {
  id: string;
  customerId: string | null;
  name: string;
  phone: string | null;
  productId: string | null;
  productName: string | null;
  productPrice: number | null;
  wanted: string;
  budget: number | null;
  note: string | null;
  status: LeadStatus;
  inStock: boolean;
  ready: boolean;
  contactedAt: string | null;
  closedAt: string | null;
  createdAt: string;
  employeeName: string | null;
  daysWaiting: number;
}

export interface LeadPayload {
  customerId?: string | null;
  name?: string | null;
  phone?: string | null;
  productId?: string | null;
  wanted?: string | null;
  budget?: number | null;
  note?: string | null;
}

export async function listLeads(status: "OPEN" | "CLOSED" | "ALL") {
  const { data } = await api.get<Lead[]>("/crm/leads", { params: { status } });
  return data;
}

export async function createLead(payload: LeadPayload) {
  const { data } = await api.post<Lead>("/crm/leads", payload);
  return data;
}

export async function updateLead(id: string, payload: { status?: LeadStatus; contacted?: boolean }) {
  const { data } = await api.patch<Lead>(`/crm/leads/${id}`, payload);
  return data;
}

export async function deleteLead(id: string) {
  await api.delete(`/crm/leads/${id}`);
}

// ---------- bell + till ----------

export interface CrmAlerts {
  followUpsDue: number;
  birthdays: { id: string; name: string; inDays: number }[];
  leadsReady: number;
}

export async function getAlerts() {
  const { data } = await api.get<CrmAlerts>("/crm/alerts");
  return data;
}

export interface CustomerBrief {
  tags: string[];
  notes: string | null;
  purchaseCount: number;
  totalSpent: number;
  lastPurchaseAt: string | null;
  daysSinceLastPurchase: number | null;
  debt: number;
  daysToBirthday: number | null;
  lastNote: { text: string; createdAt: string } | null;
  followUp: { text: string; dueAt: string | null } | null;
  leads: Lead[];
}

export async function getBrief(customerId: string) {
  const { data } = await api.get<CustomerBrief>(`/crm/customers/${customerId}/brief`);
  return data;
}

// ---------- settings (owner / manager) ----------

export const TAG_COLORS = ["blue", "green", "amber", "red", "violet", "gray"] as const;
export type TagColor = (typeof TAG_COLORS)[number];
export const TEMPLATE_KEYS = ["lapsed", "top", "newcomers", "birthdays", "tag", "all", "leadArrived"] as const;
export type TemplateKey = (typeof TEMPLATE_KEYS)[number];
export type FieldType = "text" | "number" | "date" | "select";

export interface CrmField {
  key: string;
  label: string;
  type: FieldType;
  options: string[];
}

export interface CrmSettings {
  lapsedDays: number;
  topLimit: number;
  newDays: number;
  birthdayDays: number;
  templates: Partial<Record<TemplateKey, string | null>>;
  tags: { name: string; color: TagColor }[];
  onlyPresetTags: boolean;
  fields: CrmField[];
  sellers: { message: boolean; leads: boolean; tags: boolean; notes: boolean };
  alerts: { followUps: boolean; birthdays: boolean; leads: boolean };
}

export async function getSettings() {
  const { data } = await api.get<CrmSettings>("/crm/settings");
  return data;
}

export async function saveSettings(settings: CrmSettings) {
  const { data } = await api.put<CrmSettings>("/crm/settings", settings);
  return data;
}

// ---------- opportunities ----------

export type HolidayKey = "NEW_YEAR" | "DEFENDERS" | "WOMEN" | "NOORUZ" | "OROZO_AIT" | "KURMAN_AIT" | "SCHOOL";

export interface HolidayPrep {
  holiday: { key: HolidayKey; date: string; inDays: number; lastYear: string | null } | null;
  /** Bought in the two weeks before it last year. */
  customers: { id: string; name: string; phone: string | null; spent: number }[];
  products: { productId: string; name: string; soldLastYear: number; inStock: number; shortBy: number }[];
}

export interface WarrantyEndingItem {
  saleItemId: string;
  customerId: string;
  customerName: string;
  phone: string | null;
  productName: string;
  serialNumbers: string[];
  soldAt: string;
  warrantyUntil: string;
  inDays: number;
}

export async function getHolidayPrep() {
  const { data } = await api.get<HolidayPrep>("/crm/holiday");
  return data;
}

export async function getWarrantyEnding() {
  const { data } = await api.get<WarrantyEndingItem[]>("/crm/warranty-ending");
  return data;
}

export interface ReferralRow {
  id: string;
  name: string;
  phone: string | null;
  bonusBalance: number;
  /** How many customers they brought, and what those spent. */
  referred: number;
  spent: number;
}

export async function getReferralBoard() {
  const { data } = await api.get<ReferralRow[]>("/crm/referrals");
  return data;
}

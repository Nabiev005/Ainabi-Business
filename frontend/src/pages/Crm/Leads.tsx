import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { CheckCircle2, MessageCircle, PackageCheck, PackageSearch, Phone, Plus, Trash2, X, XCircle } from "lucide-react";
import { SkeletonRows } from "../../components/ui/Skeleton";
import { EmptyState } from "../../components/ui/EmptyState";
import { Badge } from "../../components/ui/Badge";
import { Modal } from "../../components/ui/Modal";
import { ProductSearchBox } from "../../components/ProductSearchBox";
import { useAuth } from "../../hooks/useAuth";
import { useToast } from "../../hooks/useToast";
import * as crmService from "../../services/crm.service";
import * as customerService from "../../services/customer.service";
import type { Lead } from "../../services/crm.service";
import { extractErrorMessage } from "../../services/api";
import { formatDate, formatMoney } from "../../utils/format";
import { whatsappShareLink } from "../../utils/messages";
import { fillTemplate, useCrmSettings, useTemplate } from "../../hooks/useCrmSettings";
import type { Customer, Product } from "../../types";

type View = "OPEN" | "CLOSED";

/** Customers waiting for a product: the ones whose product arrived come first. */
export function Leads({ onChanged }: { onChanged: () => void }) {
  const { t } = useTranslation();
  const { session } = useAuth();
  const { may } = useCrmSettings();
  const template = useTemplate();
  const { showToast } = useToast();
  const canEdit = may("leads");
  const [view, setView] = useState<View>("OPEN");
  const [rows, setRows] = useState<Lead[] | null>(null);
  const [adding, setAdding] = useState(false);

  const load = useCallback(() => {
    setRows(null);
    crmService
      .listLeads(view)
      .then(setRows)
      .catch((error) => showToast({ variant: "error", title: t("common.loadFailed"), message: extractErrorMessage(error) }));
  }, [view, showToast, t]);

  useEffect(() => {
    load();
  }, [load]);

  async function update(lead: Lead, payload: { status?: "OPEN" | "WON" | "LOST"; contacted?: boolean }, toast?: string) {
    try {
      await crmService.updateLead(lead.id, payload);
      if (toast) showToast({ variant: "success", title: toast });
      load();
      onChanged();
    } catch (error) {
      showToast({ variant: "error", title: t("common.saveFailed"), message: extractErrorMessage(error) });
    }
  }

  async function remove(lead: Lead) {
    try {
      await crmService.deleteLead(lead.id);
      load();
      onChanged();
    } catch (error) {
      showToast({ variant: "error", title: t("common.saveFailed"), message: extractErrorMessage(error) });
    }
  }

  const arrivedMessage = (lead: Lead) =>
    fillTemplate(template("leadArrived"), { name: lead.name, shop: session?.business.name ?? "", product: lead.productName ?? lead.wanted });

  return (
    <div className="card">
      <div className="filter-bar crm-toolbar" style={{ marginTop: 0 }}>
        <div className="tabs">
          {(["OPEN", "CLOSED"] as const).map((key) => (
            <button key={key} className={`tab ${view === key ? "active" : ""}`} onClick={() => setView(key)}>
              {t(`crm.leads.view.${key}`)}
            </button>
          ))}
        </div>
        {canEdit && (
          <button className="btn btn-primary" onClick={() => setAdding(true)}>
            <Plus size={16} /> {t("crm.leads.add")}
          </button>
        )}
      </div>
      <p className="crm-segment-hint text-muted">{t("crm.leads.hint")}</p>

      {rows === null ? (
        <div className="card-pad">
          <SkeletonRows rows={4} height={52} />
        </div>
      ) : rows.length === 0 ? (
        <div className="card-pad">
          <EmptyState icon={<PackageSearch size={26} />} title={t("crm.leads.emptyTitle")} subtitle={t(`crm.leads.empty.${view}`)} />
        </div>
      ) : (
        <div className="crm-followups">
          {rows.map((lead) => (
            <div key={lead.id} className={`crm-followup ${lead.ready ? "crm-lead-ready" : ""}`}>
              <div className="crm-followup-body">
                <div className="row gap-2" style={{ flexWrap: "wrap" }}>
                  {lead.customerId ? (
                    <Link to={`/customers/${lead.customerId}`} className="crm-name">
                      {lead.name}
                    </Link>
                  ) : (
                    <strong>{lead.name}</strong>
                  )}
                  {lead.phone && <span className="text-muted" style={{ fontSize: "var(--font-size-xs)" }}>{lead.phone}</span>}
                  {lead.status === "OPEN" ? (
                    lead.ready ? (
                      <Badge variant="success">{t("crm.leads.arrived")}</Badge>
                    ) : lead.contactedAt ? (
                      <Badge variant="info">{t("crm.leads.told", { date: formatDate(lead.contactedAt) })}</Badge>
                    ) : (
                      <Badge variant="neutral">{lead.daysWaiting === 0 ? t("crm.leads.addedToday") : t("crm.leads.waitingDays", { count: lead.daysWaiting })}</Badge>
                    )
                  ) : (
                    <Badge variant={lead.status === "WON" ? "success" : "neutral"}>{t(`crm.leads.status.${lead.status}`)}</Badge>
                  )}
                </div>
                <p>
                  <strong>{lead.wanted}</strong>
                  {lead.productName && lead.productName !== lead.wanted ? ` (${lead.productName})` : ""}
                  {lead.budget ? ` · ${t("crm.leads.budget", { amount: formatMoney(lead.budget) })}` : ""}
                  {lead.note ? ` · ${lead.note}` : ""}
                </p>
              </div>
              <div className="table-actions">
                {lead.phone && (
                  <>
                    <a className="btn btn-ghost btn-icon btn-sm" href={`tel:${lead.phone}`} title={t("crm.call")}>
                      <Phone size={15} />
                    </a>
                    <a
                      className="btn btn-ghost btn-icon btn-sm"
                      href={whatsappShareLink(lead.phone, lead.inStock ? arrivedMessage(lead) : "")}
                      target="_blank"
                      rel="noopener noreferrer"
                      title="WhatsApp"
                      onClick={() => lead.ready && canEdit && update(lead, { contacted: true })}
                    >
                      <MessageCircle size={15} />
                    </a>
                  </>
                )}
                {canEdit && lead.status === "OPEN" && (
                  <>
                    {lead.ready && (
                      <button className="btn btn-secondary btn-sm" onClick={() => update(lead, { contacted: true }, t("crm.leads.toldToast"))}>
                        <PackageCheck size={15} /> {t("crm.leads.markTold")}
                      </button>
                    )}
                    <button className="btn btn-secondary btn-sm" onClick={() => update(lead, { status: "WON" }, t("crm.leads.wonToast"))} title={t("crm.leads.status.WON")}>
                      <CheckCircle2 size={15} /> {t("crm.leads.won")}
                    </button>
                    <button className="btn btn-ghost btn-icon btn-sm" onClick={() => update(lead, { status: "LOST" })} title={t("crm.leads.status.LOST")}>
                      <XCircle size={15} />
                    </button>
                  </>
                )}
                {canEdit && lead.status !== "OPEN" && (
                  <>
                    <button className="btn btn-ghost btn-sm" onClick={() => update(lead, { status: "OPEN" })}>
                      {t("crm.leads.reopen")}
                    </button>
                    <button className="btn btn-ghost btn-icon btn-sm" onClick={() => remove(lead)} title={t("crm.card.delete")}>
                      <Trash2 size={14} />
                    </button>
                  </>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      <AddLeadModal
        open={adding}
        onClose={() => setAdding(false)}
        onCreated={() => {
          setAdding(false);
          setView("OPEN");
          load();
          onChanged();
        }}
      />
    </div>
  );
}

/** New lead: an existing customer or a walk-in, the product (from the catalog or in words), budget. */
export function AddLeadModal({ open, onClose, onCreated, customerId: fixedCustomer }: { open: boolean; onClose: () => void; onCreated: () => void; customerId?: string }) {
  const { t } = useTranslation();
  const { showToast } = useToast();
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [customerId, setCustomerId] = useState("");
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [product, setProduct] = useState<Product | null>(null);
  const [wanted, setWanted] = useState("");
  const [budget, setBudget] = useState("");
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    setCustomerId(fixedCustomer ?? "");
    setName("");
    setPhone("");
    setProduct(null);
    setWanted("");
    setBudget("");
    setNote("");
    if (!fixedCustomer) customerService.listCustomers().then(setCustomers).catch(() => undefined);
  }, [open, fixedCustomer]);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    try {
      await crmService.createLead({
        customerId: customerId || null,
        name: customerId ? null : name.trim(),
        phone: customerId ? null : phone.trim() || null,
        productId: product?.id ?? null,
        wanted: wanted.trim() || null,
        budget: budget ? Number(budget) : null,
        note: note.trim() || null,
      });
      showToast({ variant: "success", title: t("crm.leads.created") });
      onCreated();
    } catch (error) {
      showToast({ variant: "error", title: t("common.saveFailed"), message: extractErrorMessage(error) });
    } finally {
      setSaving(false);
    }
  }

  const canSave = (customerId || name.trim()) && (product || wanted.trim());

  return (
    <Modal open={open} onClose={onClose}>
      <form className="stack gap-4" onSubmit={save}>
        <h2 className="card-title">{t("crm.leads.add")}</h2>
        {!fixedCustomer && (
          <div className="field">
            <label className="field-label">{t("crm.leads.who")}</label>
            <select className="select" value={customerId} onChange={(e) => setCustomerId(e.target.value)}>
              <option value="">{t("crm.leads.walkIn")}</option>
              {customers.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} {c.phone ? `— ${c.phone}` : ""}
                </option>
              ))}
            </select>
          </div>
        )}
        {!customerId && (
          <div className="form-grid">
            <label className="field">
              <span className="field-label">{t("pos.newCustomer.name")}</span>
              <input className="input" maxLength={200} value={name} onChange={(e) => setName(e.target.value)} />
            </label>
            <label className="field">
              <span className="field-label">{t("pos.newCustomer.phone")}</span>
              <input className="input" type="tel" maxLength={40} value={phone} placeholder="+996" onChange={(e) => setPhone(e.target.value)} />
            </label>
          </div>
        )}
        <div className="field">
          <label className="field-label">{t("crm.leads.product")}</label>
          {product ? (
            <div className="row gap-2">
              <span className="crm-tag crm-tag-static" style={{ fontSize: "var(--font-size-sm)" }}>
                {product.name}
              </span>
              <button type="button" className="btn btn-ghost btn-icon btn-sm" onClick={() => setProduct(null)} aria-label={t("common.close")}>
                <X size={14} />
              </button>
            </div>
          ) : (
            <ProductSearchBox onPick={(p) => setProduct(p)} placeholder={t("crm.leads.productPlaceholder")} />
          )}
          <span className="field-hint">{t("crm.leads.productHint")}</span>
        </div>
        <label className="field">
          <span className="field-label">{t("crm.leads.wanted")}</span>
          <input className="input" maxLength={300} value={wanted} placeholder={t("crm.leads.wantedPlaceholder")} onChange={(e) => setWanted(e.target.value)} />
        </label>
        <div className="form-grid">
          <label className="field">
            <span className="field-label">{t("crm.leads.budgetLabel")}</span>
            <input className="input" type="number" min={0} value={budget} onChange={(e) => setBudget(e.target.value)} />
          </label>
          <label className="field">
            <span className="field-label">{t("crm.leads.note")}</span>
            <input className="input" maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} />
          </label>
        </div>
        <div className="row gap-3" style={{ justifyContent: "flex-end" }}>
          <button type="button" className="btn btn-secondary" onClick={onClose}>
            {t("common.cancel")}
          </button>
          <button type="submit" className="btn btn-primary" disabled={saving || !canSave}>
            {t("crm.leads.save")}
          </button>
        </div>
      </form>
    </Modal>
  );
}

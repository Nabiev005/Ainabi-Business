import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { BellRing, Cake, PackageSearch, StickyNote, Wallet } from "lucide-react";
import * as crmService from "../../services/crm.service";
import type { CustomerBrief } from "../../services/crm.service";
import { formatMoney } from "../../utils/format";
import { useCrmSettings } from "../../hooks/useCrmSettings";
import "../Crm/Crm.css";

/**
 * CRM (Max) at the till: who the selected customer is — tags, last note,
 * debt, birthday, a pending follow-up and what they're waiting for — so the
 * seller can talk to them like a regular.
 */
export function CustomerBriefCard({ customerId }: { customerId: string }) {
  const { t } = useTranslation();
  const [brief, setBrief] = useState<CustomerBrief | null>(null);
  const { tagColor } = useCrmSettings();

  useEffect(() => {
    let alive = true;
    setBrief(null);
    crmService
      .getBrief(customerId)
      .then((b) => alive && setBrief(b))
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [customerId]);

  if (!brief) return null;
  const visit =
    brief.daysSinceLastPurchase === null
      ? t("pos.brief.firstVisit")
      : brief.daysSinceLastPurchase === 0
        ? t("pos.brief.today")
        : t("pos.brief.lastVisit", { count: brief.daysSinceLastPurchase });

  return (
    <div className="pos-brief">
      <div className="pos-brief-head">
        {brief.tags.map((tag) => (
          <span key={tag} className={`crm-tag crm-tag-static tag-${tagColor(tag)}`}>
            {tag}
          </span>
        ))}
        <span className="text-muted">
          {t("pos.brief.stats", { count: brief.purchaseCount, total: formatMoney(brief.totalSpent) })}, {visit}
        </span>
        <Link to={`/customers/${customerId}`} className="pos-brief-link">
          {t("pos.brief.open")}
        </Link>
      </div>
      {brief.daysToBirthday !== null && brief.daysToBirthday <= 7 && (
        <div className="pos-brief-line pos-brief-good">
          <Cake size={14} />
          {brief.daysToBirthday === 0 ? t("pos.brief.birthdayToday") : t("pos.brief.birthdaySoon", { count: brief.daysToBirthday })}
        </div>
      )}
      {brief.debt > 0 && (
        <div className="pos-brief-line pos-brief-warn">
          <Wallet size={14} />
          {t("pos.brief.debt", { amount: formatMoney(brief.debt) })}
        </div>
      )}
      {(brief.lastNote || brief.notes) && (
        <div className="pos-brief-line">
          <StickyNote size={14} />
          <span>{brief.lastNote?.text ?? brief.notes}</span>
        </div>
      )}
      {brief.followUp && (
        <div className="pos-brief-line">
          <BellRing size={14} />
          <span>{brief.followUp.text}</span>
        </div>
      )}
      {brief.leads.map((lead) => (
        <div key={lead.id} className="pos-brief-line pos-brief-good">
          <PackageSearch size={14} />
          <span>
            {t("pos.brief.waiting", { what: lead.wanted })}
            {lead.inStock ? ` — ${t("pos.brief.inStock")}` : ""}
          </span>
        </div>
      ))}
    </div>
  );
}

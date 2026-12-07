import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { MessageCircle, PackageX, ShieldCheck } from "lucide-react";
import { SkeletonRows } from "../../components/ui/Skeleton";
import { EmptyState } from "../../components/ui/EmptyState";
import { useAuth } from "../../hooks/useAuth";
import * as crmService from "../../services/crm.service";
import type { HolidayPrep, WarrantyEndingItem } from "../../services/crm.service";
import { formatDate, formatMoney, formatNumber } from "../../utils/format";
import { whatsappShareLink } from "../../utils/messages";
import { ReferralBoard } from "./ReferralBoard";

/**
 * CRM (Max) "Opportunities": reasons to bring customers back — the next
 * gift holiday, warranties running out, and who brings new customers.
 */
export function Opportunities() {
  return (
    <div className="stack gap-4">
      <HolidayCard />
      <div className="opp-grid">
        <WarrantyCard />
        <ReferralBoard />
      </div>
    </div>
  );
}

function HolidayCard() {
  const { t } = useTranslation();
  const { session } = useAuth();
  const [prep, setPrep] = useState<HolidayPrep | null>(null);

  useEffect(() => {
    crmService.getHolidayPrep().then(setPrep).catch(() => setPrep({ holiday: null, customers: [], products: [] }));
  }, []);

  if (!prep) return <div className="card card-pad"><SkeletonRows rows={3} /></div>;
  const { holiday } = prep;
  if (!holiday) return null;
  const name = t(`crm.opp.holiday.names.${holiday.key}`);
  const short = prep.products.filter((p) => p.shortBy > 0);
  const message = (customer: string) => t("crm.opp.holiday.message", { name: customer, holiday: name, shop: session?.business.name ?? "" });

  return (
    <section className="card opp-holiday">
      <div className="opp-holiday-head">
        {/* The one loud element: how many days are left. */}
        <div className="opp-countdown">
          <strong className="mono-num">{holiday.inDays}</strong>
          <span>{t("crm.opp.holiday.daysLeft", { count: holiday.inDays })}</span>
        </div>
        <div className="opp-holiday-title">
          <h2>{name}</h2>
          <p>
            {formatDate(holiday.date)}
            {holiday.lastYear && ` · ${t("crm.opp.holiday.lastYearHint", { count: prep.customers.length })}`}
          </p>
        </div>
      </div>

      <div className="opp-holiday-body">
        <div>
          <h3 className="opp-subtitle">{t("crm.opp.holiday.whoBought")}</h3>
          {prep.customers.length === 0 ? (
            <p className="text-muted opp-empty">{t("crm.opp.holiday.noCustomers")}</p>
          ) : (
            <ul className="opp-list">
              {prep.customers.slice(0, 8).map((c) => (
                <li key={c.id}>
                  <Link to={`/customers/${c.id}`} className="spacer">{c.name}</Link>
                  <span className="mono-num text-muted">{formatMoney(c.spent)}</span>
                  {c.phone && (
                    <a className="btn btn-ghost btn-icon btn-sm" href={whatsappShareLink(c.phone, message(c.name))} target="_blank" rel="noreferrer" aria-label={t("crm.opp.whatsapp")}>
                      <MessageCircle size={16} color="var(--color-success-text)" />
                    </a>
                  )}
                </li>
              ))}
            </ul>
          )}
          {prep.customers.length > 8 && <p className="text-muted opp-more">{t("crm.opp.more", { count: prep.customers.length - 8 })}</p>}
        </div>

        <div>
          <h3 className="opp-subtitle">{t("crm.opp.holiday.stock")}</h3>
          {prep.products.length === 0 ? (
            <p className="text-muted opp-empty">{t("crm.opp.holiday.noProducts")}</p>
          ) : (
            <ul className="opp-list">
              {prep.products.map((p) => (
                <li key={p.productId} className={p.shortBy > 0 ? "is-short" : ""}>
                  <span className="spacer">{p.name}</span>
                  <span className="mono-num text-muted">{t("crm.opp.holiday.soldVsStock", { sold: formatNumber(p.soldLastYear), stock: formatNumber(p.inStock) })}</span>
                  {p.shortBy > 0 && <span className="opp-short">−{formatNumber(p.shortBy)}</span>}
                </li>
              ))}
            </ul>
          )}
          {short.length > 0 && (
            <p className="opp-warning">
              <PackageX size={14} /> {t("crm.opp.holiday.orderHint", { count: short.length })}
            </p>
          )}
        </div>
      </div>
    </section>
  );
}

function WarrantyCard() {
  const { t } = useTranslation();
  const { session } = useAuth();
  const [items, setItems] = useState<WarrantyEndingItem[] | null>(null);

  useEffect(() => {
    crmService.getWarrantyEnding().then(setItems).catch(() => setItems([]));
  }, []);

  return (
    <section className="card">
      <div className="card-header">
        <h2 className="card-title row gap-2">
          <ShieldCheck size={16} /> {t("crm.opp.warranty.title")}
        </h2>
      </div>
      {!items ? (
        <div className="card-pad"><SkeletonRows rows={3} /></div>
      ) : items.length === 0 ? (
        <div className="card-pad">
          <EmptyState title={t("crm.opp.warranty.empty")} subtitle={t("crm.opp.warranty.emptyHint")} />
        </div>
      ) : (
        <ul className="opp-list opp-list-padded">
          {items.map((i) => (
            <li key={i.saleItemId}>
              <span className={`opp-days ${i.inDays <= 7 ? "is-soon" : ""}`}>{t("crm.opp.warranty.inDays", { count: i.inDays })}</span>
              <span className="spacer opp-two-lines">
                <Link to={`/customers/${i.customerId}`}>{i.customerName}</Link>
                <small className="text-muted">
                  {i.productName}
                  {i.serialNumbers.length ? ` · ${i.serialNumbers.join(", ")}` : ""}
                </small>
              </span>
              {i.phone && (
                <a
                  className="btn btn-ghost btn-icon btn-sm"
                  href={whatsappShareLink(
                    i.phone,
                    t("crm.opp.warranty.message", { name: i.customerName, product: i.productName, date: formatDate(i.warrantyUntil), shop: session?.business.name ?? "" }),
                  )}
                  target="_blank"
                  rel="noreferrer"
                  aria-label={t("crm.opp.whatsapp")}
                >
                  <MessageCircle size={16} color="var(--color-success-text)" />
                </a>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

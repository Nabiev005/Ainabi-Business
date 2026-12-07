import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { ShieldAlert, ShieldCheck, ShieldQuestion, ShieldHalf } from "lucide-react";
import { getCustomerTrust, type CustomerTrust, type TrustLevel } from "../services/customer.service";
import { formatMoney } from "../utils/format";
import "./TrustStrip.css";

const ICONS: Record<TrustLevel, typeof ShieldCheck> = {
  GOOD: ShieldCheck,
  WATCH: ShieldHalf,
  RISKY: ShieldAlert,
  NEW: ShieldQuestion,
};

/**
 * Credit trust of a customer: how they paid their debts before. Shown at
 * the till when selling on credit, so the seller decides with the facts.
 */
export function TrustStrip({ customerId }: { customerId: string }) {
  const { t } = useTranslation();
  const [trust, setTrust] = useState<CustomerTrust | null>(null);

  useEffect(() => {
    let alive = true;
    setTrust(null);
    getCustomerTrust(customerId)
      .then((v) => alive && setTrust(v))
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [customerId]);

  if (!trust) return null;
  const Icon = ICONS[trust.level];
  const level = trust.level.toLowerCase();

  return (
    <div className={`trust-strip trust-${level}`} role="status">
      <Icon size={20} className="trust-icon" />
      <div className="trust-body">
        <strong>{t(`trust.level.${trust.level}`)}</strong>
        <span className="trust-detail">
          {trust.level === "NEW"
            ? t("trust.detailNew")
            : t("trust.detail", { onTime: trust.onTime, checks: trust.checks })}
          {trust.late > 0 && ` ${t("trust.detailLate", { days: trust.avgDelayDays, max: trust.maxDelayDays })}`}
        </span>
        {trust.overdueAmount > 0 && (
          <span className="trust-overdue">{t("trust.overdue", { amount: formatMoney(trust.overdueAmount), days: trust.overdueDays })}</span>
        )}
      </div>
      {trust.checks > 0 && (
        // On-time share as a small ring: the one glanceable number.
        <span className="trust-ring" style={{ ["--p" as string]: `${Math.round((trust.onTime / trust.checks) * 100)}` }}>
          {Math.round((trust.onTime / trust.checks) * 100)}%
        </span>
      )}
    </div>
  );
}

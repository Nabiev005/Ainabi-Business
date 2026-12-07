import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { HeartHandshake, MessageCircle } from "lucide-react";
import { SkeletonRows } from "../../components/ui/Skeleton";
import { EmptyState } from "../../components/ui/EmptyState";
import { useAuth } from "../../hooks/useAuth";
import * as crmService from "../../services/crm.service";
import type { ReferralRow } from "../../services/crm.service";
import { formatMoney } from "../../utils/format";
import { whatsappShareLink } from "../../utils/messages";

/** "Ким алып келди": customers who bring new ones — worth a personal thank-you. */
export function ReferralBoard() {
  const { t } = useTranslation();
  const { session } = useAuth();
  const [rows, setRows] = useState<ReferralRow[] | null>(null);

  useEffect(() => {
    crmService.getReferralBoard().then(setRows).catch(() => setRows([]));
  }, []);

  const best = rows?.[0]?.referred ?? 0;

  return (
    <section className="card">
      <div className="card-header">
        <h2 className="card-title row gap-2">
          <HeartHandshake size={16} /> {t("referral.boardTitle")}
        </h2>
      </div>
      {!rows ? (
        <div className="card-pad"><SkeletonRows rows={3} /></div>
      ) : rows.length === 0 ? (
        <div className="card-pad">
          <EmptyState title={t("referral.empty")} subtitle={t("referral.emptyHint")} />
        </div>
      ) : (
        <ul className="opp-list opp-list-padded">
          {rows.map((r) => (
            <li key={r.id}>
              <span className="spacer opp-two-lines">
                <Link to={`/customers/${r.id}`}>{r.name}</Link>
                {/* Bar against the best referrer: who carries the word of mouth. */}
                <span className="referral-bar" style={{ ["--w" as string]: `${Math.max(8, Math.round((r.referred / best) * 100))}%` }} />
                <small className="text-muted">{t("referral.spentBy", { amount: formatMoney(r.spent) })}</small>
              </span>
              <strong className="referral-count mono-num">{r.referred}</strong>
              {r.phone && (
                <a
                  className="btn btn-ghost btn-icon btn-sm"
                  href={whatsappShareLink(r.phone, t("referral.thanks", { name: r.name, count: r.referred, shop: session?.business.name ?? "" }))}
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

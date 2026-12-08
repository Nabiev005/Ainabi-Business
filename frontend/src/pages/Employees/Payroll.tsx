import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { ChevronLeft, ChevronRight, Pencil, Printer, Wallet } from "lucide-react";
import { Modal } from "../../components/ui/Modal";
import { SkeletonRows } from "../../components/ui/Skeleton";
import { EmptyState } from "../../components/ui/EmptyState";
import { useToast } from "../../hooks/useToast";
import { useLabels } from "../../hooks/useLabels";
import { useAuth } from "../../hooks/useAuth";
import * as employeeService from "../../services/employee.service";
import { extractErrorMessage } from "../../services/api";
import { formatMoney, formatNumber } from "../../utils/format";
import { escapeHtml as e, printHtml } from "../../utils/print";
import type { CommissionType, Payroll as PayrollData, PayrollRow } from "../../types";
import "./Employees.css";
import "../../components/SerialUnitFields.css";

const thisMonth = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
};
const shiftMonth = (month: string, by: number) => {
  const [y, m] = month.split("-").map(Number);
  const d = new Date(y, m - 1 + by, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
};

/** Owner: who gets how much this month — salary plus a percent of sales or profit. */
export function Payroll() {
  const { t, i18n } = useTranslation();
  const { showToast } = useToast();
  const labels = useLabels();
  const { session } = useAuth();
  const [month, setMonth] = useState(thisMonth);
  const [data, setData] = useState<PayrollData | null>(null);
  const [editing, setEditing] = useState<PayrollRow | null>(null);

  const load = useCallback(() => {
    setData(null);
    employeeService
      .getPayroll(month)
      .then(setData)
      .catch((error) => showToast({ variant: "error", title: t("common.loadFailed"), message: extractErrorMessage(error) }));
  }, [month, showToast, t]);

  useEffect(() => {
    load();
  }, [load]);

  const monthLabel = new Date(`${month}-01T00:00:00`).toLocaleDateString(i18n.language === "ru" ? "ru-RU" : "ky-KG", { month: "long", year: "numeric" });
  const terms = (r: PayrollRow) =>
    r.commissionType === "NONE" ? t("payroll.terms.NONE") : t(`payroll.terms.${r.commissionType}`, { percent: formatNumber(r.commissionPercent) });

  function print() {
    if (!data) return;
    const rows = data.rows
      .map(
        (r) =>
          `<tr><td>${e(r.name)}</td><td class="num">${e(formatMoney(r.revenue))}</td><td>${e(terms(r))}</td><td class="num">${e(formatMoney(r.baseSalary))}</td><td class="num">${e(formatMoney(r.commission))}</td><td class="num"><b>${e(formatMoney(r.toPay))}</b></td></tr>`,
      )
      .join("");
    printHtml(
      `<h2>${e(session?.business.name ?? "")} — ${e(t("payroll.title"))}, ${e(monthLabel)}</h2>
       <table><tr><th>${e(t("payroll.col.employee"))}</th><th>${e(t("payroll.col.sold"))}</th><th>${e(t("payroll.col.terms"))}</th><th>${e(t("payroll.col.salary"))}</th><th>${e(t("payroll.col.commission"))}</th><th>${e(t("payroll.col.toPay"))}</th></tr>${rows}
       <tr class="total"><td colspan="5">${e(t("payroll.total"))}</td><td class="num"><b>${e(formatMoney(data.totals.toPay))}</b></td></tr></table>`,
      "body{font-family:sans-serif;padding:16px}table{width:100%;border-collapse:collapse}th,td{border-bottom:1px solid #ddd;padding:6px;text-align:left}.num{text-align:right}.total td{border-top:2px solid #000}",
      t("payroll.title"),
    );
  }

  return (
    <div className="card">
      <div className="card-header payroll-head">
        <div className="payroll-month">
          <button className="btn btn-ghost btn-icon btn-sm" onClick={() => setMonth(shiftMonth(month, -1))} aria-label={t("payroll.prev")}>
            <ChevronLeft size={18} />
          </button>
          <strong>{monthLabel}</strong>
          <button className="btn btn-ghost btn-icon btn-sm" disabled={month >= thisMonth()} onClick={() => setMonth(shiftMonth(month, 1))} aria-label={t("payroll.next")}>
            <ChevronRight size={18} />
          </button>
        </div>
        <button className="btn btn-secondary btn-sm" disabled={!data} onClick={print}>
          <Printer size={16} /> {t("payroll.print")}
        </button>
      </div>

      {!data ? (
        <div className="card-pad"><SkeletonRows rows={4} height={44} /></div>
      ) : data.rows.length === 0 ? (
        <EmptyState icon={<Wallet size={24} />} title={t("payroll.empty")} />
      ) : (
        <div className="table-wrap">
          <table className="table payroll-table">
            <thead>
              <tr>
                <th>{t("payroll.col.employee")}</th>
                <th className="table-cell-num">{t("payroll.col.sold")}</th>
                <th className="table-cell-num">{t("payroll.col.profit")}</th>
                <th>{t("payroll.col.terms")}</th>
                <th className="table-cell-num">{t("payroll.col.salary")}</th>
                <th className="table-cell-num">{t("payroll.col.commission")}</th>
                <th className="table-cell-num">{t("payroll.col.toPay")}</th>
              </tr>
            </thead>
            <tbody>
              {data.rows.map((r) => (
                <tr key={r.employeeId}>
                  <td>
                    <div style={{ fontWeight: 700 }}>{r.name}</div>
                    <small className="text-muted">{labels.role[r.role]} · {t("payroll.salesCount", { count: r.salesCount })}</small>
                  </td>
                  <td className="table-cell-num mono-num">{formatMoney(r.revenue)}</td>
                  <td className={`table-cell-num mono-num ${r.profit < 0 ? "text-danger" : ""}`}>{formatMoney(r.profit)}</td>
                  <td>
                    <button className="payroll-terms" onClick={() => setEditing(r)}>
                      {terms(r)} <Pencil size={12} />
                    </button>
                  </td>
                  <td className="table-cell-num mono-num">{formatMoney(r.baseSalary)}</td>
                  <td className="table-cell-num mono-num">{formatMoney(r.commission)}</td>
                  <td className="table-cell-num mono-num payroll-pay">{formatMoney(r.toPay)}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <td>{t("payroll.total")}</td>
                <td className="table-cell-num mono-num">{formatMoney(data.totals.revenue)}</td>
                <td />
                <td />
                <td className="table-cell-num mono-num">{formatMoney(data.totals.baseSalary)}</td>
                <td className="table-cell-num mono-num">{formatMoney(data.totals.commission)}</td>
                <td className="table-cell-num mono-num payroll-pay">{formatMoney(data.totals.toPay)}</td>
              </tr>
            </tfoot>
          </table>
        </div>
      )}

      <PayTermsModal
        row={editing}
        onClose={() => setEditing(null)}
        onSaved={() => {
          setEditing(null);
          load();
        }}
      />
    </div>
  );
}

function PayTermsModal({ row, onClose, onSaved }: { row: PayrollRow | null; onClose: () => void; onSaved: () => void }) {
  const { t } = useTranslation();
  const { showToast } = useToast();
  const [type, setType] = useState<CommissionType>("NONE");
  const [percent, setPercent] = useState("");
  const [salary, setSalary] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!row) return;
    setType(row.commissionType);
    setPercent(row.commissionPercent ? String(row.commissionPercent) : "");
    setSalary(row.baseSalary ? String(row.baseSalary) : "");
  }, [row]);

  async function save(ev: React.FormEvent) {
    ev.preventDefault();
    if (!row) return;
    setSaving(true);
    try {
      await employeeService.updateEmployee(row.employeeId, {
        commissionType: type,
        commissionPercent: type === "NONE" ? 0 : Math.min(100, Math.max(0, Number(percent) || 0)),
        baseSalary: Math.max(0, Number(salary) || 0),
      });
      showToast({ variant: "success", title: t("payroll.saved") });
      onSaved();
    } catch (error) {
      showToast({ variant: "error", title: t("common.saveFailed"), message: extractErrorMessage(error) });
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal open={!!row} onClose={onClose}>
      {row && (
        <form className="stack gap-4" onSubmit={save}>
          <div>
            <h2 className="card-title">{t("payroll.editTitle")}</h2>
            <p className="card-subtitle">{row.name}</p>
          </div>
          <label className="field">
            <span className="field-label">{t("payroll.col.salary")}</span>
            <input type="number" min={0} className="input" value={salary} onChange={(ev) => setSalary(ev.target.value)} placeholder="0" />
          </label>
          <div className="field">
            <span className="field-label">{t("payroll.commissionOf")}</span>
            <div className="unit-condition">
              {(["NONE", "SALES", "PROFIT"] as const).map((c) => (
                <button key={c} type="button" className={type === c ? "active" : ""} onClick={() => setType(c)}>
                  {t(`payroll.type.${c}`)}
                </button>
              ))}
            </div>
          </div>
          {type !== "NONE" && (
            <label className="field">
              <span className="field-label">{t("payroll.percent")}</span>
              <input type="number" min={0} max={100} step={0.5} className="input" value={percent} onChange={(ev) => setPercent(ev.target.value)} />
              <span className="field-hint">{t(type === "SALES" ? "payroll.hintSales" : "payroll.hintProfit")}</span>
            </label>
          )}
          <div className="row gap-3" style={{ justifyContent: "flex-end" }}>
            <button type="button" className="btn btn-secondary" onClick={onClose}>
              {t("common.cancel")}
            </button>
            <button type="submit" className="btn btn-primary" disabled={saving}>
              {t("common.save")}
            </button>
          </div>
        </form>
      )}
    </Modal>
  );
}

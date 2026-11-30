import { useTranslation } from "react-i18next";
import { formatMoney } from "../../utils/format";

export interface InstallmentForm {
  months: number;
  /** Markup on what's financed, % (for the whole term, not per month). */
  ratePercent: number;
  downPayment: number;
  downPaymentMethod: "CASH" | "CARD" | "QR";
}

export const INSTALLMENT_MONTHS = [2, 3, 4, 6, 9, 10, 12, 18, 24];
const STORAGE_KEY = "ainabi:installment";

/** The last months / rate the shop used, so the seller doesn't retype them every time. */
export function loadInstallmentDefaults(): InstallmentForm {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "{}") as Partial<InstallmentForm>;
    return {
      months: INSTALLMENT_MONTHS.includes(Number(saved.months)) ? Number(saved.months) : 6,
      ratePercent: Math.min(100, Math.max(0, Number(saved.ratePercent) || 0)),
      downPayment: 0,
      downPaymentMethod: "CASH",
    };
  } catch {
    return { months: 6, ratePercent: 0, downPayment: 0, downPaymentMethod: "CASH" };
  }
}

export function saveInstallmentDefaults(form: InstallmentForm) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ months: form.months, ratePercent: form.ratePercent }));
  } catch {
    /* private mode */
  }
}

/** Same math as the server (sale.service): markup on what's left after the down payment, whole som. */
export function installmentMath(base: number, form: InstallmentForm) {
  const downPayment = Math.min(Math.max(0, form.downPayment), base);
  const financed = Math.max(0, base - downPayment);
  const markup = Math.round((financed * form.ratePercent) / 100);
  const credit = financed + markup;
  const monthly = form.months > 0 ? Math.floor(credit / form.months) : 0;
  return { downPayment, financed, markup, credit, monthly, total: base + markup };
}

/** "1 month from today" in the seller's words. */
function firstDueLabel() {
  const d = new Date();
  d.setMonth(d.getMonth() + 1);
  return d.toLocaleDateString("ru-RU");
}

interface Props {
  /** The receipt total before the markup. */
  base: number;
  value: InstallmentForm;
  onChange: (next: InstallmentForm) => void;
}

/** Installment sale (рассрочка) at the till: term, rate, down payment and what it comes to. */
export function InstallmentPanel({ base, value, onChange }: Props) {
  const { t } = useTranslation();
  const m = installmentMath(base, value);
  const set = (patch: Partial<InstallmentForm>) => onChange({ ...value, ...patch });

  return (
    <div className="pos-installment">
      <div className="pos-installment-grid">
        <label className="field">
          <span className="field-label">{t("pos.installment.months")}</span>
          <select className="select" value={value.months} onChange={(e) => set({ months: Number(e.target.value) })}>
            {INSTALLMENT_MONTHS.map((n) => (
              <option key={n} value={n}>
                {t("pos.installment.monthsOption", { count: n })}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span className="field-label">{t("pos.installment.rate")}</span>
          <input
            type="number"
            min={0}
            max={100}
            step={0.5}
            className="input"
            value={value.ratePercent || ""}
            placeholder="0"
            onChange={(e) => set({ ratePercent: Math.min(100, Math.max(0, Number(e.target.value) || 0)) })}
          />
        </label>
        <label className="field">
          <span className="field-label">{t("pos.installment.downPayment")}</span>
          <input
            type="number"
            min={0}
            className="input"
            value={value.downPayment || ""}
            placeholder="0"
            onChange={(e) => set({ downPayment: Math.max(0, Math.floor(Number(e.target.value) || 0)) })}
          />
        </label>
        {value.downPayment > 0 && (
          <label className="field">
            <span className="field-label">{t("pos.installment.downPaymentMethod")}</span>
            <select className="select" value={value.downPaymentMethod} onChange={(e) => set({ downPaymentMethod: e.target.value as InstallmentForm["downPaymentMethod"] })}>
              {(["CASH", "CARD", "QR"] as const).map((method) => (
                <option key={method} value={method}>
                  {t(`labels.paymentMethod.${method}`)}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>

      <dl className="pos-installment-sum">
        <div>
          <dt>{t("pos.installment.financed")}</dt>
          <dd className="mono-num">{formatMoney(m.financed)}</dd>
        </div>
        <div>
          <dt>{t("pos.installment.markup", { rate: value.ratePercent })}</dt>
          <dd className="mono-num">+{formatMoney(m.markup)}</dd>
        </div>
        <div className="pos-installment-monthly">
          <dt>{t("pos.installment.monthly", { count: value.months })}</dt>
          <dd className="mono-num">{formatMoney(m.monthly)}</dd>
        </div>
      </dl>
      <p className="field-hint" style={{ margin: 0 }}>
        {t("pos.installment.firstDue", { date: firstDueLabel() })}
      </p>
      {value.downPayment >= base && base > 0 && <p className="text-danger" style={{ margin: 0, fontSize: "var(--font-size-sm)" }}>{t("pos.installment.downTooBig")}</p>}
    </div>
  );
}

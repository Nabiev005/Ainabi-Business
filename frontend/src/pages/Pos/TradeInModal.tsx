import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Repeat2, X } from "lucide-react";
import { Modal } from "../../components/ui/Modal";
import { ProductSearchBox } from "../../components/ProductSearchBox";
import { emptyUnit, SerialUnitFields, unitPayload, type UnitDraft } from "../../components/SerialUnitFields";
import { formatMoney } from "../../utils/format";
import type { TradeInPayload } from "../../services/sale.service";

/** What the till keeps while the sale is open; `payload` goes to the server. */
export interface TradeInDraft {
  label: string;
  price: number;
  payload: TradeInPayload;
}

/**
 * Trade-in: the customer's old phone / laptop pays part of the bill. It
 * becomes a used unit in stock (a new product, or one picked) at the price
 * the shop pays for it.
 */
export function TradeInModal({
  open,
  onClose,
  onSave,
  initial,
  maxPrice,
  trackSerials,
  locationId,
}: {
  open: boolean;
  onClose: () => void;
  onSave: (draft: TradeInDraft) => void;
  initial: TradeInDraft | null;
  maxPrice: number;
  trackSerials: boolean;
  locationId?: string;
}) {
  const { t } = useTranslation();
  const [existing, setExisting] = useState<{ id: string; name: string } | null>(null);
  const [name, setName] = useState("");
  const [salePrice, setSalePrice] = useState("");
  const [price, setPrice] = useState("");
  const [unit, setUnit] = useState<UnitDraft>(emptyUnit("USED"));

  useEffect(() => {
    if (!open) return;
    const p = initial?.payload;
    setExisting(p?.productId ? { id: p.productId, name: initial!.label } : null);
    setName(p?.name ?? "");
    setSalePrice(p?.salePrice != null ? String(p.salePrice) : "");
    setPrice(p ? String(p.price) : "");
    setUnit({
      ...emptyUnit(p?.condition ?? "USED"),
      serial: p?.serial ?? "",
      batteryHealth: p?.batteryHealth?.toString() ?? "",
      ssdHealth: p?.ssdHealth?.toString() ?? "",
      defects: p?.defects ?? "",
      photos: p?.photos ?? [],
    });
  }, [open, initial]);

  const amount = Number(price) || 0;
  const tooMuch = amount > maxPrice;
  const ready = amount > 0 && !tooMuch && (!!existing || !!name.trim());

  function save(e: React.FormEvent) {
    e.preventDefault();
    if (!ready) return;
    const label = existing?.name ?? name.trim();
    onSave({
      label,
      price: amount,
      payload: {
        ...(existing ? { productId: existing.id } : { name: name.trim(), salePrice: Number(salePrice) || null }),
        price: amount,
        serial: trackSerials ? unit.serial.trim() || null : null,
        ...unitPayload(unit),
      },
    });
  }

  return (
    <Modal open={open} onClose={onClose}>
      <form className="stack gap-4" onSubmit={save}>
        <div className="row gap-2">
          <Repeat2 size={20} color="var(--color-primary-600)" />
          <div>
            <h2 className="card-title">{t("tradeIn.title")}</h2>
            <p className="card-subtitle">{t("tradeIn.subtitle")}</p>
          </div>
        </div>

        {existing ? (
          <div className="referrer-chosen">
            <span className="spacer">{existing.name}</span>
            <button type="button" className="btn btn-ghost btn-icon btn-sm" onClick={() => setExisting(null)} aria-label={t("common.delete")}>
              <X size={14} />
            </button>
          </div>
        ) : (
          <>
            <label className="field">
              <span className="field-label">{t("tradeIn.name")}</span>
              <input className="input" autoFocus maxLength={200} value={name} placeholder={t("tradeIn.namePlaceholder")} onChange={(e) => setName(e.target.value)} />
            </label>
            <details className="trade-in-existing">
              <summary>{t("tradeIn.pickExisting")}</summary>
              <ProductSearchBox locationId={locationId} onPick={(p) => setExisting({ id: p.id, name: p.name })} />
            </details>
          </>
        )}

        <div className="form-grid">
          <label className="field">
            <span className="field-label">{t("tradeIn.price")}</span>
            <input type="number" min={0} className={`input ${tooMuch ? "has-error" : ""}`} value={price} onChange={(e) => setPrice(e.target.value)} />
            {tooMuch && <span className="field-error">{t("tradeIn.tooMuch", { max: formatMoney(maxPrice) })}</span>}
          </label>
          {!existing && (
            <label className="field">
              <span className="field-label">{t("tradeIn.salePrice")}</span>
              <input type="number" min={0} className="input" value={salePrice} onChange={(e) => setSalePrice(e.target.value)} />
            </label>
          )}
        </div>

        {trackSerials && (
          <label className="field">
            <span className="field-label">{t("tradeIn.serial")}</span>
            <input className="input mono-num" maxLength={64} value={unit.serial} onChange={(e) => setUnit({ ...unit, serial: e.target.value })} autoComplete="off" />
          </label>
        )}
        <SerialUnitFields value={unit} onChange={setUnit} />

        <div className="row gap-3" style={{ justifyContent: "flex-end" }}>
          <button type="button" className="btn btn-secondary" onClick={onClose}>
            {t("common.cancel")}
          </button>
          <button type="submit" className="btn btn-primary" disabled={!ready}>
            {t("tradeIn.apply", { amount: formatMoney(amount) })}
          </button>
        </div>
      </form>
    </Modal>
  );
}

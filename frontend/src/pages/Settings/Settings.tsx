import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Globe, KeyRound, QrCode, Save, User } from "lucide-react";
import { ChangePasswordForm } from "../../components/ChangePasswordForm";
import { LanguageSwitcher } from "../../components/LanguageSwitcher";
import { useAuth } from "../../hooks/useAuth";
import { sessionCan } from "../../hooks/usePermissions";
import { useToast } from "../../hooks/useToast";
import * as settingsService from "../../services/settings.service";
import { extractErrorMessage } from "../../services/api";
import type { Business } from "../../types";
import { ProductSetup } from "./ProductSetup";
import { LocationsCard } from "./LocationsCard";
import { CurrencyCard } from "./CurrencyCard";
import { CatalogCard } from "./CatalogCard";
import { WholesaleCard } from "./WholesaleCard";
import { TelegramCard } from "./TelegramCard";
import { CrmSettingsCard } from "./CrmSettingsCard";
import { PlanLockNote, useFeature } from "../../components/RequireFeature";

export default function Settings() {
  const { t } = useTranslation();
  const { session, updateSessionBusiness } = useAuth();
  const hasLoyalty = useFeature("loyalty");
  const hasCrm = useFeature("crm");
  const { showToast } = useToast();
  const [business, setBusiness] = useState<Business | null>(null);
  const [form, setForm] = useState({
    name: "",
    phone: "",
    address: "",
    currency: "KGS",
    qrPaymentInfo: "",
    maxDiscountPercent: 10,
    bonusEnabled: false,
    bonusPercent: 3,
    bonusMaxSpendPercent: 50,
    referralBonus: 0,
  });
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    settingsService
      .getBusiness()
      .then((b) => {
        setBusiness(b);
        setForm({
          name: b.name,
          phone: b.phone ?? "",
          address: b.address ?? "",
          currency: b.currency,
          qrPaymentInfo: b.qrPaymentInfo ?? "",
          maxDiscountPercent: b.maxDiscountPercent ?? 10,
          bonusEnabled: !!b.bonusEnabled,
          bonusPercent: Number(b.bonusPercent ?? 3),
          bonusMaxSpendPercent: b.bonusMaxSpendPercent ?? 50,
          referralBonus: Number(b.referralBonus ?? 0),
        });
      })
      .catch(() => undefined);
  }, []);

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    try {
      const updated = await settingsService.updateBusiness(form);
      setBusiness(updated);
      updateSessionBusiness(updated);
      showToast({ variant: "success", title: t("settings.saved") });
    } catch (error) {
      showToast({ variant: "error", title: t("settings.saveFailed"), message: extractErrorMessage(error) });
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="stack gap-6">
      <div className="page-header">
        <div>
          <h1 className="page-title">{t("settings.title")}</h1>
          <p className="page-subtitle">{t("settings.subtitle")}</p>
        </div>
      </div>

      <div className="card">
        <div className="card-header">
          <h2 className="card-title">{t("settings.businessInfo")}</h2>
        </div>
        <form className="card-pad stack gap-4" onSubmit={handleSave}>
          <div className="field">
            <label className="field-label">{t("settings.businessName")}</label>
            <input className="input" value={form.name} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} required />
          </div>
          <div className="form-grid">
            <div className="field">
              <label className="field-label">{t("settings.phone")}</label>
              <input className="input" value={form.phone} onChange={(e) => setForm((f) => ({ ...f, phone: e.target.value }))} />
            </div>
            <div className="field">
              <label className="field-label">{t("settings.address")}</label>
              <input className="input" value={form.address} onChange={(e) => setForm((f) => ({ ...f, address: e.target.value }))} />
            </div>
          </div>
          <div className="field" style={{ maxWidth: 200 }}>
            <label className="field-label">{t("settings.currency")}</label>
            <select className="select" value={form.currency} onChange={(e) => setForm((f) => ({ ...f, currency: e.target.value }))}>
              <option value="KGS">{t("settings.currencyKGS")}</option>
              <option value="USD">{t("settings.currencyUSD")}</option>
            </select>
          </div>
          <div className="field">
            <label className="field-label">
              <QrCode size={13} style={{ marginRight: 4, verticalAlign: -2 }} />
              {t("settings.qrPaymentInfo")}
            </label>
            <input
              className="input"
              placeholder={t("settings.qrPaymentInfoPlaceholder")}
              value={form.qrPaymentInfo}
              onChange={(e) => setForm((f) => ({ ...f, qrPaymentInfo: e.target.value }))}
            />
            <span className="field-hint">{t("settings.qrPaymentInfoHint")}</span>
          </div>
          <div className="field" style={{ maxWidth: 260 }}>
            <label className="field-label">{t("settings.maxDiscountPercent")}</label>
            <input
              type="number"
              min={0}
              max={100}
              step={1}
              className="input"
              value={form.maxDiscountPercent}
              onChange={(e) => setForm((f) => ({ ...f, maxDiscountPercent: Math.min(100, Math.max(0, Math.round(Number(e.target.value) || 0))) }))}
            />
            <span className="field-hint">{t("settings.maxDiscountPercentHint")}</span>
          </div>
          <div className="product-attr-section">
            <label className="row gap-2" style={{ cursor: "pointer" }}>
              <input
                type="checkbox"
                checked={form.bonusEnabled && hasLoyalty}
                disabled={!hasLoyalty}
                onChange={(e) => setForm((f) => ({ ...f, bonusEnabled: e.target.checked }))}
              />
              <strong>{t("settings.bonus.enabled")}</strong>
            </label>
            <span className="field-hint">{t("settings.bonus.hint")}</span>
            {!hasLoyalty && <PlanLockNote feature="loyalty" />}
            {form.bonusEnabled && hasLoyalty && (
              <div className="form-grid">
                <div className="field">
                  <label className="field-label">{t("settings.bonus.percent")}</label>
                  <input
                    type="number"
                    min={0}
                    max={50}
                    step={0.5}
                    className="input"
                    value={form.bonusPercent}
                    onChange={(e) => setForm((f) => ({ ...f, bonusPercent: Math.min(50, Math.max(0, Number(e.target.value) || 0)) }))}
                  />
                </div>
                <div className="field">
                  <label className="field-label">{t("settings.bonus.maxSpend")}</label>
                  <input
                    type="number"
                    min={0}
                    max={100}
                    step={1}
                    className="input"
                    value={form.bonusMaxSpendPercent}
                    onChange={(e) => setForm((f) => ({ ...f, bonusMaxSpendPercent: Math.min(100, Math.max(0, Math.round(Number(e.target.value) || 0))) }))}
                  />
                </div>
                <div className="field">
                  <label className="field-label">{t("settings.bonus.referral")}</label>
                  <input
                    type="number"
                    min={0}
                    step={50}
                    className="input"
                    value={form.referralBonus}
                    onChange={(e) => setForm((f) => ({ ...f, referralBonus: Math.max(0, Number(e.target.value) || 0) }))}
                  />
                  <span className="field-hint">{t("settings.bonus.referralHint")}</span>
                </div>
              </div>
            )}
          </div>
          <div>
            <button type="submit" className="btn btn-primary" disabled={saving || !business}>
              <Save size={16} />
              {saving ? t("common.saving") : t("common.save")}
            </button>
          </div>
        </form>
      </div>

      {sessionCan(session, "settings.products") && (
        <ProductSetup
          business={business}
          onBusinessChange={(updated) => {
            setBusiness(updated);
            updateSessionBusiness(updated);
          }}
        />
      )}

      {(sessionCan(session, "reports.view") || sessionCan(session, "wholesale.sell")) && <TelegramCard />}
      {hasCrm && sessionCan(session, "crm.settings") && <CrmSettingsCard />}

      {sessionCan(session, "settings.business") && <CatalogCard />}

      {sessionCan(session, "settings.business") && <WholesaleCard />}

      {sessionCan(session, "settings.products") && <CurrencyCard />}

      {sessionCan(session, "settings.products") && <LocationsCard />}

      <div className="card">
        <div className="card-header">
          <h2 className="card-title">
            <User size={16} style={{ marginRight: 6, verticalAlign: -2 }} />
            {t("settings.profile")}
          </h2>
        </div>
        <div className="card-pad stack gap-2">
          <span>
            <strong>{session?.user.name}</strong>
          </span>
          <span className="text-muted">{session?.user.email}</span>
          {session?.user.phone && <span className="text-muted">{session.user.phone}</span>}
        </div>
      </div>

      <div className="card">
        <div className="card-header">
          <h2 className="card-title">
            <KeyRound size={16} style={{ marginRight: 6, verticalAlign: -2 }} />
            {session?.user.hasPassword === false ? t("password.setTitle") : t("password.title")}
          </h2>
        </div>
        <div className="card-pad">
          <ChangePasswordForm />
        </div>
      </div>

      <div className="card">
        <div className="card-header">
          <h2 className="card-title">
            <Globe size={16} style={{ marginRight: 6, verticalAlign: -2 }} />
            {t("settings.language")}
          </h2>
        </div>
        <div className="card-pad row gap-3">
          <LanguageSwitcher />
          <span className="text-muted" style={{ fontSize: "var(--font-size-sm)" }}>
            {t("settings.languageHint")}
          </span>
        </div>
      </div>
    </div>
  );
}

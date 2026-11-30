import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { HeartHandshake, Plus, RotateCcw, Save, Trash2 } from "lucide-react";
import { useAuth } from "../../hooks/useAuth";
import { useToast } from "../../hooks/useToast";
import { fillTemplate, setCrmSettingsCache, useDefaultTemplate } from "../../hooks/useCrmSettings";
import * as crmService from "../../services/crm.service";
import { TAG_COLORS, TEMPLATE_KEYS, type CrmField, type CrmSettings, type FieldType, type TemplateKey } from "../../services/crm.service";
import { extractErrorMessage } from "../../services/api";
import "../Crm/Crm.css";

const FIELD_TYPES: FieldType[] = ["text", "number", "date", "select"];
const PLACEHOLDERS = ["{name}", "{shop}", "{product}", "{tag}"];
const RULES = [
  { key: "lapsedDays", min: 7, max: 365 },
  { key: "topLimit", min: 5, max: 200 },
  { key: "newDays", min: 7, max: 180 },
  { key: "birthdayDays", min: 1, max: 30 },
] as const;

/** Settings → CRM (owner / manager): the shop sets CRM up its own way. */
export function CrmSettingsCard() {
  const { t } = useTranslation();
  const { session } = useAuth();
  const { showToast } = useToast();
  const defaultTemplate = useDefaultTemplate();
  const [form, setForm] = useState<CrmSettings | null>(null);
  const [templateKey, setTemplateKey] = useState<TemplateKey>("lapsed");
  const [saving, setSaving] = useState(false);
  const textRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    crmService
      .getSettings()
      .then(setForm)
      .catch((error) => showToast({ variant: "error", title: t("common.loadFailed"), message: extractErrorMessage(error) }));
  }, [showToast, t]);

  if (!form) return null;
  const set = (patch: Partial<CrmSettings>) => setForm((f) => (f ? { ...f, ...patch } : f));
  const templateText = form.templates[templateKey] ?? "";
  const shownText = templateText || defaultTemplate(templateKey);

  function setTemplate(value: string) {
    setForm((f) => (f ? { ...f, templates: { ...f.templates, [templateKey]: value } } : f));
  }
  const setTag = (i: number, patch: Partial<CrmSettings["tags"][number]>) =>
    setForm((f) => (f ? { ...f, tags: f.tags.map((x, j) => (j === i ? { ...x, ...patch } : x)) } : f));

  function insertPlaceholder(ph: string) {
    const el = textRef.current;
    const base = templateText || defaultTemplate(templateKey);
    const start = el?.selectionStart ?? base.length;
    const end = el?.selectionEnd ?? base.length;
    setTemplate(base.slice(0, start) + ph + base.slice(end));
    requestAnimationFrame(() => {
      el?.focus();
      el?.setSelectionRange(start + ph.length, start + ph.length);
    });
  }

  function setField(i: number, patch: Partial<CrmField>) {
    setForm((s) => (s ? { ...s, fields: s.fields.map((f, j) => (j === i ? { ...f, ...patch } : f)) } : s));
  }
  // Typed freely, kept within limits when the box is left (and before saving).
  const clampRules = (f: CrmSettings) =>
    ({ ...f, ...Object.fromEntries(RULES.map(({ key, min, max }) => [key, Math.min(max, Math.max(min, Math.round(Number(f[key]) || min)))])) }) as CrmSettings;

  async function save() {
    if (!form) return;
    setSaving(true);
    try {
      // Empty template = the built-in text.
      const templates = Object.fromEntries(Object.entries(form.templates).map(([k, v]) => [k, v?.trim() ? v : null]));
      const saved = await crmService.saveSettings({
        ...clampRules(form),
        templates,
        tags: form.tags.filter((x) => x.name.trim()),
        fields: form.fields.filter((f) => f.label.trim()),
      });
      setForm(saved);
      setCrmSettingsCache(saved);
      showToast({ variant: "success", title: t("settings.crm.saved") });
    } catch (error) {
      showToast({ variant: "error", title: t("settings.saveFailed"), message: extractErrorMessage(error) });
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="card">
      <div className="card-header">
        <h2 className="card-title row gap-2">
          <HeartHandshake size={17} /> {t("settings.crm.title")}
        </h2>
        <button className="btn btn-primary btn-sm" onClick={save} disabled={saving}>
          <Save size={15} /> {t("settings.crm.save")}
        </button>
      </div>
      <div className="card-pad stack gap-6">
        <p className="text-muted" style={{ margin: 0, fontSize: "var(--font-size-sm)" }}>
          {t("settings.crm.intro")}
        </p>

        {/* 1. Rules */}
        <section className="stack gap-3">
          <h3 className="crm-set-title">{t("settings.crm.rules.title")}</h3>
          <div className="form-grid">
            {RULES.map(({ key, min, max }) => (
              <label key={key} className="field">
                <span className="field-label">{t(`settings.crm.rules.${key}`)}</span>
                <input
                  type="number"
                  className="input"
                  min={min}
                  max={max}
                  value={form[key]}
                  onChange={(e) => set({ [key]: e.target.value === "" ? ("" as unknown as number) : Number(e.target.value) } as Partial<CrmSettings>)}
                  onBlur={() => setForm((f) => (f ? clampRules(f) : f))}
                />
              </label>
            ))}
          </div>
        </section>

        {/* 2. WhatsApp templates */}
        <section className="stack gap-3">
          <h3 className="crm-set-title">{t("settings.crm.templates.title")}</h3>
          <div className="row gap-2" style={{ flexWrap: "wrap" }}>
            {TEMPLATE_KEYS.map((key) => (
              <button key={key} type="button" className={`crm-segment ${templateKey === key ? "active" : ""}`} onClick={() => setTemplateKey(key)}>
                {t(`settings.crm.templates.keys.${key}`)}
                {form.templates[key]?.trim() ? <b>✎</b> : null}
              </button>
            ))}
          </div>
          <textarea ref={textRef} className="input" rows={4} maxLength={1000} value={shownText} onChange={(e) => setTemplate(e.target.value)} />
          <div className="row gap-2" style={{ flexWrap: "wrap", alignItems: "center" }}>
            <span className="text-muted" style={{ fontSize: "var(--font-size-sm)" }}>
              {t("settings.crm.templates.insert")}
            </span>
            {PLACEHOLDERS.map((ph) => (
              <button key={ph} type="button" className="crm-tag" onClick={() => insertPlaceholder(ph)} title={t(`settings.crm.templates.ph.${ph.slice(1, -1)}`)}>
                {ph} <span>{t(`settings.crm.templates.ph.${ph.slice(1, -1)}`)}</span>
              </button>
            ))}
            {templateText && (
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setTemplate("")}>
                <RotateCcw size={14} /> {t("settings.crm.templates.reset")}
              </button>
            )}
          </div>
          <div className="crm-preview">
            <span className="text-muted">{t("settings.crm.templates.preview")}</span>
            <p>{fillTemplate(shownText, { name: t("settings.crm.templates.sampleName"), shop: session?.business.name ?? "", product: "iPhone 15", tag: "VIP" })}</p>
          </div>
        </section>

        {/* 3. Tags */}
        <section className="stack gap-3">
          <h3 className="crm-set-title">{t("settings.crm.tags.title")}</h3>
          {form.tags.map((tag, i) => (
            <div key={i} className="row gap-2" style={{ alignItems: "center", flexWrap: "wrap" }}>
              <input
                className="input"
                style={{ maxWidth: 220 }}
                maxLength={30}
                value={tag.name}
                placeholder={t("settings.crm.tags.name")}
                onChange={(e) => setTag(i, { name: e.target.value })}
              />
              <div className="crm-colors">
                {TAG_COLORS.map((color) => (
                  <button
                    key={color}
                    type="button"
                    className={`crm-color tag-${color} ${tag.color === color ? "active" : ""}`}
                    aria-label={t(`settings.crm.tags.colors.${color}`)}
                    title={t(`settings.crm.tags.colors.${color}`)}
                    onClick={() => setTag(i, { color })}
                  />
                ))}
              </div>
              {tag.name.trim() && <span className={`crm-tag crm-tag-static tag-${tag.color}`}>{tag.name}</span>}
              <button type="button" className="btn btn-ghost btn-icon btn-sm" onClick={() => set({ tags: form.tags.filter((_, j) => j !== i) })} aria-label={t("crm.card.delete")}>
                <Trash2 size={14} />
              </button>
            </div>
          ))}
          <div className="row gap-3" style={{ flexWrap: "wrap", alignItems: "center" }}>
            <button type="button" className="btn btn-secondary btn-sm" disabled={form.tags.length >= 30} onClick={() => set({ tags: [...form.tags, { name: "", color: "blue" }] })}>
              <Plus size={15} /> {t("settings.crm.tags.add")}
            </button>
            <label className="row gap-2" style={{ cursor: "pointer", fontSize: "var(--font-size-sm)" }}>
              <input type="checkbox" checked={form.onlyPresetTags} onChange={(e) => set({ onlyPresetTags: e.target.checked })} />
              {t("settings.crm.tags.onlyPreset")}
            </label>
          </div>
        </section>

        {/* 4. Custom fields */}
        <section className="stack gap-3">
          <h3 className="crm-set-title">{t("settings.crm.fields.title")}</h3>
          <p className="field-hint" style={{ margin: 0 }}>
            {t("settings.crm.fields.hint")}
          </p>
          {form.fields.map((field, i) => (
            <div key={field.key} className="crm-field-row">
              <input className="input" maxLength={40} value={field.label} placeholder={t("settings.crm.fields.label")} onChange={(e) => setField(i, { label: e.target.value })} />
              <select className="select" value={field.type} onChange={(e) => setField(i, { type: e.target.value as FieldType })}>
                {FIELD_TYPES.map((type) => (
                  <option key={type} value={type}>
                    {t(`settings.crm.fields.types.${type}`)}
                  </option>
                ))}
              </select>
              {field.type === "select" ? (
                <input
                  className="input"
                  value={field.options.join(", ")}
                  placeholder={t("settings.crm.fields.options")}
                  onChange={(e) =>
                    setField(i, {
                      options: e.target.value
                        .split(",")
                        .map((o) => o.trimStart())
                        .slice(0, 20),
                    })
                  }
                  onBlur={() => setField(i, { options: field.options.map((o) => o.trim()).filter(Boolean) })}
                />
              ) : (
                <span />
              )}
              <button type="button" className="btn btn-ghost btn-icon btn-sm" onClick={() => set({ fields: form.fields.filter((_, j) => j !== i) })} aria-label={t("crm.card.delete")}>
                <Trash2 size={14} />
              </button>
            </div>
          ))}
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            style={{ alignSelf: "flex-start" }}
            disabled={form.fields.length >= 15}
            onClick={() => set({ fields: [...form.fields, { key: `f${Date.now().toString(36)}`, label: "", type: "text", options: [] }] })}
          >
            <Plus size={15} /> {t("settings.crm.fields.add")}
          </button>
        </section>

        {/* 5. What sellers may do */}
        <section className="stack gap-3">
          <h3 className="crm-set-title">{t("settings.crm.sellers.title")}</h3>
          <p className="field-hint" style={{ margin: 0 }}>
            {t("settings.crm.sellers.hint")}
          </p>
          <div className="crm-checks">
            {(["message", "notes", "tags", "leads"] as const).map((key) => (
              <label key={key} className="row gap-2">
                <input type="checkbox" checked={form.sellers[key]} onChange={(e) => set({ sellers: { ...form.sellers, [key]: e.target.checked } })} />
                {t(`settings.crm.sellers.${key}`)}
              </label>
            ))}
          </div>
        </section>

        {/* 6. Reminders */}
        <section className="stack gap-3">
          <h3 className="crm-set-title">{t("settings.crm.alerts.title")}</h3>
          <div className="crm-checks">
            {(["followUps", "birthdays", "leads"] as const).map((key) => (
              <label key={key} className="row gap-2">
                <input type="checkbox" checked={form.alerts[key]} onChange={(e) => set({ alerts: { ...form.alerts, [key]: e.target.checked } })} />
                {t(`settings.crm.alerts.${key}`)}
              </label>
            ))}
          </div>
        </section>

        <button className="btn btn-primary" style={{ alignSelf: "flex-start" }} onClick={save} disabled={saving}>
          <Save size={16} /> {t("settings.crm.save")}
        </button>
      </div>
    </div>
  );
}

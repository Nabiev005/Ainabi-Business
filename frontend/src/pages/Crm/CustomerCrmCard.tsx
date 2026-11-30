import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { BellRing, CheckCircle2, HeartHandshake, MessageCircle, PackageSearch, Phone, Plus, StickyNote, Trash2, X } from "lucide-react";
import { useCrmSettings } from "../../hooks/useCrmSettings";
import { useToast } from "../../hooks/useToast";
import * as crmService from "../../services/crm.service";
import type { ActivityKind, CrmActivity, CrmField } from "../../services/crm.service";
import { extractErrorMessage } from "../../services/api";
import { formatDate, formatDateTime } from "../../utils/format";
import { AddLeadModal } from "./Leads";
import "./Crm.css";

const KINDS: { kind: ActivityKind; icon: typeof StickyNote }[] = [
  { kind: "NOTE", icon: StickyNote },
  { kind: "CALL", icon: Phone },
  { kind: "FOLLOW_UP", icon: BellRing },
];
const KIND_ICON: Record<ActivityKind, typeof StickyNote> = { NOTE: StickyNote, CALL: Phone, MESSAGE: MessageCircle, FOLLOW_UP: BellRing };

/** "YYYY-MM-DD" for a date input, N days from today. */
const inDays = (n: number) => {
  const d = new Date();
  d.setDate(d.getDate() + n);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

/** On the customer's page (Max): tags, birthday and the timeline of notes, calls, messages and follow-ups. */
export function CustomerCrmCard({ customerId }: { customerId: string }) {
  const { t } = useTranslation();
  const { settings, may, tagColor } = useCrmSettings();
  const { showToast } = useToast();
  // What this person may change is set by the owner in Settings → CRM.
  const canEdit = may("tags");
  const canNotes = may("notes");
  const canLead = may("leads");
  const [tags, setTags] = useState<string[]>([]);
  const [birthday, setBirthday] = useState("");
  const [fields, setFields] = useState<Record<string, string | number>>({});
  const [tagInput, setTagInput] = useState("");
  const [items, setItems] = useState<CrmActivity[] | null>(null);
  const [kind, setKind] = useState<ActivityKind>("NOTE");
  const [text, setText] = useState("");
  const [dueAt, setDueAt] = useState(inDays(3));
  const [saving, setSaving] = useState(false);
  const [leadOpen, setLeadOpen] = useState(false);

  const fail = useCallback(
    (error: unknown) => showToast({ variant: "error", title: t("common.saveFailed"), message: extractErrorMessage(error) }),
    [showToast, t],
  );

  const load = useCallback(() => {
    crmService
      .getTimeline(customerId)
      .then((data) => {
        setTags(data.tags);
        setBirthday(data.birthday ?? "");
        setFields(data.customFields ?? {});
        setItems(data.items);
      })
      .catch(fail);
  }, [customerId, fail]);

  useEffect(() => {
    load();
  }, [load]);

  async function saveProfile(nextTags: string[], nextBirthday: string, nextFields: Record<string, string | number | null> = fields) {
    try {
      const saved = await crmService.saveProfile(customerId, { tags: nextTags, birthday: nextBirthday || null, customFields: nextFields });
      setTags(saved.tags);
      setBirthday(saved.birthday ?? "");
      setFields(saved.customFields ?? {});
    } catch (error) {
      fail(error);
      load();
    }
  }

  function saveField(field: CrmField, value: string) {
    const next = { ...fields, [field.key]: value };
    if (value === "") delete next[field.key];
    void saveProfile(tags, birthday, next);
  }

  // Preset tags not on the customer yet (Settings → CRM).
  const presetLeft = (settings?.tags ?? []).filter((p) => !tags.some((x) => x.toLowerCase() === p.name.toLowerCase()));
  const onlyPreset = !!settings?.onlyPresetTags && (settings?.tags.length ?? 0) > 0;

  function addTag() {
    const tag = tagInput.trim();
    if (!tag) return;
    setTagInput("");
    void saveProfile([...tags, tag], birthday);
  }

  async function addActivity() {
    if (!text.trim()) return;
    setSaving(true);
    try {
      await crmService.addActivity(customerId, {
        kind,
        text: text.trim(),
        dueAt: kind === "FOLLOW_UP" ? new Date(`${dueAt}T10:00:00`).toISOString() : null,
      });
      setText("");
      showToast({ variant: "success", title: t(kind === "FOLLOW_UP" ? "crm.card.followUpSaved" : "crm.card.saved") });
      load();
    } catch (error) {
      fail(error);
    } finally {
      setSaving(false);
    }
  }

  async function toggleDone(a: CrmActivity) {
    try {
      await crmService.setDone(a.id, !a.doneAt);
      load();
    } catch (error) {
      fail(error);
    }
  }

  async function remove(a: CrmActivity) {
    try {
      await crmService.deleteActivity(a.id);
      load();
    } catch (error) {
      fail(error);
    }
  }

  return (
    <div className="card">
      <div className="card-header">
        <h2 className="card-title row gap-2">
          <HeartHandshake size={17} /> {t("crm.card.title")}
        </h2>
        {canLead && (
          <button className="btn btn-secondary btn-sm" onClick={() => setLeadOpen(true)}>
            <PackageSearch size={15} /> {t("crm.leads.add")}
          </button>
        )}
      </div>
      <AddLeadModal
        open={leadOpen}
        customerId={customerId}
        onClose={() => setLeadOpen(false)}
        onCreated={() => {
          setLeadOpen(false);
          showToast({ variant: "info", title: t("crm.leads.seeInCrm") });
        }}
      />
      <div className="card-pad crm-card-grid">
        <div className="stack gap-4">
          <div className="field">
            <label className="field-label">{t("crm.card.tags")}</label>
            <div className="crm-tag-editor">
              {tags.map((tag) => (
                <span key={tag} className={`crm-tag crm-tag-static tag-${tagColor(tag)}`}>
                  {tag}
                  {canEdit && (
                    <button type="button" onClick={() => saveProfile(tags.filter((x) => x !== tag), birthday)} aria-label={t("crm.card.removeTag", { tag })}>
                      <X size={12} />
                    </button>
                  )}
                </span>
              ))}
              {tags.length === 0 && <span className="text-muted" style={{ fontSize: "var(--font-size-sm)" }}>{t("crm.card.noTags")}</span>}
            </div>
            {canEdit && tags.length < 10 && onlyPreset && presetLeft.length > 0 && (
              <div className="crm-tag-editor" style={{ marginTop: 8 }}>
                {presetLeft.map((p) => (
                  <button key={p.name} type="button" className={`crm-tag crm-tag-static tag-${p.color}`} style={{ cursor: "pointer", opacity: 0.75 }} onClick={() => saveProfile([...tags, p.name], birthday)}>
                    + {p.name}
                  </button>
                ))}
              </div>
            )}
            {canEdit && tags.length < 10 && !onlyPreset && (
              <div className="row gap-2" style={{ marginTop: 8 }}>
                <input
                  className="input"
                  list={`crm-tags-${customerId}`}
                  value={tagInput}
                  maxLength={30}
                  placeholder={t("crm.card.tagPlaceholder")}
                  onChange={(e) => setTagInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      addTag();
                    }
                  }}
                />
                <button className="btn btn-secondary" onClick={addTag} disabled={!tagInput.trim()}>
                  <Plus size={16} />
                </button>
                <datalist id={`crm-tags-${customerId}`}>
                  {presetLeft.map((p) => (
                    <option key={p.name} value={p.name} />
                  ))}
                </datalist>
              </div>
            )}
          </div>
          <div className="field">
            <label className="field-label">{t("crm.card.birthday")}</label>
            <input
              type="date"
              className="input"
              value={birthday}
              max={inDays(0)}
              disabled={!canEdit}
              onChange={(e) => {
                setBirthday(e.target.value);
                void saveProfile(tags, e.target.value);
              }}
            />
            <span className="field-hint">{t("crm.card.birthdayHint")}</span>
          </div>
          {settings?.fields.map((field) => (
            <CustomFieldInput key={field.key} field={field} value={fields[field.key]} disabled={!canEdit} onSave={(v) => saveField(field, v)} />
          ))}
        </div>

        <div className="stack gap-4">
          {canNotes && (
            <div className="stack gap-3">
              <div className="crm-kind-tabs">
                {KINDS.map(({ kind: k, icon: Icon }) => (
                  <button key={k} className={`crm-segment ${kind === k ? "active" : ""}`} onClick={() => setKind(k)}>
                    <Icon size={15} /> {t(`crm.kinds.${k}`)}
                  </button>
                ))}
              </div>
              <textarea
                className="input"
                rows={2}
                maxLength={1000}
                value={text}
                placeholder={t(`crm.card.placeholder.${kind}`)}
                onChange={(e) => setText(e.target.value)}
              />
              <div className="row gap-3" style={{ flexWrap: "wrap" }}>
                {kind === "FOLLOW_UP" && (
                  <label className="row gap-2" style={{ fontSize: "var(--font-size-sm)" }}>
                    {t("crm.card.when")}
                    <input type="date" className="input" style={{ width: "auto" }} value={dueAt} min={inDays(0)} onChange={(e) => setDueAt(e.target.value)} />
                  </label>
                )}
                <button className="btn btn-primary" onClick={addActivity} disabled={saving || !text.trim() || (kind === "FOLLOW_UP" && !dueAt)}>
                  {t("crm.card.add")}
                </button>
              </div>
            </div>
          )}

          {items && items.length === 0 && <p className="text-muted" style={{ margin: 0 }}>{t("crm.card.empty")}</p>}
          {items && items.length > 0 && (
            <ul className="crm-timeline">
              {items.map((a) => {
                const Icon = a.kind === "FOLLOW_UP" && a.doneAt ? CheckCircle2 : KIND_ICON[a.kind];
                return (
                  <li key={a.id}>
                    <span className={`crm-timeline-icon ${a.kind === "FOLLOW_UP" ? (a.doneAt ? "done" : "follow") : ""}`}>
                      <Icon size={15} />
                    </span>
                    <div>
                      <p>{a.text}</p>
                      <small>
                        {t(`crm.kinds.${a.kind}`)}, {formatDateTime(a.createdAt)}
                        {a.employeeName ? `, ${a.employeeName}` : ""}
                        {a.kind === "FOLLOW_UP" && a.dueAt && !a.doneAt ? `. ${t("crm.card.due", { date: formatDate(a.dueAt) })}` : ""}
                      </small>
                    </div>
                    {canNotes && (
                      <div className="table-actions">
                        {a.kind === "FOLLOW_UP" && (
                          <button className="btn btn-ghost btn-sm" onClick={() => toggleDone(a)}>
                            {a.doneAt ? t("crm.card.reopen") : t("crm.followUps.done")}
                          </button>
                        )}
                        <button className="btn btn-ghost btn-icon btn-sm" onClick={() => remove(a)} title={t("crm.card.delete")}>
                          <Trash2 size={14} />
                        </button>
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}

/** One of the shop's own customer fields; saved when it changes (text / number on leaving the box). */
function CustomFieldInput({ field, value, disabled, onSave }: { field: CrmField; value: string | number | undefined; disabled: boolean; onSave: (v: string) => void }) {
  const { t } = useTranslation();
  const [draft, setDraft] = useState(value === undefined ? "" : String(value));
  useEffect(() => setDraft(value === undefined ? "" : String(value)), [value]);
  const commit = () => {
    if (draft.trim() !== (value === undefined ? "" : String(value))) onSave(draft.trim());
  };

  return (
    <label className="field">
      <span className="field-label">{field.label}</span>
      {field.type === "select" ? (
        <select className="select" value={draft} disabled={disabled} onChange={(e) => onSave(e.target.value)}>
          <option value="">{t("crm.card.notSet")}</option>
          {field.options.map((o) => (
            <option key={o} value={o}>
              {o}
            </option>
          ))}
        </select>
      ) : field.type === "date" ? (
        <input type="date" className="input" value={draft} disabled={disabled} onChange={(e) => onSave(e.target.value)} />
      ) : (
        <input
          type={field.type === "number" ? "number" : "text"}
          className="input"
          maxLength={200}
          value={draft}
          disabled={disabled}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => e.key === "Enter" && (e.currentTarget as HTMLInputElement).blur()}
        />
      )}
    </label>
  );
}

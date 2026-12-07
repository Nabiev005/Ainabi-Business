import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { ImagePlus, X } from "lucide-react";
import { resizeImageToDataUrl } from "../utils/image";
import { useToast } from "../hooks/useToast";
import type { SerialUnitDetails, UnitCondition } from "../types";
import "./SerialUnitFields.css";

export const UNIT_CONDITIONS: UnitCondition[] = ["NEW", "OPEN_BOX", "USED"];
const MAX_PHOTOS = 3;

/** What the form edits for one unit; numbers stay text while typing. */
export interface UnitDraft {
  serial: string;
  condition: UnitCondition | "";
  batteryHealth: string;
  ssdHealth: string;
  defects: string;
  photos: string[];
}

export const emptyUnit = (condition: UnitCondition | "" = ""): UnitDraft => ({
  serial: "",
  condition,
  batteryHealth: "",
  ssdHealth: "",
  defects: "",
  photos: [],
});

const percent = (v: string) => (v.trim() === "" ? null : Math.min(100, Math.max(0, Math.round(Number(v)))));

/** Draft → what the API takes. Battery/SSD only mean something for used goods. */
export function unitPayload(u: UnitDraft): SerialUnitDetails & { photos: string[] } {
  const used = u.condition === "USED";
  const detailed = used || u.condition === "OPEN_BOX";
  return {
    condition: u.condition || null,
    batteryHealth: used ? percent(u.batteryHealth) : null,
    ssdHealth: used ? percent(u.ssdHealth) : null,
    defects: detailed ? u.defects.trim() || null : null,
    photos: detailed ? u.photos : [],
  };
}

/** "Б/у · 🔋85% · SSD 92%" — one line for lists and the till. */
export function unitSummary(t: (key: string, o?: Record<string, unknown>) => string, u: SerialUnitDetails) {
  if (!u.condition) return "";
  const parts = [t(`products.unitState.condition.${u.condition}`)];
  if (u.batteryHealth !== null) parts.push(t("products.unitState.batteryShort", { value: u.batteryHealth }));
  if (u.ssdHealth !== null) parts.push(t("products.unitState.ssdShort", { value: u.ssdHealth }));
  return parts.join(" · ");
}

/**
 * Condition of one unit: new / open box / used. Used and open-box units
 * also get defects and up to 3 photos; used ones battery and SSD health.
 */
export function SerialUnitFields({ value, onChange }: { value: UnitDraft; onChange: (next: UnitDraft) => void }) {
  const { t } = useTranslation();
  const { showToast } = useToast();
  const fileRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const set = (patch: Partial<UnitDraft>) => onChange({ ...value, ...patch });
  const used = value.condition === "USED";
  const detailed = used || value.condition === "OPEN_BOX";

  async function addPhotos(files: FileList | null) {
    if (!files?.length) return;
    setBusy(true);
    try {
      const room = MAX_PHOTOS - value.photos.length;
      const picked = await Promise.all([...files].slice(0, room).map((f) => resizeImageToDataUrl(f, 720, 0.65)));
      set({ photos: [...value.photos, ...picked] });
      if (files.length > room) showToast({ variant: "error", title: t("products.unitState.maxPhotos", { count: MAX_PHOTOS }) });
    } catch {
      showToast({ variant: "error", title: t("products.drawer.imageProcessFailed") });
    } finally {
      setBusy(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  }

  return (
    <div className="unit-fields">
      <div className="unit-condition">
        {UNIT_CONDITIONS.map((c) => (
          <button
            key={c}
            type="button"
            className={value.condition === c ? "active" : ""}
            onClick={() => set({ condition: value.condition === c ? "" : c })}
          >
            {t(`products.unitState.condition.${c}`)}
          </button>
        ))}
      </div>
      {used && (
        <div className="form-grid">
          <label className="field">
            <span className="field-label">{t("products.unitState.battery")}</span>
            <input type="number" min={0} max={100} className="input" value={value.batteryHealth} onChange={(e) => set({ batteryHealth: e.target.value })} />
          </label>
          <label className="field">
            <span className="field-label">{t("products.unitState.ssd")}</span>
            <input type="number" min={0} max={100} className="input" value={value.ssdHealth} onChange={(e) => set({ ssdHealth: e.target.value })} />
          </label>
        </div>
      )}
      {detailed && (
        <>
          <label className="field">
            <span className="field-label">{t("products.unitState.defects")}</span>
            <textarea
              className="textarea"
              rows={2}
              maxLength={1000}
              placeholder={t("products.unitState.defectsPlaceholder")}
              value={value.defects}
              onChange={(e) => set({ defects: e.target.value })}
            />
          </label>
          <div className="unit-photos">
            {value.photos.map((src, i) => (
              <span key={i} className="unit-photo">
                <a href={src} target="_blank" rel="noreferrer">
                  <img src={src} alt={t("products.unitState.photoAlt", { n: i + 1 })} />
                </a>
                <button type="button" onClick={() => set({ photos: value.photos.filter((_, j) => j !== i) })} aria-label={t("common.delete")}>
                  <X size={12} />
                </button>
              </span>
            ))}
            {value.photos.length < MAX_PHOTOS && (
              <button type="button" className="unit-photo-add" disabled={busy} onClick={() => fileRef.current?.click()}>
                <ImagePlus size={16} />
                <span>{t("products.unitState.addPhoto")}</span>
              </button>
            )}
            <input ref={fileRef} type="file" accept="image/*" multiple hidden onChange={(e) => addPhotos(e.target.files)} />
          </div>
        </>
      )}
    </div>
  );
}

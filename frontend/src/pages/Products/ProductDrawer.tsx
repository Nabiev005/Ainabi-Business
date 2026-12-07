import { useEffect, useMemo, useRef, useState } from "react";
import * as currencyService from "../../services/currency.service";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { useTranslation } from "react-i18next";
import { Image as ImageIcon, Link2, Loader2, Plus, Trash2, Upload, X } from "lucide-react";
import { Drawer } from "../../components/ui/Drawer";
import type { AttributeValue, Category, Product, ProductFieldDef, ProductPackage, ProductUnit } from "../../types";
import { useAuth } from "../../hooks/useAuth";
import { formatMoney } from "../../utils/format";
import { generateBarcodeFromSku } from "../../utils/barcode";
import { resizeImageToDataUrl } from "../../utils/image";
import { findDuplicateSerial } from "../../utils/serials";
import { clearDraft, loadDraft, saveDraft } from "../../utils/formDraft";
import { emptyUnit, SerialUnitFields, UNIT_CONDITIONS, unitPayload, type UnitDraft } from "../../components/SerialUnitFields";
import { CameraButton, CameraScanner } from "../../components/CameraScanner";
import { useToast } from "../../hooks/useToast";
import { AnalogsSection, BatchesSection, PackagesEditor, SerialsSection } from "./ProductExtras";
import "./Products.css";

// A generous cap on the *original* file — it gets resized/compressed well
// below this before ever touching the imageUrl field or the network.
const MAX_IMAGE_FILE_BYTES = 12 * 1024 * 1024;
/** Cards for serials are drawn per unit; past this, add them on the product later. */
const MAX_UNIT_ROWS = 100;

interface ProductDrawerProps {
  open: boolean;
  onClose: () => void;
  onSubmit: (values: ProductFormValues) => Promise<void>;
  categories: Category[];
  product?: Product | null;
  submitting: boolean;
  /** Pre-fills the barcode (a code scanned at receiving that wasn't found). */
  initialBarcode?: string;
  /** Stock is added by the document that opened the drawer (receiving). */
  hideInitialStock?: boolean;
}

export interface ProductFormValues {
  name: string;
  categoryId?: string;
  sku?: string;
  barcode?: string;
  purchasePrice: number;
  salePrice: number;
  wholesalePrice?: number | null;
  usdPurchasePrice?: number | null;
  usdSalePrice?: number | null;
  quantity: number;
  minQuantity: number;
  unit: ProductUnit;
  imageUrl?: string;
  description?: string;
  attributes?: Record<string, AttributeValue | null>;
  requiresSerial?: boolean;
  serialNumbers?: string[];
  /** Units with their own condition (new / open box / used + details). */
  serialUnits?: ({ serial: string } & ReturnType<typeof unitPayload>)[];
  warrantyMonths?: number | null;
  prescriptionRequired?: boolean;
  scaleCode?: string | null;
  packages?: ProductPackage[];
  initialExpiryDate?: string | null;
  initialBatchNumber?: string | null;
}

/** Form inputs hand back strings — turn them into the typed values the
 * API expects (numbers for number fields, null for anything left blank). */
function normalizeAttributes(fields: ProductFieldDef[], raw: Record<string, unknown> | undefined) {
  const result: Record<string, AttributeValue | null> = {};
  for (const field of fields) {
    const value = raw?.[field.key];
    if (field.type === "boolean") {
      result[field.key] = value === true;
    } else if (value === undefined || value === null || String(value).trim() === "") {
      result[field.key] = null;
    } else {
      result[field.key] = field.type === "number" ? Number(value) : String(value).trim();
    }
  }
  return result;
}

function AttributeInput({ field, register }: { field: ProductFieldDef; register: ReturnType<typeof useForm<ProductFormValues>>["register"] }) {
  const { t } = useTranslation();
  const name = `attributes.${field.key}` as const;
  switch (field.type) {
    case "select":
      return (
        <select className="select" {...register(name)}>
          <option value="">{t("products.drawer.attributeSelect")}</option>
          {(field.options ?? []).map((option) => (
            <option key={option} value={option}>
              {option}
            </option>
          ))}
        </select>
      );
    case "boolean":
      return (
        <label className="product-attr-check">
          <input type="checkbox" {...register(name)} />
          {t("common.yes")}
        </label>
      );
    case "number":
      return <input type="number" step="any" className="input" {...register(name)} />;
    case "date":
      return <input type="date" className="input" {...register(name)} />;
    default:
      return <input className="input" {...register(name)} />;
  }
}

/** Where a half-filled new product is kept (one per business on this device). */
export const productDraftKey = (businessId: string) => `ainabi_product_draft:${businessId}`;

interface ProductDraft {
  values: ProductFormValues;
  units: UnitDraft[];
  packages: ProductPackage[];
  inUsd: boolean;
}

const emptyToNull = (v: unknown) => (v === "" || v === undefined || v === null || Number.isNaN(v) ? null : v);

export function ProductDrawer({ open, onClose, onSubmit, categories, product, submitting, initialBarcode, hideInitialStock }: ProductDrawerProps) {
  const { t } = useTranslation();
  const { showToast } = useToast();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [showUrlInput, setShowUrlInput] = useState(false);
  const [imageProcessing, setImageProcessing] = useState(false);
  const [inUsd, setInUsd] = useState(false);
  const [usdRate, setUsdRate] = useState<{ rate: number; step: number } | null>(null);
  const [packages, setPackages] = useState<ProductPackage[]>([]);
  /** One card per unit: its serial / IMEI and condition. */
  const [units, setUnits] = useState<UnitDraft[]>([]);
  /** A half-filled new product came back after the page was reloaded. */
  const [restored, setRestored] = useState(false);
  /** Which field the camera fills. */
  const [camera, setCamera] = useState<"barcode" | "serials" | null>(null);
  const { session } = useAuth();
  const business = session?.business;
  const productFields = useMemo(() => business?.productFields ?? [], [business?.productFields]);
  const trackSerials = !!business?.trackSerials;
  // Only a new product from the products page keeps a draft.
  const draftKey = !product && !hideInitialStock && business ? productDraftKey(business.id) : null;
  const trackWarranty = !!business?.trackWarranty;
  const trackExpiry = !!business?.trackExpiry;
  const weightBarcodes = !!business?.weightBarcodes;
  const checkPrescription = !!business?.checkPrescription;

  const schema = useMemo(
    () =>
      z
        .object({
          name: z.string().min(1, t("products.drawer.nameRequired")),
          categoryId: z.string().optional(),
          sku: z.string().optional(),
          barcode: z.string().optional(),
          purchasePrice: z.coerce.number().nonnegative(t("products.drawer.purchasePriceRequired")),
          salePrice: z.coerce.number().nonnegative(t("products.drawer.salePriceRequired")),
          wholesalePrice: z.preprocess(emptyToNull, z.coerce.number().nonnegative().nullable()),
          usdPurchasePrice: z.preprocess(emptyToNull, z.coerce.number().nonnegative().nullable()),
          usdSalePrice: z.preprocess(emptyToNull, z.coerce.number().nonnegative().nullable()),
          quantity: z.coerce.number().nonnegative(),
          minQuantity: z.coerce.number().nonnegative(),
          unit: z.enum(["PIECE", "KG", "GRAM", "LITER", "METER", "PACK", "BOX"]),
          imageUrl: z.string().optional(),
          description: z.string().optional(),
          attributes: z.record(z.union([z.string(), z.number(), z.boolean(), z.null()])).optional(),
          requiresSerial: z.boolean().optional(),
          warrantyMonths: z.preprocess(emptyToNull, z.coerce.number().int().min(0).max(240).nullable()),
          prescriptionRequired: z.boolean().optional(),
          scaleCode: z.preprocess(emptyToNull, z.string().regex(/^\d{5}$/, t("products.drawer.scaleCodeInvalid")).nullable()),
          initialExpiryDate: z.string().optional().nullable(),
          initialBatchNumber: z.string().optional().nullable(),
        })
        .superRefine((values, ctx) => {
          for (const field of productFields) {
            if (!field.required || field.type === "boolean") continue;
            const value = values.attributes?.[field.key];
            if (value === undefined || value === null || String(value).trim() === "") {
              ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["attributes", field.key], message: t("products.drawer.attributeRequired") });
            }
          }
        }),
    [t, productFields],
  );

  const UNIT_OPTIONS: { value: ProductUnit; label: string }[] = [
    { value: "PIECE", label: t("products.units.PIECE") },
    { value: "KG", label: t("products.units.KG") },
    { value: "GRAM", label: t("products.units.GRAM") },
    { value: "LITER", label: t("products.units.LITER") },
    { value: "METER", label: t("products.units.METER") },
    { value: "PACK", label: t("products.units.PACK") },
    { value: "BOX", label: t("products.units.BOX") },
  ];

  const {
    register,
    handleSubmit,
    watch,
    reset,
    setValue,
    getValues,
    formState: { errors },
  } = useForm<ProductFormValues>({
    resolver: zodResolver(schema),
    defaultValues: { unit: "PIECE", quantity: 0, minQuantity: 0 },
  });

  // Tracks the last barcode *we* auto-filled, so we only keep overwriting it
  // while the user hasn't typed their own — never touches a barcode that
  // was already there (typed by hand, or loaded from an existing product).
  const lastAutoBarcode = useRef<string | undefined>(undefined);

  useEffect(() => {
    if (open) {
      lastAutoBarcode.current = undefined;
      setUnits([]);
      // A previously-uploaded image is stored as a data: URL, which isn't
      // something a person would want to see/edit as text — only reveal the
      // manual-URL field by default when the existing value is a real link.
      setShowUrlInput(!!product?.imageUrl && !product.imageUrl.startsWith("data:"));
      setPackages(product?.packages ?? []);
      setInUsd(product?.usdSalePrice != null);
      reset(
        product
          ? {
              name: product.name,
              categoryId: product.categoryId ?? undefined,
              sku: product.sku ?? undefined,
              barcode: product.barcode ?? undefined,
              purchasePrice: product.purchasePrice,
              salePrice: product.salePrice,
              wholesalePrice: product.wholesalePrice,
              usdPurchasePrice: product.usdPurchasePrice ?? null,
              usdSalePrice: product.usdSalePrice ?? null,
              quantity: product.quantity,
              minQuantity: product.minQuantity,
              unit: product.unit,
              imageUrl: product.imageUrl ?? undefined,
              description: product.description ?? undefined,
              // Everything but checkboxes goes through text inputs.
              attributes: Object.fromEntries(
                Object.entries(product.attributes ?? {}).map(([k, v]) => [k, typeof v === "boolean" ? v : String(v)]),
              ),
              requiresSerial: product.requiresSerial,
              warrantyMonths: product.warrantyMonths,
              prescriptionRequired: product.prescriptionRequired,
              scaleCode: product.scaleCode,
            }
          : {
              unit: "PIECE",
              quantity: 0,
              minQuantity: 0,
              attributes: {},
              requiresSerial: trackSerials,
              warrantyMonths: null,
              barcode: initialBarcode,
              prescriptionRequired: false,
            },
      );
      // A new product left half-filled (the phone reloaded the page while
      // the user was copying a serial in another app) comes back.
      const draft = draftKey && !initialBarcode ? loadDraft<ProductDraft>(draftKey) : null;
      setRestored(!!draft);
      if (draft) {
        reset(draft.values);
        setUnits(draft.units ?? []);
        setPackages(draft.packages ?? []);
        setInUsd(!!draft.inUsd);
      }
    }
  }, [open, product, reset, trackSerials, initialBarcode, draftKey]);

  // Keep the new product's draft while it's being filled in.
  const draftTimer = useRef<number>();
  useEffect(() => {
    if (!open || !draftKey) return;
    const save = () => {
      window.clearTimeout(draftTimer.current);
      draftTimer.current = window.setTimeout(() => {
        const values = getValues();
        if (!values.name?.trim() && !units.some((u) => u.serial.trim())) return;
        const draft: ProductDraft = { values, units, packages, inUsd };
        // Photos may not fit in storage: then keep everything but them.
        saveDraft(draftKey, draft, { ...draft, values: { ...values, imageUrl: undefined }, units: units.map((u) => ({ ...u, photos: [] })) });
      }, 400);
    };
    save();
    const sub = watch(save);
    return () => {
      sub.unsubscribe();
      window.clearTimeout(draftTimer.current);
    };
  }, [open, draftKey, units, packages, inUsd, watch, getValues]);

  // Closed on purpose (saved or cancelled): the draft has done its job.
  const wasOpen = useRef(open);
  useEffect(() => {
    if (wasOpen.current && !open && draftKey) clearDraft(draftKey);
    wasOpen.current = open;
  }, [open, draftKey]);

  function discardDraft() {
    if (draftKey) clearDraft(draftKey);
    setRestored(false);
    setUnits([]);
    setPackages([]);
    setInUsd(false);
    reset({ unit: "PIECE", quantity: 0, minQuantity: 0, attributes: {}, requiresSerial: trackSerials, warrantyMonths: null, prescriptionRequired: false });
  }

  useEffect(() => {
    if (!open || !inUsd || usdRate) return;
    currencyService
      .getCurrency()
      .then((c) => {
        const rate = c.usdRate ?? c.nbkrRate;
        if (rate) setUsdRate({ rate, step: c.priceRounding });
      })
      .catch(() => undefined);
  }, [open, inUsd, usdRate]);

  // Units received through a document get their serials in that document.
  const showSerials = trackSerials && !hideInitialStock;
  // Units are drawn only for goods that need a serial (not for bags, cables...).
  const serialOn = !!watch("requiresSerial");
  const filledUnits = showSerials && serialOn ? units.filter((u) => u.serial.trim()) : [];
  const serials = filledUnits.map((u) => u.serial.trim());
  const duplicateSerial = findDuplicateSerial(serials);

  // New product: one card per unit of the initial stock — 2 pieces, 2 serials.
  const stockTyped = watch("quantity");
  const unitCount = !product && showSerials && serialOn ? Math.min(MAX_UNIT_ROWS, Math.max(0, Math.floor(Number(stockTyped) || 0))) : null;
  useEffect(() => {
    if (unitCount === null) {
      if (!product) setUnits([]);
      return;
    }
    setUnits((prev) => {
      if (prev.length === unitCount) return prev;
      if (prev.length > unitCount) return prev.slice(0, unitCount);
      // New cards take the condition of the last one (a batch is usually alike).
      const condition = prev[prev.length - 1]?.condition ?? "";
      return [...prev, ...Array.from({ length: unitCount - prev.length }, () => emptyUnit(condition))];
    });
  }, [unitCount]);

  function setUnit(index: number, next: UnitDraft) {
    setUnits((prev) => prev.map((u, i) => (i === index ? next : u)));
  }

  /** A scanned / added unit: the first card without a serial, else a new card. */
  function addUnitSerial(serial: string) {
    const free = units.findIndex((u) => !u.serial.trim());
    if (free !== -1) {
      setUnit(free, { ...units[free], serial });
      return;
    }
    setUnits([...units, { ...emptyUnit(units[units.length - 1]?.condition ?? ""), serial }]);
    if (!product) setValue("quantity", units.length + 1, { shouldDirty: true });
  }

  const submit = handleSubmit((values) => {
    if (duplicateSerial) {
      showToast({ variant: "error", title: t("products.drawer.serials"), message: t("products.drawer.serialDuplicate", { serial: duplicateSerial }) });
      return;
    }
    if (!product && serials.length > values.quantity) {
      showToast({
        variant: "error",
        title: t("products.drawer.serials"),
        message: t("products.drawer.serialsTooMany", { total: serials.length, qty: values.quantity }),
      });
      return;
    }
    const cleanPackages = packages.filter((p) => p.name.trim() && p.factor > 0);
    return onSubmit({
      ...values,
      // The server derives the som prices from the dollar ones.
      usdPurchasePrice: inUsd ? (values.usdPurchasePrice ?? null) : null,
      usdSalePrice: inUsd ? (values.usdSalePrice ?? null) : null,
      quantity: hideInitialStock ? 0 : values.quantity,
      attributes: normalizeAttributes(productFields, values.attributes),
      requiresSerial: trackSerials ? !!values.requiresSerial || serials.length > 0 : false,
      serialUnits: filledUnits.length > 0 ? filledUnits.map((u) => ({ serial: u.serial.trim(), ...unitPayload(u) })) : undefined,
      warrantyMonths: trackWarranty ? (values.warrantyMonths ?? null) : null,
      prescriptionRequired: checkPrescription ? !!values.prescriptionRequired : false,
      scaleCode: weightBarcodes ? values.scaleCode || null : null,
      packages: cleanPackages.map((p) => ({ name: p.name.trim(), factor: p.factor, barcode: p.barcode || null, salePrice: p.salePrice ?? null })),
      initialExpiryDate: !product && trackExpiry ? values.initialExpiryDate || null : null,
      initialBatchNumber: !product && trackExpiry ? values.initialBatchNumber || null : null,
    });
  });

  const [usdPurchase, usdSale] = watch(["usdPurchasePrice", "usdSalePrice"]);
  // Preview of the som prices; the server recomputes them with the same rate and rounding.
  useEffect(() => {
    if (!inUsd || !usdRate) return;
    const sale = Number(usdSale);
    const purchase = Number(usdPurchase);
    if (sale > 0) setValue("salePrice", Math.ceil((sale * usdRate.rate) / usdRate.step - 1e-9) * usdRate.step);
    if (purchase > 0) setValue("purchasePrice", Math.round(purchase * usdRate.rate * 100) / 100);
  }, [inUsd, usdRate, usdSale, usdPurchase, setValue]);

  const [purchasePrice, salePrice, skuValue, barcodeValue, imageUrlValue, unitValue, quantityValue] = watch([
    "purchasePrice",
    "salePrice",
    "sku",
    "barcode",
    "imageUrl",
    "unit",
    "quantity",
  ]);

  async function handleImageFile(file: File | undefined) {
    if (!file) return;
    if (!file.type.startsWith("image/")) {
      showToast({ variant: "error", title: t("products.drawer.imageInvalidType") });
      return;
    }
    if (file.size > MAX_IMAGE_FILE_BYTES) {
      showToast({ variant: "error", title: t("products.drawer.imageTooLarge") });
      return;
    }
    setImageProcessing(true);
    try {
      const dataUrl = await resizeImageToDataUrl(file);
      setValue("imageUrl", dataUrl, { shouldDirty: true });
    } catch {
      showToast({ variant: "error", title: t("products.drawer.imageProcessFailed") });
    } finally {
      setImageProcessing(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  }
  const profit = (Number(salePrice) || 0) - (Number(purchasePrice) || 0);
  const margin = Number(purchasePrice) > 0 ? Math.round((profit / Number(purchasePrice)) * 1000) / 10 : 0;

  useEffect(() => {
    if (!open) return;
    if (!skuValue) return;
    if (barcodeValue && barcodeValue !== lastAutoBarcode.current) return; // user typed their own — don't touch it
    const generated = generateBarcodeFromSku(skuValue);
    lastAutoBarcode.current = generated;
    setValue("barcode", generated, { shouldValidate: false, shouldDirty: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [skuValue, open]);

  return (
    <Drawer
      open={open}
      onClose={onClose}
      title={product ? t("products.drawer.editTitle") : t("products.drawer.addTitle")}
      subtitle={product ? product.name : t("products.drawer.addSubtitle")}
      footer={
        <>
          <button className="btn btn-secondary" onClick={onClose} disabled={submitting}>
            {t("common.cancel")}
          </button>
          <button className="btn btn-primary" onClick={submit} disabled={submitting}>
            {submitting ? t("common.saving") : product ? t("common.save") : t("products.drawer.submitAdd")}
          </button>
        </>
      }
    >
      <CameraScanner
        open={camera !== null}
        continuous={camera === "serials"}
        onClose={() => setCamera(null)}
        onDetected={(code) => {
          if (camera === "barcode") setValue("barcode", code, { shouldDirty: true });
          else addUnitSerial(code);
        }}
      />
      <form className="stack gap-4" onSubmit={submit}>
        {restored && (
          <div className="row gap-2 product-draft-banner">
            <span className="spacer">{t("products.drawer.draftRestored")}</span>
            <button type="button" className="btn btn-ghost btn-sm" onClick={discardDraft}>
              {t("products.drawer.draftDiscard")}
            </button>
          </div>
        )}
        <div className="field">
          <label className="field-label">{t("products.drawer.name")}</label>
          <input className={`input ${errors.name ? "has-error" : ""}`} placeholder={t("products.drawer.namePlaceholder")} {...register("name")} />
          {errors.name && <span className="field-error">{errors.name.message}</span>}
        </div>

        <div className="form-grid">
          <div className="field">
            <label className="field-label">{t("products.drawer.category")}</label>
            <select className="select" {...register("categoryId")}>
              <option value="">{t("products.drawer.categoryPlaceholder")}</option>
              {categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label className="field-label">{t("products.drawer.unit")}</label>
            <select className="select" {...register("unit")}>
              {UNIT_OPTIONS.map((u) => (
                <option key={u.value} value={u.value}>
                  {u.label}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="form-grid">
          <div className="field">
            <label className="field-label">{t("products.drawer.sku")}</label>
            <input className="input" placeholder="SKU-0001" {...register("sku")} />
            {!skuValue && !product && <span className="field-hint">{t("products.drawer.skuAutoHint")}</span>}
          </div>
          <div className="field">
            <label className="field-label">{t("products.drawer.barcode")}</label>
            <div className="row gap-2">
              <input className="input" style={{ flex: 1 }} placeholder="4870001234561" {...register("barcode")} />
              <CameraButton onClick={() => setCamera("barcode")} />
            </div>
            {skuValue && barcodeValue === lastAutoBarcode.current && (
              <span className="field-hint">{t("products.drawer.barcodeAutoHint")}</span>
            )}
          </div>
        </div>

        {showSerials && serialOn && (
          <div className="field">
            <div className="row gap-2">
              <label className="field-label spacer" htmlFor="product-serials">
                {product ? t("products.drawer.serialsAdd") : t("products.drawer.serials")}
              </label>
              <CameraButton onClick={() => setCamera("serials")} />
            </div>
            {units.length > 1 && (
              <div className="row gap-2 unit-summary">
                <span>{t("products.unitState.applyAll")}</span>
                {UNIT_CONDITIONS.map((c) => (
                  <button key={c} type="button" className="btn btn-ghost btn-sm" onClick={() => setUnits((prev) => prev.map((u) => ({ ...u, condition: c })))}>
                    {t(`products.unitState.condition.${c}`)}
                  </button>
                ))}
              </div>
            )}
            <div className="unit-rows">
              {units.map((unit, index) => (
                <div key={index} className="unit-row">
                  <div className="unit-row-head">
                    <span className="unit-n">{index + 1}</span>
                    <input
                      id={index === 0 ? "product-serials" : undefined}
                      className={`input mono-num ${duplicateSerial && unit.serial.trim().toUpperCase() === duplicateSerial.toUpperCase() ? "has-error" : ""}`}
                      placeholder={t("products.unitState.serialPlaceholder", { n: index + 1 })}
                      value={unit.serial}
                      onChange={(e) => setUnit(index, { ...unit, serial: e.target.value })}
                      autoComplete="off"
                      spellCheck={false}
                      style={{ flex: 1 }}
                    />
                    {product && (
                      <button type="button" className="btn btn-ghost btn-icon btn-sm" onClick={() => setUnits(units.filter((_, i) => i !== index))} aria-label={t("common.delete")}>
                        <X size={14} />
                      </button>
                    )}
                  </div>
                  <SerialUnitFields value={unit} onChange={(next) => setUnit(index, next)} />
                </div>
              ))}
            </div>
            {product && (
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => setUnits([...units, emptyUnit(units[units.length - 1]?.condition ?? "")])}>
                <Plus size={14} /> {t("products.unitState.addUnit")}
              </button>
            )}
            {duplicateSerial ? (
              <span className="field-error">{t("products.drawer.serialDuplicate", { serial: duplicateSerial })}</span>
            ) : (
              <span className="field-hint">
                {serials.length > 0 && `${t("products.drawer.serialsTotal", { total: serials.length })} `}
                {product ? t("products.drawer.serialsHint") : t("products.unitState.rowsHint")}
              </span>
            )}
          </div>
        )}

        <label className="row gap-2" style={{ cursor: "pointer", fontSize: "var(--font-size-sm)" }}>
          <input type="checkbox" checked={inUsd} onChange={(e) => setInUsd(e.target.checked)} />
          <span>{t("products.drawer.priceInUsd")}</span>
          {inUsd && usdRate && <span className="text-muted">— 1 $ = {usdRate.rate} {t("products.drawer.som")}</span>}
        </label>

        {inUsd && (
          <div className="form-grid">
            <div className="field">
              <label className="field-label">{t("products.drawer.usdPurchasePrice")}</label>
              <input type="number" step="0.01" min={0} className="input" placeholder="$" {...register("usdPurchasePrice")} />
            </div>
            <div className="field">
              <label className="field-label">{t("products.drawer.usdSalePrice")}</label>
              <input type="number" step="0.01" min={0} className="input" placeholder="$" {...register("usdSalePrice")} required />
              <span className="field-hint">{t("products.drawer.usdHint")}</span>
            </div>
          </div>
        )}

        <div className="form-grid">
          <div className="field">
            <label className="field-label">{t("products.drawer.purchasePrice")}</label>
            <input type="number" step="0.01" readOnly={inUsd && Number(usdPurchase) > 0} className={`input ${errors.purchasePrice ? "has-error" : ""}`} {...register("purchasePrice")} />
            {errors.purchasePrice && <span className="field-error">{errors.purchasePrice.message}</span>}
          </div>
          <div className="field">
            <label className="field-label">{t("products.drawer.salePrice")}</label>
            <input type="number" step="0.01" readOnly={inUsd} className={`input ${errors.salePrice ? "has-error" : ""}`} {...register("salePrice")} />
            {errors.salePrice && <span className="field-error">{errors.salePrice.message}</span>}
          </div>
        </div>

        <div className="form-grid">
          <div className="field">
            <label className="field-label">{t("products.drawer.wholesalePrice")}</label>
            <input type="number" step="0.01" min={0} className="input" placeholder={t("products.drawer.optional")} {...register("wholesalePrice")} />
          </div>
          <div className="margin-preview" style={{ alignSelf: "end" }}>
            <div className="margin-preview-item">
              <div className="margin-preview-value">{formatMoney(profit)}</div>
              <div className="margin-preview-label">{t("products.drawer.profit")}</div>
            </div>
            <div className="margin-preview-item">
              <div className="margin-preview-value">{margin}%</div>
              <div className="margin-preview-label">{t("products.drawer.margin")}</div>
            </div>
          </div>
        </div>

        <div className="form-grid">
          {!hideInitialStock && (
            <div className="field">
              <label className="field-label">{product ? t("products.drawer.currentStock") : t("products.drawer.initialStock")}</label>
              <input type="number" step="0.01" className="input" disabled={!!product} {...register("quantity")} />
              {product && <span className="field-hint">{t("products.drawer.stockHint")}</span>}
            </div>
          )}
          <div className="field">
            <label className="field-label">{t("products.drawer.minStock")}</label>
            <input type="number" step="0.01" className="input" {...register("minQuantity")} />
          </div>
        </div>

        {!product && !hideInitialStock && trackExpiry && Number(quantityValue) > 0 && (
          <div className="form-grid">
            <div className="field">
              <label className="field-label">{t("products.drawer.initialExpiry")}</label>
              <input type="date" className="input" {...register("initialExpiryDate")} />
            </div>
            <div className="field">
              <label className="field-label">{t("products.drawer.initialBatch")}</label>
              <input className="input" {...register("initialBatchNumber")} />
            </div>
          </div>
        )}

        {productFields.length > 0 && (
          <div className="product-attr-section">
            <div className="product-attr-title">{t("products.drawer.attributesTitle")}</div>
            <div className="form-grid">
              {productFields.map((field) => (
                <div className="field" key={field.key}>
                  <label className="field-label">
                    {field.label}
                    {field.required && field.type !== "boolean" && <span style={{ color: "var(--color-danger-text)" }}> *</span>}
                  </label>
                  <AttributeInput field={field} register={register} />
                  {errors.attributes?.[field.key] && <span className="field-error">{t("products.drawer.attributeRequired")}</span>}
                </div>
              ))}
            </div>
          </div>
        )}

        {(trackSerials || trackWarranty || checkPrescription || weightBarcodes) && (
          <div className="form-grid">
            {trackSerials && (
              <div className="field">
                <label className="product-attr-check" style={{ marginTop: 22 }}>
                  <input type="checkbox" {...register("requiresSerial")} />
                  {t("products.drawer.requiresSerial")}
                </label>
                <span className="field-hint">{t("products.drawer.requiresSerialHint")}</span>
              </div>
            )}
            {trackWarranty && (
              <div className="field">
                <label className="field-label">{t("products.drawer.warrantyMonths")}</label>
                <input type="number" min={0} max={240} step={1} className="input" placeholder="12" {...register("warrantyMonths")} />
                {errors.warrantyMonths && <span className="field-error">{t("products.drawer.warrantyInvalid")}</span>}
              </div>
            )}
            {checkPrescription && (
              <div className="field">
                <label className="product-attr-check" style={{ marginTop: 22 }}>
                  <input type="checkbox" {...register("prescriptionRequired")} />
                  {t("products.drawer.prescriptionRequired")}
                </label>
                <span className="field-hint">{t("products.drawer.prescriptionHint")}</span>
              </div>
            )}
            {weightBarcodes && (
              <div className="field">
                <label className="field-label">{t("products.drawer.scaleCode")}</label>
                <input className={`input ${errors.scaleCode ? "has-error" : ""}`} maxLength={5} placeholder="00123" {...register("scaleCode")} />
                {errors.scaleCode ? (
                  <span className="field-error">{errors.scaleCode.message}</span>
                ) : (
                  <span className="field-hint">{t("products.drawer.scaleCodeHint")}</span>
                )}
              </div>
            )}
          </div>
        )}

        <PackagesEditor packages={packages} onChange={setPackages} unit={unitValue ?? "PIECE"} salePrice={Number(salePrice) || 0} />

        {product && <AnalogsSection product={product} />}
        {product && trackExpiry && <BatchesSection productId={product.id} unit={product.unit} />}
        {product && trackSerials && <SerialsSection productId={product.id} />}

        <div className="field">
          <label className="field-label">{t("products.drawer.image")}</label>
          <div className="product-image-field">
            <div className="product-image-preview">
              {imageProcessing ? (
                <Loader2 size={22} className="spin" />
              ) : imageUrlValue ? (
                <img src={imageUrlValue} alt="" />
              ) : (
                <ImageIcon size={22} />
              )}
            </div>
            <div className="product-image-actions">
              <input
                ref={fileInputRef}
                type="file"
                accept="image/*"
                style={{ display: "none" }}
                onChange={(e) => handleImageFile(e.target.files?.[0])}
              />
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => fileInputRef.current?.click()} disabled={imageProcessing}>
                <Upload size={14} /> {t("products.drawer.imageUpload")}
              </button>
              <div className="row gap-3">
                {imageUrlValue && (
                  <button
                    type="button"
                    className="product-image-link-btn"
                    onClick={() => setValue("imageUrl", "", { shouldDirty: true })}
                  >
                    <Trash2 size={13} /> {t("products.drawer.imageRemove")}
                  </button>
                )}
                <button
                  type="button"
                  className="product-image-link-btn"
                  onClick={() => {
                    // A data: URL is a huge string — no point showing it in a
                    // text box, so opening the manual-link field starts fresh.
                    if (!showUrlInput && imageUrlValue?.startsWith("data:")) {
                      setValue("imageUrl", "", { shouldDirty: true });
                    }
                    setShowUrlInput((v) => !v);
                  }}
                >
                  <Link2 size={13} /> {t("products.drawer.imageUseUrl")}
                </button>
              </div>
            </div>
          </div>
          {showUrlInput && (
            <input className="input" style={{ marginTop: "var(--space-2)" }} placeholder="https://..." {...register("imageUrl")} />
          )}
        </div>

        <div className="field">
          <label className="field-label">{t("products.drawer.description")}</label>
          <textarea className="textarea" placeholder={t("products.drawer.descriptionPlaceholder")} {...register("description")} />
        </div>
      </form>
    </Drawer>
  );
}

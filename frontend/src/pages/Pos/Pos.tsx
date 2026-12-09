import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Link, useSearchParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import {
  AlertTriangle,
  Banknote,
  BookmarkCheck,
  CalendarClock,
  CheckCircle2,
  ChevronRight,
  CreditCard,
  Layers,
  MessageCircle,
  Minus,
  Package,
  Plus,
  Printer,
  QrCode,
  Repeat2,
  ScanBarcode,
  Search,
  ShoppingCart,
  Trash2,
  UserPlus,
  Wallet,
  X,
} from "lucide-react";
import { SkeletonRows } from "../../components/ui/Skeleton";
import { EmptyState } from "../../components/ui/EmptyState";
import { Modal } from "../../components/ui/Modal";
import { ConfirmDialog } from "../../components/ui/ConfirmDialog";
import { useAuth } from "../../hooks/useAuth";
import { useFeature } from "../../components/RequireFeature";
import { sessionCan } from "../../hooks/usePermissions";
import { useToast } from "../../hooks/useToast";
import { useLabels } from "../../hooks/useLabels";
import { useLocations } from "../../hooks/useLocations";
import { useDebouncedValue } from "../../hooks/useDebouncedValue";
import * as productService from "../../services/product.service";
import * as categoryService from "../../services/category.service";
import * as customerService from "../../services/customer.service";
import * as saleService from "../../services/sale.service";
import type { CreateSalePayload, SaleItemPayload } from "../../services/sale.service";
import { ProductSearchBox } from "../../components/ProductSearchBox";
import * as shiftService from "../../services/shift.service";
import * as reservationService from "../../services/reservation.service";
import type { Reservation } from "../../services/reservation.service";
import { receiptMessage, whatsappShareLink } from "../../utils/messages";
import { CameraButton, CameraScanner } from "../../components/CameraScanner";
import { extractErrorMessage } from "../../services/api";
import { formatMoney, formatNumber, unitLabel } from "../../utils/format";
import { buildPaymentQrText, generateQrDataUrl } from "../../utils/qr";
import { attributeChips } from "../../utils/attributes";
import { hasWarranty, printSaleReceipt, printWarrantyCard } from "../../utils/documents";
import type { Category, Customer, PaymentMethod, Product, ProductSerialUnit, SaleDetail } from "../../types";
import { unitSummary } from "../../components/SerialUnitFields";
import { CustomerBriefCard } from "./CustomerBriefCard";
import { TrustStrip } from "../../components/TrustStrip";
import { ReferrerPicker } from "../../components/ReferrerPicker";
import { TradeInModal, type TradeInDraft } from "./TradeInModal";
import {
  cacheCategories,
  cacheCustomers,
  cachedCatalog,
  cachedCategories,
  cachedCustomers,
  catalogAge,
  enqueueSale,
  findCachedByBarcode,
  isNetworkError,
  newClientRef,
  refreshCatalog,
  searchCatalog,
  takeFromCachedStock,
  useOnline,
} from "../../utils/offline";
import { InstallmentPanel, installmentMath, loadInstallmentDefaults, saveInstallmentDefaults, type InstallmentForm } from "./InstallmentPanel";
import "./Pos.css";

interface CartLine {
  /** productId, or productId:packageId when sold by package. */
  key: string;
  product: Product;
  packageId: string | null;
  quantity: number;
  /** IMEI / serial per unit — only used when product.requiresSerial. */
  serials: string[];
  /** Kit line ("Комплект"): key of the main line it goes free with. */
  kitOf: string | null;
}

type PriceLevel = "RETAIL" | "WHOLESALE";

const PAYMENT_ICONS: Record<PaymentMethod, typeof Banknote> = {
  CASH: Banknote,
  CARD: CreditCard,
  QR: QrCode,
  DEBT: Wallet,
};
const PAYMENT_ORDER: PaymentMethod[] = ["CASH", "CARD", "QR", "DEBT"];
const DECIMAL_UNITS = new Set(["KG", "LITER", "METER"]);

/** What's available to sell here: this branch's stock when known (minus what
 * is held for reservations), else the total. */
/** Drops kit lines whose main line is gone. Use as `lines.filter(keepKitWithMain)`. */
function keepKitWithMain(line: CartLine, _index: number, lines: CartLine[]) {
  return !line.kitOf || lines.some((l) => l.key === line.kitOf);
}

/** Request items: each main line followed by its kit lines, which point back by index. */
function saleItems(cart: CartLine[]): SaleItemPayload[] {
  const items: SaleItemPayload[] = [];
  for (const main of cart.filter((l) => !l.kitOf)) {
    const mainIndex = items.length;
    for (const line of [main, ...cart.filter((l) => l.kitOf === main.key)]) {
      items.push({
        productId: line.product.id,
        quantity: line.quantity,
        packageId: line.packageId,
        // Kit accessories go without serials (counted, not tracked unit by unit).
        ...(line.product.requiresSerial && !line.kitOf ? { serialNumbers: line.serials.slice(0, line.quantity).map((s) => s.trim()) } : {}),
        ...(line.kitOf ? { kitOf: mainIndex } : {}),
      });
    }
  }
  return items;
}

function available(product: Product) {
  return (product.locationQuantity ?? product.quantity) - (product.locationReserved ?? 0);
}

function packageOf(line: Pick<CartLine, "product" | "packageId">) {
  return line.packageId ? (line.product.packages.find((p) => p.id === line.packageId) ?? null) : null;
}

/** Base units a line takes out of stock. */
function baseQuantity(line: CartLine) {
  const pkg = packageOf(line);
  return pkg ? line.quantity * pkg.factor : line.quantity;
}

/** Price of one sold unit of the line (a package, or one base unit) — mirrors the server. */
function linePrice(line: Pick<CartLine, "product" | "packageId"> & { kitOf?: string | null }, level: PriceLevel) {
  if (line.kitOf) return 0;
  const { product } = line;
  const pkg = packageOf(line);
  const wholesale = level === "WHOLESALE" && product.wholesalePrice !== null;
  const unitPrice = wholesale ? product.wholesalePrice! : product.salePrice;
  if (!pkg) return unitPrice;
  if (!wholesale && pkg.salePrice !== null) return pkg.salePrice;
  return Math.round(unitPrice * pkg.factor * 100) / 100;
}

/** The number between −/+ in the cart. Keeps its own draft text so a
 * mid-edit empty field doesn't yank the line out from under the cashier;
 * the real quantity only commits on blur/Enter, clamped to what's in stock. */
function CartQtyInput({
  quantity,
  max,
  decimals,
  onCommit,
  onExceedsStock,
}: {
  quantity: number;
  max: number;
  decimals: boolean;
  onCommit: (qty: number) => void;
  onExceedsStock: (max: number) => void;
}) {
  const [text, setText] = useState(String(quantity));

  useEffect(() => {
    setText(String(quantity));
  }, [quantity]);

  function commit() {
    const raw = Number(text.replace(",", "."));
    const parsed = decimals ? Math.round(raw * 1000) / 1000 : Math.floor(raw);
    if (!text.trim() || Number.isNaN(parsed) || parsed <= 0) {
      setText(String(quantity));
      onCommit(0);
      return;
    }
    if (parsed > max) onExceedsStock(max);
    const clamped = Math.min(parsed, max);
    setText(String(clamped));
    if (clamped !== quantity) onCommit(clamped);
  }

  return (
    <input
      type="number"
      className="pos-qty-input"
      value={text}
      min={decimals ? 0.001 : 1}
      step={decimals ? "0.001" : "1"}
      max={max}
      onClick={(e) => e.stopPropagation()}
      onChange={(e) => setText(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === "Enter") (e.target as HTMLInputElement).blur();
      }}
    />
  );
}

/** Shown once "QR" is picked as the payment method — a QR code the customer
 * scans with their own banking app, encoding the shop's payment details and
 * the sale total (see utils/qr.ts for why this is read text, not an
 * automated-payment QR). Regenerates whenever the amount or details change. */
function QrPaymentPanel({ businessName, qrPaymentInfo, amount }: { businessName: string; qrPaymentInfo: string | null | undefined; amount: number }) {
  const { t } = useTranslation();
  const [qrImage, setQrImage] = useState<string | null>(null);

  useEffect(() => {
    if (!qrPaymentInfo) {
      setQrImage(null);
      return;
    }
    let cancelled = false;
    generateQrDataUrl(buildPaymentQrText(businessName, qrPaymentInfo, formatMoney(amount))).then((dataUrl) => {
      if (!cancelled) setQrImage(dataUrl);
    });
    return () => {
      cancelled = true;
    };
  }, [businessName, qrPaymentInfo, amount]);

  if (!qrPaymentInfo) {
    return (
      <div className="pos-qr-panel pos-qr-panel-empty">
        <QrCode size={20} />
        <span>{t("pos.summary.qrNotConfigured")}</span>
        <Link to="/settings" className="pos-qr-settings-link">
          {t("pos.summary.qrGoToSettings")}
        </Link>
      </div>
    );
  }

  return (
    <div className="pos-qr-panel">
      {qrImage ? <img src={qrImage} alt="QR" width={140} height={140} /> : <div className="pos-qr-placeholder" />}
      <span className="pos-qr-info">{qrPaymentInfo}</span>
      <span className="pos-qr-hint">{t("pos.summary.qrScanHint")}</span>
    </div>
  );
}

/** One IMEI box per unit; Enter jumps to the next box (handheld scanners
 * "type" the code and press Enter). In-stock serials are suggested. */
function SerialInputs({ line, units, onChange }: { line: CartLine; units: ProductSerialUnit[]; onChange: (index: number, value: string) => void }) {
  const { t } = useTranslation();
  const listId = `serials-${line.product.id}`;
  const suggestions = units.map((u) => u.serial);
  const unitOf = (serial: string | undefined) => (serial ? units.find((u) => u.serial === serial.trim().toUpperCase()) : undefined);
  return (
    <div className="pos-serials">
      {suggestions.length > 0 && (
        <datalist id={listId}>
          {suggestions.map((s) => (
            <option key={s} value={s} />
          ))}
        </datalist>
      )}
      {Array.from({ length: line.quantity }, (_, index) => {
        const unit = unitOf(line.serials[index]);
        return (
        <Fragment key={index}>
        <input
          className={`input pos-serial-input ${line.serials[index]?.trim() ? "" : "is-empty"}`}
          data-serial={`${line.key}-${index}`}
          list={suggestions.length > 0 ? listId : undefined}
          placeholder={t("pos.cart.serialPlaceholder", { n: index + 1 })}
          value={line.serials[index] ?? ""}
          onChange={(e) => onChange(index, e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== "Enter") return;
            e.preventDefault();
            document.querySelector<HTMLInputElement>(`[data-serial="${line.key}-${index + 1}"]`)?.focus();
          }}
        />
        {unit?.condition && (
          // What the buyer gets: condition, battery, SSD and defects of this very unit.
          <div className={`pos-unit-info ${unit.condition === "NEW" ? "is-new" : ""}`}>
            {unitSummary(t, unit)}
            {unit.defects ? ` · ${unit.defects}` : ""}
          </div>
        )}
        </Fragment>
        );
      })}
    </div>
  );
}

/** A catalog card: a single product, or a whole variant group (sizes/colours). */
type CatalogCard =
  | { kind: "product"; product: Product }
  | { kind: "group"; groupId: string; name: string; variants: Product[] };

export default function Pos() {
  const { t } = useTranslation();
  const { session } = useAuth();
  const hasLoyalty = useFeature("loyalty");
  const hasCrm = useFeature("crm");
  const { showToast } = useToast();
  const labels = useLabels();
  const business = session?.business;
  const { locations, current: myLocation, multiple } = useLocations();
  const canPickLocation = multiple && sessionCan(session, "stock.adjust");
  // Sellers are capped at the owner's discount limit; owner/manager aren't.
  const discountLimitPercent = sessionCan(session, "discounts.unlimited") ? null : (session?.business.maxDiscountPercent ?? 10);

  const [locationId, setLocationId] = useState("");
  const [products, setProducts] = useState<Product[] | null>(null);
  const [categories, setCategories] = useState<Category[]>([]);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [search, setSearch] = useState("");
  const debouncedSearch = useDebouncedValue(search, 250);
  const [barcode, setBarcode] = useState("");
  const [activeCategory, setActiveCategory] = useState<string>("");

  const [cart, setCart] = useState<CartLine[]>([]);
  const [discount, setDiscount] = useState(0);
  // Added on top: assembly, setup, a service (the opposite of a discount).
  const [surcharge, setSurcharge] = useState(0);
  const [surchargeNote, setSurchargeNote] = useState("");
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>("CASH");
  // Installment (рассрочка) is a DEBT sale with a monthly plan.
  const [installmentOn, setInstallmentOn] = useState(false);
  const [installment, setInstallment] = useState<InstallmentForm>(loadInstallmentDefaults);
  const [newCustomerOpen, setNewCustomerOpen] = useState(false);
  const [customerId, setCustomerId] = useState("");
  const [priceLevel, setPriceLevel] = useState<PriceLevel>("RETAIL");
  const [cashGiven, setCashGiven] = useState("");
  const [completing, setCompleting] = useState(false);
  const [bumpedKey, setBumpedKey] = useState<string | null>(null);
  /** In-stock units per serial-tracked product: datalist hints and each unit's condition. */
  const [serialSuggestions, setSerialSuggestions] = useState<Record<string, ProductSerialUnit[]>>({});

  const [variantGroup, setVariantGroup] = useState<{ name: string; variants: Product[] } | null>(null);
  const [analogsFor, setAnalogsFor] = useState<{ product: Product; analogs: Product[] } | null>(null);
  const [prescriptionAsk, setPrescriptionAsk] = useState(false);
  const [lastSale, setLastSale] = useState<SaleDetail | null>(null);
  /** The customer's old device as part payment, and whether its form is open. */
  const [tradeIn, setTradeIn] = useState<TradeInDraft | null>(null);
  const [tradeInOpen, setTradeInOpen] = useState(false);
  /** Key of the cart line whose kit ("Комплект") picker is open. */
  const [kitFor, setKitFor] = useState<string | null>(null);
  const [shiftOpen, setShiftOpen] = useState<boolean | null>(null);
  const [bonusUse, setBonusUse] = useState(0);
  const [cameraOpen, setCameraOpen] = useState(false);

  // Selling a reservation (/pos?reservation=…): what it holds here counts as available.
  const [searchParams, setSearchParams] = useSearchParams();
  const [reservation, setReservation] = useState<Reservation | null>(null);
  const keepCartOnBranchChange = useRef(false);
  const allowance = useMemo(() => {
    const map = new Map<string, number>();
    if (reservation && reservation.locationId === locationId) for (const i of reservation.items) map.set(i.productId, i.quantity);
    return map;
  }, [reservation, locationId]);
  const avail = useCallback((p: Product) => available(p) + (allowance.get(p.id) ?? 0), [allowance]);

  useEffect(() => {
    if (!locationId && myLocation) setLocationId(myLocation.id);
  }, [myLocation, locationId]);

  const online = useOnline();
  const businessId = business?.id;
  // Offline: the till works from the catalog kept on this device.
  const fromCache = useCallback(() => {
    if (!businessId || !locationId) return;
    setProducts(searchCatalog(cachedCatalog(businessId, locationId), debouncedSearch, activeCategory));
  }, [businessId, locationId, debouncedSearch, activeCategory]);

  const loadProducts = useCallback(() => {
    if (!locationId) return;
    if (!navigator.onLine) {
      fromCache();
      return;
    }
    productService
      .listProducts({ search: debouncedSearch || undefined, categoryId: activeCategory || undefined, status: "ACTIVE", pageSize: 200, locationId })
      .then((res) => setProducts(res.items))
      .catch((error) => {
        if (isNetworkError(error)) fromCache();
        else showToast({ variant: "error", title: t("pos.loadFailed"), message: extractErrorMessage(error) });
      });
  }, [debouncedSearch, activeCategory, locationId, showToast, t, fromCache]);

  useEffect(() => {
    loadProducts();
  }, [loadProducts, online]);

  // Keep the offline catalog fresh while online (every 10 minutes at most).
  useEffect(() => {
    if (!online || !businessId || !locationId || catalogAge(businessId, locationId) < 10 * 60_000) return;
    refreshCatalog(businessId, locationId).catch(() => undefined);
  }, [online, businessId, locationId]);

  useEffect(() => {
    if (!businessId) return;
    categoryService
      .listCategories()
      .then((list) => {
        setCategories(list);
        cacheCategories(businessId, list);
      })
      .catch(() => setCategories(cachedCategories<Category>(businessId)));
    customerService
      .listCustomers()
      .then((list) => {
        setCustomers(list);
        cacheCustomers(businessId, list);
      })
      .catch(() => setCustomers(cachedCustomers(businessId)));
  }, [businessId]);

  useEffect(() => {
    if (!business?.requireShift) {
      setShiftOpen(true);
      return;
    }
    shiftService
      .getCurrentShift()
      .then((s) => setShiftOpen(!!s))
      .catch(() => setShiftOpen(false));
  }, [business?.requireShift]);

  // Changing branch empties the cart — its stock numbers belong to the old one.
  useEffect(() => {
    if (keepCartOnBranchChange.current) {
      keepCartOnBranchChange.current = false;
      return;
    }
    setCart([]);
  }, [locationId]);

  const reservationParam = searchParams.get("reservation");
  useEffect(() => {
    if (!reservationParam) return;
    let cancelled = false;
    reservationService
      .getReservation(reservationParam)
      .then(async (r) => {
        if (r.status !== "ACTIVE") {
          showToast({ variant: "error", title: t("reservations.notActive") });
          return;
        }
        const products = await Promise.all(r.items.map((i) => productService.getProduct(i.productId, r.locationId)));
        if (cancelled) return;
        if (r.locationId !== locationId) keepCartOnBranchChange.current = true;
        setLocationId(r.locationId);
        setReservation(r);
        if (r.customerId) setCustomerId(r.customerId);
        setCart(products.map((p, index) => ({ key: p.id, product: p, packageId: null, quantity: r.items[index].quantity, serials: [], kitOf: null })));
        products.forEach((p) => loadSerialSuggestions(p));
      })
      .catch((error) => showToast({ variant: "error", title: t("common.loadFailed"), message: extractErrorMessage(error) }));
    return () => {
      cancelled = true;
    };
    // Only when the link changes; the rest is read at that moment.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reservationParam]);

  function detachReservation() {
    setReservation(null);
    setSearchParams({});
  }

  const selectedCustomer = customers.find((c) => c.id === customerId) ?? null;
  useEffect(() => {
    setPriceLevel(selectedCustomer?.isWholesale ? "WHOLESALE" : "RETAIL");
    setBonusUse(0);
  }, [selectedCustomer]);

  const cards = useMemo<CatalogCard[]>(() => {
    if (!products) return [];
    const result: CatalogCard[] = [];
    const groups = new Map<string, Extract<CatalogCard, { kind: "group" }>>();
    for (const p of products) {
      if (p.variantGroupId) {
        let group = groups.get(p.variantGroupId);
        if (!group) {
          group = { kind: "group", groupId: p.variantGroupId, name: p.variantGroupName ?? p.name, variants: [] };
          groups.set(p.variantGroupId, group);
          result.push(group);
        }
        group.variants.push(p);
      } else {
        result.push({ kind: "product", product: p });
      }
    }
    return result;
  }, [products]);

  function usedBase(productId: string, exceptKey?: string) {
    return cart.filter((l) => l.product.id === productId && l.key !== exceptKey).reduce((s, l) => s + baseQuantity(l), 0);
  }

  function loadSerialSuggestions(product: Product) {
    if (!product.requiresSerial || serialSuggestions[product.id]) return;
    productService
      .listSerials(product.id, "IN_STOCK")
      .then((list) => setSerialSuggestions((prev) => ({ ...prev, [product.id]: list })))
      .catch(() => undefined);
  }

  function addToCart(product: Product, options: { packageId?: string | null; quantity?: number; serial?: string | null } = {}) {
    // Product pipeline: still in a "not for sale" stage (e.g. being checked).
    if (product.stage?.blocksSale) {
      showToast({ variant: "error", title: t("pos.stageBlockedTitle"), message: t("pos.stageBlocked", { name: product.name, stage: product.stage.name }) });
      return;
    }
    const packageId = options.packageId ?? null;
    const pkg = packageId ? product.packages.find((p) => p.id === packageId) : null;
    const step = options.quantity ?? 1;
    const key = packageId ? `${product.id}:${packageId}` : product.id;
    const need = step * (pkg?.factor ?? 1);
    // A scanned IMEI goes straight into the line — once.
    const serial = options.serial?.trim().toUpperCase() || null;
    if (serial && cart.some((l) => l.serials.some((s) => s.trim().toUpperCase() === serial))) {
      showToast({ variant: "error", title: t("pos.serialMissingTitle"), message: t("pos.serialDuplicate", { serial }) });
      return;
    }
    if (usedBase(product.id) + need > avail(product) + 1e-9) {
      showToast({
        variant: "error",
        title: t("pos.insufficientStockTitle"),
        message: t("pos.insufficientStockOnly", { name: product.name, qty: formatNumber(avail(product)) }),
      });
      return;
    }
    setCart((prev) => {
      const existing = prev.find((line) => line.key === key);
      if (existing) {
        return prev.map((line) => {
          if (line.key !== key) return line;
          const quantity = Math.round((line.quantity + step) * 1000) / 1000;
          if (!serial) return { ...line, quantity };
          const serials = [...line.serials];
          const free = Array.from({ length: quantity }, (_, i) => i).find((i) => !serials[i]?.trim());
          serials[free ?? quantity - 1] = serial;
          return { ...line, quantity, serials };
        });
      }
      return [...prev, { key, product, packageId, quantity: step, serials: serial ? [serial] : [], kitOf: null }];
    });
    loadSerialSuggestions(product);
    // Quick visual confirmation that the tap registered — the cart line pops once.
    setBumpedKey(key);
    window.setTimeout(() => setBumpedKey((current) => (current === key ? null : current)), 320);
  }

  async function onCardClick(card: CatalogCard) {
    if (card.kind === "group") {
      setVariantGroup({ name: card.name, variants: card.variants });
      return;
    }
    const product = card.product;
    if (avail(product) > 0) {
      addToCart(product);
      return;
    }
    // Out of stock here — offer interchangeable products instead.
    try {
      const analogs = await productService.getAnalogs(product.id, locationId);
      const inStock = analogs.filter((a) => avail(a) > 0);
      if (inStock.length > 0) setAnalogsFor({ product, analogs: inStock });
      else showToast({ variant: "error", title: t("pos.insufficientStockTitle"), message: t("pos.noAnalogs", { name: product.name }) });
    } catch {
      /* ignore */
    }
  }

  function changeQuantity(key: string, delta: number) {
    setCart((prev) =>
      prev
        .map((line) => {
          if (line.key !== key) return line;
          const next = Math.round((line.quantity + delta) * 1000) / 1000;
          const pkg = packageOf(line);
          if (usedBase(line.product.id, key) + next * (pkg?.factor ?? 1) > avail(line.product) + 1e-9) {
            showToast({ variant: "error", title: t("pos.insufficientStockTitle"), message: t("pos.insufficientStockRemaining", { qty: formatNumber(avail(line.product)) }) });
            return line;
          }
          return { ...line, quantity: next };
        })
        .filter((line) => line.quantity > 0)
        .filter(keepKitWithMain),
    );
  }

  /** Free accessory for a main cart line; stock is checked like any line. */
  function addKitItem(mainKey: string, product: Product) {
    const key = `kit:${mainKey}:${product.id}`;
    if (usedBase(product.id) + 1 > avail(product) + 1e-9) {
      showToast({ variant: "error", title: t("pos.insufficientStockTitle"), message: t("pos.insufficientStockOnly", { name: product.name, qty: formatNumber(avail(product)) }) });
      return;
    }
    setCart((prev) => {
      if (prev.some((l) => l.key === key)) return prev.map((l) => (l.key === key ? { ...l, quantity: l.quantity + 1 } : l));
      // Right after the main line and the kit lines it already has.
      let at = prev.findIndex((l) => l.key === mainKey);
      if (at === -1) return prev;
      while (prev[at + 1]?.kitOf === mainKey) at++;
      const line: CartLine = { key, product, packageId: null, quantity: 1, serials: [], kitOf: mainKey };
      return [...prev.slice(0, at + 1), line, ...prev.slice(at + 1)];
    });
    loadSerialSuggestions(product);
  }

  function setLineQuantity(key: string, quantity: number) {
    setCart((prev) => prev.map((line) => (line.key === key ? { ...line, quantity } : line)).filter((line) => line.quantity > 0).filter(keepKitWithMain));
  }

  function setLinePackage(key: string, packageId: string | null) {
    setCart((prev) => {
      const line = prev.find((l) => l.key === key);
      if (!line) return prev;
      const newKey = packageId ? `${line.product.id}:${packageId}` : line.product.id;
      if (prev.some((l) => l.key === newKey)) return prev;
      return prev.map((l) => {
        if (l.key === key) return { ...l, key: newKey, packageId, quantity: 1 };
        // Kit lines follow their main line to its new key.
        return l.kitOf === key ? { ...l, kitOf: newKey } : l;
      });
    });
  }

  function setLineSerial(key: string, index: number, value: string) {
    setCart((prev) =>
      prev.map((line) => {
        if (line.key !== key) return line;
        const serials = [...line.serials];
        serials[index] = value;
        return { ...line, serials };
      }),
    );
  }

  /** A barcode, package / scale label or a unit's IMEI — from the scanner field or the camera. */
  async function scanCode(code: string) {
    try {
      const { scan, ...product } = await productService.findByBarcode(code, locationId);
      addToCart(product, { packageId: scan?.packageId ?? null, quantity: scan?.quantity ?? undefined, serial: scan?.serial });
      return true;
    } catch (error) {
      // Offline: look the barcode up in the catalog kept on this device.
      const hit = isNetworkError(error) && businessId && locationId ? findCachedByBarcode(cachedCatalog(businessId, locationId), code) : null;
      if (hit) {
        addToCart(hit.product, { packageId: hit.packageId });
        return true;
      }
      showToast({ variant: "error", title: t("pos.productNotFoundTitle"), message: t("pos.productNotFoundMessage", { barcode: code }) });
      return false;
    }
  }

  async function handleBarcodeSubmit(e: React.FormEvent) {
    e.preventDefault();
    const code = barcode.trim();
    if (code && (await scanCode(code))) setBarcode("");
  }

  const subtotal = useMemo(
    () => Math.round(cart.reduce((sum, line) => sum + linePrice(line, priceLevel) * line.quantity, 0) * 100) / 100,
    [cart, priceLevel],
  );
  const maxDiscount = discountLimitPercent === null ? subtotal : Math.floor((subtotal * discountLimitPercent) / 100);
  // The cart can shrink after a discount was typed — never send more than allowed.
  const appliedDiscount = Math.min(discount, maxDiscount);
  const afterDiscount = Math.max(0, subtotal - appliedDiscount);
  const payable = afterDiscount + surcharge;
  // "+4.4%" next to the surcharge: how much it raised the price.
  const surchargePercent = afterDiscount > 0 && surcharge > 0 ? Math.round((surcharge / afterDiscount) * 1000) / 10 : 0;
  // Loyalty points: never more than the customer has or the owner allows per receipt.
  const bonusOn = hasLoyalty && !!business?.bonusEnabled && !!selectedCustomer && navigator.onLine;
  const bonusMax = bonusOn
    ? Math.max(0, Math.min(selectedCustomer?.bonusBalance ?? 0, Math.floor((payable * Number(business?.bonusMaxSpendPercent ?? 0)) / 100)))
    : 0;
  const appliedBonus = Math.min(bonusUse, bonusMax);
  const goodsTotal = Math.max(0, payable - appliedBonus);
  // Trade-in pays part of it with the old device; the rest is money.
  const tradeInAmount = tradeIn ? Math.min(tradeIn.price, goodsTotal) : 0;
  const baseTotal = Math.max(0, goodsTotal - tradeInAmount);
  const plan = installmentOn ? installmentMath(baseTotal, installment) : null;
  const total = plan ? plan.total : baseTotal;
  const change = paymentMethod === "CASH" && cashGiven !== "" ? Number(cashGiven) - total : null;
  const needsPrescription = !!business?.checkPrescription && cart.some((l) => l.product.prescriptionRequired);
  // Sellers get the wholesale price only for customers marked as wholesale.
  const hasWholesale =
    selectedCustomer?.isWholesale || (sessionCan(session, "prices.wholesale") && cart.some((l) => l.product.wholesalePrice !== null));

  async function completeSale(prescriptionConfirmed = false) {
    if (cart.length === 0) return;
    if (paymentMethod === "DEBT" && !customerId) {
      showToast({ variant: "error", title: t("pos.summary.selectCustomerTitle"), message: t("pos.summary.selectCustomerMessage") });
      return;
    }
    if (installmentOn && installment.downPayment >= baseTotal) {
      showToast({ variant: "error", title: t("pos.installment.downTooBig") });
      return;
    }
    const seen = new Set<string>();
    for (const line of cart) {
      if (!line.product.requiresSerial || line.kitOf) continue;
      const serials = line.serials.slice(0, line.quantity).map((s) => s.trim());
      if (serials.length < line.quantity || serials.some((s) => !s)) {
        showToast({ variant: "error", title: t("pos.serialMissingTitle"), message: t("pos.serialMissingMessage", { name: line.product.name }) });
        return;
      }
      for (const serial of serials) {
        const key = serial.toUpperCase();
        if (seen.has(key)) {
          showToast({ variant: "error", title: t("pos.serialMissingTitle"), message: t("pos.serialDuplicate", { serial }) });
          return;
        }
        seen.add(key);
      }
    }
    if (needsPrescription && !prescriptionConfirmed) {
      setPrescriptionAsk(true);
      return;
    }
    setPrescriptionAsk(false);
    const payload: CreateSalePayload = {
        items: saleItems(cart),
        discount: appliedDiscount,
        surcharge,
        surchargeNote: surcharge > 0 ? surchargeNote.trim() || null : null,
        paymentMethod,
        installment: installmentOn ? installment : null,
        customerId: customerId || undefined,
        locationId: locationId || undefined,
        priceLevel,
        prescriptionConfirmed: needsPrescription,
        bonusUsed: appliedBonus,
        reservationId: reservation?.id ?? null,
        tradeIn: tradeIn?.payload ?? null,
    };
    if (!navigator.onLine) {
      saveOffline(payload);
      return;
    }
    setCompleting(true);
    try {
      const sale = await saleService.createSale(payload);
      setLastSale(sale);
      resetAfterSale();
      if (sale.customer) customerService.listCustomers().then(setCustomers).catch(() => undefined);
      loadProducts();
    } catch (error) {
      if (isNetworkError(error)) saveOffline(payload);
      else showToast({ variant: "error", title: t("pos.summary.saleFailedTitle"), message: extractErrorMessage(error) });
    } finally {
      setCompleting(false);
    }
  }

  /** What can be sold with no internet: cash, card or QR, nothing that needs the server's checks. */
  const offlineAllowed = (p: CreateSalePayload) =>
    p.paymentMethod !== "DEBT" && !p.installment && !p.tradeIn && !p.reservationId && !p.bonusUsed;

  /** No internet: the sale waits on this device and is sent once online. */
  function saveOffline(payload: CreateSalePayload) {
    if (!businessId || !locationId) return;
    if (!offlineAllowed(payload)) {
      showToast({ variant: "error", title: t("offline.notAllowedTitle"), message: t("offline.notAllowed") });
      return;
    }
    const queued = enqueueSale(businessId, {
      clientRef: newClientRef(),
      soldAt: new Date().toISOString(),
      payload,
      total,
      itemCount: cart.reduce((n, l) => n + l.quantity, 0),
    });
    if (!queued) {
      showToast({ variant: "error", title: t("offline.storageFull") });
      return;
    }
    // The stock shown offline goes down too.
    const used = new Map<string, number>();
    for (const line of cart) used.set(line.product.id, (used.get(line.product.id) ?? 0) + baseQuantity(line));
    const list = takeFromCachedStock(businessId, locationId, used);
    setProducts(searchCatalog(list, debouncedSearch, activeCategory));
    showToast({ variant: "success", title: t("offline.savedTitle", { amount: formatMoney(total) }), message: t("offline.saved") });
    resetAfterSale();
  }

  function resetAfterSale() {
      setCart([]);
      setDiscount(0);
      setSurcharge(0);
      setSurchargeNote("");
      setTradeIn(null);
      if (installmentOn) saveInstallmentDefaults(installment);
      setInstallmentOn(false);
      setInstallment(loadInstallmentDefaults());
      setBonusUse(0);
      if (reservation) detachReservation();
      setCustomerId("");
      setPaymentMethod("CASH");
      setCashGiven("");
      setSerialSuggestions({});
  }

  const productFields = business?.productFields;

  // Phones/tablets stack the cart under a long product grid: a floating bar
  // jumps to it, and hides once the cart itself is on screen.
  const cartRef = useRef<HTMLDivElement>(null);
  const [cartInView, setCartInView] = useState(false);
  useEffect(() => {
    const el = cartRef.current;
    if (!el || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(([entry]) => setCartInView(entry.isIntersecting), { threshold: 0.15 });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  return (
    <div className="pos-shell">
      <div className="card pos-catalog">
        <div className="pos-catalog-toolbar">
          {shiftOpen === false && (
            <div className="pos-banner">
              <AlertTriangle size={16} />
              <span className="spacer">{t("pos.shiftRequired")}</span>
              <Link to="/shifts" className="btn btn-primary btn-sm">
                {t("pos.openShift")}
              </Link>
            </div>
          )}
          <div className="row gap-2" style={{ flexWrap: "wrap" }}>
            <div className="input-with-icon" style={{ flex: 1, minWidth: 180 }}>
              <Search size={16} />
              <input className="input" placeholder={t("pos.searchPlaceholder")} value={search} onChange={(e) => setSearch(e.target.value)} />
            </div>
            <form onSubmit={handleBarcodeSubmit} className="input-with-icon" style={{ width: 200 }}>
              <ScanBarcode size={16} />
              <input className="input" placeholder={t("pos.barcodePlaceholder")} value={barcode} onChange={(e) => setBarcode(e.target.value)} />
            </form>
            <CameraButton onClick={() => setCameraOpen(true)} />
            {canPickLocation && (
              <select className="select" style={{ width: 170 }} value={locationId} onChange={(e) => setLocationId(e.target.value)} title={t("receiving.location")}>
                {locations.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.name}
                  </option>
                ))}
              </select>
            )}
          </div>
          <div className="pos-category-scroll">
            <button className={`pos-category-chip ${activeCategory === "" ? "active" : ""}`} onClick={() => setActiveCategory("")}>
              {t("pos.allCategories")}
            </button>
            {categories.map((c) => (
              <button key={c.id} className={`pos-category-chip ${activeCategory === c.id ? "active" : ""}`} onClick={() => setActiveCategory(c.id)}>
                {c.name}
              </button>
            ))}
          </div>
        </div>

        {products === null ? (
          <div className="card-pad">
            <SkeletonRows rows={6} height={60} />
          </div>
        ) : cards.length === 0 ? (
          <EmptyState icon={<Package size={26} />} title={t("pos.emptyProducts")} subtitle={t("pos.emptyProductsSubtitle")} />
        ) : (
          <div className="pos-product-grid">
            {cards.map((card) => {
              if (card.kind === "group") {
                const stock = card.variants.reduce((s, v) => s + avail(v), 0);
                const prices = card.variants.map((v) => v.salePrice);
                const min = Math.min(...prices);
                const max = Math.max(...prices);
                const sample = card.variants[0];
                return (
                  <button key={card.groupId} className={`pos-product-card ${stock <= 0 ? "is-out" : ""}`} onClick={() => onCardClick(card)}>
                    <div className="pos-product-thumb">{sample.imageUrl ? <img src={sample.imageUrl} alt={card.name} /> : <Layers size={22} />}</div>
                    {sample.categoryName && <span className="pos-product-category">{sample.categoryName}</span>}
                    <span className="pos-product-name">{card.name}</span>
                    <span className="pos-product-attrs">{t("pos.variantsCount", { count: card.variants.length })}</span>
                    <span className="pos-product-price">{min === max ? formatMoney(min) : `${formatMoney(min)} – ${formatMoney(max)}`}</span>
                    <span className="pos-product-stock">{stock > 0 ? `${formatNumber(stock)} ${t("pos.left")}` : t("pos.out")}</span>
                  </button>
                );
              }
              const p = card.product;
              const stock = avail(p);
              const chips = attributeChips(p, productFields);
              return (
                <button key={p.id} className={`pos-product-card ${stock <= 0 ? "is-out" : ""}`} onClick={() => onCardClick(card)}>
                  <div className="pos-product-thumb">{p.imageUrl ? <img src={p.imageUrl} alt={p.name} /> : <Package size={22} />}</div>
                  {p.categoryName && <span className="pos-product-category">{p.categoryName}</span>}
                  <span className="pos-product-name">{p.name}</span>
                  {chips.length > 0 && <span className="pos-product-attrs">{chips.slice(0, 3).join(" · ")}</span>}
                  <span className="pos-product-price">
                    {formatMoney(priceLevel === "WHOLESALE" && p.wholesalePrice !== null ? p.wholesalePrice : p.salePrice)}
                    {p.unit !== "PIECE" && <span className="pos-product-unit"> / {unitLabel(p.unit)}</span>}
                  </span>
                  <span className="pos-product-stock">{stock > 0 ? `${formatNumber(stock)} ${t("pos.left")}` : t("pos.out")}</span>
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Portal: the page's route-transition transform would pin a fixed bar to the page, not the screen. */}
      {cart.length > 0 &&
        !cartInView &&
        createPortal(
          <button type="button" className="pos-cartbar" onClick={() => cartRef.current?.scrollIntoView({ behavior: "smooth", block: "start" })}>
            <ShoppingCart size={18} />
            <span className="pos-cartbar-count">{cart.length}</span>
            <span className="pos-cartbar-total mono-num">{formatMoney(total)}</span>
            <span className="spacer" />
            <span>{t("pos.cart.open")}</span>
            <ChevronRight size={18} />
          </button>,
          document.body,
        )}

      <div className="card pos-cart" ref={cartRef}>
        <div className="pos-cart-header row gap-2">
          <ShoppingCart size={18} className={bumpedKey ? "pop-once" : undefined} />
          <span className="card-title">{t("pos.cart.title")}</span>
          {cart.length > 0 && <span className="badge badge-info">{cart.length}</span>}
          <span className="spacer" />
          {cart.length > 0 && (
            <button className="btn btn-ghost btn-sm" onClick={() => setCart([])}>
              {t("pos.cart.clear")}
            </button>
          )}
        </div>

        <div className="pos-cart-items">
          {cart.length === 0 ? (
            <EmptyState icon={<ShoppingCart size={22} />} title={t("pos.cart.empty")} subtitle={t("pos.cart.emptySubtitle")} />
          ) : (
            cart.map((line) => {
              const pkg = packageOf(line);
              const price = linePrice(line, priceLevel);
              const decimals = !pkg && DECIMAL_UNITS.has(line.product.unit);
              const maxQty = (avail(line.product) - usedBase(line.product.id, line.key)) / (pkg?.factor ?? 1);
              return (
                <div className={`pos-cart-line${line.kitOf ? " pos-cart-line-kit" : ""}`} key={line.key}>
                  <div className="pos-cart-item">
                    <div className="pos-cart-item-info">
                      <div className="pos-cart-item-name">
                        {line.kitOf && <span className="pos-kit-tag">{t("pos.kit.label")}</span>}
                        {line.product.name}
                        {line.product.prescriptionRequired && business?.checkPrescription && <span className="pos-rx">Rx</span>}
                      </div>
                      <div className="pos-cart-item-price">
                        {formatNumber(line.quantity)} {pkg ? pkg.name : unitLabel(line.product.unit)} × {line.kitOf ? t("pos.kit.free") : formatMoney(price)}
                      </div>
                      {!line.kitOf && sessionCan(session, "sales.kit") && (
                        <button type="button" className="pos-kit-add" onClick={() => setKitFor(line.key)}>
                          <Plus size={12} /> {t("pos.kit.add")}
                        </button>
                      )}
                      {/* Not on kit lines: a new package key would let a scan of the same product land in the free line. */}
                      {line.product.packages.length > 0 && !line.product.requiresSerial && !line.kitOf && (
                        <select
                          className="pos-unit-select"
                          value={line.packageId ?? ""}
                          onChange={(e) => setLinePackage(line.key, e.target.value || null)}
                          aria-label={t("pos.cart.unit")}
                        >
                          <option value="">{unitLabel(line.product.unit)}</option>
                          {line.product.packages.map((p) => (
                            <option key={p.id} value={p.id}>
                              {p.name} ({formatNumber(p.factor)} {unitLabel(line.product.unit)})
                            </option>
                          ))}
                        </select>
                      )}
                    </div>
                    <div className="pos-qty-control">
                      <button onClick={() => changeQuantity(line.key, -1)} aria-label={t("pos.cart.decrease")}>
                        <Minus size={13} />
                      </button>
                      <CartQtyInput
                        quantity={line.quantity}
                        max={Math.max(0, Math.floor(maxQty * 1000) / 1000)}
                        decimals={decimals}
                        onCommit={(qty) => setLineQuantity(line.key, qty)}
                        onExceedsStock={(maxValue) =>
                          showToast({ variant: "error", title: t("pos.insufficientStockTitle"), message: t("pos.insufficientStockRemaining", { qty: formatNumber(maxValue) }) })
                        }
                      />
                      <button onClick={() => changeQuantity(line.key, 1)} aria-label={t("pos.cart.increase")}>
                        <Plus size={13} />
                      </button>
                    </div>
                    <span className="pos-cart-item-total mono-num">{formatMoney(price * line.quantity)}</span>
                    <button className="btn btn-ghost btn-icon btn-sm" onClick={() => setCart((prev) => prev.filter((l) => l.key !== line.key).filter(keepKitWithMain))} aria-label={t("pos.cart.removeAria")}>
                      <Trash2 size={15} color="var(--color-danger-text)" />
                    </button>
                  </div>
                  {line.product.requiresSerial && !line.kitOf && (
                    <SerialInputs
                      line={line}
                      units={serialSuggestions[line.product.id] ?? []}
                      onChange={(index, value) => setLineSerial(line.key, index, value)}
                    />
                  )}
                  {line.product.warrantyMonths ? (
                    <div className="pos-cart-warranty">{t("pos.cart.warranty", { months: line.product.warrantyMonths })}</div>
                  ) : null}
                </div>
              );
            })
          )}
        </div>

        <div className="pos-summary">
          {reservation && (
            <div className="pos-banner">
              <BookmarkCheck size={16} />
              <span className="spacer">{t("pos.reservation", { number: reservation.number, name: reservation.customerName ?? "" })}</span>
              <button className="btn btn-ghost btn-icon btn-sm" onClick={detachReservation} aria-label={t("common.close")}>
                <X size={14} />
              </button>
            </div>
          )}
          <div className="row gap-2">
            <select className="select" style={{ flex: 1 }} value={customerId} onChange={(e) => setCustomerId(e.target.value)}>
              <option value="">{paymentMethod === "DEBT" ? t("pos.summary.selectCustomer") : t("pos.summary.customerOptional")}</option>
              {customers.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} {c.phone ? `— ${c.phone}` : ""} {c.isWholesale ? `(${t("sales.wholesale")})` : ""}
                </option>
              ))}
            </select>
            {sessionCan(session, "customers.manage") && (
              <button className="btn btn-secondary btn-icon" onClick={() => setNewCustomerOpen(true)} title={t("pos.newCustomer.title")} aria-label={t("pos.newCustomer.title")}>
                <UserPlus size={17} />
              </button>
            )}
            {hasWholesale && (
              <div className="pos-price-level">
                {(["RETAIL", "WHOLESALE"] as const).map((level) => (
                  <button key={level} className={priceLevel === level ? "active" : ""} onClick={() => setPriceLevel(level)}>
                    {t(`pos.priceLevel.${level}`)}
                  </button>
                ))}
              </div>
            )}
          </div>
          {paymentMethod === "DEBT" && customerId && <TrustStrip customerId={customerId} />}
          {hasCrm && customerId && <CustomerBriefCard customerId={customerId} />}
          <div className="pos-summary-row">
            <span>{t("pos.summary.subtotal")}</span>
            <span className="mono-num">{formatMoney(subtotal)}</span>
          </div>
          <div className="pos-summary-row" style={{ alignItems: "center" }}>
            <span>{t("pos.summary.discount")}</span>
            <input
              type="number"
              min={0}
              className="input"
              style={{ width: 120, height: 32, textAlign: "right" }}
              value={discount || ""}
              placeholder="0"
              onChange={(e) => {
                const value = Number(e.target.value) || 0;
                if (discountLimitPercent !== null && value > maxDiscount) {
                  showToast({ variant: "error", title: t("pos.discountLimitTitle"), message: t("pos.discountLimit", { percent: discountLimitPercent, amount: formatMoney(maxDiscount) }) });
                }
                setDiscount(Math.min(value, maxDiscount));
              }}
            />
          </div>
          {discountLimitPercent !== null && subtotal > 0 && (
            <div className="field-hint" style={{ textAlign: "right" }}>
              {t("pos.discountLimitHint", { percent: discountLimitPercent, amount: formatMoney(maxDiscount) })}
            </div>
          )}
          <div className="pos-summary-row" style={{ alignItems: "center" }}>
            <span>
              {t("pos.surcharge.label")}
              {surchargePercent > 0 && <b className="pos-surcharge-pct"> +{surchargePercent}%</b>}
            </span>
            <input
              type="number"
              min={0}
              className="input"
              style={{ width: 120, height: 32, textAlign: "right" }}
              value={surcharge || ""}
              placeholder="0"
              onChange={(e) => setSurcharge(Math.max(0, Math.round(Number(e.target.value) || 0)))}
            />
          </div>
          {surcharge > 0 && (
            <input
              className="input"
              style={{ height: 32 }}
              maxLength={200}
              value={surchargeNote}
              placeholder={t("pos.surcharge.notePlaceholder")}
              onChange={(e) => setSurchargeNote(e.target.value)}
            />
          )}
          {plan && plan.markup > 0 && (
            <div className="pos-summary-row">
              <span>{t("pos.installment.markup", { rate: installment.ratePercent })}</span>
              <span className="mono-num">+{formatMoney(plan.markup)}</span>
            </div>
          )}
          {bonusOn && (
            <div className="pos-summary-row" style={{ alignItems: "center" }}>
              <span>{t("pos.bonus.label", { balance: formatMoney(selectedCustomer?.bonusBalance ?? 0) })}</span>
              <div className="row gap-2">
                <button className="btn btn-ghost btn-sm" disabled={bonusMax <= 0} onClick={() => setBonusUse(bonusMax)}>
                  {t("pos.bonus.useMax")}
                </button>
                <input
                  type="number"
                  min={0}
                  className="input"
                  style={{ width: 100, height: 32, textAlign: "right" }}
                  value={appliedBonus || ""}
                  placeholder="0"
                  disabled={bonusMax <= 0}
                  onChange={(e) => setBonusUse(Math.max(0, Math.min(Math.floor(Number(e.target.value) || 0), bonusMax)))}
                />
              </div>
            </div>
          )}
          {cart.length > 0 &&
            (online || tradeIn) &&
            (tradeIn ? (
              <div className="pos-summary-row pos-trade-in" style={{ alignItems: "center" }}>
                <button type="button" className="pos-trade-in-label" onClick={() => setTradeInOpen(true)}>
                  <Repeat2 size={14} /> {t("tradeIn.short", { name: tradeIn.label })}
                </button>
                <div className="row gap-1">
                  <span className="mono-num">−{formatMoney(tradeInAmount)}</span>
                  <button className="btn btn-ghost btn-icon btn-sm" onClick={() => setTradeIn(null)} aria-label={t("common.delete")}>
                    <X size={14} />
                  </button>
                </div>
              </div>
            ) : (
              <button type="button" className="btn btn-ghost btn-sm pos-trade-in-add" onClick={() => setTradeInOpen(true)}>
                <Repeat2 size={14} /> {t("tradeIn.add")}
              </button>
            ))}
          <div className="pos-summary-total">
            <span>{t("pos.summary.total")}</span>
            <span className="mono-num">{formatMoney(total)}</span>
          </div>

          <div className="pos-payment-grid">
            {PAYMENT_ORDER.map((value) => {
              const Icon = PAYMENT_ICONS[value];
              return (
                <button
                  key={value}
                  className={`pos-payment-btn ${paymentMethod === value && !installmentOn ? "active" : ""}`}
                  disabled={!online && value === "DEBT"}
                  title={!online && value === "DEBT" ? t("offline.notAllowed") : undefined}
                  onClick={() => {
                    setPaymentMethod(value);
                    setInstallmentOn(false);
                  }}
                >
                  <Icon size={18} />
                  {labels.paymentMethod[value]}
                </button>
              );
            })}
            <button
              className={`pos-payment-btn ${installmentOn ? "active" : ""}`}
              disabled={!online}
              onClick={() => {
                setPaymentMethod("DEBT");
                setInstallmentOn(true);
              }}
            >
              <CalendarClock size={18} />
              {t("pos.installment.button")}
            </button>
          </div>

          {installmentOn && cart.length > 0 && <InstallmentPanel base={baseTotal} value={installment} onChange={setInstallment} />}

          {paymentMethod === "CASH" && cart.length > 0 && (
            <div className="pos-summary-row" style={{ alignItems: "center" }}>
              <span>{t("pos.summary.cashGiven")}</span>
              <div className="row gap-2">
                {change !== null && change >= 0 && (
                  <span className="text-success" style={{ fontWeight: 600 }}>
                    {t("pos.summary.change", { amount: formatMoney(change) })}
                  </span>
                )}
                <input
                  type="number"
                  min={0}
                  className="input"
                  style={{ width: 120, height: 32, textAlign: "right" }}
                  value={cashGiven}
                  placeholder={String(Math.round(total))}
                  onChange={(e) => setCashGiven(e.target.value)}
                />
              </div>
            </div>
          )}

          {paymentMethod === "QR" && <QrPaymentPanel businessName={business?.name ?? ""} qrPaymentInfo={business?.qrPaymentInfo} amount={total} />}

          <button
            className="btn btn-primary btn-lg btn-block"
            disabled={cart.length === 0 || completing || shiftOpen === false}
            onClick={() => completeSale()}
          >
            {completing ? t("pos.summary.completing") : t("pos.summary.completeButton")}
          </button>
        </div>
      </div>

      <Modal open={!!variantGroup} onClose={() => setVariantGroup(null)}>
        {variantGroup && (
          <div className="stack gap-4">
            <h2 className="card-title">{variantGroup.name}</h2>
            <div className="pos-variant-grid">
              {variantGroup.variants.map((v) => (
                <button
                  key={v.id}
                  className="pos-variant-btn"
                  disabled={avail(v) <= 0}
                  onClick={() => {
                    addToCart(v);
                    setVariantGroup(null);
                  }}
                >
                  <strong>{v.variantLabel ?? v.name}</strong>
                  <span className="mono-num">{formatMoney(v.salePrice)}</span>
                  <span className="text-muted" style={{ fontSize: "var(--font-size-xs)" }}>
                    {avail(v) > 0 ? `${formatNumber(avail(v))} ${t("pos.left")}` : t("pos.out")}
                  </span>
                </button>
              ))}
            </div>
          </div>
        )}
      </Modal>

      <Modal open={!!analogsFor} onClose={() => setAnalogsFor(null)}>
        {analogsFor && (
          <div className="stack gap-4">
            <div>
              <h2 className="card-title">{t("pos.analogsTitle")}</h2>
              <p className="card-subtitle">{t("pos.analogsSubtitle", { name: analogsFor.product.name })}</p>
            </div>
            <div className="stack gap-2">
              {analogsFor.analogs.map((a) => (
                <button
                  key={a.id}
                  className="pos-variant-btn"
                  style={{ flexDirection: "row", justifyContent: "space-between" }}
                  onClick={() => {
                    addToCart(a);
                    setAnalogsFor(null);
                  }}
                >
                  <strong style={{ textAlign: "left" }}>{a.name}</strong>
                  <span className="mono-num">
                    {formatMoney(a.salePrice)} · {formatNumber(avail(a))} {t("pos.left")}
                  </span>
                </button>
              ))}
            </div>
          </div>
        )}
      </Modal>

      <ConfirmDialog
        open={prescriptionAsk}
        title={t("pos.prescriptionTitle")}
        description={t("pos.prescriptionDescription", {
          names: cart
            .filter((l) => l.product.prescriptionRequired)
            .map((l) => l.product.name)
            .join(", "),
        })}
        confirmLabel={t("pos.prescriptionConfirm")}
        loading={completing}
        onConfirm={() => completeSale(true)}
        onCancel={() => setPrescriptionAsk(false)}
      />

      <TradeInModal
        open={tradeInOpen}
        onClose={() => setTradeInOpen(false)}
        initial={tradeIn}
        maxPrice={goodsTotal}
        trackSerials={!!business?.trackSerials}
        locationId={locationId || undefined}
        onSave={(draft) => {
          setTradeIn(draft);
          setTradeInOpen(false);
        }}
      />

      <Modal open={!!kitFor} onClose={() => setKitFor(null)}>
        {kitFor && (
          <div className="stack gap-4">
            <div>
              <h3 className="card-title">{t("pos.kit.pickTitle")}</h3>
              <p className="card-subtitle">{cart.find((l) => l.key === kitFor)?.product.name}</p>
            </div>
            <ProductSearchBox autoFocus locationId={locationId || undefined} onPick={(product) => addKitItem(kitFor, product)} />
            <div className="stack gap-2">
              {cart
                .filter((l) => l.kitOf === kitFor)
                .map((l) => (
                  <div key={l.key} className="row gap-2">
                    <span className="spacer">{l.product.name}</span>
                    <span className="mono-num">× {formatNumber(l.quantity)}</span>
                  </div>
                ))}
            </div>
            <button className="btn btn-primary" onClick={() => setKitFor(null)}>
              {t("pos.kit.done")}
            </button>
          </div>
        )}
      </Modal>

      <Modal open={!!lastSale} onClose={() => setLastSale(null)}>
        {lastSale && (
          <div className="stack gap-4" style={{ textAlign: "center", alignItems: "center" }}>
            <CheckCircle2 size={44} color="var(--color-success-text)" />
            <div>
              <h2 className="card-title">{t("pos.summary.saleSuccessTitle")}</h2>
              <p className="card-subtitle">{t("pos.saleNumber", { number: lastSale.number ?? "—" })}</p>
            </div>
            <div className="mono-num" style={{ fontSize: "var(--font-size-3xl)", fontWeight: 800 }}>
              {formatMoney(lastSale.paid ?? lastSale.total)}
            </div>
            {lastSale.tradeIn && (
              <div className="text-muted">
                {t("tradeIn.doneHint", { amount: formatMoney(lastSale.tradeIn.amount), name: lastSale.tradeIn.productName ?? "" })}
              </div>
            )}
            {lastSale.installment && (
              <div className="text-muted">
                {t("pos.installment.done", {
                  months: lastSale.installment.months,
                  monthly: formatMoney(lastSale.installment.monthly),
                  down: formatMoney(lastSale.installment.downPayment),
                })}
              </div>
            )}
            {lastSale.bonusEarned > 0 && (
              <div className="text-success" style={{ fontWeight: 600 }}>
                {t("pos.bonus.earned", { amount: formatMoney(lastSale.bonusEarned) })}
              </div>
            )}
            <div className="row gap-3" style={{ flexWrap: "wrap", justifyContent: "center" }}>
              <button className="btn btn-secondary" onClick={() => business && printSaleReceipt(lastSale, business)}>
                <Printer size={16} /> {t("pos.printReceipt")}
              </button>
              {business && hasWarranty(lastSale) && (
                <button className="btn btn-secondary" onClick={() => printWarrantyCard(lastSale, business)}>
                  <Printer size={16} /> {t("print.warrantyCardButton")}
                </button>
              )}
              {business && (
                <a className="btn btn-secondary" href={whatsappShareLink(lastSale.customer?.phone, receiptMessage(lastSale, business))} target="_blank" rel="noreferrer">
                  <MessageCircle size={16} color="var(--color-success-text)" /> {t("pos.whatsappReceipt")}
                </a>
              )}
              <button className="btn btn-primary" autoFocus onClick={() => setLastSale(null)}>
                {t("pos.nextSale")}
              </button>
            </div>
          </div>
        )}
      </Modal>
      <NewCustomerModal
        open={newCustomerOpen}
        onClose={() => setNewCustomerOpen(false)}
        onCreated={(c) => {
          setCustomers((prev) => [c, ...prev]);
          setCustomerId(c.id);
          setNewCustomerOpen(false);
        }}
      />
      <CameraScanner open={cameraOpen} continuous onClose={() => setCameraOpen(false)} onDetected={(code) => void scanCode(code)} />
    </div>
  );
}

/** Add a customer without leaving the till (needed for credit and installment sales). */
function NewCustomerModal({ open, onClose, onCreated }: { open: boolean; onClose: () => void; onCreated: (c: Customer) => void }) {
  const { t } = useTranslation();
  const { showToast } = useToast();
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [referrer, setReferrer] = useState<{ id: string; name: string } | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (open) {
      setName("");
      setPhone("");
      setReferrer(null);
    }
  }, [open]);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim()) return;
    setSaving(true);
    try {
      const created = await customerService.createCustomer({ name: name.trim(), phone: phone.trim() || null, notes: null, isWholesale: false, referredById: referrer?.id ?? null });
      showToast({ variant: "success", title: t("pos.newCustomer.created", { name: created.name }) });
      onCreated(created);
    } catch (error) {
      showToast({ variant: "error", title: t("common.saveFailed"), message: extractErrorMessage(error) });
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal open={open} onClose={onClose}>
      <form className="stack gap-4" onSubmit={save}>
        <h2 className="card-title">{t("pos.newCustomer.title")}</h2>
        <label className="field">
          <span className="field-label">{t("pos.newCustomer.name")}</span>
          <input className="input" autoFocus maxLength={200} value={name} onChange={(e) => setName(e.target.value)} />
        </label>
        <label className="field">
          <span className="field-label">{t("pos.newCustomer.phone")}</span>
          <input className="input" type="tel" maxLength={40} value={phone} placeholder="+996" onChange={(e) => setPhone(e.target.value)} />
        </label>
        <ReferrerPicker value={referrer} onChange={setReferrer} />
        <div className="row gap-3" style={{ justifyContent: "flex-end" }}>
          <button type="button" className="btn btn-secondary" onClick={onClose}>
            {t("common.cancel")}
          </button>
          <button type="submit" className="btn btn-primary" disabled={saving || !name.trim()}>
            {t("pos.newCustomer.save")}
          </button>
        </div>
      </form>
    </Modal>
  );
}

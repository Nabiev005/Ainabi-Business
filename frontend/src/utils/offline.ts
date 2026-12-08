import { useEffect, useState, useSyncExternalStore } from "react";
import axios from "axios";
import * as productService from "../services/product.service";
import * as saleService from "../services/sale.service";
import type { CreateSalePayload } from "../services/sale.service";
import type { Customer, Product } from "../types";

/**
 * Offline till. While there is no internet the POS keeps selling from a
 * cached catalog; each sale waits in a queue on this device and is sent
 * when the connection is back. The server writes each one once (clientRef)
 * at the time it was sold.
 *
 * Kept in localStorage, per business. Product photos are left out so the
 * catalog fits.
 */

export interface QueuedSale {
  clientRef: string;
  soldAt: string;
  payload: CreateSalePayload;
  /** What the till showed, for the list of waiting sales. */
  total: number;
  itemCount: number;
  /** Set when the server refused it (not a network problem): needs a person. */
  error?: string;
}

const key = (kind: string, businessId: string) => `ainabi_offline_${kind}:${businessId}`;

function read<T>(k: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(k);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function write(k: string, value: unknown) {
  try {
    localStorage.setItem(k, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

/** No answer from the server at all (as opposed to an error it sent). */
export function isNetworkError(error: unknown) {
  return axios.isAxiosError(error) ? !error.response : false;
}

// ---------- online state ----------

const listeners = new Set<() => void>();
const notify = () => listeners.forEach((l) => l());
const subscribe = (cb: () => void) => {
  listeners.add(cb);
  window.addEventListener("online", cb);
  window.addEventListener("offline", cb);
  return () => {
    listeners.delete(cb);
    window.removeEventListener("online", cb);
    window.removeEventListener("offline", cb);
  };
};

export function useOnline() {
  return useSyncExternalStore(subscribe, () => navigator.onLine);
}

// ---------- catalog and customers ----------

/** Fields the till needs; photos and long texts stay out. */
function slim(p: Product): Product {
  return { ...p, imageUrl: null, description: null };
}

export function cachedCatalog(businessId: string, locationId: string): Product[] {
  return read<Product[]>(key(`catalog_${locationId}`, businessId), []);
}

/** Downloads every active product of this branch (when online, now and then). */
export async function refreshCatalog(businessId: string, locationId: string) {
  const all: Product[] = [];
  for (let page = 1; page <= 50; page++) {
    const res = await productService.listProducts({ status: "ACTIVE", pageSize: 200, page, locationId });
    all.push(...res.items.map(slim));
    if (page >= res.totalPages) break;
  }
  write(key(`catalog_${locationId}`, businessId), all);
  write(key(`catalog_${locationId}_at`, businessId), Date.now());
  return all;
}

export function catalogAge(businessId: string, locationId: string) {
  const at = read<number>(key(`catalog_${locationId}_at`, businessId), 0);
  return at ? Date.now() - at : Infinity;
}

/** The till's own search over the cached catalog: name, SKU, barcode, attributes. */
export function searchCatalog(list: Product[], search: string, categoryId: string) {
  const q = search.trim().toLowerCase();
  return list.filter(
    (p) =>
      (!categoryId || p.categoryId === categoryId) &&
      (!q ||
        p.name.toLowerCase().includes(q) ||
        p.sku?.toLowerCase().includes(q) ||
        p.barcode === search.trim() ||
        Object.values(p.attributes ?? {}).join(" ").toLowerCase().includes(q)),
  );
}

/** Barcode (or a package's barcode) in the cached catalog. */
export function findCachedByBarcode(list: Product[], code: string) {
  const c = code.trim();
  for (const p of list) {
    if (p.barcode === c) return { product: p, packageId: null as string | null };
    const pkg = p.packages.find((k) => k.barcode === c);
    if (pkg) return { product: p, packageId: pkg.id };
  }
  return null;
}

/** Stock shown offline goes down with each offline sale. */
export function takeFromCachedStock(businessId: string, locationId: string, used: Map<string, number>) {
  const list = cachedCatalog(businessId, locationId).map((p) => {
    const n = used.get(p.id);
    if (!n) return p;
    return { ...p, quantity: p.quantity - n, ...(p.locationQuantity != null ? { locationQuantity: p.locationQuantity - n } : {}) };
  });
  write(key(`catalog_${locationId}`, businessId), list);
  return list;
}

export function cachedCustomers(businessId: string): Customer[] {
  return read<Customer[]>(key("customers", businessId), []);
}

export function cacheCustomers(businessId: string, list: Customer[]) {
  write(key("customers", businessId), list);
}

// ---------- the queue ----------

export function queuedSales(businessId: string): QueuedSale[] {
  return read<QueuedSale[]>(key("queue", businessId), []);
}

function saveQueue(businessId: string, list: QueuedSale[]) {
  write(key("queue", businessId), list);
  notify();
}

export function newClientRef() {
  const rand = typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  return `pos-${rand}`;
}

/** Keeps a sale on this device until it can be sent. False if storage is full. */
export function enqueueSale(businessId: string, sale: QueuedSale) {
  const list = queuedSales(businessId);
  list.push(sale);
  const ok = write(key("queue", businessId), list);
  notify();
  return ok;
}

export function dropQueuedSale(businessId: string, clientRef: string) {
  saveQueue(businessId, queuedSales(businessId).filter((s) => s.clientRef !== clientRef));
}

let syncing = false;

/**
 * Sends the waiting sales, oldest first. A sale the server took (or already
 * had) leaves the queue; one it refused stays with its error; a network
 * failure stops the round and leaves the rest for next time.
 */
export async function syncQueue(businessId: string): Promise<{ sent: number; failed: number }> {
  if (syncing || !navigator.onLine) return { sent: 0, failed: 0 };
  syncing = true;
  let sent = 0;
  let failed = 0;
  try {
    for (const sale of queuedSales(businessId)) {
      if (sale.error) {
        failed++;
        continue;
      }
      try {
        await saleService.createSale({ ...sale.payload, offline: true, clientRef: sale.clientRef, soldAt: sale.soldAt });
        dropQueuedSale(businessId, sale.clientRef);
        sent++;
      } catch (error) {
        if (isNetworkError(error)) break;
        const status = axios.isAxiosError(error) ? error.response?.status : undefined;
        // Signed out or a server hiccup: try again later, as it is.
        if (status === 401 || (status !== undefined && status >= 500)) break;
        const message = axios.isAxiosError(error) ? ((error.response?.data as { message?: string })?.message ?? error.message) : String(error);
        saveQueue(
          businessId,
          queuedSales(businessId).map((s) => (s.clientRef === sale.clientRef ? { ...s, error: message } : s)),
        );
        failed++;
      }
    }
  } finally {
    syncing = false;
  }
  return { sent, failed };
}

/** Lets a refused sale be tried again (after, say, the product was fixed). */
export function retryQueuedSale(businessId: string, clientRef: string) {
  saveQueue(
    businessId,
    queuedSales(businessId).map((s) => (s.clientRef === clientRef ? { ...s, error: undefined } : s)),
  );
}

export function useQueue(businessId: string | undefined) {
  const [list, setList] = useState<QueuedSale[]>(() => (businessId ? queuedSales(businessId) : []));
  useEffect(() => {
    if (!businessId) return;
    const update = () => setList(queuedSales(businessId));
    update();
    listeners.add(update);
    window.addEventListener("storage", update);
    return () => {
      listeners.delete(update);
      window.removeEventListener("storage", update);
    };
  }, [businessId]);
  return list;
}

export function cachedCategories<T>(businessId: string): T[] {
  return read<T[]>(key("categories", businessId), []);
}

export function cacheCategories(businessId: string, list: unknown[]) {
  write(key("categories", businessId), list);
}

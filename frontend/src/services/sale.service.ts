import type { SerialUnitDetails } from "../types";
import { api } from "./api";
import type { Paginated, PaymentMethod, SaleDetail, SaleListItem, SerialLookupResult } from "../types";

export interface SaleItemPayload {
  productId: string;
  /** In package units when packageId is set. */
  quantity: number;
  serialNumbers?: string[];
  packageId?: string | null;
  /** Kit line: index in `items` of the main item it goes free with. */
  kitOf?: number | null;
}

/** The customer's old device as part payment: a product picked, or a new one by name. */
export interface TradeInPayload extends SerialUnitDetails {
  productId?: string | null;
  name?: string | null;
  salePrice?: number | null;
  price: number;
  serial?: string | null;
  photos: string[];
}

export interface CreateSalePayload {
  /** Offline till: rung up without internet; clientRef makes a resend harmless. */
  offline?: boolean;
  clientRef?: string;
  soldAt?: string;
  items: SaleItemPayload[];
  discount: number;
  paymentMethod: PaymentMethod;
  customerId?: string | null;
  locationId?: string | null;
  priceLevel?: "RETAIL" | "WHOLESALE";
  prescriptionConfirmed?: boolean;
  /** Paid with the customer's loyalty points. */
  bonusUsed?: number;
  /** Selling a reservation: its held goods are released into this sale. */
  reservationId?: string | null;
  /** Added on top: assembly, setup, a service. */
  surcharge?: number;
  surchargeNote?: string | null;
  tradeIn?: TradeInPayload | null;
  /** Installment sale (рассрочка); paymentMethod must be DEBT. */
  installment?: { months: number; ratePercent: number; downPayment: number; downPaymentMethod: "CASH" | "CARD" | "QR" } | null;
}

export interface SaleListQuery {
  page?: number;
  pageSize?: number;
  from?: string;
  to?: string;
  search?: string;
  paymentMethod?: PaymentMethod;
  locationId?: string;
}

export interface ReturnPayload {
  items: { saleItemId: string; quantity: number; serialNumbers?: string[] }[];
  refundMethod: PaymentMethod;
  reason?: string | null;
}

export async function createSale(payload: CreateSalePayload): Promise<SaleDetail> {
  const { data } = await api.post<SaleDetail>("/sales", payload);
  return data;
}

export async function listSales(params: SaleListQuery): Promise<Paginated<SaleListItem>> {
  const { data } = await api.get<Paginated<SaleListItem>>("/sales", { params });
  return data;
}

export async function getSale(id: string): Promise<SaleDetail> {
  const { data } = await api.get<SaleDetail>(`/sales/${id}`);
  return data;
}

export async function createReturn(saleId: string, payload: ReturnPayload): Promise<{ id: string; total: number; sale: SaleDetail }> {
  const { data } = await api.post(`/sales/${saleId}/returns`, payload);
  return data;
}

export async function findBySerial(serial: string): Promise<SerialLookupResult[]> {
  const { data } = await api.get<SerialLookupResult[]>(`/sales/serial/${encodeURIComponent(serial)}`);
  return data;
}

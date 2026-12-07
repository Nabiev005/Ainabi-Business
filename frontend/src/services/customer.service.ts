import { api } from "./api";
import type { Customer, CustomerDetail } from "../types";

export interface CustomerPayload {
  name: string;
  phone?: string | null;
  notes?: string | null;
  isWholesale?: boolean;
  referredById?: string | null;
}

export async function listCustomers(search?: string): Promise<Customer[]> {
  const { data } = await api.get<Customer[]>("/customers", { params: { search } });
  return data;
}

export async function getCustomer(id: string): Promise<CustomerDetail> {
  const { data } = await api.get<CustomerDetail>(`/customers/${id}`);
  return data;
}

export async function createCustomer(payload: CustomerPayload): Promise<Customer> {
  const { data } = await api.post<Customer>("/customers", payload);
  return data;
}

export async function updateCustomer(id: string, payload: CustomerPayload): Promise<Customer> {
  const { data } = await api.put<Customer>(`/customers/${id}`, payload);
  return data;
}

export async function deleteCustomer(id: string): Promise<void> {
  await api.delete(`/customers/${id}`);
}

export type TrustLevel = "NEW" | "GOOD" | "WATCH" | "RISKY";

/** How the customer has paid debts so far (see backend services/trust.ts). */
export interface CustomerTrust {
  level: TrustLevel;
  checks: number;
  onTime: number;
  late: number;
  avgDelayDays: number;
  maxDelayDays: number;
  overdueAmount: number;
  overdueDays: number;
}

export async function getCustomerTrust(id: string): Promise<CustomerTrust> {
  const { data } = await api.get<CustomerTrust>(`/customers/${id}/trust`);
  return data;
}

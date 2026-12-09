import { api } from "./api";
import type { AssignableRole, CommissionType, Employee, EmployeeStatus, Payroll } from "../types";

export async function listEmployees(): Promise<Employee[]> {
  const { data } = await api.get<Employee[]>("/employees");
  return data;
}

export async function inviteEmployee(payload: {
  name: string;
  email: string;
  phone?: string | null;
  password: string;
  role: AssignableRole;
  locationId?: string | null;
}): Promise<Employee> {
  const { data } = await api.post<Employee>("/employees", payload);
  return data;
}

export async function updateEmployee(
  id: string,
  payload: {
    role?: AssignableRole;
    status?: EmployeeStatus;
    locationId?: string | null;
    baseSalary?: number;
    commissionType?: CommissionType;
    commissionPercent?: number;
  },
): Promise<Employee> {
  const { data } = await api.put<Employee>(`/employees/${id}`, payload);
  return data;
}

/** Owner gives the employee a temporary password; they set their own on next sign-in. */
export async function resetEmployeePassword(id: string, password: string): Promise<void> {
  await api.post(`/employees/${id}/password`, { password });
}

export async function deleteEmployee(id: string): Promise<void> {
  await api.delete(`/employees/${id}`);
}

/** Salary + commission for a month ("2026-11"). */
export async function getPayroll(month: string): Promise<Payroll> {
  const { data } = await api.get<Payroll>("/employees/payroll", { params: { month } });
  return data;
}

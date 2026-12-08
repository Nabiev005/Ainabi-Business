/** OWNER = Админ (ээси), ADMIN = Менеджер, ACCOUNTANT = Бухгалтер, CASHIER = Сатуучу, REGISTRAR = Регистратор. */
export type Role = "OWNER" | "ADMIN" | "ACCOUNTANT" | "CASHIER" | "REGISTRAR";
/** Roles the owner can give an employee. */
export const ASSIGNABLE_ROLES = ["ADMIN", "ACCOUNTANT", "CASHIER", "REGISTRAR"] as const;
export type AssignableRole = (typeof ASSIGNABLE_ROLES)[number];
/** Mirrors backend/src/config/permissions.ts — the server sends each
 * session's list, so the frontend never decides access on its own. */
export type Permission =
  | "reports.view"
  | "costs.view"
  | "pos.sell"
  | "sales.view"
  | "sales.return"
  | "returns.view"
  | "stock.stale"
  | "discounts.unlimited"
  | "sales.kit"
  | "prices.wholesale"
  | "shifts.use"
  | "shifts.viewAll"
  | "repairs.manage"
  | "reservations.manage"
  | "products.view"
  | "products.manage"
  | "stock.view"
  | "stock.adjust"
  | "stock.receive"
  | "stock.inventory"
  | "labels.print"
  | "customers.view"
  | "customers.manage"
  | "customers.delete"
  | "crm.settings"
  | "debts.view"
  | "debts.create"
  | "debts.collect"
  | "suppliers.view"
  | "suppliers.manage"
  | "suppliers.delete"
  | "suppliers.finance"
  | "expenses.view"
  | "expenses.manage"
  | "employees.manage"
  | "tasks.manage"
  | "analytics.view"
  | "assistant.use"
  | "wholesale.buy"
  | "wholesale.sell"
  | "pipeline.view"
  | "pipeline.move"
  | "pipeline.configure"
  | "settings.business"
  | "settings.products";
export type EmployeeStatus = "ACTIVE" | "INACTIVE";
export type PaymentMethod = "CASH" | "CARD" | "QR" | "DEBT";
export type ProductUnit = "PIECE" | "KG" | "GRAM" | "LITER" | "METER" | "PACK" | "BOX";
export type ProductStatus = "ACTIVE" | "ARCHIVED";
export type StockStatus = "OK" | "LOW" | "OUT";
export type StockMovementType = "IN" | "OUT" | "SALE" | "ADJUSTMENT" | "WRITE_OFF" | "RETURN" | "TRANSFER";
export type DebtStatus = "OPEN" | "PARTIAL" | "PAID";
export type ExpenseCategory = "RENT" | "SALARY" | "PURCHASE" | "TRANSPORT" | "UTILITIES" | "ADVERTISING" | "OTHER";
export type DashboardRange = "today" | "7d" | "30d" | "month";

export type AuthProvider = "PASSWORD" | "GOOGLE";

export interface User {
  id: string;
  name: string;
  email: string;
  phone: string | null;
  avatarUrl: string | null;
  provider: AuthProvider;
  /** false for a Google-only account that never set a password. */
  hasPassword?: boolean;
  /** The owner chose this password — the person must set their own first. */
  mustChangePassword?: boolean;
  /** false = a new sign-up that hasn't clicked the confirmation link yet. */
  emailVerified?: boolean;
}

export type ProductFieldType = "text" | "number" | "select" | "boolean" | "date";
export type AttributeValue = string | number | boolean;

/** One of the business's own product fields (brand, RAM, size...). */
export interface ProductFieldDef {
  key: string;
  label: string;
  type: ProductFieldType;
  options?: string[];
  required: boolean;
  showInList: boolean;
}

/** Optional modules a business can switch on (Settings → product setup). */
export interface BusinessModules {
  trackSerials: boolean;
  trackWarranty: boolean;
  trackExpiry: boolean;
  enableRepairs: boolean;
  requireShift: boolean;
  weightBarcodes: boolean;
  checkPrescription: boolean;
}

export interface BusinessTemplate {
  id: string;
  name: string;
  description: string;
  icon: string;
  trackSerials: boolean;
  trackWarranty: boolean;
  trackExpiry: boolean;
  enableRepairs: boolean;
  weightBarcodes: boolean;
  checkPrescription: boolean;
  categories: string[];
  fields: ProductFieldDef[];
}

export interface Business {
  id: string;
  name: string;
  currency: string;
  phone?: string | null;
  address?: string | null;
  qrPaymentInfo?: string | null;
  /** Max discount (% of the receipt) a seller may give; owner/manager are unlimited. */
  maxDiscountPercent?: number;
  /** Loyalty points: earn bonusPercent of what is paid, spend up to bonusMaxSpendPercent of a receipt. */
  bonusEnabled?: boolean;
  /** Arrives as a decimal string from the API. */
  bonusPercent?: number | string;
  bonusMaxSpendPercent?: number;
  /** Som for a customer who brings a new one (paid on the newcomer's first paid sale). */
  referralBonus?: number | string;
  businessType?: string;
  productFields?: ProductFieldDef[];
  trackSerials?: boolean;
  trackWarranty?: boolean;
  trackExpiry?: boolean;
  enableRepairs?: boolean;
  requireShift?: boolean;
  weightBarcodes?: boolean;
  checkPrescription?: boolean;
}

export interface Session {
  user: User;
  business: Business;
  role: Role;
  permissions: Permission[];
  subscription?: import("../services/billing.service").SubscriptionInfo;
  /** Platform owner — sees the Platform panel, never locked out. */
  isPlatformAdmin?: boolean;
  employeeId: string;
  /** The employee's own branch (null = the default one). */
  locationId?: string | null;
}

export interface AuthResponse {
  accessToken: string;
  session: Session;
}

export interface Category {
  id: string;
  name: string;
  _count?: { products: number };
}

export interface Product {
  id: string;
  name: string;
  /** Where the product is in the business's pipeline (null = no stage). */
  stage?: { id: string; name: string; color: string; blocksSale: boolean } | null;
  sku: string | null;
  barcode: string | null;
  categoryId: string | null;
  categoryName: string | null;
  purchasePrice: number;
  salePrice: number;
  profit: number;
  marginPercent: number;
  quantity: number;
  minQuantity: number;
  unit: ProductUnit;
  imageUrl: string | null;
  description: string | null;
  attributes: Record<string, AttributeValue>;
  requiresSerial: boolean;
  warrantyMonths: number | null;
  prescriptionRequired: boolean;
  scaleCode: string | null;
  wholesalePrice: number | null;
  /** Set = priced in dollars; som prices follow the USD rate. */
  usdPurchasePrice?: number | null;
  usdSalePrice?: number | null;
  variantGroupId: string | null;
  variantGroupName: string | null;
  variantLabel: string | null;
  packages: ProductPackage[];
  /** Stock at the branch asked for (only when a locationId was passed). */
  locationQuantity?: number;
  /** Of that, held for reservations — not for sale. */
  locationReserved?: number;
  status: ProductStatus;
  stockStatus: StockStatus;
  createdAt: string;
  updatedAt: string;
}

export interface ProductPackage {
  id?: string;
  name: string;
  factor: number;
  barcode: string | null;
  salePrice: number | null;
}

/** What a scanned code resolved to, beyond the product itself. */
export interface ScanInfo {
  packageId: string | null;
  packageName: string | null;
  factor: number;
  /** Weight read from a scale label. */
  quantity: number | null;
  /** The code was a unit's IMEI / serial number. */
  serial?: string | null;
}

export type ScannedProduct = Product & { scan: ScanInfo | null };

export interface VariantDimension {
  name: string;
  values: string[];
}

export interface VariantGroup {
  id: string;
  name: string;
  dimensions: VariantDimension[];
  variants: Product[];
}

export type UnitCondition = "NEW" | "OPEN_BOX" | "USED";

/** A unit's own state — used goods differ unit to unit. */
export interface SerialUnitDetails {
  condition: UnitCondition | null;
  batteryHealth: number | null;
  ssdHealth: number | null;
  defects: string | null;
}

export interface ProductSerialUnit extends SerialUnitDetails {
  id: string;
  serial: string;
  status: "IN_STOCK" | "SOLD";
  createdAt: string;
  soldAt: string | null;
  photoCount: number;
}

export interface SerialUnitWithPhotos extends Omit<ProductSerialUnit, "photoCount"> {
  photos: string[];
}

export interface ProductBatch {
  id: string;
  batchNumber: string | null;
  expiryDate: string | null;
  initialQuantity: number;
  quantity: number;
  createdAt: string;
}

export interface ExpiringBatch {
  id: string;
  productId: string;
  productName: string;
  unit: ProductUnit;
  batchNumber: string | null;
  expiryDate: string | null;
  quantity: number;
  value: number;
  expired: boolean;
  daysLeft: number | null;
}

export interface ImportResult {
  created: number;
  updated: number;
  skipped: number;
  errors: { row: number; message: string }[];
}

export interface Location {
  id: string;
  name: string;
  address: string | null;
  isDefault: boolean;
  archived: boolean;
  employeeCount: number;
  stockQuantity: number;
}

export interface Paginated<T> {
  items: T[];
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
}

export interface Customer {
  id: string;
  name: string;
  phone: string | null;
  notes: string | null;
  isWholesale: boolean;
  /** Who recommended this customer ("Ким алып келди"). */
  referredById?: string | null;
  bonusBalance: number;
  purchaseCount: number;
  totalSpent: number;
  debt: number;
  lastPurchaseAt: string | null;
  createdAt: string;
}

export interface CustomerDetail extends Pick<Customer, "id" | "name" | "phone" | "notes" | "createdAt" | "isWholesale" | "bonusBalance"> {
  referredBy?: { id: string; name: string } | null;
  referralsCount?: number;
  bonusHistory: { id: string; type: "EARN" | "SPEND" | "RETURN" | "ADJUST" | "REFERRAL"; amount: number; saleId: string | null; saleNumber: number | null; createdAt: string }[];
  sales: {
    id: string;
    total: number;
    paymentMethod: PaymentMethod;
    createdAt: string;
    items: {
      productName: string;
      quantity: number;
      price: number;
      serialNumbers: string[];
      warrantyUntil: string | null;
    }[];
  }[];
  debts: { id: string; totalAmount: number; paidAmount: number; remainingAmount: number; status: DebtStatus; comment: string | null; createdAt: string; payments: { id: string; amount: number; method: PaymentMethod; createdAt: string }[] }[];
}

export interface SaleListItem {
  id: string;
  number: number | null;
  total: number;
  discount: number;
  returnedTotal: number;
  paymentMethod: PaymentMethod;
  status: string;
  customerName: string | null;
  cashierName: string;
  itemCount: number;
  createdAt: string;
}

export interface SerialLookupResult {
  serial: string;
  /** null when the unit is on the shelf (inStock). */
  saleId: string | null;
  saleNumber: number | null;
  saleStatus: string;
  returned: boolean;
  inStock: boolean;
  productId: string;
  productName: string;
  price: number;
  warrantyUntil: string | null;
  customer: { id: string; name: string; phone: string | null } | null;
  cashierName: string | null;
  soldAt: string | null;
}

export interface SaleDetailItem {
  id: string;
  productId: string;
  productName: string;
  unit: ProductUnit;
  quantity: number;
  price: number;
  total: number;
  packageName: string | null;
  packageQuantity: number | null;
  returnedQuantity: number;
  serialNumbers: string[];
  returnedSerials: string[];
  warrantyUntil: string | null;
  /** Set on a kit line ("Комплект"): the main line it went free with. */
  kitParentId: string | null;
}

export interface SaleDetail {
  id: string;
  number: number | null;
  subtotal: number;
  discount: number;
  total: number;
  returnedTotal: number;
  bonusUsed: number;
  bonusEarned: number;
  /** Added on top at the till (assembly, a service...), already in total. */
  surcharge: number;
  surchargeNote: string | null;
  /** Part of `total` paid with the customer's old device. */
  tradeIn?: { amount: number; productId: string | null; productName: string | null; serial: string | null } | null;
  /** Money received or owed: total less the trade-in. */
  paid?: number;
  /** Installment sale (рассрочка): markup is already in total. */
  installment: { months: number; ratePercent: number; markup: number; downPayment: number; monthly: number; firstDueDate: string | null } | null;
  paymentMethod: PaymentMethod;
  priceLevel: "RETAIL" | "WHOLESALE";
  status: string;
  customer: { id: string; name: string; phone: string | null; bonusBalance?: number } | null;
  cashierName: string;
  locationName: string | null;
  items: SaleDetailItem[];
  returns: {
    id: string;
    total: number;
    refundMethod: PaymentMethod;
    reason: string | null;
    employeeName: string;
    createdAt: string;
    items: { productName: string; quantity: number; total: number; serialNumbers: string[] }[];
  }[];
  createdAt: string;
}

export interface PurchaseReceiptListItem {
  id: string;
  number: number;
  type: "PURCHASE" | "TRADE_IN";
  supplierName: string | null;
  sellerName: string | null;
  docNumber: string | null;
  locationName: string | null;
  employeeName: string;
  total: number;
  paidAmount: number;
  itemCount: number;
  createdAt: string;
}

export interface PurchaseReceiptDetail {
  id: string;
  number: number;
  type: "PURCHASE" | "TRADE_IN";
  supplier: { id: string; name: string } | null;
  customer: { id: string; name: string } | null;
  sellerName: string | null;
  docNumber: string | null;
  locationName: string | null;
  employeeName: string;
  total: number;
  paidAmount: number;
  paymentMethod: PaymentMethod | null;
  supplierDebtId: string | null;
  comment: string | null;
  createdAt: string;
  items: {
    id: string;
    productId: string;
    productName: string;
    barcode: string | null;
    salePrice: number;
    unit: ProductUnit;
    quantity: number;
    purchasePrice: number;
    total: number;
    batchNumber: string | null;
    expiryDate: string | null;
    serialNumbers: string[];
  }[];
}

export interface InventoryCountListItem {
  id: string;
  number: number;
  locationName: string | null;
  employeeName: string;
  itemsCount: number;
  shortageValue: number;
  surplusValue: number;
  comment: string | null;
  createdAt: string;
}

export interface InventoryCountDetail extends Omit<InventoryCountListItem, "itemsCount"> {
  items: { productId: string; productName: string; unit: ProductUnit; expectedQty: number; countedQty: number; difference: number; costPrice: number }[];
}

export type RepairStatus = "RECEIVED" | "IN_PROGRESS" | "READY" | "DELIVERED" | "CANCELLED";

export interface RepairOrder {
  id: string;
  number: number;
  customerId: string | null;
  customerName: string;
  customerPhone: string | null;
  device: string;
  serial: string | null;
  problem: string;
  notes: string | null;
  estimatedPrice: number | null;
  prepayment: number;
  finalPrice: number | null;
  dueAmount: number;
  paymentMethod: PaymentMethod | null;
  status: RepairStatus;
  employeeName: string;
  createdAt: string;
  updatedAt: string;
  deliveredAt: string | null;
}

export interface CashShiftBreakdown {
  openingCash: number;
  cashSales: number;
  cardSales: number;
  qrSales: number;
  debtSales: number;
  salesCount: number;
  cashRefunds: number;
  debtPaymentsCash: number;
  repairCash: number;
  purchasesCash: number;
  cashIn: number;
  cashOut: number;
}

export interface CashShift {
  id: string;
  status: "OPEN" | "CLOSED";
  employeeName: string | null;
  locationName: string | null;
  openedAt: string;
  closedAt: string | null;
  note: string | null;
  breakdown: CashShiftBreakdown;
  expectedCash: number;
  countedCash: number | null;
  difference: number | null;
  movements: { id: string; type: "IN" | "OUT"; amount: number; reason: string | null; createdAt: string }[];
}

export interface CashShiftListItem {
  id: string;
  status: "OPEN" | "CLOSED";
  employeeName: string;
  openedAt: string;
  closedAt: string | null;
  openingCash: number;
  expectedCash: number | null;
  countedCash: number | null;
  difference: number | null;
}

export interface DashboardAlerts {
  modules: { trackExpiry: boolean; enableRepairs: boolean; requireShift: boolean };
  expiringBatches: { id: string; productName: string; unit: ProductUnit; quantity: number; expiryDate: string | null; daysLeft: number | null }[];
  expiredCount: number;
  readyRepairs: number;
  activeRepairs: number;
  openShift: { id: string; openedAt: string } | null;
  lowStockCount: number;
}

export interface Debt {
  id: string;
  customerId: string;
  customerName: string;
  customerPhone: string | null;
  totalAmount: number;
  paidAmount: number;
  remainingAmount: number;
  status: DebtStatus;
  comment: string | null;
  createdAt: string;
  saleId: string | null;
  installmentsCount: number;
  /** Next unpaid due date ("YYYY-MM-DD") and what's left of it. */
  nextDueDate: string | null;
  nextDueAmount: number | null;
  overdueAmount: number;
  daysOverdue: number;
  needsReminder: boolean;
  lastRemindedAt: string | null;
}

export type InstallmentState = "PAID" | "PARTIAL" | "OVERDUE" | "DUE_SOON" | "UPCOMING";

export interface DebtDetail extends Debt {
  dueDate: string | null;
  schedule: { dueDate: string; amount: number; paid: number; state: InstallmentState }[];
  payments: { id: string; amount: number; method: PaymentMethod; comment: string | null; createdAt: string }[];
}

/** One due date, an installment plan, or nothing. */
export interface DebtSchedulePayload {
  dueDate?: string | null;
  installments?: { count: number; firstDueDate: string; intervalMonths: number } | null;
}

export interface Supplier {
  id: string;
  name: string;
  phone: string | null;
  address: string | null;
  totalPurchased: number;
  debt: number;
  lastDeliveryAt: string | null;
  createdAt: string;
}

export interface SupplierDebtPayment {
  id: string;
  amount: number;
  method: PaymentMethod;
  createdAt: string;
}

export interface SupplierDebt {
  id: string;
  totalAmount: number;
  paidAmount: number;
  remainingAmount: number;
  status: DebtStatus;
  comment: string | null;
  createdAt: string;
  payments: SupplierDebtPayment[];
}

export interface SupplierDetail {
  id: string;
  name: string;
  phone: string | null;
  address: string | null;
  createdAt: string;
  deliveries: {
    id: string;
    productName: string;
    quantity: number;
    purchasePrice: number | null;
    total: number | null;
    createdAt: string;
  }[];
  debts: SupplierDebt[];
}

export interface Expense {
  id: string;
  category: ExpenseCategory;
  amount: number;
  comment: string | null;
  addedBy: string;
  createdAt: string;
}

export interface Employee {
  id: string;
  name: string;
  email: string;
  phone: string | null;
  role: Role;
  status: EmployeeStatus;
  locationId: string | null;
  locationName: string | null;
  /** Pay: fixed monthly salary + percent of sales or profit. */
  baseSalary?: number;
  commissionType?: CommissionType;
  commissionPercent?: number;
  lastLoginAt: string | null;
  createdAt: string;
}

export type CommissionType = "NONE" | "SALES" | "PROFIT";

export interface PayrollRow {
  employeeId: string;
  name: string;
  role: Role;
  salesCount: number;
  revenue: number;
  profit: number;
  commissionType: CommissionType;
  commissionPercent: number;
  commission: number;
  baseSalary: number;
  toPay: number;
}

export interface Payroll {
  month: string;
  rows: PayrollRow[];
  totals: { revenue: number; commission: number; baseSalary: number; toPay: number };
}

export interface StockMovement {
  id: string;
  productName: string;
  type: StockMovementType;
  quantity: number;
  purchasePrice: number | null;
  supplierName: string | null;
  employeeName: string | null;
  locationName: string | null;
  toLocationName: string | null;
  comment: string | null;
  createdAt: string;
}

export interface DashboardKpi {
  revenue: { value: number; changePercent: number };
  netProfit: { value: number; changePercent: number };
  salesCount: { value: number; changePercent: number };
  avgCheck: { value: number; changePercent: number };
  stockQuantity: { value: number };
  totalDebt: { value: number };
}

export interface DashboardSummary {
  range: DashboardRange;
  kpi: DashboardKpi;
}

export interface SalesDynamicsPoint {
  date: string;
  label: string;
  sales: number;
  expenses: number;
}

export interface TopProduct {
  productId: string;
  name: string;
  categoryName: string | null;
  soldQuantity: number;
  revenue: number;
}

export interface LowStockProduct {
  id: string;
  name: string;
  quantity: number;
  minQuantity: number;
  unit: ProductUnit;
  status: "LOW" | "OUT";
}

import { Prisma } from "@prisma/client";
import { prisma } from "../config/prisma";
import { ApiError } from "../utils/ApiError";
import { toNumber, round2 } from "../utils/money";
import { changeStock, consumeBatches, findOpenShift, getDefaultLocation, nextNumber, resolveLocationId } from "../utils/stockLedger";
import { CreateReturnInput, CreateSaleInput, SaleQuery } from "../validators/sale.validator";
import { hasPermission, Role } from "../config/permissions";
import { businessHas } from "../config/plans";
import { consumeForSale, expireDue } from "./reservation.service";
import { addMonthsToDay, buildSchedule } from "./installments";
import { dayKey } from "../utils/dateRange";

function addMonths(date: Date, months: number) {
  const result = new Date(date);
  result.setMonth(result.getMonth() + months);
  return result;
}

// ---------------------------------------------------------------------------
// Create sale
// ---------------------------------------------------------------------------

/** `agreedPrices` (product id → price of one base unit) is for sales whose
 * price was fixed earlier, e.g. a wholesale order; never taken from a request. */
export async function createSale(
  businessId: string,
  employeeId: string,
  role: Role,
  input: CreateSaleInput,
  agreedPrices?: Map<string, number>,
) {
  // Offline till retrying a sale it already sent: answer with that sale.
  if (input.clientRef) {
    const known = await prisma.sale.findUnique({ where: { businessId_clientRef: { businessId, clientRef: input.clientRef } }, select: { id: true } });
    if (known) return getSale(businessId, known.id);
  }
  const productIds = [...new Set(input.items.map((i) => i.productId))];
  const [products, business] = await Promise.all([
    prisma.product.findMany({ where: { id: { in: productIds }, businessId }, include: { packages: true, stage: true } }),
    prisma.business.findUniqueOrThrow({ where: { id: businessId } }),
  ]);

  if (products.length !== productIds.length) {
    throw ApiError.badRequest("Тандалган товарлардын айрымдары табылган жок.");
  }
  const productMap = new Map(products.map((p) => [p.id, p]));

  // Product pipeline: goods still in a "not for sale" stage (e.g. being checked) stay off the till.
  const blocked = products.find((p) => p.stage?.blocksSale);
  if (blocked) {
    throw ApiError.badRequest(`"${blocked.name}" азырынча "${blocked.stage!.name}" этабында — сатууга болбойт.`);
  }

  const customer = input.customerId ? await prisma.customer.findFirst({ where: { id: input.customerId, businessId } }) : null;
  if (input.customerId && !customer) throw ApiError.notFound("Кардар табылган жок.");
  if (input.priceLevel === "WHOLESALE" && !customer?.isWholesale && !hasPermission(role, "prices.wholesale")) {
    throw ApiError.forbidden("Оптом баа «оптом кардар» деп белгиленген кардарга гана берилет.");
  }

  const shift = await findOpenShift(prisma, businessId, employeeId);
  // An offline sale already happened: it joins the open shift if there is one.
  if (business.requireShift && !shift && !input.offline) {
    throw ApiError.badRequest("Адегенде кассалык сменаны ачыңыз.");
  }

  if (business.checkPrescription && !input.prescriptionConfirmed && products.some((p) => p.prescriptionRequired)) {
    throw ApiError.badRequest("Рецепт менен берилүүчү товар бар. Рецептти текшерип, ырастаңыз.");
  }

  const locationId = await resolveLocationId(prisma, businessId, { locationId: input.locationId, employeeId });

  // IMEI / serial numbers: exactly one per unit for products that require
  // them, never repeated within the sale.
  const seenSerials = new Set<string>();
  const now = new Date();
  const wholesale = input.priceLevel === "WHOLESALE";
  let subtotal = 0;
  let costTotal = 0;

  // Kit lines ("Комплект"): free accessories hung on a main line of this sale.
  const hasKit = input.items.some((i) => i.kitOf != null);
  if (hasKit && !hasPermission(role, "sales.kit")) {
    throw ApiError.forbidden("Комплект кошууга укугуңуз жок.");
  }
  input.items.forEach((item, index) => {
    if (item.kitOf == null) return;
    const main = input.items[item.kitOf];
    if (item.kitOf === index || !main || main.kitOf != null) {
      throw ApiError.badRequest("Комплект туура эмес товарга байланган.");
    }
  });

  const lines = input.items.map((item) => {
    const product = productMap.get(item.productId)!;
    const isKit = item.kitOf != null;
    const pkg = item.packageId ? product.packages.find((p) => p.id === item.packageId) : null;
    if (item.packageId && !pkg) throw ApiError.badRequest("Таңгак табылган жок.");

    let serials: string[] = [];
    // Kit accessories are counted, not tracked unit by unit (owner's call):
    // no serial asked, but one given is still recorded and marked sold.
    const kitLine = item.kitOf != null;
    if (product.requiresSerial && (!kitLine || item.serialNumbers?.length)) {
      serials = (item.serialNumbers ?? []).map((s) => s.trim().toUpperCase()).filter(Boolean);
      const countOk = kitLine ? serials.length <= item.quantity : serials.length === item.quantity;
      if (pkg || !Number.isInteger(item.quantity) || !countOk) {
        throw ApiError.badRequest(`"${product.name}" үчүн ар бир даанага IMEI/сериялык номер жазыңыз.`);
      }
      for (const serial of serials) {
        if (seenSerials.has(serial)) throw ApiError.badRequest(`"${serial}" номери кайталанып жатат.`);
        seenSerials.add(serial);
      }
    }

    const factor = pkg ? toNumber(pkg.factor) : 1;
    const baseQuantity = Math.round(item.quantity * factor * 1000) / 1000;
    const unitPrice =
      agreedPrices?.get(product.id) ??
      (wholesale && product.wholesalePrice !== null ? toNumber(product.wholesalePrice) : toNumber(product.salePrice));
    // Price of one *sold* unit (a package, or one base unit).
    // A kit accessory goes out free; its cost still counts below.
    const price = isKit
      ? 0
      : pkg
        ? !wholesale && pkg.salePrice !== null
          ? toNumber(pkg.salePrice)
          : round2(unitPrice * factor)
        : unitPrice;
    const costPrice = toNumber(product.purchasePrice);
    const total = round2(price * item.quantity);
    const lineCost = round2(costPrice * baseQuantity);
    subtotal = round2(subtotal + total);
    costTotal = round2(costTotal + lineCost);

    return {
      product,
      baseQuantity,
      kitOf: item.kitOf ?? null,
      data: {
        productId: product.id,
        quantity: baseQuantity,
        price,
        costPrice,
        total,
        serialNumbers: serials,
        warrantyUntil: product.warrantyMonths ? addMonths(now, product.warrantyMonths) : null,
        packageName: pkg?.name ?? null,
        packageQuantity: pkg ? item.quantity : null,
      },
    };
  });

  const discount = round2(Math.min(input.discount, subtotal));
  // Sellers are capped (owner sets the limit); owner/manager aren't.
  if (discount > 0 && !hasPermission(role, "discounts.unlimited")) {
    const maxDiscount = round2((subtotal * business.maxDiscountPercent) / 100);
    if (discount > maxDiscount + 0.005) {
      throw ApiError.badRequest(`Скидка лимиттен ашты: эң көп ${business.maxDiscountPercent}% (${maxDiscount} сом).`);
    }
  }
  // A surcharge (assembly, a service...) goes on top; nobody caps it — it only raises the price.
  const surcharge = round2(input.surcharge);
  const payable = round2(Math.max(0, subtotal - discount) + surcharge);

  // Loyalty points: spend up to the owner's share of the receipt, earn a
  // percent of what is actually paid (not on credit or wholesale prices).
  const bonusOn = business.bonusEnabled && businessHas(business, "loyalty");
  const bonusUsed = round2(input.bonusUsed);
  if (bonusUsed > 0) {
    if (!bonusOn || !customer) throw ApiError.badRequest("Бонус менен төлөө үчүн кардарды тандаңыз.");
    const maxSpend = Math.floor((payable * business.bonusMaxSpendPercent) / 100);
    if (bonusUsed > maxSpend + 0.005) throw ApiError.badRequest(`Бонус менен эң көп ${maxSpend} сом төлөсө болот.`);
  }
  let total = round2(payable - bonusUsed);

  // Trade-in: the customer's old device pays part of the bill. `total` stays
  // the revenue; only `total − tradeInAmount` is money (drawer, debt, bonus).
  const tradeIn = input.tradeIn ?? null;
  const tradeInAmount = tradeIn ? round2(tradeIn.price) : 0;
  if (tradeInAmount > total + 0.005) throw ApiError.badRequest("Trade-in баасы сатуунун суммасынан ашпашы керек.");
  const tradeInSerial = tradeIn?.serial && business.trackSerials ? tradeIn.serial.trim().toUpperCase() : null;
  const tradeInProduct = tradeIn?.productId ? await prisma.product.findFirst({ where: { id: tradeIn.productId, businessId } }) : null;
  if (tradeIn?.productId && !tradeInProduct) throw ApiError.badRequest("Trade-in товары табылган жок.");

  // Installment (рассрочка): what's left after the down payment is financed
  // and gets the markup; it's paid back monthly through the sale's debt.
  let installment: { months: number; rate: number; markup: number; downPayment: number; schedule: { dueDate: string; amount: number; position: number }[] } | null = null;
  if (input.installment) {
    const { months, ratePercent, firstDueDate } = input.installment;
    const downPayment = round2(input.installment.downPayment);
    if (downPayment >= total - tradeInAmount) throw ApiError.badRequest("Алгачкы төлөм жалпы суммадан аз болушу керек.");
    const financed = round2(total - tradeInAmount - downPayment);
    const markup = Math.round((financed * ratePercent) / 100);
    total = round2(total + markup);
    const today = dayKey(new Date());
    const first = firstDueDate || addMonthsToDay(today, 1);
    if (first <= today) throw ApiError.badRequest("Биринчи төлөмдүн күнү бүгүндөн кийин болушу керек.");
    const monthly = buildSchedule(round2(financed + markup), months, first, 1);
    installment = {
      months,
      rate: ratePercent,
      markup,
      downPayment,
      // The down payment is the plan's first line (already paid), so paid
      // amounts keep covering installments in date order.
      schedule: [...(downPayment > 0 ? [{ dueDate: today, amount: downPayment }] : []), ...monthly].map((p, position) => ({ ...p, position })),
    };
  }
  const earnsBonus = bonusOn && !!customer && input.paymentMethod !== "DEBT" && input.priceLevel === "RETAIL";
  const bonusEarned = earnsBonus ? Math.floor(((total - tradeInAmount) * toNumber(business.bonusPercent)) / 100) : 0;

  if (input.paymentMethod === "DEBT" && !input.customerId) {
    throw ApiError.badRequest("Карызга сатуу үчүн кардар талап кылынат.");
  }

  // Reservations past their date give their goods back before we count stock.
  await expireDue(businessId);

  const sale = await prisma.$transaction(
    async (tx) => {
      // Selling a reservation: release what it held, then sell as usual.
      if (input.reservationId) await consumeForSale(tx, businessId, input.reservationId);

      // Serials: a known unit must be in stock (and be this product); an
      // unknown one is registered as sold right away (shops that don't
      // enter IMEIs at receiving still get duplicate protection).
      const serialOwners = new Map<string, string>();
      for (const line of lines) for (const s of line.data.serialNumbers) serialOwners.set(s, line.product.id);
      if (serialOwners.size > 0) {
        const known = await tx.productSerial.findMany({ where: { businessId, serial: { in: [...serialOwners.keys()] } } });
        for (const unit of known) {
          if (unit.status === "SOLD") throw ApiError.conflict(`"${unit.serial}" номери мурун сатылган.`);
          if (unit.productId !== serialOwners.get(unit.serial)) {
            throw ApiError.badRequest(`"${unit.serial}" номери башка товарга таандык.`);
          }
        }
      }

      // The trade-in device's product: the one picked, or a new one made now.
      const tradeInProductId = !tradeIn
        ? null
        : (tradeInProduct?.id ??
          (
            await tx.product.create({
              data: {
                businessId,
                name: tradeIn.name!.trim(),
                purchasePrice: tradeInAmount,
                salePrice: tradeIn.salePrice ?? tradeInAmount,
                quantity: 0,
                requiresSerial: !!tradeInSerial,
              },
            })
          ).id);

      const number = await nextNumber(tx, businessId, "saleCounter");
      const sale = await tx.sale.create({
        data: {
          businessId,
          employeeId,
          customerId: input.customerId || null,
          subtotal,
          discount,
          total,
          costTotal,
          paymentMethod: input.paymentMethod,
          number,
          locationId,
          shiftId: shift?.id ?? null,
          priceLevel: input.priceLevel,
          bonusUsed,
          bonusEarned,
          surcharge,
          surchargeNote: surcharge > 0 ? input.surchargeNote || null : null,
          installmentMonths: installment?.months ?? null,
          installmentRate: installment?.rate ?? null,
          installmentMarkup: installment?.markup ?? 0,
          downPayment: installment?.downPayment ?? 0,
          tradeInAmount,
          tradeInProductId,
          tradeInSerial,
          clientRef: input.clientRef || null,
          offline: input.offline,
          ...(input.offline && input.soldAt ? { createdAt: new Date(input.soldAt) } : {}),
        },
      });

      // Main lines first, so each kit line can point at its main line's id.
      const itemIds: string[] = [];
      for (const [index, line] of lines.entries()) {
        if (line.kitOf !== null) continue;
        itemIds[index] = (await tx.saleItem.create({ data: { ...line.data, saleId: sale.id } })).id;
      }
      for (const line of lines) {
        if (line.kitOf === null) continue;
        await tx.saleItem.create({ data: { ...line.data, saleId: sale.id, kitParentId: itemIds[line.kitOf] } });
      }

      if (input.reservationId) await tx.reservation.update({ where: { id: input.reservationId }, data: { saleId: sale.id } });

      if (customer && bonusUsed > 0) {
        const { count } = await tx.customer.updateMany({
          where: { id: customer.id, bonusBalance: { gte: bonusUsed } },
          data: { bonusBalance: { decrement: bonusUsed } },
        });
        if (count === 0) throw ApiError.badRequest("Кардардын бонусу жетишсиз.");
        await tx.bonusTransaction.create({ data: { businessId, customerId: customer.id, saleId: sale.id, type: "SPEND", amount: -bonusUsed } });
      }
      // "Ким алып келди": the recommender's bonus, once, on the newcomer's first paid sale.
      const referralBonus = toNumber(business.referralBonus);
      if (customer?.referredById && !customer.referralRewardedAt && bonusOn && referralBonus > 0 && input.paymentMethod !== "DEBT") {
        const { count } = await tx.customer.updateMany({ where: { id: customer.id, referralRewardedAt: null }, data: { referralRewardedAt: now } });
        if (count === 1) {
          await tx.customer.update({ where: { id: customer.referredById }, data: { bonusBalance: { increment: referralBonus } } });
          await tx.bonusTransaction.create({
            data: { businessId, customerId: customer.referredById, saleId: sale.id, type: "REFERRAL", amount: referralBonus },
          });
        }
      }
      if (customer && bonusEarned > 0) {
        await tx.customer.update({ where: { id: customer.id }, data: { bonusBalance: { increment: bonusEarned } } });
        await tx.bonusTransaction.create({ data: { businessId, customerId: customer.id, saleId: sale.id, type: "EARN", amount: bonusEarned } });
      }

      for (const [serial, productId] of serialOwners) {
        const { count } = await tx.productSerial.updateMany({
          where: { businessId, serial, status: "IN_STOCK" },
          data: { status: "SOLD", saleId: sale.id, soldAt: now },
        });
        if (count === 0) {
          // Not registered before — a concurrent sale of the same unit
          // trips the (businessId, serial) unique index here.
          const exists = await tx.productSerial.findUnique({ where: { businessId_serial: { businessId, serial } } });
          if (exists) throw ApiError.conflict(`"${serial}" номери мурун сатылган.`);
          await tx.productSerial.create({ data: { businessId, productId, serial, status: "SOLD", saleId: sale.id, soldAt: now } });
        }
      }

      for (const line of lines) {
        await changeStock(tx, {
          businessId,
          productId: line.product.id,
          locationId,
          delta: -line.baseQuantity,
          // Offline, the goods were already handed over: record it even if
          // stock now reads short (another till sold the last one meanwhile).
          requireAvailable: !input.offline,
        });
        if (business.trackExpiry) await consumeBatches(tx, line.product.id, line.baseQuantity);
        await tx.stockMovement.create({
          data: {
            businessId,
            productId: line.product.id,
            type: "SALE",
            quantity: line.baseQuantity,
            saleId: sale.id,
            employeeId,
            locationId,
            comment: `Сатуу №${number}`,
          },
        });
      }

      if (tradeIn && tradeInProductId) {
        await addTradeInUnit(tx, { businessId, employeeId, locationId, saleId: sale.id, number, productId: tradeInProductId, amount: tradeInAmount, serial: tradeInSerial, unit: tradeIn });
      }

      if (input.paymentMethod === "DEBT" && input.customerId) {
        const paid = installment?.downPayment ?? 0;
        const debt = await tx.debt.create({
          data: {
            businessId,
            customerId: input.customerId,
            saleId: sale.id,
            totalAmount: round2(total - tradeInAmount),
            paidAmount: paid,
            remainingAmount: round2(total - tradeInAmount - paid),
            status: paid > 0 ? "PARTIAL" : "OPEN",
            comment: installment ? `Сатуу №${number}, рассрочка ${installment.months} ай` : `Сатуу №${number}`,
            installments: installment ? { create: installment.schedule } : undefined,
          },
        });
        // The down payment is money in the till today (counted in the cash shift).
        if (installment && paid > 0) {
          await tx.debtPayment.create({
            data: {
              debtId: debt.id,
              amount: paid,
              method: input.installment!.downPaymentMethod,
              comment: "Алгачкы төлөм",
              shiftId: shift?.id ?? null,
            },
          });
        }
      }

      return sale;
    },
    { timeout: 20000 },
  ).catch(async (error: unknown) => {
    // The same offline sale arriving twice at once: the other one won.
    if (input.clientRef && error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      const known = await prisma.sale.findUnique({ where: { businessId_clientRef: { businessId, clientRef: input.clientRef } }, select: { id: true } });
      if (known) return known;
    }
    throw error;
  });

  return getSale(businessId, sale.id);
}

/** Trade-in: the old device enters stock at what the shop paid, with its own condition. */
async function addTradeInUnit(
  tx: Prisma.TransactionClient,
  t: {
    businessId: string;
    employeeId: string;
    locationId: string;
    saleId: string;
    number: number;
    productId: string;
    amount: number;
    serial: string | null;
    unit: NonNullable<CreateSaleInput["tradeIn"]>;
  },
) {
  await changeStock(tx, { businessId: t.businessId, productId: t.productId, locationId: t.locationId, delta: 1 });
  await tx.stockMovement.create({
    data: {
      businessId: t.businessId,
      productId: t.productId,
      type: "IN",
      quantity: 1,
      purchasePrice: t.amount,
      saleId: t.saleId,
      employeeId: t.employeeId,
      locationId: t.locationId,
      comment: `Trade-in, сатуу №${t.number}`,
    },
  });
  if (!t.serial) return;

  const details = {
    condition: t.unit.condition ?? null,
    batteryHealth: t.unit.batteryHealth ?? null,
    ssdHealth: t.unit.ssdHealth ?? null,
    defects: t.unit.defects || null,
    photos: t.unit.photos ?? [],
  };
  const known = await tx.productSerial.findUnique({ where: { businessId_serial: { businessId: t.businessId, serial: t.serial } } });
  if (known?.status === "IN_STOCK") throw ApiError.conflict(`"${t.serial}" номери мурунтан складда бар.`);
  if (known) {
    // A unit this shop once sold comes back.
    await tx.productSerial.update({ where: { id: known.id }, data: { productId: t.productId, status: "IN_STOCK", saleId: null, soldAt: null, ...details } });
  } else {
    await tx.productSerial.create({ data: { businessId: t.businessId, productId: t.productId, serial: t.serial, ...details } });
  }
  await tx.product.update({ where: { id: t.productId }, data: { requiresSerial: true } });
}

// ---------------------------------------------------------------------------
// Queries
// ---------------------------------------------------------------------------

export async function listSales(businessId: string, query: SaleQuery) {
  const search = query.search?.trim();
  const numberSearch = search && /^\d+$/.test(search) ? Number(search) : undefined;
  const where: Prisma.SaleWhereInput = {
    businessId,
    paymentMethod: query.paymentMethod,
    locationId: query.locationId || undefined,
    ...(query.from || query.to
      ? {
          createdAt: {
            ...(query.from ? { gte: new Date(query.from) } : {}),
            ...(query.to ? { lte: new Date(query.to) } : {}),
          },
        }
      : {}),
    ...(search
      ? {
          OR: [
            ...(numberSearch !== undefined ? [{ number: numberSearch }] : []),
            { customer: { name: { contains: search, mode: "insensitive" } } },
            { items: { some: { serialNumbers: { has: search.toUpperCase() } } } },
          ],
        }
      : {}),
  };

  const [rows, total] = await Promise.all([
    prisma.sale.findMany({
      where,
      include: { customer: true, employee: { include: { user: true } }, items: true },
      orderBy: { createdAt: "desc" },
      skip: (query.page - 1) * query.pageSize,
      take: query.pageSize,
    }),
    prisma.sale.count({ where }),
  ]);

  return {
    items: rows.map((s) => ({
      id: s.id,
      number: s.number,
      total: toNumber(s.total),
      discount: toNumber(s.discount),
      returnedTotal: toNumber(s.returnedTotal),
      paymentMethod: s.paymentMethod,
      status: s.status,
      customerName: s.customer?.name ?? null,
      cashierName: s.employee.user.name,
      itemCount: s.items.length,
      createdAt: s.createdAt,
    })),
    page: query.page,
    pageSize: query.pageSize,
    total,
    totalPages: Math.max(1, Math.ceil(total / query.pageSize)),
  };
}

export async function getSale(businessId: string, id: string) {
  const sale = await prisma.sale.findFirst({
    where: { id, businessId },
    include: {
      customer: true,
      employee: { include: { user: true } },
      items: { include: { product: true, returnItems: true } },
      returns: { include: { employee: { include: { user: true } }, items: { include: { product: true } } }, orderBy: { createdAt: "asc" } },
      debt: { include: { installments: true } },
    },
  });
  if (!sale) throw ApiError.notFound("Сатуу табылган жок.");

  const location = sale.locationId ? await prisma.location.findUnique({ where: { id: sale.locationId } }) : null;
  const tradeInProduct = sale.tradeInProductId
    ? await prisma.product.findFirst({ where: { id: sale.tradeInProductId, businessId }, select: { id: true, name: true } })
    : null;
  const tradeInAmount = toNumber(sale.tradeInAmount);

  return {
    id: sale.id,
    tradeIn:
      tradeInAmount > 0
        ? { amount: tradeInAmount, productId: sale.tradeInProductId, productName: tradeInProduct?.name ?? null, serial: sale.tradeInSerial }
        : null,
    /** Money actually received (or owed): the total less the trade-in device. */
    paid: round2(toNumber(sale.total) - tradeInAmount),
    number: sale.number,
    subtotal: toNumber(sale.subtotal),
    discount: toNumber(sale.discount),
    total: toNumber(sale.total),
    returnedTotal: toNumber(sale.returnedTotal),
    bonusUsed: toNumber(sale.bonusUsed),
    bonusEarned: toNumber(sale.bonusEarned),
    surcharge: toNumber(sale.surcharge),
    surchargeNote: sale.surchargeNote,
    installment: sale.installmentMonths
      ? {
          months: sale.installmentMonths,
          ratePercent: toNumber(sale.installmentRate ?? 0),
          markup: toNumber(sale.installmentMarkup),
          downPayment: toNumber(sale.downPayment),
          monthly: sale.debt ? toNumber(sale.debt.installments.find((i) => i.position === (toNumber(sale.downPayment) > 0 ? 1 : 0))?.amount ?? 0) : 0,
          firstDueDate: sale.debt?.installments.find((i) => i.position === (toNumber(sale.downPayment) > 0 ? 1 : 0))?.dueDate ?? null,
        }
      : null,
    paymentMethod: sale.paymentMethod,
    priceLevel: sale.priceLevel,
    status: sale.status,
    customer: sale.customer
      ? { id: sale.customer.id, name: sale.customer.name, phone: sale.customer.phone, bonusBalance: toNumber(sale.customer.bonusBalance) }
      : null,
    cashierName: sale.employee.user.name,
    locationName: location?.name ?? null,
    items: sale.items.map((i) => {
      const returnedSerials = new Set(i.returnItems.flatMap((r) => r.serialNumbers));
      return {
        id: i.id,
        productId: i.productId,
        productName: i.product.name,
        unit: i.product.unit,
        quantity: toNumber(i.quantity),
        price: toNumber(i.price),
        total: toNumber(i.total),
        packageName: i.packageName,
        packageQuantity: i.packageQuantity === null ? null : toNumber(i.packageQuantity),
        returnedQuantity: toNumber(i.returnedQuantity),
        serialNumbers: i.serialNumbers,
        returnedSerials: i.serialNumbers.filter((s) => returnedSerials.has(s)),
        warrantyUntil: i.warrantyUntil,
        kitParentId: i.kitParentId,
      };
    }),
    returns: sale.returns.map((r) => ({
      id: r.id,
      total: toNumber(r.total),
      refundMethod: r.refundMethod,
      reason: r.reason,
      employeeName: r.employee.user.name,
      createdAt: r.createdAt,
      items: r.items.map((ri) => ({ productName: ri.product.name, quantity: toNumber(ri.quantity), total: toNumber(ri.total), serialNumbers: ri.serialNumbers })),
    })),
    createdAt: sale.createdAt,
  };
}

/** Warranty / return lookup: which sale did this IMEI or serial go out in —
 * or is the unit still on the shelf? */
export async function findBySerial(businessId: string, serial: string) {
  const normalized = serial.trim().toUpperCase();
  const [items, unit] = await Promise.all([
    prisma.saleItem.findMany({
      where: { serialNumbers: { has: normalized }, sale: { businessId } },
      include: { product: true, returnItems: true, sale: { include: { customer: true, employee: { include: { user: true } } } } },
      orderBy: { sale: { createdAt: "desc" } },
      take: 10,
    }),
    prisma.productSerial.findUnique({ where: { businessId_serial: { businessId, serial: normalized } }, include: { product: true } }),
  ]);

  const hits = items.map((i) => ({
    serial: normalized,
    saleId: i.saleId as string | null,
    saleNumber: i.sale.number,
    saleStatus: i.sale.status as string,
    returned: i.returnItems.some((r) => r.serialNumbers.includes(normalized)),
    inStock: false,
    productId: i.productId,
    productName: i.product.name,
    price: toNumber(i.price),
    warrantyUntil: i.warrantyUntil as Date | null,
    customer: i.sale.customer ? { id: i.sale.customer.id, name: i.sale.customer.name, phone: i.sale.customer.phone } : null,
    cashierName: i.sale.employee.user.name as string | null,
    soldAt: i.sale.createdAt as Date | null,
  }));

  if (unit?.status === "IN_STOCK") {
    hits.unshift({
      serial: normalized,
      saleId: null,
      saleNumber: null,
      saleStatus: "IN_STOCK",
      returned: false,
      inStock: true,
      productId: unit.productId,
      productName: unit.product.name,
      price: toNumber(unit.product.salePrice),
      warrantyUntil: null,
      customer: null,
      cashierName: null,
      soldAt: null,
    });
  }
  return hits;
}

// ---------------------------------------------------------------------------
// Returns
// ---------------------------------------------------------------------------

/**
 * Money rules for returning goods that were sold on credit. Locks the debt
 * row first, so a payment or another return arriving at the same moment
 * waits and then sees the new figures.
 */
async function checkDebtRefund(tx: Prisma.TransactionClient, saleId: string, debtId: string, method: string, total: number) {
  await tx.$queryRaw`SELECT "id" FROM "debts" WHERE "id" = ${debtId} FOR UPDATE`;
  const debt = await tx.debt.findUniqueOrThrow({ where: { id: debtId } });
  const remaining = toNumber(debt.remainingAmount);

  if (method === "DEBT") {
    if (total > remaining + 0.001) {
      throw ApiError.badRequest("Кайтарылуучу сумма калган карыздан ашат. Акчаны башка жол менен кайтарыңыз.");
    }
    return;
  }
  // Only money the customer actually paid in can be handed back.
  const refunded = await tx.saleReturn.aggregate({ where: { saleId, refundMethod: { not: "DEBT" } }, _sum: { total: true } });
  const refundable = round2(Math.max(0, toNumber(debt.paidAmount) - toNumber(refunded._sum.total)));
  if (total > refundable + 0.001) {
    throw ApiError.badRequest(
      `Бул сатуунун карызы төлөнгөн эмес: колго эң көп ${refundable} сом кайтарылат, калган карыз ${remaining} сом. «Карыздан кемитүү» тандаңыз же адегенде калган карызды төлөм катары жазыңыз.`,
    );
  }
}

/** Takes returned goods off the payment plan, last payments first, so the
 * plan always adds up to what the customer still owes in total. */
async function shrinkInstallments(tx: Prisma.TransactionClient, debtId: string, amount: number) {
  let left = amount;
  const rows = await tx.debtInstallment.findMany({ where: { debtId }, orderBy: { position: "desc" } });
  for (const row of rows) {
    if (left <= 0) break;
    const cut = Math.min(left, toNumber(row.amount));
    left = round2(left - cut);
    if (cut >= toNumber(row.amount)) await tx.debtInstallment.delete({ where: { id: row.id } });
    else await tx.debtInstallment.update({ where: { id: row.id }, data: { amount: { decrement: cut } } });
  }
}

/**
 * A customer brings goods back. Stock returns to the shelf (at the sale's
 * branch), returned IMEIs become sellable again, and the money goes back
 * either in cash/card/QR or — for a sale on credit — comes off the
 * customer's open debt. The refund is proportional to what the customer
 * actually paid, so a sale-level discount is honoured.
 */
export async function createReturn(businessId: string, employeeId: string, saleId: string, input: CreateReturnInput) {
  const sale = await prisma.sale.findFirst({
    where: { id: saleId, businessId },
    include: { items: { include: { product: true, returnItems: { select: { serialNumbers: true } } } }, debt: true },
  });
  if (!sale) throw ApiError.notFound("Сатуу табылган жок.");
  const business = await prisma.business.findUniqueOrThrow({ where: { id: businessId } });

  const itemMap = new Map(sale.items.map((i) => [i.id, i]));
  const subtotal = toNumber(sale.subtotal);
  const paidRatio = subtotal > 0 ? toNumber(sale.total) / subtotal : 1;

  // One entry per sold line, and an IMEI only once — otherwise ["A", "A"]
  // would put two units back on the shelf for one returned phone.
  if (new Set(input.items.map((i) => i.saleItemId)).size !== input.items.length) {
    throw ApiError.badRequest("Бир товар тизмеде эки жолу турат.");
  }
  const lines = input.items.map((req) => {
    const item = itemMap.get(req.saleItemId);
    if (!item) throw ApiError.badRequest("Кайтарылуучу товар бул сатууда жок.");
    const soldBase = toNumber(item.quantity);
    const perSoldUnit = item.packageQuantity ? soldBase / toNumber(item.packageQuantity) : 1;
    const baseQuantity = Math.round(req.quantity * perSoldUnit * 1000) / 1000;
    const available = Math.round((soldBase - toNumber(item.returnedQuantity)) * 1000) / 1000;
    if (baseQuantity > available + 1e-9) {
      throw ApiError.badRequest(`"${item.product.name}" үчүн кайтарууга болот: ${available}.`);
    }

    let serials: string[] = [];
    if (item.serialNumbers.length > 0) {
      serials = (req.serialNumbers ?? []).map((s) => s.trim().toUpperCase());
      const alreadyReturned = new Set(item.returnItems.flatMap((r) => r.serialNumbers));
      if (
        serials.length !== baseQuantity ||
        new Set(serials).size !== serials.length ||
        serials.some((s) => !item.serialNumbers.includes(s) || alreadyReturned.has(s))
      ) {
        throw ApiError.badRequest(`"${item.product.name}" үчүн кайтарылган IMEI/сериялык номерлерди тандаңыз.`);
      }
    }

    const itemShare = soldBase > 0 ? baseQuantity / soldBase : 0;
    return {
      item,
      baseQuantity,
      serials,
      total: round2(toNumber(item.total) * itemShare * paidRatio),
      // Share of the receipt's list price, for the loyalty points below.
      gross: toNumber(item.total) * itemShare,
      costTotal: round2(toNumber(item.costPrice) * baseQuantity),
    };
  });

  const total = round2(lines.reduce((s, l) => s + l.total, 0));
  const costTotal = round2(lines.reduce((s, l) => s + l.costTotal, 0));

  if (input.refundMethod === "DEBT" && !sale.debt) throw ApiError.badRequest("Бул сатуу карызга болгон эмес.");

  const shift = await findOpenShift(prisma, businessId, employeeId);
  const locationId = sale.locationId ?? (await getDefaultLocation(prisma, businessId)).id;

  const saleReturn = await prisma.$transaction(
    async (tx) => {
      if (sale.debt) await checkDebtRefund(tx, sale.id, sale.debt.id, input.refundMethod, total);

      const created = await tx.saleReturn.create({
        data: {
          businessId,
          saleId,
          employeeId,
          locationId,
          shiftId: shift?.id ?? null,
          total,
          costTotal,
          refundMethod: input.refundMethod,
          reason: input.reason || null,
          items: {
            create: lines.map((l) => ({
              saleItemId: l.item.id,
              productId: l.item.productId,
              quantity: l.baseQuantity,
              total: l.total,
              costTotal: l.costTotal,
              serialNumbers: l.serials,
            })),
          },
        },
      });

      for (const line of lines) {
        // Guard against two returns of the same line at once.
        const { count } = await tx.saleItem.updateMany({
          where: { id: line.item.id, returnedQuantity: { lte: toNumber(line.item.quantity) - line.baseQuantity } },
          data: { returnedQuantity: { increment: line.baseQuantity } },
        });
        if (count === 0) throw ApiError.conflict("Бул товар мурунтан кайтарылган.");

        await changeStock(tx, { businessId, productId: line.item.productId, locationId, delta: line.baseQuantity });
        if (business.trackExpiry) {
          await tx.productBatch.create({
            data: { businessId, productId: line.item.productId, batchNumber: "Кайтарым", initialQuantity: line.baseQuantity, quantity: line.baseQuantity },
          });
        }
        await tx.stockMovement.create({
          data: {
            businessId,
            productId: line.item.productId,
            type: "RETURN",
            quantity: line.baseQuantity,
            saleId,
            returnId: created.id,
            employeeId,
            locationId,
            comment: `Кайтарым, сатуу №${sale.number ?? ""}`.trim(),
          },
        });
        if (line.serials.length > 0) {
          await tx.productSerial.updateMany({
            where: { businessId, serial: { in: line.serials } },
            data: { status: "IN_STOCK", saleId: null, soldAt: null },
          });
        }
      }

      await tx.sale.update({ where: { id: saleId }, data: { returnedTotal: { increment: total } } });

      // Points follow the goods: spent ones come back, earned ones go.
      const share = subtotal > 0 ? lines.reduce((s, l) => s + l.gross, 0) / subtotal : 0;
      const bonusBack = round2(toNumber(sale.bonusUsed) * share);
      const bonusTaken = round2(toNumber(sale.bonusEarned) * share);
      if (sale.customerId && (bonusBack > 0 || bonusTaken > 0)) {
        await tx.$executeRaw`UPDATE "customers" SET "bonusBalance" = GREATEST("bonusBalance" + ${bonusBack}::numeric - ${bonusTaken}::numeric, 0) WHERE "id" = ${sale.customerId}`;
        await tx.bonusTransaction.create({
          data: { businessId, customerId: sale.customerId, saleId, type: "RETURN", amount: round2(bonusBack - bonusTaken) },
        });
      }

      if (input.refundMethod === "DEBT" && sale.debt) {
        const debt = await tx.debt.update({
          where: { id: sale.debt.id },
          data: { totalAmount: { decrement: total }, remainingAmount: { decrement: total } },
        });
        await tx.debt.update({
          where: { id: debt.id },
          data: { status: toNumber(debt.remainingAmount) <= 0 ? "PAID" : toNumber(debt.paidAmount) > 0 ? "PARTIAL" : "OPEN" },
        });
        await shrinkInstallments(tx, debt.id, total);
      }

      return created;
    },
    { timeout: 20000 },
  );

  return { id: saleReturn.id, total, sale: await getSale(businessId, saleId) };
}

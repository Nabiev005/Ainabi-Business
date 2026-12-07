import { test } from "node:test";
import assert from "node:assert/strict";
import { createCustomer, updateCustomer } from "../../src/services/customer.service";
import { referralBoard } from "../../src/services/crm.service";
import { customerSchema } from "../../src/validators/customer.validator";
import { newCustomer, newProduct, newShop, prisma, sell } from "./helpers";

const status = (code: number) => (e: unknown) => (e as { statusCode?: number }).statusCode === code;
const add = (businessId: string, body: Record<string, unknown>) => createCustomer(businessId, "OWNER", customerSchema.parse(body));

test("referral: the one who brought a customer gets the bonus on that customer's first paid sale only", async () => {
  const shop = await newShop({ bonusEnabled: true, bonusPercent: 0, referralBonus: 200 });
  const aibek = await newCustomer(shop, { name: "Айбек" });
  const friend = await add(shop.businessId, { name: "Досу", referredById: aibek.id });
  assert.equal(friend.referredById, aibek.id);
  const p = await newProduct(shop, { quantity: 10, salePrice: 1000 });

  // On credit: nothing paid yet, so no reward.
  await prisma.customer.update({ where: { id: friend.id }, data: {} });
  await sell(shop, [{ productId: p.id, quantity: 1 }], { paymentMethod: "DEBT", customerId: friend.id });
  assert.equal(Number((await prisma.customer.findUniqueOrThrow({ where: { id: aibek.id } })).bonusBalance), 0);

  await sell(shop, [{ productId: p.id, quantity: 1 }], { customerId: friend.id });
  await sell(shop, [{ productId: p.id, quantity: 1 }], { customerId: friend.id });
  assert.equal(Number((await prisma.customer.findUniqueOrThrow({ where: { id: aibek.id } })).bonusBalance), 200, "once");
  const tx = await prisma.bonusTransaction.findMany({ where: { customerId: aibek.id } });
  assert.deepEqual(tx.map((t) => [t.type, Number(t.amount)]), [["REFERRAL", 200]]);
});

test("referral: no bonus when the shop has bonuses off, but the link is kept", async () => {
  const shop = await newShop({ referralBonus: 200 });
  const aibek = await newCustomer(shop);
  const friend = await add(shop.businessId, { name: "Досу", referredById: aibek.id });
  const p = await newProduct(shop, { quantity: 5 });
  await sell(shop, [{ productId: p.id, quantity: 1 }], { customerId: friend.id });
  assert.equal(Number((await prisma.customer.findUniqueOrThrow({ where: { id: aibek.id } })).bonusBalance), 0);
  assert.equal((await prisma.customer.findUniqueOrThrow({ where: { id: friend.id } })).referredById, aibek.id);
});

test("referral: only a customer of the same shop, and never oneself", async () => {
  const shop = await newShop();
  const other = await newShop();
  const stranger = await newCustomer(other);
  await assert.rejects(add(shop.businessId, { name: "X", referredById: stranger.id }), status(400));
  const me = await newCustomer(shop);
  await assert.rejects(updateCustomer(shop.businessId, "OWNER", me.id, customerSchema.parse({ name: "Мен", referredById: me.id })), status(400));
});

test("referral board: who brought the most customers, and what those customers spent", async () => {
  const shop = await newShop();
  const aibek = await newCustomer(shop, { name: "Айбек" });
  const nurai = await newCustomer(shop, { name: "Нурай" });
  const p = await newProduct(shop, { quantity: 20, salePrice: 100 });
  for (const name of ["А", "Б"]) {
    const c = await add(shop.businessId, { name, referredById: aibek.id });
    await sell(shop, [{ productId: p.id, quantity: 2 }], { customerId: c.id });
  }
  await add(shop.businessId, { name: "В", referredById: nurai.id });

  const board = await referralBoard(shop.businessId);
  assert.deepEqual(
    board.map((r) => [r.name, r.referred, r.spent]),
    [
      ["Айбек", 2, 400],
      ["Нурай", 1, 0],
    ],
  );
});

# Sale Kits (free accessories) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** At the till, attach free accessories ("Комплект") to a cart line; they sell at 0, leave stock, count in cost, and show under their main line.

**Architecture:** A kit line is an ordinary `SaleItem` with price/total 0 and `kitParentId` pointing at its main `SaleItem` in the same sale. The request marks a kit item with `kitOf` = index of its main item in `items`. Everything else (stock, serials, cost, returns) reuses the existing sale path.

**Tech Stack:** Express + Prisma + Postgres (backend), React + i18next (frontend), node:test.

**Spec:** `docs/superpowers/specs/2026-12-07-sale-kit-accessories-design.md`

## Global Constraints

- New permission `sales.kit` = `["OWNER", "CASHIER"]` (owner's decision). Mirror it in `frontend/src/types` `Permission`.
- Every UI string in both `ky.json` and `ru.json`. Code comments in English.
- Money via `toNumber`/`round2`; Prisma queries scoped by `businessId`.
- Migration folder `backend/prisma/migrations/20261207120000_sale_item_kit/`.
- Checks after changes: backend `npx tsc --noEmit`, `npm test`, `npm run test:db`; frontend `npx tsc --noEmit`, build.

## Review Focus

- A kit item pointing at another kit item, at itself, or at an index out of range → 400.
- Kit item from a role without `sales.kit` (ADMIN) → 403, even via API.
- Kit accessory with not enough stock → same "insufficient stock" error as a normal line, no partial sale.
- Kit accessory that requires a serial → serial still required and marked SOLD.
- Sale total / discount cap / bonus unchanged by kit lines, but `costTotal` includes their cost.

---

### Task 1: Backend — schema, validator, permission, createSale, getSale

**Files:**
- Modify: `backend/prisma/schema.prisma` (SaleItem)
- Create: `backend/prisma/migrations/20261207120000_sale_item_kit/migration.sql`
- Modify: `backend/src/config/permissions.ts`, `frontend/src/types/*` (Permission union)
- Modify: `backend/src/validators/sale.validator.ts` (`saleItemSchema`)
- Modify: `backend/src/services/sale.service.ts` (`createSale`, `getSale` item mapping)
- Test: `backend/tests/db/sale-kit.test.ts`

**Interfaces:**
- Produces: request item field `kitOf?: number | null` (index into `items`); `SaleItem.kitParentId String?` (self-relation `kitParent`/`kitItems`, onDelete Cascade); `getSale().items[i].kitParentId: string | null`.

- [ ] **Step 1: Write failing db tests** in `sale-kit.test.ts` using `helpers.ts` (`newShop`, `newEmployee`, `newProduct`, `sell`):
  - `"kit: laptop 45 000 + bag + mouse free; stock and cost"` — cashier sells `[{laptop,1},{bag,1,kitOf:0},{mouse,2,kitOf:0}]`; assert `sale.total === 45_000`, bag/mouse stock −1/−2, `row.costTotal === laptopCost + bagCost + 2*mouseCost`, `getSale` items for bag/mouse have `price 0`, `total 0`, `kitParentId === laptopItem.id`.
  - `"kit: manager (ADMIN) is refused"` — `assert.rejects` with status 403.
  - `"kit: kitOf pointing at itself, at a kit line, or out of range is refused"` — 3× `assert.rejects` status 400.
  - `"kit: not enough accessory stock fails the whole sale"` — rejects; laptop stock unchanged.
- [ ] **Step 2: Run** `cd backend && npm run test:db` — expect the new tests to FAIL.
- [ ] **Step 3: Implement.** Schema + migration (`ALTER TABLE "sale_items" ADD COLUMN "kitParentId" TEXT` + FK to `sale_items(id)` ON DELETE CASCADE + index). Validator: `kitOf: z.coerce.number().int().nonnegative().optional().nullable()`. In `createSale`: if any item has `kitOf != null` → require `hasPermission(role, "sales.kit")` else `ApiError.forbidden`; validate target index `< items.length`, `!== own index`, target has no `kitOf`, else `ApiError.badRequest`; kit lines get `price 0`, `total 0`, `costPrice` unchanged, not added to `subtotal`. Write: create main lines in the nested `items.create`, then `tx.saleItem.create` each kit line with `kitParentId` = id of the created main line (map by input index; main lines must keep input order — create them one by one if nested create order isn't guaranteed). `getSale`: add `kitParentId`.
- [ ] **Step 4: Run** `npx prisma generate && npx tsc --noEmit && npm test && npm run test:db` — all PASS.
- [ ] **Step 5: Commit** `Add kit lines (free accessories) to sales`.

### Task 2: Frontend — till "+ Комплект", receipt & sale drawer

**Files:**
- Modify: `frontend/src/pages/Pos/Pos.tsx`, `frontend/src/pages/Pos/Pos.css`
- Modify: `frontend/src/pages/Sales/SaleDrawer.tsx`
- Modify: `frontend/src/services/*` sale types (item `kitOf`, `kitParentId`)
- Modify: `frontend/src/i18n/locales/ky.json`, `ru.json`

**Interfaces:**
- Consumes: Task 1 request `kitOf`, response `kitParentId`, permission `sales.kit`.

- [ ] **Step 1:** `CartLine` gains `kitOf: string | null` (key of the main line). Kit line key = `kit:${parentKey}:${productId}`. Existing stock check via `usedBase` must count kit lines (same product id).
- [ ] **Step 2:** On each non-kit cart line, when `can("sales.kit")`, a "+ Комплект" button opens a product picker (reuse `ProductSearchBox`); picking adds/increments the kit line right after its parent, price shown as 0. Removing or zeroing a main line removes its kit lines. Line total and cart subtotal exclude kit lines.
- [ ] **Step 3:** Checkout maps kit lines to `kitOf` = index of their parent in the sent `items` array (send parents before their kit lines).
- [ ] **Step 4:** Last-sale receipt in Pos (incl. WhatsApp text) and `SaleDrawer` render items with `kitParentId` indented under their parent with label "Комплект".
- [ ] **Step 5:** i18n keys `pos.kit.add` ("+ Комплект" / "+ Комплект"), `pos.kit.label` ("Комплект" / "Комплект"), `pos.kit.pickTitle` ("Комплектке товар тандаңыз" / "Выберите товар в комплект"), `pos.kit.free` ("бекер" / "бесплатно").
- [ ] **Step 6: Run** `cd frontend && npx tsc --noEmit` and the build — PASS. Manually: cashier adds laptop, + Комплект → bag, mouse; total = laptop price; sale saved; receipt shows kit.
- [ ] **Step 7: Commit** `Add kit picker to the till and show kits on receipts`.

### Task 3: Docs

- [ ] Update `CLAUDE.md`: "Dark mode жок" → dark mode exists (`utils/theme.ts`, `[data-theme="dark"]` in tokens.css); add a line on sale kits (`kitParentId`, `sales.kit`). Commit `Document theme and sale kits`.

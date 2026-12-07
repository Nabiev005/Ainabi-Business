# Sale kits: free accessories attached to a product at the till

Date: 2026-12-07 · Status: approved by owner

## Intent

A customer (electronics shop) sells goods as a kit: a laptop goes out with a
bag, a mouse, etc. The accessories are already entered as their own products.
At the till the cashier needs a "Комплект" action on a cart line to pick
accessories; they go out **free** (included in the laptop's price), each
accessory's stock goes down, and the receipt / sale history shows
"these went in the kit".

## Goals

- Cashier attaches any number of accessories (any products) to a cart line.
- Kit lines cost the customer 0; stock decreases exactly like a normal sale.
- Their purchase cost still counts in the sale's cost, so profit stays true.
- Receipt, sale drawer and WhatsApp receipt show kit lines under their main line.

## Non-goals

- Kits preset on the product card (approach 2) — can be added later on top.
- Auto-returning kit lines when the main item is returned.
- Kits in wholesale orders or reservations.

## Anti-goals

- Free goods leaving the shop without a trace: every kit line is recorded on
  the sale with its cost.
- Changing how normal (non-kit) lines are priced.

## Approaches

1. **Kit lines on the sale, linked to their main line (picked).** A kit line
   is an ordinary SaleItem with price 0 and a link to the main line. Reuses the
   whole sale path (stock, serials, cost, returns).
2. Kit preset on the product card, auto-added at the till. More setup per
   product; the customer wants to pick at sale time. Possible later addition.
3. Manual stock write-off "went in a kit". Not tied to the sale: profit wrong,
   returns lose the context. Rejected.

## Design

- **Data:** `SaleItem` gains a nullable link to the main SaleItem of the same
  sale (kit lines only). Migration under `backend/prisma/migrations/`.
- **API:** a sale item in `createSaleSchema` may say which item in the same
  request it belongs to as a kit (e.g. the main item's index). Server forces
  price/total 0 for kit lines, keeps `costPrice` from the product, checks the
  referenced item exists and is not itself a kit line. Stock, serials,
  location, warranty: same as a normal line. Subtotal, discount cap and bonus
  are unaffected (kit lines add 0).
- **Till (Pos.tsx):** each non-kit cart line gets a "+ Комплект" button →
  product search (reuse `ProductSearchBox`) → accessory is added as an
  indented kit line at 0 сом with quantity and remove controls. Removing the
  main line removes its kit lines.
- **Receipt / history:** kit lines shown indented under their main line with
  the label "Комплект".
- **Returns:** kit lines appear in the existing return screen like any line
  (refund 0, stock back); no automatic coupling.
- **Text:** new strings in both `ky.json` and `ru.json`.

## Calls made (owner to check)

- **Who may add kit lines (owner decided):** a new permission `sales.kit`,
  given to OWNER and CASHIER only. Server rejects kit lines without it; the
  till hides the "+ Комплект" button.
- Kit items with serial/IMEI requirement ask for the serial like normal lines.
- Same product may appear both as a normal line and as a kit line.

## Left to the builder

- Exact field names, request shape for the link, CSS for indented lines.
- Tests: unit where pure; `npm run test:db` for the sale path (stock + cost).

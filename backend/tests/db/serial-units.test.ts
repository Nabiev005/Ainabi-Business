import { test } from "node:test";
import assert from "node:assert/strict";
import { getSerialUnit, listSerials, updateSerialUnit } from "../../src/services/product.service";
import { productSchema, serialUnitUpdateSchema } from "../../src/validators/product.validator";
import { newProduct, newShop } from "./helpers";

// A tiny valid JPEG data URL is enough: the server only checks the shape.
const PHOTO = "data:image/jpeg;base64,/9j/4AAQSkZJRg==";

test("units: each serial keeps its own condition, battery, SSD, defects and photos", async () => {
  const shop = await newShop({ trackSerials: true });
  const laptop = await newProduct(shop, {
    quantity: 3,
    serialUnits: [
      { serial: "nb-001", condition: "NEW" },
      { serial: "NB-002", condition: "OPEN_BOX" },
      { serial: "NB-003", condition: "USED", batteryHealth: 85, ssdHealth: 92, defects: "Капкагында сызык", photos: [PHOTO] },
    ],
  });
  assert.equal(laptop.requiresSerial, true);

  const units = await listSerials(shop.businessId, laptop.id, "IN_STOCK");
  const bySerial = new Map(units.map((u) => [u.serial, u]));
  assert.equal(bySerial.get("NB-001")?.condition, "NEW");
  assert.equal(bySerial.get("NB-002")?.condition, "OPEN_BOX");
  const used = bySerial.get("NB-003")!;
  assert.equal(used.condition, "USED");
  assert.equal(used.batteryHealth, 85);
  assert.equal(used.ssdHealth, 92);
  assert.equal(used.defects, "Капкагында сызык");
  assert.equal(used.photoCount, 1);
  assert.equal("photos" in used, false, "the list stays light: photos come one unit at a time");

  const full = await getSerialUnit(shop.businessId, laptop.id, used.id);
  assert.deepEqual(full.photos, [PHOTO]);
});

test("units: plain serialNumbers still work and have no condition", async () => {
  const shop = await newShop({ trackSerials: true });
  const phone = await newProduct(shop, { quantity: 2, serialNumbers: ["A1", "A2"] });
  const units = await listSerials(shop.businessId, phone.id);
  assert.deepEqual(units.map((u) => [u.serial, u.condition]).sort(), [["A1", null], ["A2", null]]);
});

test("units: a unit's details can be edited later", async () => {
  const shop = await newShop({ trackSerials: true });
  const laptop = await newProduct(shop, { quantity: 1, serialUnits: [{ serial: "X1" }] });
  const [unit] = await listSerials(shop.businessId, laptop.id);
  await updateSerialUnit(
    shop.businessId,
    laptop.id,
    unit.id,
    serialUnitUpdateSchema.parse({ condition: "USED", batteryHealth: 70, defects: "Клавиатура", photos: [PHOTO, PHOTO] }),
  );
  const full = await getSerialUnit(shop.businessId, laptop.id, unit.id);
  assert.equal(full.condition, "USED");
  assert.equal(full.batteryHealth, 70);
  assert.equal(full.defects, "Клавиатура");
  assert.equal(full.photos.length, 2);

  const other = await newShop({ trackSerials: true });
  await assert.rejects(getSerialUnit(other.businessId, laptop.id, unit.id), (e: { statusCode?: number }) => e.statusCode === 404);
});

test("units: health over 100, more than 3 photos or a non-image photo are refused", () => {
  const base = { name: "NB", purchasePrice: 1, salePrice: 2, quantity: 1 };
  assert.throws(() => productSchema.parse({ ...base, serialUnits: [{ serial: "A", batteryHealth: 101 }] }));
  assert.throws(() => productSchema.parse({ ...base, serialUnits: [{ serial: "A", ssdHealth: -1 }] }));
  assert.throws(() => productSchema.parse({ ...base, serialUnits: [{ serial: "A", photos: [PHOTO, PHOTO, PHOTO, PHOTO] }] }));
  assert.throws(() => productSchema.parse({ ...base, serialUnits: [{ serial: "A", photos: ["https://example.com/a.jpg"] }] }));
  assert.throws(() => productSchema.parse({ ...base, serialUnits: [{ serial: "A", condition: "BROKEN" }] }));
});

/** Kit lines ("Комплект") come back after all main lines; show each right
 * under the line it went free with. */
export function withKitsUnderMain<T extends { id: string; kitParentId: string | null }>(items: T[]): T[] {
  const ids = new Set(items.map((i) => i.id));
  const out: T[] = [];
  for (const item of items) {
    if (item.kitParentId && ids.has(item.kitParentId)) continue;
    out.push(item, ...items.filter((k) => k.kitParentId === item.id));
  }
  return out;
}

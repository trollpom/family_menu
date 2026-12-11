import { and, eq, getTableColumns, sql, type SQL } from 'drizzle-orm';
import type { BatchItem } from 'drizzle-orm/batch';
import { getDb } from '../db';
import { catalogJobs, catalogJobParts, products, sources } from '../db/schema';
import type { CollectedProduct } from './collector';

const productFields = [
  'name', 'price', 'unit', 'barcode', 'image', 'url', 'category', 'foodId',
  'packQuantity', 'regularPrice', 'minPacks', 'minQuantity', 'quantityStep',
  'loyaltyRequired', 'validFrom', 'validTo', 'priceKind', 'regionVerified',
] as const;
const defaults: Partial<Record<typeof productFields[number], string | number>> = {
  minPacks: 1, loyaltyRequired: 0, priceKind: 'catalog', regionVerified: 0,
};

export function catalogLease(sourceId: string, attempt: string) {
  return and(eq(sources.id, sourceId), eq(sources.lastAttempt, attempt), eq(sources.status, 'syncing'), eq(sources.enabled, 1))!;
}

export async function saveCatalogBatch({ source, attempt, rows, checkpoint, finish, message }: {
  source: Pick<typeof sources.$inferSelect, 'id' | 'owner' | 'store' | 'city'>;
  attempt: string;
  rows: (CollectedProduct & { id: string })[];
  checkpoint: { data: string; startedAt: string; reset: boolean };
  finish: boolean;
  message: string;
}) {
  const db = getDb();
  const updatedAt = new Date().toISOString();
  const lease = catalogLease(source.id, attempt);
  const hasLease = sql`exists (select 1 from ${sources} where ${lease})`;
  const job = eq(catalogJobs.sourceId, source.id);
  const saveJob = db.insert(catalogJobs).select(sql`
    select ${source.id}, ${checkpoint.data}, ${checkpoint.startedAt}, ${updatedAt} where ${hasLease}
  `).onConflictDoUpdate({ target: catalogJobs.sourceId, set: { data: checkpoint.data, updatedAt } });
  const writes: [BatchItem<'sqlite'>, ...BatchItem<'sqlite'>[]] = [saveJob];
  if (checkpoint.reset) writes.unshift(db.delete(catalogJobs).where(and(job, hasLease)));

  // Keep the checkpoint small and write only the products discovered in this batch.
  // Bounded parts fit D1's row limit even when a catalogue has thousands of products.
  for (let offset = 0; offset < rows.length; offset += 100) {
    const data = JSON.stringify(rows.slice(offset, offset + 100));
    writes.push(db.insert(catalogJobParts).select(sql`
      select null, ${source.id}, ${data} where ${hasLease}
    `));
  }

  if (!finish) {
    const update = db.update(sources).set({ status: 'continuing', message }).where(lease).returning({ message: sources.message });
    const result = await db.batch([...writes, update]);
    return result.at(-1) as { message: string }[];
  }

  const hasProducts = sql`exists (select 1 from ${catalogJobParts} where ${eq(catalogJobParts.sourceId, source.id)})`;
  const columns = getTableColumns(products);
  type ProductColumn = keyof typeof columns;
  const fixed: Partial<Record<ProductColumn, SQL>> = {
    owner: sql`${source.owner}`, sourceId: sql`${source.id}`, store: sql`${source.store}`,
    city: sql`${source.city}`, updatedAt: sql`${updatedAt}`,
  };
  const values = sql.join((Object.keys(columns) as ProductColumn[]).map(field => {
    const fixedValue = fixed[field];
    if (fixedValue) return fixedValue;
    const value = sql`json_extract(quote.value, ${`$.${field}`})`;
    const fallback = defaults[field as typeof productFields[number]];
    return fallback === undefined ? value : sql`coalesce(${value}, ${fallback})`;
  }), sql`, `);
  const updates = Object.fromEntries([...productFields, 'updatedAt' as const].map(field => [
    field, sql`excluded.${sql.identifier(columns[field].name)}`,
  ]));

  // Promote the complete snapshot in one transaction. Readers see either the
  // old catalogue or all new prices, and a request that lost its lease cannot write.
  writes.push(db.insert(products).select(sql`
    select ${values}
    from ${catalogJobParts} as part, json_each(part.data) as quote
    where part.source_id = ${source.id} and ${hasLease}
    order by part.id, quote.key
  `).onConflictDoUpdate({ target: products.id, set: updates }));
  writes.push(db.delete(products).where(and(eq(products.sourceId, source.id), sql`${products.updatedAt} <> ${updatedAt}`, hasLease, hasProducts)));
  const update = db.update(sources).set({
    lastSuccess: updatedAt,
    status: 'ok',
    message: sql`'Обновлено товаров: ' || (select count(*) from ${products} where ${eq(products.sourceId, source.id)}) || ${message}`,
  }).where(and(lease, hasProducts)).returning({ message: sources.message });
  const published = sql`exists (select 1 from ${sources} where ${eq(sources.id, source.id)} and ${eq(sources.lastAttempt, attempt)} and ${eq(sources.lastSuccess, updatedAt)} and ${eq(sources.status, 'ok')})`;
  const cleanup = db.delete(catalogJobs).where(and(job, published));
  const result = await db.batch([...writes, update, cleanup]);
  return result.at(-2) as { message: string }[];
}

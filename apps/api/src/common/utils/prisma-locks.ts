import type { Prisma } from '@prisma/client';

export type LockableFleetTable = 'vehicles' | 'drivers';

type RawQueryTx = Prisma.TransactionClient & {
  $queryRaw?: (query: TemplateStringsArray, ...values: unknown[]) => Promise<unknown>;
};

/**
 * Acquires a PostgreSQL `SELECT ... FOR UPDATE` row-level lock inside an active transaction
 * whenever `$queryRaw` is available on the Prisma transaction client.
 */
export async function lockRowForUpdate(
  tx: Prisma.TransactionClient,
  table: LockableFleetTable,
  id: string,
): Promise<void> {
  const rawTx = tx as RawQueryTx;
  if (typeof rawTx.$queryRaw !== 'function') {
    return;
  }

  if (table === 'vehicles') {
    await rawTx.$queryRaw`SELECT id FROM vehicles WHERE id = ${id}::uuid FOR UPDATE`;
    return;
  }

  await rawTx.$queryRaw`SELECT id FROM drivers WHERE id = ${id}::uuid FOR UPDATE`;
}

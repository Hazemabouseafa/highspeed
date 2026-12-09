import type { Prisma } from '@prisma/client';

export type LockableFleetTable =
  | 'vehicles'
  | 'drivers'
  | 'routes'
  | 'trips'
  | 'trip_requests'
  | 'gps_devices'
  | 'bookings'
  | 'payments';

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

  switch (table) {
    case 'vehicles':
      await rawTx.$queryRaw`SELECT id FROM vehicles WHERE id = ${id}::uuid FOR UPDATE`;
      return;
    case 'drivers':
      await rawTx.$queryRaw`SELECT id FROM drivers WHERE id = ${id}::uuid FOR UPDATE`;
      return;
    case 'routes':
      await rawTx.$queryRaw`SELECT id FROM routes WHERE id = ${id}::uuid FOR UPDATE`;
      return;
    case 'trips':
      await rawTx.$queryRaw`SELECT id FROM trips WHERE id = ${id}::uuid FOR UPDATE`;
      return;
    case 'trip_requests':
      await rawTx.$queryRaw`SELECT id FROM trip_requests WHERE id = ${id}::uuid FOR UPDATE`;
      return;
    case 'gps_devices':
      await rawTx.$queryRaw`SELECT id FROM gps_devices WHERE id = ${id}::uuid FOR UPDATE`;
      return;
    case 'bookings':
      await rawTx.$queryRaw`SELECT id FROM bookings WHERE id = ${id}::uuid FOR UPDATE`;
      return;
    case 'payments':
      await rawTx.$queryRaw`SELECT id FROM payments WHERE id = ${id}::uuid FOR UPDATE`;
      return;
  }
}

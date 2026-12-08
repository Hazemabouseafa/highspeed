/**
 * Returns true when an error originates from a Prisma unique constraint violation (`P2002`)
 * or a raw PostgreSQL unique violation (`P2010` with SQLSTATE `23505`).
 */
export function isUniqueConstraintError(err: unknown): boolean {
  if (typeof err !== 'object' || err === null || !('code' in err)) {
    return false;
  }
  const typed = err as { code?: unknown; meta?: { code?: unknown } };
  if (typed.code === 'P2002') {
    return true;
  }
  if (typed.code === 'P2010' && typed.meta?.code === '23505') {
    return true;
  }
  return false;
}

/**
 * Returns true when an error originates from a PostgreSQL exclusion constraint violation
 * (SQLSTATE `23P01`, e.g. `booking_vehicles_active_vehicle_range_excl` via `EXCLUDE USING gist`).
 */
export function isExclusionConstraintError(err: unknown): boolean {
  if (typeof err !== 'object' || err === null) {
    return false;
  }
  const typed = err as {
    code?: unknown;
    meta?: {
      code?: unknown;
      driverAdapterError?: { cause?: { originalCode?: unknown } };
    };
    message?: unknown;
  };
  if (typed.code === '23P01') {
    return true;
  }
  if (typed.code === 'P2010' && typed.meta?.code === '23P01') {
    return true;
  }
  if (typed.meta?.driverAdapterError?.cause?.originalCode === '23P01') {
    return true;
  }
  if (
    typeof typed.message === 'string' &&
    (typed.message.includes('23P01') ||
      typed.message.includes('booking_vehicles_active_vehicle_range_excl'))
  ) {
    return true;
  }
  return false;
}

/**
 * Returns true for any database concurrency constraint violation (`P2002` unique or `23P01` exclusion).
 */
export function isBookingConcurrencyConstraintError(err: unknown): boolean {
  return isUniqueConstraintError(err) || isExclusionConstraintError(err);
}

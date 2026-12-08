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

import { PrismaClient } from '@prisma/client';
import { hash } from 'bcryptjs';

const [name, phone] = process.argv.slice(2);
const password = process.env.HST_ADMIN_PASSWORD;
if (!name || !phone || !password || password.length < 12) {
  console.error('Usage: HST_ADMIN_PASSWORD=<12+ chars> pnpm --filter @hst/api exec node scripts/create-admin.mjs <name> <phone>');
  process.exit(2);
}
const db = new PrismaClient();
try {
  const count = await db.user.count({ where: { role: 'ADMIN' } });
  if (count > 0) throw new Error('An admin account already exists. Provision additional admins through a reviewed admin workflow.');
  await db.user.create({ data: { name, phone, role: 'ADMIN', passwordHash: await hash(password, 12) } });
  console.log('Initial admin account created. Remove HST_ADMIN_PASSWORD from the environment now.');
} finally { await db.$disconnect(); }

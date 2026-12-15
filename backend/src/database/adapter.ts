import 'dotenv/config';
import { PrismaPg } from '@prisma/adapter-pg';

export function databaseAdapter() {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) throw new Error('Set DATABASE_URL in backend/.env');
  return new PrismaPg({ connectionString });
}

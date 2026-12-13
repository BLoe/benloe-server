// Prisma CLI configuration (Prisma 7). Only the CLI reads this file — `prisma
// generate`, `db push`, `migrate`, `studio`. The running service does not: it
// builds its own connection in src/services/db.ts.
//
// Prisma 7 no longer loads .env by itself, and DATABASE_URL is deliberately
// optional here so that `prisma generate` works on a box with no environment.
import { defineConfig } from 'prisma/config';

export default defineConfig({
  schema: 'prisma/schema.prisma',
  datasource: {
    url: process.env.DATABASE_URL ?? 'file:./artanis.db',
  },
});

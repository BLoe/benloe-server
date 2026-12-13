// Prisma CLI configuration (Prisma 7). Only the CLI reads this file — `prisma
// generate`, `db push`, `migrate`, `studio`. The running service does not: it
// builds its own connection in src/services/db.ts.
//
// Prisma 7 no longer loads .env by itself. DATABASE_URL is optional here so
// that `prisma generate` works on a box with no environment; when it is unset
// there is no datasource at all, so `db push` / `migrate` fail loudly instead
// of quietly creating a fresh ./artanis.db beside the real one.
import { defineConfig } from 'prisma/config';

export default defineConfig({
  schema: 'prisma/schema.prisma',
  ...(process.env.DATABASE_URL
    ? { datasource: { url: process.env.DATABASE_URL } }
    : {}),
});

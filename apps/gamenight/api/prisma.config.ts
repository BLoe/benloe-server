// Prisma 7 CLI configuration for prisma/schema.prisma (scripts: db:generate:auth).
// The datasource URL moved here from the schema's `datasource` block.
// `prisma generate` does not connect, so the URL may be absent at build time;
// commands that do connect (db push, migrate) need DATABASE_URL set.
import { defineConfig } from 'prisma/config';

export default defineConfig({
  schema: 'prisma/schema.prisma',
  datasource: {
    url: process.env.DATABASE_URL ?? '',
  },
});

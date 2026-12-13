// Prisma 7 CLI configuration for prisma/gamenight-schema.prisma
// (scripts: db:generate:gamenight, db:migrate:gamenight).
// A second config file because one config names exactly one schema and one
// datasource URL, and this schema reads GAMENIGHT_DATABASE_URL.
import { defineConfig } from 'prisma/config';

export default defineConfig({
  schema: 'prisma/gamenight-schema.prisma',
  datasource: {
    url: process.env.GAMENIGHT_DATABASE_URL ?? '',
  },
});

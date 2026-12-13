// Prisma 7 CLI configuration (generate, db push, migrate, studio).
//
// The CLI no longer reads `url` from schema.prisma and no longer loads a .env
// file by itself. DATABASE_URL is taken from the environment when it is set.
// `prisma generate` runs on every `npm ci` (postinstall), where it is not set
// and not needed, so its absence must not be an error here; a command that
// does need a database fails with Prisma's own "datasource url" message.
import { defineConfig } from 'prisma/config';

const url = process.env.DATABASE_URL;

export default defineConfig({
  schema: 'prisma/schema.prisma',
  ...(url ? { datasource: { url } } : {}),
});

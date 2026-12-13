import { PrismaBetterSqlite3 } from '@prisma/adapter-better-sqlite3';
import { PrismaClient } from '@prisma/client';

// One PrismaClient for the whole process.
//
// Prisma 7 has no built-in query engine: the client talks to SQLite through a
// driver adapter, and it no longer reads DATABASE_URL from the schema file.
//
// timestampFormat MUST stay 'unixepoch-ms'. Every DateTime in artanis.db was
// written by Prisma 5's engine as an integer count of milliseconds; the
// adapter's default would write new rows as ISO-8601 text instead. SQLite
// compares an integer as smaller than any text, so with mixed storage
// `expiresAt < now` and `expiresAt > now` silently give wrong answers — the
// checks that decide whether a session or a magic link is still valid.
//
// A relative `file:` path is resolved against the process's working directory
// (Prisma 5 resolved it against the prisma/ folder). Production passes an
// absolute path.
const url = process.env.DATABASE_URL;
if (!url) {
  throw new Error('DATABASE_URL environment variable is required');
}

const adapter = new PrismaBetterSqlite3(
  { url },
  { timestampFormat: 'unixepoch-ms' }
);

export const prisma = new PrismaClient({ adapter });

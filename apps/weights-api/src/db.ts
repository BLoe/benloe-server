import { PrismaBetterSqlite3 } from '@prisma/adapter-better-sqlite3';
import { PrismaClient } from './generated/prisma/client';

// Prisma 7 has no built-in database engine: the client talks to SQLite through
// a driver adapter, and the URL is handed to the adapter here rather than read
// from schema.prisma.
const url = process.env.DATABASE_URL;
if (!url) {
  throw new Error('DATABASE_URL is required (for example file:/srv/benloe/data/weights.db)');
}

// timestampFormat is load-bearing. Every DateTime already in weights.db was
// written by Prisma 5's engine as an INTEGER of milliseconds since the epoch.
// The adapter's default is ISO-8601 TEXT, which would leave the table with two
// encodings in one column: ORDER BY createdAt and the "today" range filter
// compare an integer with a string and silently go wrong, and Kevin's
// read-only mirror of this file would see mixed types. 'unixepoch-ms' keeps
// reading and writing the format that is already on disk.
const adapter = new PrismaBetterSqlite3({ url }, { timestampFormat: 'unixepoch-ms' });

// One client for the whole process (one SQLite connection), shared by every
// route module.
export const prisma = new PrismaClient({ adapter });

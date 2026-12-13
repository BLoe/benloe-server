import { PrismaBetterSqlite3 } from '@prisma/adapter-better-sqlite3';
import { PrismaClient } from './generated/prisma/client';

// Prisma 7 has no built-in database engine: the client talks to SQLite through
// a driver adapter, and the URL is handed to the adapter here rather than read
// from schema.prisma.
const url = process.env.DATABASE_URL;
if (!url) {
  throw new Error('DATABASE_URL is required (for example file:/srv/benloe/data/fitness.db)');
}

// timestampFormat is load-bearing. Every DateTime already in fitness.db was
// written by Prisma 5's engine as an INTEGER of milliseconds since the epoch.
// The adapter's default is ISO-8601 TEXT, which would leave a column holding
// two encodings: ORDER BY createdAt and the date-range filters on completions
// and metric values compare an integer with a string and silently go wrong.
// 'unixepoch-ms' keeps reading and writing the format that is already on disk.
const adapter = new PrismaBetterSqlite3({ url }, { timestampFormat: 'unixepoch-ms' });

// One client for the whole process (one SQLite connection), shared by every
// route module and the chat tool executor.
export const prisma = new PrismaClient({ adapter });

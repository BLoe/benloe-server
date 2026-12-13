import { PrismaBetterSqlite3 } from '@prisma/adapter-better-sqlite3';
import { PrismaClient } from '../generated/default/client';

// Prisma 7 has no built-in query engine: the client is given a driver adapter,
// and the `datasourceUrl` constructor option is gone. The URL keeps the
// `file:` form the old option took.
//
// timestampFormat is pinned to ISO-8601 text on purpose. The rows in
// gamenight.db were written by the better-sqlite3 services in this directory
// as `toISOString()` strings, so that is what DateTime columns hold; the
// adapter's other format (integer milliseconds) would mix the two in one
// column and break date comparisons.
const adapter = new PrismaBetterSqlite3(
  { url: process.env.DATABASE_URL ?? 'file:./prisma/gamenight.db' },
  { timestampFormat: 'iso8601' }
);

const prisma = new PrismaClient({
  adapter,
  log: process.env.NODE_ENV === 'development' ? ['query', 'info', 'warn', 'error'] : ['error'],
});

export { prisma };

// Clean shutdown
process.on('beforeExit', async () => {
  await prisma.$disconnect();
});

export default prisma;

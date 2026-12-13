import { join } from 'path';

// The one place that says which SQLite file the API opens. Both better-sqlite3
// services (database.ts and databaseService.ts) take it from here, and it is
// the same DATABASE_URL the ecosystem config sets (`file:/srv/benloe/data/gamenight.db`),
// so the API reads the database it is configured to read. They used to
// hardcode prisma/gamenight.db next to the source and ignore DATABASE_URL.
//
// The fallback is for running from a checkout with no environment.
export function gamenightDbPath(): string {
  const url = process.env['DATABASE_URL'];
  if (url) {
    return url.replace(/^file:/, '');
  }
  return join(__dirname, '../../prisma/gamenight.db');
}

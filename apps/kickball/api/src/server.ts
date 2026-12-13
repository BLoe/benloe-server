import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import dotenv from 'dotenv';

import { openDatabase } from './db';
import { requireManager } from './middleware/auth';
import { publicRoutes } from './routes/public';
import { adminRoutes } from './routes/admin';

// dotenv 17+ announces itself on stdout unless told not to.
dotenv.config({ path: '/run/benloe-secrets/kickball.env', quiet: true });

const PORT = Number(process.env.PORT || 3009);
const DB_PATH = process.env.KICKBALL_DB || '/srv/benloe/data/kickball.db';

const db = openDatabase(DB_PATH);
const app = express();

app.use(helmet());
app.use(
  cors({
    origin(origin, callback) {
      if (!origin || isAllowedOrigin(origin)) {
        callback(null, true);
      } else {
        callback(new Error('Not allowed by CORS'));
      }
    },
    credentials: true,
  })
);
app.use(express.json({ limit: '1mb' }));
app.use(cookieParser());

app.get('/health', (_req, res) => res.json({ status: 'ok', service: 'kickball-api' }));
app.get('/api/health', (_req, res) => res.json({ status: 'ok', service: 'kickball-api' }));

app.use('/api/public', publicRoutes(db));
app.use('/api', requireManager(db), adminRoutes(db));

app.use((error: Error, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  console.error('Unhandled error:', error);
  res.status(500).json({ error: 'Something went wrong on our end.' });
});

// Express 5 hands a failed bind (port in use) to this callback instead of
// letting the 'error' event crash the process, so the failure has to be raised
// here or the service would report "listening" and exit quietly.
const server = app.listen(PORT, '127.0.0.1', (error?: Error) => {
  if (error) throw error;
  console.log(`kickball-api listening on 127.0.0.1:${PORT}`);
});

for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.on(signal, () => {
    server.close(() => {
      db.close();
      process.exit(0);
    });
  });
}

// Whether a browser Origin may make credentialed requests: benloe.com, a true
// subdomain of it, or a local dev server. Decided on the parsed hostname; the
// old substring test (origin.includes('.benloe.com')) also accepted
// look-alikes such as https://x.benloe.com.attacker.net.
function isAllowedOrigin(origin: string): boolean {
  let url: URL;
  try {
    url = new URL(origin);
  } catch {
    return false;
  }
  if (url.origin !== origin || (url.protocol !== 'https:' && url.protocol !== 'http:')) {
    return false;
  }
  const host = url.hostname;
  if (host === 'benloe.com' || host.endsWith('.benloe.com')) {
    // The deployed sites are https on the default port; plain http or another
    // port on a benloe.com name is only ever a development setup.
    return process.env.NODE_ENV !== 'production' || (url.protocol === 'https:' && url.port === '');
  }
  return host === 'localhost' || host.endsWith('.localhost') || host === '127.0.0.1';
}

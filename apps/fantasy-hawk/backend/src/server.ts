import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import dotenv from 'dotenv';
import { initDatabase } from './services/database';
import { oauthRoutes } from './routes/oauth';
import { fantasyRoutes } from './routes/fantasy';

// benloe-secrets renders one tmpfs file per app: fantasy-hawk's own secret set
// merged over 'shared'. Reading any other app's file is not a rule we enforce
// here — the Yahoo keys are simply the only credentials in this one.
// quiet: dotenv 17+ prints an "injected env" line to stdout on every load.
dotenv.config({ path: '/run/benloe-secrets/fantasy-hawk.env', quiet: true });

const app = express();
const PORT = process.env.PORT || 3005;

// Initialize database
initDatabase();

// Trust proxy for proper IP forwarding behind Caddy
app.set('trust proxy', true);

// Security middleware
app.use(
  helmet({
    contentSecurityPolicy: false, // Handled by Caddy
  })
);

// CORS configuration - allow requests from benloe.com subdomains
app.use(
  cors({
    origin: function (origin, callback) {
      if (!origin || isAllowedOrigin(origin)) {
        callback(null, true);
      } else {
        console.log('CORS blocked origin:', origin);
        callback(new Error('Not allowed by CORS'));
      }
    },
    credentials: true,
  })
);

// Body parsing middleware
app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(cookieParser());

// API Routes
app.use('/api/oauth', oauthRoutes);
app.use('/api/fantasy', fantasyRoutes);

// Health check
app.get('/api/health', (req, res) => {
  res.json({
    status: 'healthy',
    service: 'fantasy-hawk-api',
    timestamp: new Date().toISOString(),
  });
});

// Error handling middleware
app.use((err: any, req: express.Request, res: express.Response, next: express.NextFunction) => {
  console.error('Server error:', err);
  res.status(err.status || 500).json({
    error: err.message || 'Internal server error',
  });
});

// Express 5 hands a listen failure (EADDRINUSE and the like) to this callback
// instead of letting it throw. Exit so PM2 restarts the process rather than
// leaving it alive with nothing listening.
app.listen(Number(PORT), '127.0.0.1', (error?: Error) => {
  if (error) {
    console.error(`Fantasy Hawk API failed to listen on port ${PORT}:`, error);
    process.exit(1);
  }
  console.log(`Fantasy Hawk API running on port ${PORT}`);
  console.log(`Environment: ${process.env.NODE_ENV}`);
  console.log(`Frontend URL: ${process.env.FRONTEND_URL}`);
});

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

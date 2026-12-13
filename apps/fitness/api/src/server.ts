// Must stay the first import: it loads the secrets file before ./db (pulled in
// by the route modules) reads DATABASE_URL.
import './env';
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';

import { authenticate } from './middleware/auth';
import { profileRoutes } from './routes/profile';
import { workoutRoutes } from './routes/workouts';
import { exerciseRoutes } from './routes/exercises';
import { completionRoutes } from './routes/completions';
import { metricRoutes } from './routes/metrics';
import { milestoneRoutes } from './routes/milestones';
import { chatRoutes } from './routes/chat';
import { weightsProxyRoutes } from './routes/weights-proxy';

const app = express();
const PORT = process.env.PORT || 3007;

// Security middleware
app.use(helmet());

// CORS configuration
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

// Express 5 leaves req.body undefined when a request carries no body; Express 4
// gave an empty object. The handlers destructure req.body, so a bodyless POST
// or PUT would turn their 400s into 500s. Keep the old contract in one place.
app.use((req, _res, next) => {
  req.body ??= {};
  next();
});

// Health check (no auth)
app.get('/health', (_req, res) => {
  res.json({ status: 'ok', service: 'fitness-api' });
});

app.get('/api/health', (_req, res) => {
  res.json({ status: 'ok', service: 'fitness-api' });
});

// Protected routes
app.use('/api/profile', authenticate, profileRoutes);
app.use('/api/workouts', authenticate, workoutRoutes);
app.use('/api/exercises', authenticate, exerciseRoutes);
app.use('/api/completions', authenticate, completionRoutes);
app.use('/api/metrics', authenticate, metricRoutes);
app.use('/api/milestones', authenticate, milestoneRoutes);
app.use('/api/chat', authenticate, chatRoutes);
app.use('/api/weights', authenticate, weightsProxyRoutes);

// User info endpoint
app.get('/api/user/me', authenticate, (req, res) => {
  res.json({ user: req.user });
});

// Error handling
app.use((err: Error, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  console.error('Error:', err);
  res.status(500).json({
    error: process.env.NODE_ENV === 'production' ? 'Internal server error' : err.message,
  });
});

// Express 5 passes a listen failure (EADDRINUSE and the like) to this callback
// instead of throwing it; exit so PM2 sees a dead process, not a silent one.
app.listen(Number(PORT), '127.0.0.1', (err?: Error) => {
  if (err) {
    console.error(`Fitness API could not listen on port ${PORT}:`, err);
    process.exit(1);
  }
  console.log(`Fitness API running on port ${PORT}`);
});

export default app;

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

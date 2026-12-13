// Must stay the first import: it loads .env before ./services/db (pulled in by
// the routes below) reads DATABASE_URL at import time.
import './env';
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import cookieParser from 'cookie-parser';
import path from 'path';

import { authRoutes } from './routes/auth';
import { userRoutes } from './routes/user';
import { apiKeysRouter } from './routes/apikeys';
import { adminRoutes } from './routes/admin';
import { claudeRouter } from './routes/claude';
import { authenticate } from './middleware/auth';
import { authService } from './services/auth';
import { isAllowedOrigin, safeRedirect, scriptJson } from './services/origins';

const app = express();
const PORT = process.env.PORT || 3002;

// Trust X-Forwarded-* only from the reverse proxy on this host (Caddy reaches
// us over loopback; we listen on 127.0.0.1 only). `true` trusted every hop,
// which makes req.ip the left-most X-Forwarded-For entry — whatever the
// client typed — and express-rate-limit refuses to key on that.
app.set('trust proxy', 'loopback');

// Security middleware
app.use(
  helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        styleSrc: ["'self'", "'unsafe-inline'"],
        scriptSrc: ["'self'", "'unsafe-inline'"],
        imgSrc: ["'self'", 'data:', 'https:'],
      },
    },
  })
);

// Rate limiting - only protect sensitive auth endpoints, not token validation
const authLimiter = rateLimit({
  windowMs: parseInt(process.env.RATE_LIMIT_WINDOW_MS || '900000'), // 15 minutes
  limit: parseInt(process.env.RATE_LIMIT_MAX_REQUESTS || '20'), // 20 login attempts per 15 minutes
  message:
    'Too many authentication attempts from this IP, please try again later.',
  standardHeaders: true,
  legacyHeaders: false,
});

// Rate-limit the endpoints a stranger can hit to make the service do work:
// requesting a magic link (sends mail) and redeeming one (token guessing).
// The limiter used to be mounted on /login, /register, /forgot-password and
// /reset-password, none of which exist, so it limited nothing.
// /api/auth/agent-login is left out on purpose. A limit there buys nothing: an
// agent key is 192 random bits looked up by its SHA-256, so it cannot be
// guessed at any rate, and /api/auth/me accepts the same key as a Bearer token
// and has to stay unlimited (every app calls it on every request). It would
// cost something: everything on this box reaches us as 127.0.0.1, so one
// harness with a stale key would spend the budget for every agent.
// Token validation (/api/auth/me) stays unrestricted.
app.use('/api/auth/magic-link', authLimiter);
app.use('/api/auth/verify', authLimiter);

// CORS configuration
app.use(
  cors({
    origin: function (origin, callback) {
      // No Origin header (same-origin navigation, server-to-server), or
      // benloe.com / a true subdomain / a localhost dev server. Decided on the
      // parsed hostname — see services/origins.ts.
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

// Express 5 leaves req.body undefined when no parser handled the request
// (Express 4 gave {}). Keep the old shape so a bodiless POST still reaches the
// route's own validation instead of failing on the body itself.
app.use((req, _res, next) => {
  if (req.body === undefined) {
    req.body = {};
  }
  next();
});

// Static files
app.use(express.static(path.join(__dirname, '../public')));

// View engine setup
app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, '../views'));
// Available in every template: how a value gets into an inline <script>, and
// the redirect check, so a view is safe whatever its route handed it.
app.locals.scriptJson = scriptJson;
app.locals.safeRedirect = safeRedirect;

// Routes
app.use('/api/auth', authRoutes);
app.use('/api/users', authenticate, userRoutes);
app.use('/api/keys', authenticate, apiKeysRouter);
app.use('/api/claude', authenticate, claudeRouter);
app.use('/api/admin', authenticate, adminRoutes);

// Frontend routes
app.get('/', async (req, res) => {
  const { token } = req.cookies;

  if (token) {
    try {
      // Validate the token before redirecting
      const decoded = await authService.verifyJWT(token);
      const user = await authService.getUserById(decoded.userId);

      if (user) {
        // Token is valid, redirect to dashboard
        return res.redirect('/dashboard');
      } else {
        // User not found, clear invalid token
        res.clearCookie('token', {
          httpOnly: true,
          secure: process.env.NODE_ENV === 'production',
          sameSite: 'lax',
          domain:
            process.env.NODE_ENV === 'production' ? '.benloe.com' : undefined,
        });
      }
    } catch (error) {
      // Token is invalid, clear it
      res.clearCookie('token', {
        httpOnly: true,
        secure: process.env.NODE_ENV === 'production',
        sameSite: 'lax',
        domain:
          process.env.NODE_ENV === 'production' ? '.benloe.com' : undefined,
      });
    }
  }

  // No token or invalid token, show login page
  const redirectUrl = safeRedirect(req.query.redirect, '');
  res.render('login', { redirectUrl });
});

app.get('/dashboard', authenticate, (req, res) => {
  res.render('dashboard', { user: req.user });
});

app.get('/admin', authenticate, (req, res) => {
  if (req.user?.role !== 'admin') return res.redirect('/dashboard');
  res.render('admin');
});

app.get('/verify', (req, res) => {
  const token = typeof req.query.token === 'string' ? req.query.token : '';
  const redirect = safeRedirect(req.query.redirect, '/dashboard');
  res.render('verify', { token, redirect });
});

// Error handling
app.use(
  (
    err: Error,
    _req: express.Request,
    res: express.Response,
    _next: express.NextFunction
  ) => {
    console.error('Error:', err);
    res.status(500).json({
      error:
        process.env.NODE_ENV === 'production'
          ? 'Internal server error'
          : err.message,
    });
  }
);

// Express 5 hands a listen failure (port in use, …) to this callback instead
// of letting the 'error' event crash the process. Exit so PM2 sees it.
app.listen(Number(PORT), '127.0.0.1', (error?: Error) => {
  if (error) {
    console.error('Failed to start Artanis Auth Server:', error);
    process.exit(1);
  }
  console.log(`🔐 Artanis Auth Server running on port ${PORT}`);
});

export default app;

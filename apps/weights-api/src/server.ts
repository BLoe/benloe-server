// Must stay the first import: it loads a local .env (development only; in
// production PM2 supplies the environment) before ./db reads DATABASE_URL.
import './env';
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';

import { exerciseRoutes } from './routes/exercises';
import { workoutRoutes } from './routes/workouts';
import { prRoutes } from './routes/prs';
import { debugLogs, authenticate } from './middleware/auth';

const app = express();
const PORT = process.env.PORT || 3003;

// Security middleware
app.use(helmet());

// CORS configuration
app.use(
  cors({
    origin: function (origin, callback) {
      // Allow requests from benloe.com subdomains and main domain
      if (
        !origin ||
        origin === 'https://benloe.com' ||
        origin === 'http://benloe.com' ||
        origin === 'https://weights.benloe.com' ||
        origin === 'http://weights.benloe.com' ||
        origin.includes('.benloe.com') ||
        origin.includes('localhost')
      ) {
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

// Routes
app.use('/api/exercises', exerciseRoutes);
app.use('/api/workouts', workoutRoutes);
app.use('/api/prs', prRoutes);

// Health check
app.get('/health', (req, res) => {
  res.json({ status: 'ok', service: 'weights-api' });
});

// Debug logs endpoint (no auth required for debugging)
app.get('/api/debug/logs', (req, res) => {
  res.json({ 
    logs: debugLogs,
    timestamp: new Date().toISOString(),
    totalLogs: debugLogs.length
  });
});

// Clear debug logs endpoint 
app.post('/api/debug/clear', (req, res) => {
  debugLogs.length = 0; // Clear the array
  res.json({ 
    message: 'Debug logs cleared',
    timestamp: new Date().toISOString()
  });
});

// User info endpoint (requires auth)
app.get('/api/user/me', authenticate, (req, res) => {
  res.json({ 
    user: req.user 
  });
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
    console.error(`Weights API could not listen on port ${PORT}:`, err);
    process.exit(1);
  }
  console.log(`💪 Weights API running on port ${PORT}`);
});

export default app;

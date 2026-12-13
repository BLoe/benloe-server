import dotenv from 'dotenv';

// Loaded before anything reads process.env (see the first import in
// server.ts). In production PM2 supplies DATABASE_URL and the rest; values
// already in the environment win over the file.
//
// quiet: dotenv 17+ prints an "injected env (n) from ..." line to stdout on
// every load unless told not to.
dotenv.config({ path: '/run/benloe-secrets/fitness.env', quiet: true });

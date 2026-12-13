import dotenv from 'dotenv';

// quiet: dotenv 17+ prints an "injected env (n) from .env" line to stdout on
// every load unless told not to, including when the file does not exist.
dotenv.config({ quiet: true });

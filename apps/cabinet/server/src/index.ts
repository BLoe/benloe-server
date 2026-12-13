// Privilege drop FIRST (§13.2): PM2's own uid switching can't work while PM2
// lives under /root (its fork wrapper is unreadable to the target user), so
// the daemon starts us as root and we immediately become claude-worker.
// Nothing — not even module side effects below — runs with root privileges.
const proc = process as NodeJS.Process & {
  initgroups?(user: string, extraGroup: string): void;
  setgid?(id: string | number): void;
  setuid?(id: string | number): void;
};
if (proc.getuid?.() === 0) {
  const RUN_AS = process.env.CABINET_RUN_AS ?? 'claude-worker';
  proc.initgroups?.(RUN_AS, RUN_AS);
  proc.setgid?.(RUN_AS);
  proc.setuid?.(RUN_AS);
}
if (proc.getuid?.() === 0) {
  console.error('refusing to run as root');
  process.exit(1);
}

// setuid() above drops our effective uid to claude-worker, but Node never
// touches process.env on privilege drop — HOME is still whatever the root
// pm2 daemon had (HOME=/root) when it forked us. The Claude Agent SDK's
// bash tool captures process.env verbatim when it builds a session's shell
// snapshot, so every bash tool call inherited the wrong HOME (wrong ~,
// `git fetch` failing to write .git/FETCH_HEAD, etc.) unless the caller
// prefixed HOME=... by hand. Fix it before AgentRuntime/the SDK is ever
// touched below. os.userInfo().homedir queries the OS user database by
// *effective uid* directly — unlike os.homedir(), it does not consult
// $HOME — so it reports the right directory even though $HOME is still
// wrong at this point.
try {
  const correctHome = userInfo().homedir;
  if (correctHome && process.env.HOME !== correctHome) {
    process.env.HOME = correctHome;
  }
} catch {
  // Best-effort: if the user database lookup fails, leave HOME as-is
  // rather than crash startup over it.
}

import { EventEmitter } from 'node:events';
import { mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { userInfo } from 'node:os';
import { openDb } from './db/index.js';
import { Embedder } from './embeddings/index.js';
import { EpisodicStore } from './episodic/index.js';
import { MemoryStore } from './memory/index.js';
import { ApprovalQueue } from './tiers/approvals.js';
import { AgentRuntime } from './runtime/agent.js';
import { buildCabinetMcpServer, cabinetAllowedTools } from './tools/cabinet.js';
import { buildExternalMcpServers } from './integrations/mcp.js';
import { buildApp, safeCredKey } from './gateway/app.js';
import { PlaidClient, CLIENT_ID_CRED, SECRET_CRED, SECRETS_DASHBOARD } from './integrations/plaid.js';
import { seedInsurancePlan } from './domains/healthcare.js';
import { Scheduler } from './scheduler/index.js';
import { buildJobs } from './scheduler/jobs.js';
import { PushService, pushConfigFromEnv } from './push/index.js';
import { schedulePendingDeployConfirmationWatch } from './deploy/pendingConfirmation.js';
import { markShutdown, scheduleInterruptedTurnResume } from './gateway/pendingTurn.js';
import { startGithubAppTokenLoop } from './integrations/githubApp.js';

const DATA_DIR = process.env.CABINET_DATA_DIR ?? '/srv/benloe/data/cabinet';
const PORT = Number(process.env.PORT ?? 3008);
const OWNER = process.env.CABINET_OWNER_EMAIL;

if (!OWNER) {
  console.error('CABINET_OWNER_EMAIL is required — refusing to start without the owner wall.');
  process.exit(1);
}

mkdirSync(DATA_DIR, { recursive: true });
process.env.CABINET_MODELS_DIR ??= join(DATA_DIR, 'models');

/**
 * Read once at startup — not per healthz request, not a git subprocess in
 * the running server. scripts/write-build-info.mjs bakes this file at build
 * time (npm run build) with the commit that was actually compiled, so
 * healthz.buildMarker (gateway/app.ts) tells you what's really deployed
 * instead of a hand-typed string that goes stale after the next deploy.
 */
function readBuildInfo(): { sha: string; builtAt: string } {
  try {
    return JSON.parse(readFileSync(join(import.meta.dirname, 'build-info.json'), 'utf8'));
  } catch {
    return { sha: 'unknown', builtAt: 'unknown' };
  }
}
const buildInfo = readBuildInfo();

const cabinet = openDb(join(DATA_DIR, 'cabinet.db'));
const episodic = new EpisodicStore(join(DATA_DIR, 'episodic.db'));
const embedder = new Embedder();
// Two roots: the private memory directory, and the repo-sourced prompt layers
// shipped beside the code (src/prompts, copied to dist/prompts at build).
// MemoryStore.PROMPT_CORE declares which layer comes from which.
const memory = new MemoryStore(join(DATA_DIR, 'memory'));
memory.ensureTemplates();
seedInsurancePlan(cabinet.db);
schedulePendingDeployConfirmationWatch(cabinet.db, DATA_DIR, buildInfo.sha);

const approvals = new ApprovalQueue(cabinet.db);
const widgetBus = new EventEmitter();

// Before AgentRuntime exists: scrubs the GitHub App private key out of
// process.env (agent shells snapshot it) and keeps GH_TOKEN fresh instead.
startGithubAppTokenLoop();

// Plaid. Constructed before buildApp and before the MCP server because both
// need the same instance: the gateway serves Link and the webhook, the
// scheduler syncs nightly, and the agent's money tools read through it.
//
// It no longer takes a decryption key: as of 2026-08-02 every Plaid credential
// lives in cabinet-secrets and is reached over a unix socket (docs/SECRETS.md).
// This process holds none of them.
const plaid = new PlaidClient(cabinet.db);

// Prime the broker status cache once, here, so configured() — which is
// synchronous and called from routes, MCP tools and the scheduler — has a real
// answer before the first request rather than the pessimistic 'unknown'
// default. This is the ONLY awaited status poll; every later refresh runs in
// the background off a stale TTL.
void plaid.refreshStatus().then((status) => {
  if (status.state === 'ready') return;
  // Three states, three different next actions, so three different messages.
  // A single "plaid not configured" line would have sent Ben to re-paste
  // credentials during a socket outage that had nothing to do with them.
  if (status.state === 'unreachable') {
    console.warn(`plaid: secrets broker unreachable — ${status.detail ?? 'no detail'}`);
  } else {
    console.warn(
      `plaid: not configured (${status.environment}) — store '${CLIENT_ID_CRED}' and '${SECRET_CRED}' at ${SECRETS_DASHBOARD} to enable the money domain`,
    );
  }
});

const cabinetMcp = buildCabinetMcpServer({
  db: cabinet.db,
  readonlyDb: cabinet.readonlyDb,
  episodic,
  embedder,
  memory,
  approvals,
  widgetBus,
  plaid,
});

const runtime = new AgentRuntime({
  db: cabinet.db,
  memory,
  approvals,
  widgetBus,
  allowedTools: cabinetAllowedTools(),
  mcpServers: { cabinet: cabinetMcp, ...buildExternalMcpServers(process.env) },
});

// Web push. Configured means VAPID keys are present; unconfigured is a valid
// state (the routes say so and the UI offers nothing to turn on) rather than a
// startup failure — a server without notifications still works, it just can't
// reach Ben when a tab isn't open.
const pushConfig = pushConfigFromEnv();
const pushService = new PushService(cabinet.db, pushConfig);
if (!pushConfig) console.warn('push: no VAPID keys configured — scheduled pings cannot reach any device');

// Built unconditionally (constructing it arms nothing — only .start() does)
// so it can back both the real cron timers below AND the authenticated
// manual trigger (gateway/app.ts's POST /api/admin/jobs/:name/run), which
// needs the exact same JobSpec array the timers use, not a rebuilt copy.
const scheduler = new Scheduler(
  buildJobs({
    db: cabinet.db,
    runtime,
    approvals,
    widgetBus,
    episodic,
    embedder,
    dataDir: DATA_DIR,
    pushService,
    plaid,
  }),
);

const app = buildApp({
  db: cabinet.db,
  runtime,
  approvals,
  widgetBus,
  ownerEmail: OWNER,
  embedderStatus: () => embedder.status(),
  episodic,
  embedder,
  memory,
  scheduler,
  buildMarker: buildInfo.sha,
  dataDir: DATA_DIR,
  push: pushService,
  plaid,
});

app.listen(PORT, '127.0.0.1', (err?: Error) => {
  // Express 5 passes a listen failure (EADDRINUSE, EACCES) to this callback
  // instead of letting the server's 'error' event crash the process, which is
  // what Express 4 did. Without this the process would log "listening", arm
  // the scheduler below and run with no HTTP listener at all. Exit non-zero so
  // PM2 sees a failed start, exactly as before.
  if (err) {
    console.error(`cabinet-api failed to listen on 127.0.0.1:${PORT}: ${err.message}`);
    process.exit(1);
  }
  console.log(`cabinet-api listening on 127.0.0.1:${PORT} (auth mode: ${runtime.authMode})`);
});

// If a turn died with the previous process (self-redeploy, crash), resume
// its chat — see gateway/pendingTurn.ts. After listen(): the resume turn
// broadcasts over /api/events, which should be up before anything fires.
// liveSha is what ACTUALLY booted — the resume path reports a self-deploy's
// outcome against it rather than against what the deploy intended.
scheduleInterruptedTurnResume({ db: cabinet.db, runtime, widgetBus, dataDir: DATA_DIR, liveSha: buildInfo.sha });

// Sweep approvals that expired while we were down (§14).
approvals.expireOverdue();

// Proactive routines (§11) — CABINET_SCHEDULER=off for tests/dev.
if (process.env.CABINET_SCHEDULER !== 'off') {
  scheduler.start();
  console.log('scheduler armed:', JSON.stringify(scheduler.nextFireTimes()));
}

const shutdown = (signal: string) => {
  // FIRST: freeze the pending-turn breadcrumb. The graceful close below keeps
  // the event loop alive long enough for an aborted in-flight turn to unwind
  // its finally block — which would otherwise delete the marker the next
  // boot's resume depends on (observed live, 2026-07-15: two deploys in a row
  // resumed nothing because the dying process cleaned up after itself).
  markShutdown();
  console.log(`${signal}: shutting down — pending-turn marker frozen`);
  void embedder.close().finally(() => {
    cabinet.close();
    episodic.close();
    process.exit(0);
  });
};
process.once('SIGTERM', () => shutdown('SIGTERM'));
process.once('SIGINT', () => shutdown('SIGINT'));

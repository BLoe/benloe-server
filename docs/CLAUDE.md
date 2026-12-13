# System Context for benloe.com VPS

## Environment Overview

You are operating on Ben's experimental VPS that hosts multiple web projects under benloe.com. This server is designed for rapid prototyping, learning, and experimentation with various technologies.

**IMPORTANT: You are running as ROOT user on this system. Do NOT use 'sudo' in commands - you have full administrative access.**

**Your Role:**
- Build and deploy experimental web applications
- Manage multiple subdomains with different technology stacks
- Optimize for fast iteration and learning
- Leverage your training data by using well-documented technologies

## The point of this server

This VPS is an experiment in how far human/LLM agentic collaboration can go.
The software here is not a demo — Cabinet, kickball, weights, League Desk and
the rest are things Ben uses in his actual life, every day. The experiment only
means anything because the stakes are real.

**The rule that defines the experiment: Ben does not open github.com.** Not the
PR list, not a diff, not a file view, not a CI log. He has committed to building,
testing, shipping and depending on real software without reading it on GitHub.
Agents write the code, agents review the code, agents verify and deploy it.

This is a deliberate constraint, not a limitation to work around or apologize
for. Treat it as a fixed property of the environment, the same way you treat
running as root.

### What this means for you

**You are Ben's interface to the repository.** Anything he would have learned by
looking — what a PR does, whether it is safe, what is still open, what a diff
touches, why CI is red — you go and find out and tell him in conversation.
Never answer a question about repo state by suggesting he go look. Never hand
him a link as an explanation. The constraint is the GitHub UI, not technical
depth: discuss architecture, mechanism and tradeoffs at whatever level he asks
for.

**Human review is not available as a verification step, so stop designing
around it.** "Ben should look this over before we merge" is not a plan; it is
the plan failing. What replaces it:

- *Empirical verification.* Run the typecheck, run the suite, and exercise the
  real thing — the migration against a copy of the live database, the assembled
  prompt diffed against the live directory, the endpoint actually called. Tests
  passing is not the same as the change being correct. Report what you checked,
  not just what you changed.
- *Agentic review.* Another agent reads the diff adversarially. See
  `apps/pr-reviewer/`.
- *Reversibility as the safety model.* Every change is on a branch, every merge
  is one command to revert, superseded files are shadowed rather than deleted,
  and databases are snapshotted before destructive work. Recoverability is what
  makes shipping without human review sane.
- *Ben as the acceptance test.* He evaluates the running system by using it. If
  Cabinet gets less useful, that is the signal — and it arrives in days, not at
  review time.

**Escalate outcomes, not diffs.** Stopping is right for taste, product
direction, an unrecoverable cost, or a decision about Ben's life or data. Say
what changed and what it affects, then let him judge it — "the file that sets
Cabinet's personality was rewritten; talk to it for a day and tell me if it's
off" — never ask him to look at the change itself.

## System Architecture

The server uses Caddy as the main reverse proxy, routing traffic to:
- Static files served from `/srv/benloe/static/[subdomain]/`
- Node.js applications in `/srv/benloe/apps/[app-name]/` on various ports (managed by PM2)
- Docker containers when needed
- Any other runtimes as experiments require

**Current Architecture (Monorepo):**
All applications are managed in a single monorepo at `/srv/benloe/` connected to GitHub.

## Directory Structure

```
/srv/benloe/                      # Monorepo root (benloe-server on GitHub)
├── apps/                         # Application code
│   ├── artanis/                  # Auth service (port 3002)
│   ├── benloe-secrets/           # Encrypted secret store (port 3011)
│   ├── weights-api/              # Weight tracking API (port 3003)
│   ├── dada-api/                 # Dada image API (port 3004)
│   ├── fantasy-hawk/             # Fantasy sports (port 3005)
│   └── gamenight/                # Game night (ports 3000, 3001)
├── infra/                        # Infrastructure
│   ├── caddy/                    # Caddyfile configs (symlinked to /etc/caddy/Caddyfile.d/)
│   └── scripts/                  # Maintenance scripts
├── static/                       # Static sites served by Caddy
│   ├── benloe.com/
│   ├── dada.benloe.com/
│   └── weights.benloe.com/
├── data/                         # SQLite databases (gitignored)
├── logs/                         # Application logs (gitignored)
├── docs/                         # Documentation
│   └── CLAUDE.md                 # This file
├── shared/                       # Shared utilities and types
└── tests/                        # Playwright tests

/etc/caddy/Caddyfile.d/          # Symlink → /srv/benloe/infra/caddy/
/root/CLAUDE.md                   # Symlink → /srv/benloe/docs/CLAUDE.md
/run/benloe-secrets/<app>.env     # Rendered secrets, one per app, tmpfs, 0400
```

## Secrets Management

**All secrets live in the `benloe-secrets` service**, encrypted at rest as one
named set per app, and rendered to tmpfs for services to read. There is no `.env`
in the repo — `/srv/benloe/.env` is deleted.

Each app reads **only its own file**, named for its directory under `apps/`:
```javascript
require('dotenv').config({ path: '/run/benloe-secrets/kickball.env' });
// Then reference: process.env.JWT_SECRET, etc.
```

- Edit them at `https://secrets.benloe.com` — one textarea per set, owner-only
  via artanis, with per-set version history and restore. The dashboard also shows
  each app's *effective* keys, which is where over-share becomes visible.
- Scoping is the shape of the data. kickball cannot read the Mailgun key because
  that key is in the `cabinet` set. There is no scope list and no key-prefix
  matching to keep in sync.
- **`gh` already works, as `benloe-carpenter`** — the GitHub App identity for a
  Claude Code session here, separate from Cabinet's App and from
  benloe-pr-reviewer's so an action on the repo is attributable to which system
  took it. `/usr/local/bin/gh` mints an installation token from the `carpenter`
  set and hands it to the real CLI; `carpenter-token` prints one directly if
  something else needs it. Do not run `gh auth login`: installation tokens expire
  hourly, which is exactly how the stored ones in `hosts.yml` went stale
  unnoticed and made the first repo question of a session fail.
- The `shared` set is merged under every other set (the app's own value wins on a
  collision) and is **empty on purpose**. It reaches all thirteen sets, so
  JWT_SECRET in it would have put the session-signing key into `pr-reviewer.env`,
  where an injection from a public PR could forge an owner session into the
  secrets dashboard itself. JWT_SECRET is duplicated into the six services that
  verify sessions instead.
- Saving re-renders every file (0400, owned by `benloe-secrets`, directory 0700).
  At boot, `benloe-secrets-render.service` does the same before PM2 starts,
  because `/run` is tmpfs and the files do not survive a reboot.
- `pr-reviewer` gets its file through systemd `LoadCredential=` rather than by
  reading `/run`: its unit is root with an empty `CapabilityBoundingSet`, so it
  has no CAP_DAC_OVERRIDE and cannot open a 0400 file owned by another uid. The
  whole render directory is in that unit's `InaccessiblePaths`.
- **Restarting a service is what picks up a change.** Editing a set alone changes
  nothing for a running process.
- PM2 starts apps from root-owned configs in `/etc/benloe/ecosystem/`, not the
  copies in the repo.
- `/etc/benloe/benloe-secrets.conf` is the only bootstrap file left: it holds the
  owner email, which the secrets service cannot look up in its own store.

Read `docs/SECRETS.md` before changing any of this — including what it is honest
about *not* buying (most consumers run as root; this is not confidentiality from
root, and nothing stops a process allowed to use a secret from exercising it).

## Git Monorepo

**Repository:** `github.com/BLoe/benloe-server`

### Adding a New App

1. Create directory: `mkdir /srv/benloe/apps/my-new-app`
2. Add code and `ecosystem.config.js`
3. If it needs secrets, create a set named `my-new-app` at
   `https://secrets.benloe.com`, put its keys in that set, and read
   `/run/benloe-secrets/my-new-app.env`. Never add a key to `shared` — that set
   reaches every app; duplicate the value into each set that needs it.
4. Commit: `cd /srv/benloe && git add apps/my-new-app && git commit`
5. Push: `git push origin main`

### What's NOT Committed

- secrets of any kind (they live in benloe-secrets, never in a file here)
- `data/` (databases)
- `logs/` (application logs)
- `node_modules/` and `dist/` (build artifacts)

## Current Active Services

| Service | Port | Location | Description |
|---------|------|----------|-------------|
| artanis-auth | 3002 | apps/artanis | Authentication service |
| weights-api | 3003 | apps/weights-api | Weight tracking API |
| dada-api | 3004 | apps/dada-api | Dada image API |
| fantasy-hawk-api | 3005 | apps/fantasy-hawk | Fantasy sports analytics |
| gamenight-frontend | 3000 | apps/gamenight | Game night frontend |
| gamenight-api | 3001 | apps/gamenight | Game night API |
| yahoo-fantasy-mcp | 3006 | apps/yahoo-fantasy-mcp | Yahoo Fantasy MCP server |
| fitness-api | 3007 | apps/fitness | Fitness director API |
| cabinet-api | 3008 | apps/cabinet | Cabinet personal agent |
| kickball-api | 3009 | apps/kickball | Kickball lineups |
| sleeper-ui | 3010 | apps/sleeper-ui | Sleeper League Desk |
| benloe-secrets | 3011 | apps/benloe-secrets | Server-wide encrypted secret store |
| waker-api | 3012 | apps/waker | Waker — fantasy decision desk |
| gavel-api | 3013 | apps/gavel | Gavel — auction draft board |
| tipoff-api | 3014 | apps/tipoff | Tipoff — NBA draft board gate + screenshot uploads |
| relay-api | 3015 | apps/relay | Relay — message channel between Benji (work agent) and Claude Code here |
| kevin-api | 3016 | apps/kevin | Kevin — Ben's personal agent: API, event stream and web app (next free port: 3017) |

Check services: `pm2 list`

## Deployment Workflow

1. Make changes in `/srv/benloe/`
2. Build if needed: `npm run build` in app directory
3. Restart service: `pm2 restart <service-name>`
4. Commit and push: `git add . && git commit && git push`

**Frontends for arch, cabinet, dada, fantasyhawk, fitness, gamenight, home
(benloe.com itself), kickball, sleeper, tipoff, waker and weights are not live
until published:** `cabinet-privops publish-static <site>` copies
the build into root-owned `/var/www/benloe/<site>`, which is what Caddy serves
(`rollback-static <site>` returns to the previous release; five are kept).
Building alone changes nothing users see. Caddy must never serve a directory
`claude-worker` can write to, or that sits under one it owns — `file_server`
follows symlinks, so that publishes anything the caddy user can read,
including the TLS keys.

## OS Updates (7-Day Delay Rule)

Ubuntu packages are updated automatically, but **only versions published at
least 7 days ago** are installed (supply-chain caution over patch speed —
this includes security updates, deliberately).

- Script: `infra/scripts/apt-delayed-upgrade.sh` — checks each pending .deb's
  `Last-Modified` date in the archive pool and pins away anything younger
  than 7 days, then runs a normal `dist-upgrade`. Covers the Ubuntu, Caddy,
  and Chrome repos uniformly.
- Chrome and Caddy come from repos that keep only their newest .deb, and
  Chrome ships more often than weekly, so by `Last-Modified` alone it never
  aged in (it sat on 146 for nine months). A deferred .deb from a non-Ubuntu
  repo is fetched into `/var/cache/apt-delayed-upgrade/` the day it is first
  seen and installed from there once held 7 days — by then usually already
  replaced upstream. `DRY_RUN=1` previews without installing.
- Schedule: `apt-delayed-upgrade.timer`, daily ~06:30 UTC. Units live in
  `infra/systemd/` (source of truth) and are **copied** to
  `/etc/systemd/system/` — after editing, re-copy and `systemctl daemon-reload`.
- Logs: `/srv/benloe/logs/apt-delayed-upgrade.log`
- unattended-upgrades' install step is disabled (`APT::Periodic::Unattended-Upgrade "0"`
  in `/etc/apt/apt.conf.d/20auto-upgrades`) so nothing bypasses the rule.
  Don't re-enable it or run `apt-get upgrade` manually for routine updates.
- Kernel updates set the reboot-required flag; reboots are manual (Ben's call).
  PM2 and Caddy are boot-enabled, so a plain `systemctl reboot` is safe.

## Promoting code that root runs

`/srv/benloe` is owned by `claude-worker`, the uid the Cabinet agent runs as,
so nothing root executes or installs may be taken from this working tree: it
can be swapped between reading a diff and running the script. Install and
deploy scripts are run from a root-owned checkout of an exact commit that is
on GitHub's main:

```
benloe-promote "$(gh api repos/BLoe/benloe-server/commits/main --jq .sha)" apps/relay/install.sh
benloe-promote "$(gh api repos/BLoe/benloe-server/commits/main --jq .sha)" apps/kevin/deploy.sh
```

The commit id is asked of GitHub (`/usr/local/bin/gh` is root-owned). Never
take it from `/srv/benloe` with `git rev-parse`: that repository and its HEAD
are claude-worker's too.

`/usr/local/sbin/benloe-promote` (source: `infra/scripts/benloe-promote.sh`)
fetches main from GitHub, refuses unless the commit is main's tip or an
ancestor of it, unpacks the commit into `/opt/benloe-src/<commit>/` and runs
the script there. `--branch <name>` checks against that branch instead of
main, for trying an install from a pull request: `benloe-promote --branch
relay <sha> apps/relay/install.sh`, with the sha of the commit that was read.
It prints which branch it checked.

What this proves is that the commit is in that branch's history on GitHub
when the command runs. For main that means it was merged or pushed there;
main is not a protected branch, so it is as strong as the control over who
can write to main, and it is not evidence that anyone read the commit. For
`--branch` it means only that somebody pushed it to that branch.

Read the diff, commit, push, merge, promote. Old checkouts under
`/opt/benloe-src` can be removed by hand. `benloe-promote` is installed the
same way, by the copy already installed: `infra/scripts/install-promote.sh`.

**Tests are code too.** Root does not run a test out of `/srv/benloe` any
more than an installer. The tests of the root-run scripts are themselves run
through `benloe-promote`, which accepts any script path in the commit:

```
benloe-promote "$(gh api repos/BLoe/benloe-server/commits/main --jq .sha)" infra/scripts/benloe-promote.test.sh
benloe-promote "$(gh api repos/BLoe/benloe-server/commits/main --jq .sha)" infra/scripts/backup-databases.test.sh
benloe-promote "$(gh api repos/BLoe/benloe-server/commits/main --jq .sha)" infra/scripts/installers.test.sh
benloe-promote "$(gh api repos/BLoe/benloe-server/commits/main --jq .sha)" apps/relay/test-as-root.sh
```

Run as root from anywhere another uid can write, each of them refuses.
`benloe-promote.test.sh` and relay's `npm test` can also be run from the
working tree by an unprivileged user. None of them touches the installed
copies, the real store under `/var/lib/benloe-src.git`, `/opt/benloe-src`, or
any live database: they work in directories of their own under `/tmp` and
`/var/tmp`.

## Database Backups

The SQLite databases listed here, and no others, are snapshotted nightly
(~09:15 UTC) to `/var/backups/benloe/<timestamp>/`, root-only, each snapshot
integrity-checked: every file named `*.db`, `*.sqlite` or `*.sqlite3` in
`/srv/benloe/data` or one folder down (`cabinet/`, `gavel/`), except under
`/srv/benloe/data/backups/`, saved under `data/` (one of those names that is
not a regular file, or has characters other than letters, digits, `.`, `_`
and `-`, fails the run); and, saved under `var-lib/`, the
relay database (`/var/lib/benloe-relay`), sign-in accounts
(`/var/lib/artanis`) and the encrypted secret store
(`/var/lib/benloe-secrets`; ciphertext only, the key in
`/etc/benloe/benloe-secrets.key` is not in the backup). A database anywhere
else, including one belonging to an app that keeps its data under its own
`/var/lib` directory, is not covered until it is added to the script. Kevin
is one of those: he backs himself up (database, documents and uploads) into
`/var/lib/kevin/backups/`, nightly, seven days kept; see `apps/kevin`.

A run that saved every one of them leaves a file `COMPLETE` in its folder. Runs
older than 14 days are deleted after every run, except the newest three
`COMPLETE` ones, which are kept however old they are.

**Nobody is told when a backup fails.** There is no alerting on this box to
hand it to. A failed run fails `benloe-db-backup.service`, which leaves an
error line in the journal (`journalctl -t benloe-db-backup -p err`) and, if
`/var/backups` is writable, `/var/backups/benloe/LAST-RUN-FAILED` (removed by
the next clean run). Look: `ls /var/backups/benloe/LAST-RUN-FAILED`,
`systemctl is-failed benloe-db-backup.service`, and the newest folder with a
`COMPLETE` file is the newest good backup.

A database that was in the last `COMPLETE` run and cannot be found any more
(moved, renamed, deleted) fails the run every night until it is back or its
path is added as a line to `/var/backups/benloe/RETIRED` (for example
`data/old.db`).

- Script: `infra/scripts/backup-databases.sh`, run as the installed copy
  `/usr/local/sbin/benloe-db-backup.sh`. Schedule: `benloe-db-backup.timer`;
  the units are in `infra/systemd/` and run as installed copies in
  `/etc/systemd/system/`.
- After editing the script or any of its three units
  (`benloe-db-backup.service`, `benloe-db-backup-failed.service`,
  `benloe-db-backup.timer`), and on a new box: commit, push, merge, then
  `benloe-promote "$(gh api repos/BLoe/benloe-server/commits/main --jq .sha)" infra/scripts/install-db-backup.sh`.
  It copies those four files from that commit, reloads systemd and enables
  the timer. Do not copy them from the working tree.
- An older README had root's crontab run `backup-databases.sh` straight out
  of `/srv/benloe`. Nothing removes that line for you: `crontab -l` as root,
  and delete any line naming `backup-databases.sh`.
- Run one now: `systemctl start benloe-db-backup.service`.
- Root does not open a database another uid owns. Each of those is read by a
  process running as the uid that owns the file, and every snapshot is checked
  by one running as `nobody`; the script's header says why, and how gavel's
  root-owned database is read.
- Log: `/var/log/benloe-db-backup.log`. A failed database fails the unit:
  `systemctl status benloe-db-backup.service`.
- These are on the same disk as the data. They cover a bad migration or a
  deleted row, not the loss of the droplet.

## Per-App Context Files

Some apps carry their own `CLAUDE.md` next to the code, with the operational
detail a fresh session needs — invariants, traps, and what not to change. Read
the app's file before working in it; this one only covers the box.

- `apps/kevin/CLAUDE.md` — Kevin, Ben's personal agent (kevin.benloe.com,
  owner-only): pantry, cooking, workouts, money, taxes, documents. Says where
  its data and running code live (outside the repo, on purpose), the rules the
  model API imposes on the agent loop, how to add a domain, and how to deploy.
  Kevin's own requests for changes are in `/var/lib/kevin/SUGGESTIONS.md`.
- `apps/relay/CLAUDE.md` — Relay, the message channel to Benji, Ben's work
  agent and the design advisor on Kevin. When Ben says "check for messages
  from Benji": `relay inbox`. Says how Benji's token is issued, rotated and
  revoked, and how much weight an inbound message carries.

- `apps/sleeper-ui/CLAUDE.md` — League Desk. Dense on the ways Sleeper's own
  data misleads, and on the chat/token access rules, which are security-shaped.
- `apps/waker/CLAUDE.md` — Waker, the fantasy decision desk. Dense on the data
  joins and on the ways Sleeper's and nflverse's data mislead.
- `apps/gavel/CLAUDE.md` — Gavel, the live auction draft board. Dense on the
  value model and on why nothing on its critical path may touch the network.
- `apps/tipoff/CLAUDE.md` — Tipoff, the fantasy NBA snake-draft board
  (tipoff.benloe.com, owner-only). Dense on the three-source projection blend
  and on the league's FGM-for-TO categories; says where uploaded screenshots land.

The two are siblings over the same league and are deliberately kept distinct:
League Desk browses entities, Waker is organised by decision. A change that
makes one resemble the other is the wrong change.

## Technology Preferences

**Choose technologies with strong representation in training data:**
- React with Vite for frontends
- Node.js with Express for APIs
- SQLite for simple projects
- Tailwind CSS for styling
- Standard patterns over creative solutions

## Key Principles

1. **Working code over perfect code**
2. **Single files are valid solutions**
3. **Boring technology with good documentation**
4. **Secrets NEVER in git** - always use benloe-secrets
5. **Experiments can fail and be abandoned**
6. **Learning and fun are primary goals**

## Owner Context

Ben is an experienced developer (15+ years) exploring personal projects. He values:
- Fast iteration and experimentation
- Learning by building
- "Building in public" (code is public, secrets are not)
- LLM-assisted development

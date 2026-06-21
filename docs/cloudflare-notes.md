# Edge-deployed Next.js + Postgres — Cheat Sheet

Reference notes for deploying this `create-t3-turbo` app to **Cloudflare Workers**
(via **OpenNext**) with **Neon** Postgres behind **Hyperdrive**. Written as a
learning aid — the concepts transfer to other serverless/edge platforms too.

## The request flow (production)

```
Browser
  → Cloudflare Worker        (your Next.js app, built by OpenNext)
  → Hyperdrive               (edge connection pool)
  → Neon                     (Postgres)
```

## The two tools

| Tool | Role |
|------|------|
| `@opennextjs/cloudflare` | **Adapter** — turns `next build` output into a Worker (`.open-next/worker.js`) |
| `wrangler` | **CLI** — run the Worker locally, manage bindings/secrets, deploy |

## Core concepts (the transferable ones)

- **Serverless + a database is a fundamental mismatch.** Databases allow a
  *limited* number of persistent connections; serverless spins up *many
  ephemeral* instances. The fix is always a **connection pooler** between them
  (Hyperdrive here; PgBouncer / RDS Proxy / Supavisor elsewhere). Symptom of
  getting it wrong: connection timeouts / "too many connections".
- **Edge runtimes are not Node.** They run V8 isolates, so frameworks need an
  **adapter**, and some Node APIs differ. Always ask: "Node, or edge runtime?"
- **Bindings are request-scoped.** Resources (DB pool, KV, R2) are handed to
  your code **per request**, not at startup. Read them via
  `getCloudflareContext()` — only valid inside a request handler.
- **Lazy initialization.** Build clients on first *use*, never at import, so the
  request-scoped env/bindings are available. (See `packages/db/src/client.ts`.)
- **Secrets live in layers** — never in git or chat:
  - `.env` → local Node (`next dev`)
  - `.dev.vars` → local Worker (`preview`)
  - Cloudflare secret store / Hyperdrive config → production
- **Schema evolution:** `push` (fast, no history — prototyping) vs
  `generate` + `migrate` (versioned, reviewable — production).
- **Connection strings:** *direct* (straight to Postgres — for migrations and
  when you put your own pooler in front) vs *pooled* (through the provider's
  pooler). With Hyperdrive, feed it the **direct** string — Hyperdrive is the pool.

## Decisions — when do I use which?

| Situation | Use |
|-----------|-----|
| Schema change, prototyping | `pnpm db:push` |
| Schema change, production | `drizzle-kit generate` + `migrate` |
| Connection string for Hyperdrive / migrations | **direct** |
| Raw serverless without a pooler | **pooled** |
| Run locally on Node (HMR) | `dev` (reads `.env`) |
| Run locally on the real Workers runtime | `preview` (reads `.dev.vars` + bindings) |

## Commands

```bash
# Environment (this repo needs Node 22 + pnpm 10 via corepack)
nvm use                         # reads .nvmrc → Node 22
hash -r                         # clear the shell's cached command paths

# Database (Drizzle)
pnpm db:push                    # sync schema → DB (no migration files)
pnpm db:studio                  # visual DB browser

# Local development
pnpm -F @acme/nextjs dev        # Node dev server (HMR)
pnpm -F @acme/nextjs preview    # build + run the real Worker locally (workerd)
pnpm -F @acme/nextjs deploy     # build + ship to Cloudflare

# Wrangler / Cloudflare
npx wrangler login              # authenticate
npx wrangler whoami             # check active account
npx wrangler hyperdrive list    # list Hyperdrive pools
npx wrangler hyperdrive create <name> --connection-string="<DIRECT url>"
npx wrangler secret put <NAME>  # store a production secret (never in .env)
```

## Key files (this project)

| File | Purpose |
|------|---------|
| `apps/nextjs/wrangler.jsonc` | Worker config + bindings (`HYPERDRIVE`, assets) |
| `apps/nextjs/open-next.config.ts` | OpenNext adapter config |
| `apps/nextjs/next.config.js` | calls `initOpenNextCloudflareForDev()` |
| `apps/nextjs/.dev.vars` | local Worker env (gitignored secret) |
| `packages/db/src/client.ts` | lazy, request-scoped DB client |
| `.env` | local Node secrets (gitignored) |

## Gotchas we hit (and the lesson)

| Symptom | Cause / fix |
|---------|-------------|
| pnpm `ERR_PNPM_UNSUPPORTED_ENGINE` | wrong Node version → `nvm use`, then `hash -r` |
| `Cannot find name 'process'` (TS) | using a runtime global ⇒ declare `@types/node` |
| `post.all` hung ~30s then 500 (in `preview`) | direct edge→Postgres connection — exactly why Hyperdrive exists |
| `no local hyperdrive connection string` | local Hyperdrive emulation needs a real Postgres string for **build and preview**; production uses the real config |

## Local Hyperdrive note

Cloudflare can't emulate its edge pool on your machine, so local `preview`/`build`
need `CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE` pointed at a real
Postgres. This repo's `preview`/`deploy` scripts reuse `POSTGRES_URL` for that.
In production the deployed Worker uses the real Hyperdrive config (Neon connection
stored encrypted on Cloudflare) — no local string involved.

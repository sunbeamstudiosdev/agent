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

## Secrets & production deploy — the big lesson

**The golden rule:** real secrets must **never** be present in the *build*
environment, because build tools bake the environment into the output artifact.
Production secrets belong in the platform's **secret store**, injected at
**runtime** — not in `.env`, not in the bundle.

### How secrets leak (the trap we hit)

OpenNext snapshots the build-time env into `.open-next/cloudflare/next-env.mjs`
inside the Worker. Building with the real `.env` loaded (`pnpm with-env`) baked
the **real Neon password and `AUTH_SECRET`** straight into the deployed bundle.

### The fix (two parts)

1. **Build with placeholders**, not real secrets, so `next-env.mjs` is harmless.
   In this repo the `deploy`/`upload` scripts export fake `POSTGRES_URL` /
   `AUTH_SECRET` for the build. (`preview` still uses real `.env` — it's local-only.)
2. **Set real secrets at runtime** via Cloudflare's secret store:
   ```bash
   cd apps/nextjs && npx wrangler secret put AUTH_SECRET
   ```

### Runtime precedence (why this works)

The Worker's `init.js` does, in order:
```js
process.env[key] = value;                    // Cloudflare runtime secrets/vars FIRST
process.env[key] ??= nextEnvVars[mode][key]; // baked values only fill GAPS (??=)
```
So **runtime secrets win**; baked placeholders are only fallbacks. Verify a
framework's behavior by reading its output, don't guess.

### Where each secret actually lives (this app)

| Secret | Lives in | In the bundle? |
|--------|----------|----------------|
| `AUTH_SECRET` | Cloudflare secret store (runtime) | placeholder only |
| DB credentials | Hyperdrive config (encrypted) + Neon | no (placeholder URL) |

`POSTGRES_URL` isn't a runtime secret in prod — the placeholder satisfies the
schema's URL check and the real connection comes from the Hyperdrive binding.

### Rotation is a chain, not a button

When a DB credential leaks, it lives in several places — update them **in order**:

```bash
# 1. Rotate in Neon (dashboard → branch → Roles → reset password)
# 2. Update the Hyperdrive config (uses the HEX id, not the name)
npx wrangler hyperdrive update <hex-id> --connection-string="<new DIRECT url>"
# 3. Update local files: .env  and  apps/nextjs/.dev.vars
# 4. Rebuild/redeploy if needed
```

Rotate on a genuine **exposure event** (secret in git, a deployed artifact, a
public paste) — not on every session. A secret in a local gitignored file is fine.

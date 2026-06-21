import { getCloudflareContext } from "@opennextjs/cloudflare";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";

import * as schema from "./schema";

/**
 * Resolve the Postgres connection string at *call time*, never at import time.
 *
 * On Cloudflare Workers, prefer the Hyperdrive binding's connection string: it
 * points at Hyperdrive's edge connection pool rather than directly at Neon, which
 * is what fixes the connection timeout we hit talking to Postgres straight from
 * the edge. getCloudflareContext() only works inside a request handler — which is
 * fine, because the lazy proxy below means this runs on first DB *use*, not at
 * import.
 *
 * Everywhere else (local `next dev`, plain Node) we fall back to POSTGRES_URL.
 */
function getConnectionString(): string {
  try {
    const { env } = getCloudflareContext();
    const hyperdrive = (env as { HYPERDRIVE?: { connectionString?: string } })
      .HYPERDRIVE;
    if (hyperdrive?.connectionString) return hyperdrive.connectionString;
  } catch {
    // Not running on Workers — fall through to the env var.
  }

  const url = process.env.POSTGRES_URL;
  if (!url) throw new Error("Missing POSTGRES_URL");
  return url;
}

function createDb() {
  // postgres-js does not open a TCP connection here — it connects lazily on the
  // first query — so constructing the client is cheap.
  const client = postgres(getConnectionString());
  return drizzle({ client, schema, casing: "snake_case" });
}

type Database = ReturnType<typeof createDb>;

// Built once per isolate, on first use, then reused for subsequent queries.
let instance: Database | undefined;

/**
 * Lazily-initialized database client.
 *
 * Exposed as a Proxy so callers keep the simple `import { db }` API, but the real
 * client — and the connection-string read — is deferred until `db` is first
 * *used*, which is always inside a request handler. That deferral is what makes
 * it safe on Cloudflare Workers, where there is no import-time env.
 */
export const db = new Proxy({} as Database, {
  get(_target, prop) {
    instance ??= createDb();
    const value = instance[prop as keyof Database];
    return typeof value === "function" ? value.bind(instance) : value;
  },
});

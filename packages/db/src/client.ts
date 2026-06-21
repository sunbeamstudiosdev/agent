import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";

import * as schema from "./schema";

/**
 * Resolve the Postgres connection string at *call time*, never at import time.
 *
 * On a traditional Node server, process.env is populated at startup, so reading
 * it during import is fine. On Cloudflare Workers there is no import-time env:
 * secrets and resources (e.g. a Hyperdrive binding) are handed to your code
 * per-request. Reading the connection string inside a function that only runs on
 * first DB use means the same code works in both worlds.
 *
 * Stage 4 (Hyperdrive) will extend this to prefer env.HYPERDRIVE.connectionString
 * from the Cloudflare request context when running on Workers.
 */
function getConnectionString(): string {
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

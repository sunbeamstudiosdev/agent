import { defineCloudflareConfig } from "@opennextjs/cloudflare";

// Minimal config: use OpenNext's defaults for now. We can add an R2-backed
// incremental cache (for ISR) and other overrides later once the basic deploy works.
export default defineCloudflareConfig({});

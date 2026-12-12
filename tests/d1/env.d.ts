import type { D1Migration } from '@cloudflare/vitest-plugin';

declare global {
  // biome-ignore lint/style/noNamespace: the vitest pool types its env by merging into the Cloudflare namespace.
  namespace Cloudflare {
    interface Env {
      DB: D1Database;
      TEST_MIGRATIONS: D1Migration[];
    }
  }
}

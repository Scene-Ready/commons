declare module '*.sql?raw' {
  const sql: string;
  export default sql;
}

// biome-ignore lint/style/noNamespace: the vitest pool types its env by merging into the Cloudflare namespace.
declare namespace Cloudflare {
  interface Env {
    PUBLISHER: DurableObjectNamespace<import('./worker').Publisher>;
  }
}

import { DurableObject } from 'cloudflare:workers';
import migration from '../../migrations/outbox/0001_outbox_event.sql?raw';

/** A publisher whose data is in a Durable Object, with the outbox table copied from the migration. */
export class Publisher extends DurableObject {
  constructor(ctx: DurableObjectState, env: Cloudflare.Env) {
    super(ctx, env);
    ctx.storage.sql.exec(migration);
    ctx.storage.sql.exec(`CREATE TABLE task (id TEXT PRIMARY KEY, status TEXT NOT NULL)`);
  }
}

export default { fetch: () => new Response(null, { status: 404 }) };

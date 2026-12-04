/**
 * The only module that imports posthog-js. The build bundles it into its own
 * file (`dist/analytics/posthog.js`), which the client imports when the
 * browser is idle, so apps never install posthog-js and pages never wait on it.
 */

// The named export: posthog-js has no "type": "module", so NodeNext reads its
// typings as CommonJS and a default import would be the namespace.
import { posthog } from 'posthog-js/dist/module.slim.no-external.js';
import type { PostHogClient } from './client.js';

const client: PostHogClient = posthog;
export default client;

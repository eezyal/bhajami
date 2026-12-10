import { bindings, defineConfig } from '@cloudflare/config';
import * as entrypoint from './src/index.ts' with { type: 'cf-worker' };

export default defineConfig({
  worker: {
    name: 'bhajami-voice-asr',
    entrypoint,
    compatibilityDate: '2026-12-09',
    observability: {
      enabled: true,
      traces: {
        enabled: true,
      },
    },
    domains: ['voice-asr.bhajamisai.app'],
    env: {
      AI: bindings.ai({
        dev: { remote: true },
      }),
      VOICE_WORKER_SECRET: bindings.secret(),
    },
  },
});

// @ts-check
import { defineConfig } from 'astro/config';
import react from '@astrojs/react';
import cloudflare from '@astrojs/cloudflare';

// NOTE: redirects for the old (pre-tidy) URLs are handled in the custom worker
// entrypoint (src/worker-entrypoint.ts), not here. Astro's `redirects` config
// normalises trailing slashes away and, for redirects to prerendered pages,
// only emits an exact slashless _redirects rule — so the trailing-slash form of
// an old URL (the directory-format form most inbound links use) would 404. The
// worker matches /old and /old/ uniformly. See that file for the URL map.
export default defineConfig({
  site: 'https://songdance.co',
  output: 'static',
  adapter: cloudflare({
    imageService: 'compile',
    // Custom worker entrypoint so the generated worker also exports a
    // `scheduled` handler for the hourly intake-assessment Cron trigger.
    workerEntryPoint: {
      path: './src/worker-entrypoint.ts',
      // AppBridge: the member app's way in (its service binding SITE).
      namedExports: ['AppBridge'],
    },
  }),
  integrations: [react()],
  vite: {
    build: {
      // The browser bundles are lowered to what Safari 12 parses (iOS 12, the
      // last version older iPhones and iPads get). Vite's default keeps ?. and
      // ??, which Safari only reads from 13.1: on those devices a page's
      // scripts never ran, and a checkout button fell back to the browser's own
      // submit, which reloaded the page as if nothing happened (December 2026).
      // Missing browser APIs are filled in by BrowserFallbacks.astro.
      target: ['es2018', 'safari12'],
    },
  },
});

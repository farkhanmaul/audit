import { defineConfig } from 'astro/config';
import sitemap from '@astrojs/sitemap';

export default defineConfig({
  site: 'https://audit.farkhanmaul.id',
  output: 'static',
  integrations: [
    sitemap({
      filter: (p) =>
        !p.includes('/404') &&
        !p.endsWith('/bot/') &&
        !p.endsWith('/apps/') &&
        !p.endsWith('/person/'),
    }),
  ],
  build: { inlineStylesheets: 'never' },
  vite: { build: { assetsInlineLimit: 0 } },
});

import { defineConfig } from 'astro/config';
import sitemap from '@astrojs/sitemap';

export default defineConfig({
  site: 'https://pantauweb.farkhanmaul.id',
  output: 'static',
  integrations: [
    sitemap({ filter: (p) => !p.includes('/404') }),
  ],
  build: { inlineStylesheets: 'never' },
  vite: { build: { assetsInlineLimit: 0 } },
});

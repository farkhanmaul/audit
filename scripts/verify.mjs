import fs from 'node:fs';
import path from 'node:path';

const distDir = path.resolve('dist');
const required = [
  'index.html',
  'web/index.html',
  'person/index.html',
  'methodology/index.html',
  '404.html',
  '_headers',
  '_routes.json',
  'robots.txt',
  'sitemap-index.xml',
];

for (const rel of required) {
  if (!fs.existsSync(path.join(distDir, rel))) {
    console.error('MISSING:', rel);
    process.exit(1);
  }
}

const pages = ['index.html', 'web/index.html', 'person/index.html', 'methodology/index.html'];
let combinedHtml = '';
for (const page of pages) {
  const html = fs.readFileSync(path.join(distDir, page), 'utf8');
  combinedHtml += '\n' + html;
  if (/\sstyle="/i.test(html)) {
    console.error(`Inline style detected in ${page}`);
    process.exit(1);
  }
  if (/src="\/js\/app\.js"/i.test(html)) {
    console.error(`Unhashed /js/app.js detected in ${page}`);
    process.exit(1);
  }
  if (!/src="\/_astro\/[^"]+\.js"/i.test(html)) {
    console.error(`Missing hashed /_astro/*.js bundle in ${page}`);
    process.exit(1);
  }
}

// Verify every getElementById(...) in src/scripts/app.js exists in built HTML
const appSrc = fs.readFileSync(path.resolve('src/scripts/app.js'), 'utf8');
const ids = [...new Set([...appSrc.matchAll(/getElementById\(['"]([^'"]+)['"]\)/g)].map((m) => m[1]))];
const missingIds = ids.filter((id) => !combinedHtml.includes(`id="${id}"`));
if (missingIds.length) {
  console.error('Missing DOM IDs referenced by app.js:', missingIds);
  process.exit(1);
}

console.log(`audit.farkhanmaul.id verification passed! (${pages.length} pages, ${ids.length} DOM IDs verified, content-hashed JS)`);

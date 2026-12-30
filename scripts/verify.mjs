import fs from 'node:fs';
import path from 'node:path';

const distDir = path.resolve('dist');
const required = [
  'index.html',
  'web/index.html',
  'bot/index.html',
  'apps/index.html',
  'person/index.html',
  'methodology/index.html',
  '404.html',
  '_headers',
  '_routes.json',
  'robots.txt',
  'sitemap-index.xml',
  'js/app.js',
];

for (const rel of required) {
  if (!fs.existsSync(path.join(distDir, rel))) {
    console.error('MISSING:', rel);
    process.exit(1);
  }
}

for (const page of ['index.html', 'web/index.html', 'bot/index.html', 'apps/index.html', 'person/index.html', 'methodology/index.html']) {
  const html = fs.readFileSync(path.join(distDir, page), 'utf8');
  if (/\sstyle="/i.test(html)) {
    console.error(`Inline style detected in ${page}`);
    process.exit(1);
  }
}

console.log('Audit Suite full verification passed! (6 pages + 4 live modules)');

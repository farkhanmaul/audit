import fs from 'node:fs';
import path from 'node:path';

const distDir = path.resolve('dist');
for (const rel of ['index.html', '404.html', '_headers', 'robots.txt', 'sitemap-index.xml', 'js/app.js']) {
  if (!fs.existsSync(path.join(distDir, rel))) {
    console.error('MISSING:', rel);
    process.exit(1);
  }
}
const html = fs.readFileSync(path.join(distDir, 'index.html'), 'utf8');
if (/\sstyle="/i.test(html)) {
  console.error('Inline style detected in index.html');
  process.exit(1);
}
console.log('PantauWeb verification passed!');

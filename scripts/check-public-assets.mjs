import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const PUBLIC_DIR = path.join(ROOT, 'public');
const SRC_DIR = path.join(ROOT, 'src');
const INDEX_HTML = path.join(ROOT, 'index.html');

const FORBIDDEN_PATTERNS = [/aistudio/i, /paste_/i, /master[_ -]?prompt/i];

function walkFiles(dir) {
  if (!fs.existsSync(dir)) return [];
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  const results = [];
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...walkFiles(full));
    } else if (entry.isFile()) {
      results.push(full);
    }
  }
  return results;
}

const sourceFiles = [
  ...walkFiles(SRC_DIR).filter((file) => /\.(ts|tsx|js|jsx|css|html|json|md)$/i.test(file)),
  ...(fs.existsSync(INDEX_HTML) ? [INDEX_HTML] : []),
];

const corpus = sourceFiles.map((file) => fs.readFileSync(file, 'utf8')).join('\n');
const publicFiles = walkFiles(PUBLIC_DIR);

const failures = [];

for (const file of publicFiles) {
  const rel = path.relative(PUBLIC_DIR, file).split(path.sep).join('/');
  const urlPath = `/${rel}`;
  const encodedPath = `/${rel.split('/').map(encodeURIComponent).join('/')}`;

  if (FORBIDDEN_PATTERNS.some((pattern) => pattern.test(rel))) {
    failures.push(`Forbidden asset path in public/: ${rel}`);
    continue;
  }

  if (!corpus.includes(urlPath) && !corpus.includes(encodedPath)) {
    failures.push(`Unreferenced file in public/: ${rel} (not referenced in src/ or index.html)`);
  }
}

if (failures.length > 0) {
  console.error('[check-public-assets] Build blocked due to unexpected files in public/:');
  for (const failure of failures) {
    console.error(`  - ${failure}`);
  }
  process.exit(1);
}

console.log(`[check-public-assets] OK (${publicFiles.length} referenced public asset(s)).`);

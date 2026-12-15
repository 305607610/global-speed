import { cpSync, existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const manifest = JSON.parse(readFileSync(path.join(root, 'manifest.json'), 'utf8'));
const pkg = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'));

if (manifest.version !== pkg.version) {
  throw new Error(`Version mismatch: manifest ${manifest.version} vs package.json ${pkg.version}`);
}

// Only runtime files belong in the store archive. Test pages, the icon
// source, dev tools, and package metadata stay out of the package.
const INCLUDE = [
  'manifest.json',
  'background.js',
  'content.js',
  'quality.js',
  'shared',
  'popup',
  'options',
  'icons',
];

const slug = 'global-speed';
const distDir = path.join(root, 'dist');
const stageDir = path.join(distDir, `${slug}-${manifest.version}`);
const zipPath = path.join(distDir, `${slug}-${manifest.version}.zip`);

rmSync(stageDir, { recursive: true, force: true });
mkdirSync(stageDir, { recursive: true });

for (const entry of INCLUDE) {
  const source = path.join(root, entry);
  if (!existsSync(source)) throw new Error(`Missing runtime file: ${entry}`);
  cpSync(source, path.join(stageDir, entry), { recursive: true });
}

const required = [
  'manifest.json',
  'background.js',
  'content.js',
  'quality.js',
  'shared/domain.js',
  'shared/storage.js',
  'popup/popup.html',
  'options/options.html',
  'icons/icon128.png',
];
for (const file of required) {
  if (!existsSync(path.join(stageDir, file))) throw new Error(`Package is missing ${file}`);
}

rmSync(zipPath, { force: true });

const python = process.env.PYTHON || 'python';
let entries = [];
try {
  entries = execFileSync(
    python,
    ['-I', path.join(root, 'tools', 'make_zip.py'), stageDir, zipPath],
    { encoding: 'utf8' },
  )
    .split(/\r?\n/)
    .filter(Boolean);
} catch (error) {
  throw new Error(
    `Could not create the ZIP. Python 3 must be on PATH (or set PYTHON).\n${error.message}`,
  );
}

if (!entries.includes('manifest.json')) {
  throw new Error('manifest.json must be at the ZIP root');
}
if (entries.some((entry) => /^(test\/|tools\/|app\.png$|package\.json$)/.test(entry))) {
  throw new Error('Dev-only files leaked into the store package');
}

console.log(entries.map((entry) => `  ${entry}`).join('\n'));
console.log(`\nStore package: ${zipPath}`);
console.log(`Unpacked staging folder: ${stageDir}`);
console.log('Load the staging folder in chrome://extensions to verify before uploading.');
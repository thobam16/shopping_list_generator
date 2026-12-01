import { access, cp, lstat, mkdir, readFile, realpath, rm } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const output = path.resolve(root, 'dist');
const files = ['index.html','admin.html','app.js','admin.js','style.css','admin.css','firebase-config.js','logo.svg','favicon.svg','src'];
await Promise.all(files.map(file => access(path.join(root, file))));
// Rebuild only this checkout's exact dist directory, never a symlink/junction target.
if (path.dirname(output) !== root || path.basename(output) !== 'dist') throw new Error('Unexpected build output path.');
const existing = await lstat(output).catch(error => { if (error.code !== 'ENOENT') throw error; });
if (existing) {
  if (!existing.isDirectory() || existing.isSymbolicLink() || path.relative(await realpath(root), await realpath(output)) !== 'dist') throw new Error('Build output must be the workspace dist directory, not a link.');
  await rm(output, { recursive: true });
}
await mkdir(output);
for (const file of files) await cp(path.join(root, file), path.join(output, file), { recursive: true });
for (const folder of ['data','imgs']) {
  try { await cp(path.join(root, folder), path.join(output, folder), { recursive: true }); } catch (error) { if (error.code !== 'ENOENT') throw error; }
}
const config = await readFile(path.join(root, 'firebase-config.js'), 'utf8');
console.log('Built Cook in dist/. Private backups are excluded.');
if (/firebaseConfig\s*=\s*null/.test(config)) console.log('Local mode: configure the new Firebase project before publishing.');

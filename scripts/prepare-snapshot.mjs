/** Prepare the public local-development snapshot from an already verified backup. */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { decodeFirestoreDocument } from '../src/model.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const backupDir = process.argv[2] && path.resolve(process.argv[2]);
if (!backupDir) throw new Error('Usage: node scripts/prepare-snapshot.mjs <verified-backup-directory>');
const verified = spawnSync(process.execPath, [path.join(root, 'scripts/verify-backup.mjs'), backupDir], { encoding: 'utf8' });
if (verified.status !== 0) throw new Error(`Backup verification failed: ${verified.stderr || verified.stdout}`);
const rawBytes = await readFile(path.join(backupDir, 'recipe-documents.json'));
const documents = JSON.parse(rawBytes);
const originalRecipes = documents.map(decodeFirestoreDocument);
const sha256 = value => createHash('sha256').update(value).digest('hex');

// Generated outputs may be reused unchanged, but this command never overwrites
// an existing file with different content. The raw source and manifest are read-only.
async function writeGenerated(destination, bytes) {
  const buffer = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes, 'utf8');
  await mkdir(path.dirname(destination), { recursive: true });
  try {
    await writeFile(destination, buffer, { flag: 'wx' });
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
    assert.deepEqual(await readFile(destination), buffer, `Refusing to overwrite existing different output: ${destination}`);
  }
}

const recipes = [];
let imageBytes = 0;
let ingredientCount = 0;
for (const original of originalRecipes) {
  const recipe = structuredClone(original);
  assert.ok(recipe.id && !recipe.id.includes('/'), 'Valid document ID required');
  const match = /^data:(image\/[a-zA-Z0-9.+-]+);base64,([A-Za-z0-9+/]+={0,2})$/.exec(recipe.image || '');
  if (match) {
    const bytes = Buffer.from(match[2], 'base64');
    const extensions = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif' };
    const extension = extensions[match[1]];
    assert.ok(extension, 'Unsupported image format; retain the raw backup and handle this format explicitly.');
    const relativePath = `data/images/${encodeURIComponent(recipe.id)}.${extension}`;
    await writeGenerated(path.join(root, relativePath), bytes);
    assert.equal(`data:${match[1]};base64,${(await readFile(path.join(root, relativePath))).toString('base64')}`, original.image);
    recipe.image = relativePath;
    imageBytes += bytes.length;
  }
  assert.deepEqual(recipe.ingredients, original.ingredients, `All ingredient fields and quantities preserved: ${recipe.id}`);
  ingredientCount += original.ingredients?.length || 0;
  // The only permitted change is replacing the embedded image with its exact-byte file.
  assert.deepEqual({ ...recipe, image: original.image }, original, `All recipe fields preserved: ${recipe.id}`);
  recipes.push(recipe);
}

const snapshot = JSON.stringify(recipes, null, 2) + '\n';
await writeGenerated(path.join(root, 'data/recipes.json'), snapshot);
const manifest = JSON.parse(await readFile(path.join(backupDir, 'manifest.json'), 'utf8'));
const portable = {
  schemaVersion: 1,
  exportedAt: manifest.completedAt,
  source: manifest.source.projectId,
  recipes: originalRecipes,
};
await writeGenerated(path.join(backupDir, 'portable-cook.json'), JSON.stringify(portable, null, 2) + '\n');
assert.deepEqual(JSON.parse(await readFile(path.join(backupDir, 'portable-cook.json'), 'utf8')).recipes, originalRecipes);
assert.deepEqual(await readFile(path.join(backupDir, 'recipe-documents.json')), rawBytes, 'Raw backup remains unchanged');

const report = {
  format: 'cook-snapshot-preparation-report', version: 1,
  sourceBackup: path.basename(backupDir),
  sourceDocumentsSha256: sha256(rawBytes),
  recipes: recipes.length, ingredientRows: ingredientCount,
  imageBytes, recipeJsonBytes: Buffer.byteLength(snapshot),
  snapshotSha256: sha256(snapshot),
  portableSha256: sha256(await readFile(path.join(backupDir, 'portable-cook.json'))),
  checks: ['Original API backup verified', 'All document IDs preserved', 'All recipe fields preserved', 'All ingredient rows and quantities preserved', 'Extracted image files reconstruct original data URLs exactly', 'Portable export preserves decoded records', 'Raw backup unchanged'],
  note: 'portable-cook.json and snapshot-report.json are derived additions. The original manifest covers only the original API export files.',
};
await writeGenerated(path.join(backupDir, 'snapshot-report.json'), JSON.stringify(report, null, 2) + '\n');
console.log(JSON.stringify({ ...report, snapshot: path.join(root, 'data/recipes.json'), portable: path.join(backupDir, 'portable-cook.json') }, null, 2));

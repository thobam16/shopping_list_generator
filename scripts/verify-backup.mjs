/** Validate a downloaded backup offline. No network access or database writes. */
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';

const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const backupDir = process.argv[2] && path.resolve(process.argv[2]);
if (!backupDir) throw new Error('Usage: node scripts/verify-backup.mjs <backup-directory>');
const readJson = async relative => JSON.parse(await readFile(path.join(backupDir, relative), 'utf8'));
const manifest = await readJson('manifest.json');
assert.equal(manifest.format, 'cook-legacy-recipes-backup');
assert.equal(manifest.version, 1);
assert.equal(manifest.source.projectId, 'shopping-list-generator-14c2e');
assert.ok(manifest.recipeCount > 0);

for (const file of manifest.files) {
  const resolved = path.resolve(backupDir, file.path);
  assert.ok(resolved.startsWith(backupDir + path.sep), 'Manifest file must stay inside the backup.');
  const bytes = await readFile(resolved);
  assert.equal(bytes.length, file.bytes, `File length: ${file.path}`);
  assert.equal(sha256(bytes), file.sha256, `File checksum: ${file.path}`);
}
const documents = await readJson('recipe-documents.json');
assert.equal(documents.length, manifest.recipeCount);
assert.equal(new Set(documents.map(document => document.name)).size, documents.length);
assert.deepEqual(JSON.parse(JSON.stringify(documents)), documents, 'All typed values survive a JSON round trip.');

const pageFiles = manifest.files.filter(file => file.path.startsWith('pages/')).sort((a, b) => a.path.localeCompare(b.path));
const pagedDocuments = [];
for (const pageFile of pageFiles) pagedDocuments.push(...((await readJson(pageFile.path)).documents || []));
assert.deepEqual(pagedDocuments, documents, 'All original API documents are preserved exactly.');
assert.equal(pageFiles.length, manifest.pageCount);
for (const [index, document] of documents.entries()) {
  assert.equal(document.name, manifest.documentIndex[index].name);
  assert.equal(sha256(JSON.stringify(document)), manifest.documentIndex[index].sha256);
}
for (const image of manifest.images.filter(image => image.kind === 'embedded')) {
  const document = documents.find(value => value.name.endsWith('/' + image.documentId));
  const bytes = await readFile(path.join(backupDir, image.path));
  assert.equal(sha256(bytes), image.sha256);
  assert.equal(`data:${image.mimeType};base64,${bytes.toString('base64')}`, document.fields.image.stringValue);
  if (image.mimeType === 'image/jpeg') {
    assert.equal(bytes.subarray(0, 2).toString('hex'), 'ffd8', 'JPEG start marker');
    assert.equal(bytes.subarray(-2).toString('hex'), 'ffd9', 'JPEG end marker');
  }
}
console.log(JSON.stringify({ status: 'verified', backupDir, recipes: documents.length, filesChecked: manifest.files.length, embeddedImages: manifest.images.filter(image => image.kind === 'embedded').length, rawDocumentsSha256: manifest.files.find(file => file.path === 'recipe-documents.json').sha256, note: 'Checksums, original API documents, JSON round trip, and embedded image reconstruction verified. A Firestore restore has not been performed.' }, null, 2));

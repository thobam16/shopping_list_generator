/**
 * Read-only export of the legacy app's recipes collection.
 * Uses GET requests only. Never updates documents, rules, or project settings.
 * This is an application-data backup, not an inventory of the entire project.
 */
import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const projectId = 'shopping-list-generator-14c2e';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const startedAt = new Date().toISOString();
const backupDir = path.join(root, '.local-backups', `recipes-${startedAt.replaceAll(':', '-').replaceAll('.', '-')}`);
const resource = `projects/${projectId}/databases/(default)/documents/recipes`;
const files = [];
const documents = [];
const images = [];
const seenIds = new Set();
const seenTokens = new Set();

const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
async function save(relativePath, bytes) {
  const destination = path.join(backupDir, relativePath);
  await mkdir(path.dirname(destination), { recursive: true });
  await writeFile(destination, bytes, { flag: 'wx' });
  const buffer = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes, 'utf8');
  files.push({ path: relativePath.replaceAll('\\', '/'), bytes: buffer.length, sha256: sha256(buffer) });
}

try {
  await mkdir(backupDir, { recursive: true });
  let nextPageToken;
  let page = 0;
  do {
    const url = new URL(`https://firestore.googleapis.com/v1/${resource}`);
    url.searchParams.set('pageSize', '100');
    if (nextPageToken) url.searchParams.set('pageToken', nextPageToken);
    const response = await fetch(url, { method: 'GET', signal: AbortSignal.timeout(60_000) });
    const body = await response.text();
    if (!response.ok) {
      let detail = '';
      try { detail = JSON.parse(body)?.error?.message || ''; } catch { /* Preserve safe status below. */ }
      throw new Error(`Read failed: HTTP ${response.status}. ${detail}`);
    }
    const payload = JSON.parse(body);
    if (payload.documents !== undefined && !Array.isArray(payload.documents)) throw new Error('Invalid documents response.');
    await save(`pages/page-${String(++page).padStart(4, '0')}.json`, body);
    for (const document of payload.documents || []) {
      if (!document.name?.startsWith(`${resource}/`)) throw new Error('Unexpected document path.');
      if (seenIds.has(document.name)) throw new Error('Duplicate document detected while paging; repeat the export without concurrent edits.');
      seenIds.add(document.name);
      documents.push(document);
    }
    nextPageToken = payload.nextPageToken;
    if (nextPageToken && seenTokens.has(nextPageToken)) throw new Error('Repeated pagination token.');
    if (nextPageToken) seenTokens.add(nextPageToken);
  } while (nextPageToken);

  if (!documents.length) throw new Error('No recipes returned; refusing to label an empty export as a completed backup.');
  await save('recipe-documents.json', JSON.stringify(documents, null, 2) + '\n');
  for (const document of documents) {
    const imageValue = document.fields?.image?.stringValue;
    if (!imageValue) continue;
    const match = /^data:(image\/[a-zA-Z0-9.+-]+);base64,([A-Za-z0-9+/]+={0,2})$/.exec(imageValue);
    const documentId = document.name.slice(resource.length + 1);
    if (!match) {
      images.push({ documentId, kind: 'reference', value: imageValue });
      continue;
    }
    const bytes = Buffer.from(match[2], 'base64');
    if (bytes.toString('base64') !== match[2]) throw new Error(`Noncanonical image encoding in ${documentId}.`);
    const extensions = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif' };
    const relativePath = `images/${encodeURIComponent(documentId)}.${extensions[match[1]] || 'bin'}`;
    await save(relativePath, bytes);
    images.push({ documentId, kind: 'embedded', mimeType: match[1], path: relativePath, bytes: bytes.length, sha256: sha256(bytes) });
  }
  const manifest = {
    format: 'cook-legacy-recipes-backup', version: 1,
    source: { projectId, database: '(default)', collection: 'recipes' },
    scope: 'All documents returned by the public recipes collection. Other collections, subcollections, Auth users, rules, and project settings are not included.',
    consistency: 'Paginated read, not a database-wide point-in-time snapshot. Avoid recipe edits during export.',
    startedAt, completedAt: new Date().toISOString(),
    recipeCount: documents.length, pageCount: page,
    documentIndex: documents.map(document => ({
      id: document.name.slice(resource.length + 1), name: document.name,
      createTime: document.createTime, updateTime: document.updateTime,
      sha256: sha256(JSON.stringify(document)),
    })),
    images, files,
  };
  await writeFile(path.join(backupDir, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n', { flag: 'wx' });
  console.log(JSON.stringify({ backupDir, recipes: documents.length, embeddedImages: images.filter(image => image.kind === 'embedded').length, rawDocumentsSha256: files.find(file => file.path === 'recipe-documents.json').sha256, status: 'exported; run verify-backup.mjs next' }, null, 2));
} catch (error) {
  console.error(JSON.stringify({ status: 'incomplete', backupDir, error: error.message, cause: error.cause?.code || error.cause?.message }, null, 2));
  process.exitCode = 1;
}

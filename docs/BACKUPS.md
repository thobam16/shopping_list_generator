# Recipe backups

The original Firebase project is `shopping-list-generator-14c2e`. The new application refuses to connect to that project for cloud operations. Keep it intact as the original source.

## Backup created before the rebuild

The read-only export in `.local-backups/recipes-2026-12-01T16-16-17-146Z/` contains 33 recipe documents and 33 embedded photos. It was retrieved with paginated GET requests; no original database records or settings were changed.

The folder contains:

- `pages/`: original API responses, preserving Firestore value types and document timestamps.
- `recipe-documents.json`: every exported document with its original ID, fields, and timestamps.
- `images/`: the exact decoded photo bytes, with no resizing or recompression.
- `manifest.json`: source, scope, counts, file sizes, SHA-256 checksums, and document hashes.
- `portable-cook.json`: a derived Cook-format import file with the original embedded photos.
- `snapshot-report.json`: checksums and checks for the derived local-development snapshot.

The original manifest deliberately does not include the two derived files. Their integrity hashes are recorded in the snapshot report. Keep the raw export even after importing the portable copy.

The original application source is preserved separately as `.local-backups/original-application-d7e7651.zip`. A combined ZIP in `.local-backups/` packages that source archive with the recipe export for easy download. Copy the combined ZIP to a second location you control.

These files are ignored by Git and are not copied into the website build.

## Scope and verification

This is a backup of the known `recipes` collection. It is **not** a complete Firebase-project backup: other collections or subcollections, Authentication accounts, security rules, settings, and unrelated Storage assets are not included. The original project's existence remains the protection for those resources until they are inventoried separately.

The export is a paginated read, not a database-wide point-in-time snapshot. Avoid editing recipes during a fresh export.

Verify any copy offline:

```powershell
node scripts/verify-backup.mjs .local-backups/recipes-2026-12-01T16-16-17-146Z
```

This verifies every original file checksum, document count and ID, agreement with the raw API pages, a JSON round trip, and exact reconstruction of the embedded photos. It does not claim that a Firestore restore has been run.

## Verify the new cloud copy

The approved editor imported the portable backup into `cook-1d0bf`; the application confirmed 33 recipes. A subsequent **Download backup** also confirmed 33 recipes.

Live verification passed on 2026-12-01: all 33 recipes, 33 photos, 349 ingredient rows and 1,706,867 photo bytes match the protected source, with only the three schema defaults documented below. The report is saved locally as `.local-backups/cook-cloud-copy-verification-2026-12-01.json`.

The actual JSON downloaded through the editor passed the same comparison offline and was copied without overwriting any existing file to `.local-backups/cook-downloaded-backup-2026-12-01.json`. It is 2,363,798 bytes with SHA-256 `163398db5837b47eaddaa4c1fd0966ad933b0da863356ea4ae7cce4242b46d8f`. All original field values and photo bytes match the protected portable source.

To repeat the comparison against the protected portable file:

```powershell
node scripts/verify-cloud-copy.mjs .local-backups/recipes-2026-12-01T16-16-17-146Z/portable-cook.json .local-backups/cook-cloud-verification.json
```

The second path is optional. When supplied, it must be a new report filename: the verifier refuses to overwrite an existing report. It uses the separate `cookCloudConfig`, rejects the original project before network access, and only issues unauthenticated GET requests. It does not modify either database or the source backup.

The verifier reads every page of the new `recipes` and `recipeImages` collections. It rejects missing, extra or duplicate IDs, changes to any original recipe or ingredient field, mismatched image revisions, and changed photo MIME types or decoded bytes. Imported photos retain their original bytes; the upload compressor is not applied during import. Newly added `updatedAt`, `hasImage` and `imageRevision` fields are permitted only when absent from the original record.

The new schema also supplies these three values for fields absent from the original backup. They are listed explicitly under `addedSchemaDefaults` in the report:

| Recipe ID | Added field | Value |
| --- | --- | --- |
| `WAMqpcPojkCm739VTodA` | `cuisine` | `General` |
| `WAMqpcPojkCm739VTodA` | `instructions` | Empty string |
| `zd3mjLFFbnC55x21gKVt` | `instructions` | Empty string |

These additions do not replace original values. All fields that existed in the portable source must still match exactly. The raw API export remains authoritative for original field presence, Firestore types and server timestamps; the cloud copy is a working application database.

## Download a fresh legacy export

```powershell
node scripts/backup-legacy.mjs
```

This command creates a new timestamped folder and only issues GET requests. It never overwrites an earlier backup. If the command fails or reports an incomplete export, do not rely on that folder as a backup. Run the verification command against the path it prints after a successful download.

## Local-development snapshot

```powershell
node scripts/prepare-snapshot.mjs .local-backups/recipes-2026-12-01T16-16-17-146Z
```

This verifies the backup first, then produces `data/recipes.json` and `data/images/` for the local application. The JSON contains the original recipe fields with embedded image strings replaced by file paths. All ingredient rows and quantities are compared against the original. Images retain their original bytes. Existing generated files are accepted only when identical; different content is never overwritten by this command.

The public snapshot contains recipes already available on the public site. It is a development copy, not the backup of record.

## Import and ongoing backups

The initial import of `portable-cook.json` into **`cook-1d0bf`** is complete. For future recovery into an empty separate project, configure that project and approve an editor before using Cook's import control. The original project ID is blocked by the application. Import adds new recipes and rejects duplicate IDs rather than overwriting existing ones.

For recovery of the original Firestore value types and timestamps, use the raw export as the authoritative reference. A Cook import is an application-level copy; it does not restore Authentication accounts or server-generated document metadata.

Use Cook's **Download backup** control before substantial recipe changes and periodically afterward. If a recipe refers to a missing cloud photo, the download fails with a named-photo error instead of silently creating an incomplete backup. Keep exported files in at least two places. A browser's local storage is not a substitute for an export.

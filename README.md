# Cook

A phone-first recipe collection and shopping list. Browse or search recipes, select any number, and generate a list grouped by shopping category. Recipes are public. Cloud editing is limited to approved accounts. Recipe selections and checked shopping items stay on each device.

## Current setup

- `firebaseConfig` is active and points to `cookCloudConfig`, the separate Firebase project `cook-1d0bf`. The locally served application now reads and edits that shared cloud copy.
- The project uses Spark, with its default Firestore database in London. Email/password authentication is enabled, the access rules are published, and an editor account has been created and approved through `editors/{uid}.enabled: true`.
- The approved editor signed in through the locally served application and imported 33 recipes into the shared cloud database. A live read-only comparison passed for all 33 recipes, 33 photos, 349 ingredient rows and 1,706,867 photo bytes. Original values match; three defaults were added for originally missing fields. A fresh backup downloaded through the editor also passed the same offline comparison and is preserved locally. See the backup instructions below for the report and repeatable checks.
- Index exemptions are active for `recipeImages.data`, `recipes.instructions` and `recipes.ingredients`; ascending, descending and array indexing are disabled for all three.
- GitHub Pages deployed commit `75a95f4` successfully through [Publish Cook](https://github.com/thobam16/shopping_list_generator/actions/runs/46698493470). Pages uses GitHub Actions. The custom domain and Cloudflare DNS are configured for `cook.bamber.dev`, which is also authorized in Firebase Authentication.
- [cook.bamber.dev](https://cook.bamber.dev) returns HTTP 200 with valid TLS. GitHub Pages confirms a successful DNS check and has **Enforce HTTPS** enabled. Public-site browser checks passed.
- The original Firebase project, `shopping-list-generator-14c2e`, remains intact. Application code rejects that project before cloud access. Do not replace this guard or use the original project for migration tests.

See [docs/BACKUPS.md](docs/BACKUPS.md) for the verified export, its scope and recovery instructions. The raw export is the backup of record; `data/` is a derived development copy.

## Run locally

Use Node.js 20 or later. The application and its development scripts have no npm package dependencies, so no installation step is needed.

```sh
npm run dev
```

Open `http://127.0.0.1:4173`. Use the Recipes page for selection and shopping, and `admin.html` for editing and backups. Serve the files over HTTP; opening the HTML directly as a local file does not support the module and data requests.

```sh
npm test
npm run build
node scripts/serve.mjs --dist
```

The last command previews `dist/` on the same port; stop the development server first. The development server exposes only application files and assets. It does not serve `.local-backups/`, `.git/`, tests or scripts.

With the active configuration, approved editor changes are saved to `cook-1d0bf`, including when using this local development server. Use **Download backup** in the editor to keep a portable copy. Selections and shopping checkboxes are saved separately on each device in localStorage.

The application also supports a deliberate local mode with `firebaseConfig = null`. In that mode, recipe changes use IndexedDB with a localStorage fallback, clearing site data removes those changes, and there is no sign-in requirement. Do not publish local mode as the shared site.

## Firebase access

Email/password sign-in, the first approved editor, published rules and the initial import are complete in **`cook-1d0bf`**. The active configuration is `export const firebaseConfig = cookCloudConfig;` after the configuration object in `firebase-config.js`. This web configuration identifies the public client; authorization comes from Authentication and Firestore rules.

To approve another editor, create the account in Firebase Authentication, copy its UID, then create `editors/UID` with the boolean field `enabled: true`. Enter credentials directly in Firebase or the application's sign-in form, never in source files. Signed-in accounts without this approval cannot edit recipes; the client cannot create or modify the allowlist.

The final hostname `cook.bamber.dev` has been added to Firebase Authentication's authorized domains. The three exemptions in `firestore.indexes.json` have been confirmed active in the Firebase console, with ascending, descending and array indexing disabled for each field.

Review the passed cloud-copy verification in [docs/BACKUPS.md](docs/BACKUPS.md) and repeat it if needed before further edits.

The initial import is already complete; do not repeat it. Imports add records with their existing IDs and refuse collisions, so matching IDs cannot be overwritten. The original project is never an import destination.

The published rules allow public reads of recipe text and photos. Only users with `editors/{uid}.enabled == true` can write. Recipe text and photo size limits are checked by the application and rules. Local unit tests do not establish that live Firebase permissions are configured correctly.

Firebase's Rules playground denied simulated recipe deletes for anonymous access and an unapproved account, and allowed the approved editor. These were simulations; no recipes were deleted. Actual sign-in, import and backup export passed through the local application against the same cloud database, including the data comparisons described above. On the custom domain, signed-out `admin.html` shows the email/password form with the editor hidden; successful editor sign-in there has not yet been tested.

## Data and performance

The homepage does not import Firebase's JavaScript SDK. It reads public recipe metadata through paginated Firestore REST requests, displays cached text immediately on repeat visits, and refreshes in the background. Photo data is requested separately as cards approach the viewport. Firebase's modular SDK is loaded only for authentication, editor subscriptions and writes.

For the 33 imported recipes, compact UTF-8 recipe JSON falls from 2,334,029 bytes with embedded photos to 61,088 bytes of metadata: a 97.38% reduction in the initial recipe payload. This compares serialized data sizes, not measured browser load times or compressed network transfer sizes. Photos load separately as needed.

Cloud records use these collections:

| Collection | Contents | Access |
| --- | --- | --- |
| `recipes/{id}` | Title, cuisine, instructions, ingredients, image reference/revision and additional preserved recipe fields | Public reads; approved editor writes |
| `recipeImages/{id}` | Compressed image data URL and revision | Public reads; approved editor writes |
| `editors/{uid}` | Explicit `enabled: true` approval | A user can read their own record; the project owner manages writes |

Image payloads are capped at 250,000 characters and kept outside recipe text documents. The editor compresses uploaded photos before saving. Index exemptions are active for `recipeImages.data`, `recipes.instructions` and `recipes.ingredients`, matching `firestore.indexes.json`. Photo caching uses the image revision, so editing a photo invalidates the previous cache entry.

The project does not use Cloud Storage, Cloud Functions or a server application. This preserves the strict Spark requirement while retaining browser photo uploads. Firebase's free quotas still apply; monitor storage, document reads and outbound transfer in the console. Do not enable billing to bypass a limit without deciding on that change separately.

The shopping calculation combines trimmed, case-insensitive ingredient names only when units match exactly. It does not convert cups to grams or assume ingredient densities. Unknown shopping categories appear under Other. Selection survives searches and cuisine changes; checklist state is retained when an item's key and quantity remain unchanged.

## Source layout

| File | Responsibility |
| --- | --- |
| `index.html`, `style.css`, `src/public-controller.js` | Cookbook layout, search, recipe details, selection, shopping checklist, copy and print |
| `admin.html`, `admin.css`, `src/admin-controller.js` | Sign-in, recipe editing, image compression, import and download |
| `src/model.js` | Normalization, validation, aggregation, safe image URLs and typed Firestore decoding |
| `src/data.js` | Local persistence, public REST reads, lazy photos, editor authorization and protected cloud writes |
| `firebase-config.js` | Active mode and the separate Cook web configuration |
| `scripts/` | Static development server, build and read-only backup tools |
| `tests/` | Aggregation, validation, project protection, REST pagination, cache and export/import checks |

## GitHub Pages and the domain

The `.github/workflows/pages.yml` workflow is manual: it runs tests, builds `dist/`, rejects an inactive or protected Firebase configuration, and publishes the generated files. It is not triggered automatically by a push.

Current deployment state:

- Pages source is **GitHub Actions**. [Run 46698493470](https://github.com/thobam16/shopping_list_generator/actions/runs/46698493470) successfully deployed commit `75a95f4`.
- `cook.bamber.dev` is saved as the GitHub Pages custom domain.
- Cloudflare has a verified DNS-only CNAME named `cook` pointing to `thobam16.github.io`, without a repository path.
- Firebase Authentication includes `cook.bamber.dev` as an authorized domain.
- HTTPS is active: the site returns HTTP 200 with valid TLS, the Pages DNS check is successful, and **Enforce HTTPS** is enabled. HTTP requests return a 301 redirect to `https://cook.bamber.dev/`.

Live browser checks on `cook.bamber.dev` showed 33 recipes with correctly loaded photo cards and no browser console errors. Searching for `miso` returned one recipe; its detail view showed 13 ingredients and instructions, and generating its shopping list produced 13 items. The checked Aubergine item and recipe selection both persisted after reloading.

For future releases, push the reviewed source, run **Publish Cook** from Actions, and verify the resulting deployment.

Backups, raw exports and local browser data are not included by the build script. Keep the old source archive and original Firebase project available while validating the replacement.

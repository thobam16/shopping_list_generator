# Cook

A phone-first recipe collection and shopping list. Browse or search recipes, select any number, and generate a list grouped by shopping category. Recipes are public. Cloud editing is limited to approved accounts. Recipe selections and checked shopping items stay on each device.

## Current setup

- `firebaseConfig` is active and points to `cookCloudConfig`, the separate Firebase project `cook-1d0bf`. The locally served application now reads and edits that shared cloud copy.
- The project uses Spark, with its default Firestore database in London. Email/password authentication is enabled, the access rules are published, and an editor account has been created and approved through `editors/{uid}.enabled: true`.
- The approved editor has signed in and imported 33 recipes. A live read-only comparison passed for all 33 recipes, 33 photos, 349 ingredient rows and 1,706,867 photo bytes. Original values match; three defaults were added for originally missing fields. A fresh backup downloaded through the editor also passed the same offline comparison and is preserved locally. See the backup instructions below for the report and repeatable checks.
- Index exemptions remain pending. The checked-in index configuration has not yet been confirmed as deployed.
- A GitHub Pages workflow is prepared but this rebuild has not been deployed. The target domain is `cook.bamber.dev`.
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

## Firebase access and remaining setup

Email/password sign-in, the first approved editor, published rules and the initial import are complete in **`cook-1d0bf`**. The active configuration is `export const firebaseConfig = cookCloudConfig;` after the configuration object in `firebase-config.js`. This web configuration identifies the public client; authorization comes from Authentication and Firestore rules.

To approve another editor, create the account in Firebase Authentication, copy its UID, then create `editors/UID` with the boolean field `enabled: true`. Enter credentials directly in Firebase or the application's sign-in form, never in source files. Signed-in accounts without this approval cannot edit recipes; the client cannot create or modify the allowlist.

Before publishing:

1. Publish the pending exemptions in `firestore.indexes.json`. If using an installed Firebase CLI, pass the project explicitly:

   ```sh
   firebase deploy --only firestore:indexes --project cook-1d0bf
   ```

2. Confirm the final site hostname in Firebase Authentication's authorized domains, and any hostname used for testing as needed.
3. Review the passed cloud-copy verification in [docs/BACKUPS.md](docs/BACKUPS.md) and repeat it if needed before further edits. Inspect photos, recipe details and shopping totals. Verify live write permissions for anonymous, unapproved and approved accounts.
4. Complete GitHub Pages and domain setup below, keeping the project on Spark.

The initial import is already complete; do not repeat it. Imports add records with their existing IDs and refuse collisions, so matching IDs cannot be overwritten. The original project is never an import destination.

The published rules allow public reads of recipe text and photos. Only users with `editors/{uid}.enabled == true` can write. Recipe text and photo size limits are checked by the application and rules. Local unit tests do not establish that live Firebase permissions are configured correctly.

## Data and performance

The homepage does not import Firebase's JavaScript SDK. It reads public recipe metadata through paginated Firestore REST requests, displays cached text immediately on repeat visits, and refreshes in the background. Photo data is requested separately as cards approach the viewport. Firebase's modular SDK is loaded only for authentication, editor subscriptions and writes.

Cloud records use these collections:

| Collection | Contents | Access |
| --- | --- | --- |
| `recipes/{id}` | Title, cuisine, instructions, ingredients, image reference/revision and additional preserved recipe fields | Public reads; approved editor writes |
| `recipeImages/{id}` | Compressed image data URL and revision | Public reads; approved editor writes |
| `editors/{uid}` | Explicit `enabled: true` approval | A user can read their own record; the project owner manages writes |

Image payloads are capped at 250,000 characters and kept outside recipe text documents. The editor compresses uploaded photos before saving. Exemptions for large fields are prepared in `firestore.indexes.json`; deployment of those exemptions remains pending. Photo caching uses the image revision, so editing a photo invalidates the previous cache entry.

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

The prepared `.github/workflows/pages.yml` workflow is manual: it runs tests, builds `dist/`, rejects an inactive or protected Firebase configuration, and publishes the generated files. It is not triggered automatically by a push.

After cloud setup and application review:

1. Push the reviewed source and set the repository's Pages source to **GitHub Actions**.
2. Run **Publish Cook** from the Actions tab and check the resulting site.
3. Configure `cook.bamber.dev` as the GitHub Pages custom domain. Complete GitHub's domain verification when requested.
4. In Cloudflare DNS for `bamber.dev`, add a CNAME named `cook` pointing to `thobam16.github.io`, initially DNS-only. Do not include the repository path.
5. Enable HTTPS in GitHub Pages once the certificate is available. Confirm that Firebase Authentication recognizes the final hostname.

Backups, raw exports and local browser data are not included by the build script. Keep the old source archive and original Firebase project available while validating the replacement.

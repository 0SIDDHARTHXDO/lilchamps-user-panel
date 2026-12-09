# Lil Champs Kids School — public website (Vercel + Realtime Database)

This folder is one independent GitHub repository. The sibling `admin-panel` is a second repository/Vercel project. Both use the **same** Firebase Realtime Database (`lilchamps-2c3d5`); neither uses Firebase Authentication or Firestore. Do not use the old Firebase Hosting/Functions deployment instructions for these repos.

## 1. Import the database once

In Firebase Console → **Build → Realtime Database** → select `lilchamps-2c3d5-default-rtdb`:

1. **Rules**: paste the content of `database.rules.json` and publish. Direct browser read/write is deliberately denied. The Vercel server uses a private service account instead; never change these rules to `true` to fix a configuration error.
2. **Data**: select the database root, then **Import JSON**, select `database.seed.json`. Import only into an empty database. If any data already exists, export/back it up and review a migration first; an import can overwrite existing data. Import just ONCE, not once per website. The wrapper creates `/school`.
3. The seed contains school information and supplied photo placements, not passwords, staff accounts, sessions or fake enquiries. The server creates the private digest after import. Records are encoded as JSON strings inside a versioned `/school` envelope so RTDB does not erase empty arrays or reject media variant keys containing dots. Do not manually change those strings; use the admin panel.

## 2. Create the two Vercel projects

Push this folder's source to its own GitHub repo using Git (so `.gitignore` is respected), then import the repo into Vercel. Import the staff repo separately. Set Node **22.x**, Framework **Other**, Build Command **npm run build**, Output Directory **vercel-static**. `vercel.json` provides the server function, included private photo derivatives and rewrites. Do not override the rewrites with a static SPA fallback. If each repo contains only its panel's files, Root Directory is the repo root.

Obtain the two final HTTPS domains (Vercel domains or custom domains). Add these server environment variables in **both** Vercel projects, with identical values:

```dotenv
SCHOOL_BACKEND=realtime
SCHOOL_MODE=production
FIREBASE_PROJECT_ID=lilchamps-2c3d5
FIREBASE_DATABASE_URL=https://lilchamps-2c3d5-default-rtdb.firebaseio.com
FIREBASE_STORAGE_BUCKET=lilchamps-2c3d5.firebasestorage.app
SITE_ORIGIN=https://YOUR-PUBLIC-DOMAIN
ADMIN_ORIGIN=https://YOUR-ADMIN-DOMAIN
FIREBASE_SERVICE_ACCOUNT_JSON=<the complete private service-account JSON>
```

No trailing slash on the origins. They must be distinct HTTPS hostnames. Only these configured domains serve the site; preview deployment URLs are not implicitly trusted. For staging use a separate project and exact staging origins.

Get a service-account key from Firebase Project settings → **Service accounts** (or a dedicated project-matching IAM account with the needed RTDB and Storage permissions). Put its entire JSON in Vercel's server environment, never in source, GitHub, browser code, `VITE_*`, or this README. Prefer separate narrowly scoped accounts for each server. Possessing a service-account key bypasses database rules: keep it secret and rotate it if exposed. Do not paste it into chat.

The supplied public web SDK configuration is already in `src/shared/firebase.ts`; `.env.example` allows overrides. The web API key is a public app identifier, **not** an administrator credential. Firebase Auth setup is not required. Optional reCAPTCHA Enterprise App Check is supported when its site key is configured; without it, same-origin checks and persistent rate limits still apply. No Firebase Hosting targets or Cloud Functions deployment is needed.

**Do not add `SCHOOL_ADMIN_PASSWORD_HASH` or `SCHOOL_ADMIN_EMAIL` to the public Vercel project.** They belong to the staff project only. Redeploy both projects after configuring the environments.

## 3. Build locally

```sh
npm ci
npm run build
npm run release:check
```

These commands do not contact Firebase or deploy anything. Both panels build independently. Git should ignore `node_modules`, `dist`, `.vercel`, `.local`, env files and old release artifacts. The allowlisted `.school-photos` WebP derivatives are intentionally included in the server bundle (not statically public); raw `pictures` files are excluded.

## 4. Before accepting real enquiries

Sign into the staff domain, create/review/publish the **Privacy notice** page with slug `privacy`, set a nonempty privacy version, then explicitly open admissions in Site settings. Intake starts closed to avoid collecting personal information without a reviewed notice. No dummy notice/video/event entries are included.

Publish a notice from the staff website; a fresh public request must show it. An already-open public tab refreshes on focus and about every 60 seconds. Unpublish it and check it disappears. Submit a fictional Indian-mobile enquiry and verify it appears only in the staff inbox. Test that public `/admin` and private APIs return 404 and that an unauthenticated staff API returns 401.

## Photographs and operational limits

All six supplied processed photographs are selectable. The initial curated album/hero is seeded. Review guardian/school publication permission before launch. Removing a published placement or withdrawing a supplied photo prevents delivery through the server. New uploads require a configured **private Firebase Storage bucket**, deny-all `storage.rules`, an approved malware scanner and a different authorized reviewer. A missing scanner intentionally leaves an upload private/quarantined; it is not reported as published. Vercel uploads are limited to **4 MiB** to stay below platform request limits. Videos use approved YouTube IDs, not file uploads.

This RTDB adapter is a bounded **small-school** store: asynchronous revision checks use RTDB ETag/If-Match retry, preventing lost updates across the two servers. The complete metadata envelope is capped at 4 MiB. It is not an unlimited archive; monitor usage, archive/erase records through the reviewed workflow, maintain restricted backups, rehearse restore/retention, and review billing/IAM. A generated build is not proof that live credentials, scanner, domains or backups have been configured.

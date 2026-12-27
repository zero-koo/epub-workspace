# epub-workspace

Online EPUB editor — Editor Core sub-project.

## Setup

1. Install Node 24 (use nvm): `nvm install`
2. Install pnpm 10+: `npm i -g pnpm`
3. Install deps: `pnpm install`
4. Push to a local Convex backend, no account needed. In `packages/backend`: `CONVEX_AGENT_MODE=anonymous pnpm exec convex dev --once`. Leave out `--once` to keep it running and push on every change.
5. Download the pinned epubcheck and Java runtime that the tests need: `pnpm --filter @epub/epub-validate toolchain`. They go into `packages/epub-validate/.toolchain/`, and nothing is installed on your system.
6. Run tests at the repo root: `pnpm test`
7. Install the browsers for the browser tests: `pnpm --filter @epub/editor exec playwright install chromium webkit`. Then run `pnpm --filter @epub/editor test:browser`.

To open the editor, keep step 4 running without `--once` and start `pnpm --filter @epub/editor dev` in another terminal. It reads `VITE_CONVEX_URL` from `packages/backend/.env.local` and opens on `http://localhost:5173`.

The browser tests start a local Convex backend, build the editor against it, and serve the result with the rewrites and headers of `vercel.ts`. They use no account. Stop your own `convex dev` first, because both use the same local deployment. The tests also set its `SITE_URL` to `http://localhost:4173`, so set it back before you sign in on the dev server.

Step 4 writes `packages/backend/.env.local` and regenerates `packages/backend/convex/_generated/`, which is committed. If `_generated/` conflicts in a merge, run step 4 again instead of resolving it by hand.

Convex functions read these variables from the deployment, not from a local file. All are optional (`packages/backend/convex/convex.config.ts`). Set one with `pnpm exec convex env set <NAME>` in `packages/backend`; it reads the value from a prompt.

| Variable | What it is |
|---|---|
| `AUTH_GOOGLE_CLIENT_ID` | Client ID of the Google OAuth client |
| `AUTH_GOOGLE_CLIENT_SECRET` | Client secret of the same client |
| `BLOB_READ_WRITE_TOKEN` | Read-write token of the private Vercel Blob store |
| `FILE_DELETION_PAUSED` | Any value stops deleting files from Blob while a backup is restored. Remove the variable to resume |
| `SITE_URL` | Origin of the editor, such as `http://localhost:5173`. Google sign-in returns only there. Include `http://` or `https://` and no path, or every auth function fails |
| `WORKER_SECRET` | Shared secret that the worker checks before it accepts a job |
| `WORKER_URL` | Address of the worker, such as `https://worker.example.com`. Without both `WORKER_*` variables, every import and export fails with `worker-not-configured` |

Google sign-in needs `SITE_URL` and both `AUTH_GOOGLE_*` variables. In the Google Cloud console, create an OAuth client of type **Web application** and add `<HTTP Actions URL>/oauth/google/callback` as an authorized redirect URI. `pnpm exec convex env get CONVEX_SITE_URL` or the deployment's settings page shows the HTTP Actions URL. After you set the `AUTH_GOOGLE_*` variables for the first time, push the functions again. Until then, sign-in sends the browser to Google with `client_id=not-set`. After that push, you can change the two variables but not remove them. Do not commit `_generated/` from a deployment that has these variables, because their types differ there.

## Production deploy

A push to `main` starts a Vercel Production build. That build runs `packages/backend/scripts/vercel-build.sh`, which builds the app against the production Convex URL and then pushes the Convex functions to production. A Production build without a production deploy key fails. Other branches are not deployed (`git.deploymentEnabled` in `vercel.ts`): Google sign-in returns only to `SITE_URL`, and all projects share 100 deployments a day.

The build writes the Content Security Policy into `_shell.html`, because the hashes of its inline scripts change with every build. `apps/editor/csp.ts` holds the policy and the origin of each Blob store. If you replace the production store, change it there too.

Do these steps once, before the first Production build:

1. In the Convex dashboard, open the production deployment and set `SITE_URL`, `AUTH_GOOGLE_CLIENT_ID`, `AUTH_GOOGLE_CLIENT_SECRET`, `BLOB_READ_WRITE_TOKEN`, `WORKER_URL` and `WORKER_SECRET`. The Blob token must be the one of the production store. Do not set `FILE_DELETION_PAUSED`. Add the production deployment's `<HTTP Actions URL>/oauth/google/callback` to the Google OAuth client.
2. In the settings of the same deployment, generate a production deploy key. It starts with `prod:`.
3. In the Vercel project, add the key as `CONVEX_DEPLOY_KEY`. Select the **Production** environment only and mark the variable as sensitive.
4. In the same settings, keep access to system environment variables enabled. The build reads `VERCEL_ENV` and fails without it.
5. Push to `main`, or redeploy the latest `main` commit. Vercel makes the first deployment of a new project a Production one from any branch, so make the first one from `main`. The build log says `Deployed Convex functions to` and the production URL.

To roll back, revert the commit on `main` and push. The new build restores both the app and the functions. Vercel Instant Rollback does not rebuild, so it restores the app but leaves the Convex functions as they are. It also stops new builds from taking over the production domain. After one, promote the build of the revert, or later pushes update Convex but not the live app. Redeploying an old Production build does rebuild, so it also pushes the functions of that commit. Promoting a Preview build does the same with the functions of its branch. None of these restore data, and Convex rejects a push whose schema does not match the stored documents.

To try the build without deploying, do setup step 4 and run `VERCEL_ENV=preview sh packages/backend/scripts/vercel-build.sh`.

## Worker deploy

The worker (`apps/worker`) opens untrusted EPUB files, so it runs in its own Vercel projects, without a Convex deploy key and without a Blob store (ADR-0021).

| | Vercel project | Convex deployment | How it deploys |
|---|---|---|---|
| Production | `epub-worker` | production | A push to `main` that changes the worker or a package it depends on |
| Development | `epub-worker-dev` | development | By hand, with the command below |

Deploy the development worker from the repo root. This deploys your working tree, not a commit:

```sh
npx vercel deploy --prod -p epub-worker-dev --scope zerokoos-projects
```

`--prod` is correct here. It is the production environment of the development project.

Each project has three variables, in its **Production** environment only:

| Variable | What it is |
|---|---|
| `WORKER_SECRET` | Shared secret with Convex. Mark it as sensitive. Use a different value in each project |
| `CONVEX_URL` | Cloud URL of the Convex deployment that this worker serves. The worker rejects jobs from any other |
| `EPUBCHECK_SNAPSHOT_ID` | ID of the Vercel Sandbox snapshot that holds epubcheck. Each project has its own snapshot. ADR-0025 describes how to make one |

The worker does not start if one of them is missing.

The matching Convex deployment has the same `WORKER_SECRET`, and `WORKER_URL` with the address of the worker. To replace the secret, set the new value in both places and deploy the worker again, because a deployment keeps the values it was built with. For production, run `npx vercel redeploy epub-worker.vercel.app --scope zerokoos-projects`. Jobs that start in between fail.

## Project layout

- `packages/backend` — Convex functions, schema and scheduled cleanup
- `packages/epub-validate` — runs epubcheck on an `.epub` file and returns its issues
- `packages/chapter` — chapter document schema, normalization, and the XHTML reader and writer
- `packages/epub` — reads an `.epub` into a book (`parseEpub`) and writes one (`buildEpub`)
- `packages/svg-sanitize` — removes scripts and external references from an SVG (`sanitizeSvg`)
- `packages/xml` — XML parsing and writing with one implementation for Node and one for the browser
- `fixtures` — sample books, their licences, and the round-trip tests
- `apps/worker` — Vercel function that Convex calls to import and export books
- `apps/editor` — the editor, a TanStack Start app built to static files

## Docs

- `docs/REQUIREMENTS.md` — goals, policies and numbers, phase summary, open questions
- `docs/SCREENS.md` — screens, states, wording, color tokens, keyboard behaviour
- `docs/ARCHITECTURE.md` — modules, data model, flows, security, testing, known debts
- `docs/adr/` — architecture decision records
- `CONTEXT.md` — domain glossary
- `AGENTS.md` — agent conventions (issue tracker, triage labels, domain docs)

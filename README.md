# FlowPilot

FlowPilot helps website owners choose an audit schedule. This build includes a plan finder, account dashboard, MongoDB-backed authentication and an admin user list. Checkout, website management, scheduled crawls and AI reports are still in development.

## Run locally

Use Node.js 24 and npm 10 or newer. In a fresh checkout, run these commands from the repository root.

```sh
npm ci
npm run db
```

Leave this terminal open. The first run downloads MongoDB Community if necessary. On a slow connection, set `MONGOMS_SYSTEM_BINARY` to the full path of an existing `mongod` executable to skip the download. The server binds to loopback on port 27027 and persists data under `.local/mongo`. The script creates an ignored `.env` with a random signing secret when no file exists.

In a second terminal at the repository root, run

```sh
npm run dev
```

Open [sign up](http://127.0.0.1:5173/signup) to create a Free account or try the [public plan finder](http://127.0.0.1:5173/plans). Vite forwards requests under `/api` to Express on port 4000. Use the exact origin configured in `.env`.

To use an existing development database, skip `npm run db`, copy `.env.example` to `.env`, set `MONGODB_URI` and generate `AUTH_SECRET` using the command in that file. Restart the API after configuration changes.

## Verify accounts

1. Sign up with an email and a password of 10 to 128 characters. Reload the dashboard, sign out, then sign back in.
2. Select **Forgot password?** on the sign-in screen. The local mail adapter writes the latest link to `.local/last-reset.txt`. Open the complete URL including the fragment. The link expires in 15 minutes and can be redeemed once. A new password invalidates every previous session.
3. For local admin testing, create a second account that you control. Run `npm run make-admin -- your-email@example.org` with that account's address. Sign in again and open **Admin** to inspect users and disable a disposable test account. This build has no re-enable action.
4. If accounts are unavailable, check the readiness URL and the API terminal. Verify that port 27027 is available and the first terminal is running. See `.local/mongod.log` for database startup details.

| Request | Expected result |
| --- | --- |
| [GET /api/v1/health](http://127.0.0.1:4000/api/v1/health) | HTTP 200 when the API process is reachable |
| [GET /api/v1/ready](http://127.0.0.1:4000/api/v1/ready) | HTTP 200 when Mongoose is connected, 503 otherwise |
| [GET /api/v1/plans](http://127.0.0.1:4000/api/v1/plans) | Free, Pro and Business limits |

## Try the rules

1. Start with one website, a daily audit and AI fixes off. Free is highlighted.
2. Turn on AI fixes or choose hourly audits. The recommendation changes to Pro.
3. Increase to eleven sites or choose a 15-minute interval. Business is highlighted.
4. Use Reset to restore the first scenario. Toggle the theme and reload to check the preference.

## Verification

Run `npm run check` for lint, Vitest, TypeScript checks, the Vite production build and an HTTP smoke test. Account tests start a separate temporary MongoDB process on a free port. The smoke test uses a temporary loopback port. GitHub Actions runs these checks on pushes and pull requests.

To try the compiled client locally, keep MongoDB running, stop the dev servers and set `APP_ORIGIN=http://127.0.0.1:4000` in `.env`. Run `npm run build`, then `npm start`. Open [the compiled app](http://127.0.0.1:4000/plans). Restore port 5173 in `APP_ORIGIN` when returning to Vite.

## Workspaces

| Path | Responsibility |
| --- | --- |
| [apps/web](apps/web) | React, Vite, Tailwind and TanStack Query |
| [apps/api](apps/api) | Express routes, session management, account permissions and database readiness |
| [apps/worker](apps/worker) | Next scheduled time calculation |
| [packages/shared](packages/shared) | Account validation, plan catalogue and eligibility checks |
| [packages/database](packages/database) | Mongoose connection, users, sessions and indexes |

See [design decisions](DECISIONS.md) and [security notes](SECURITY.md).

# FlowPilot

FlowPilot helps website owners choose an audit schedule. The current build includes a public plan finder, an Express API and shared plan rules. Authentication, checkout, persistence of user data, scheduled crawls and AI reports are still in development.

## Run locally

Use Node.js 24 and npm 10 or newer. Run these commands from the repository root.

```sh
npm ci
npm run dev
```

Open [the plan finder](http://127.0.0.1:5173/plans). Vite forwards requests under `/api` to Express on port 4000. The plan finder works without credentials or a database.

For the optional database connection, copy `.env.example` to `.env` at the repository root, supply a local or Atlas `MONGODB_URI`, and restart both processes. Only use a dedicated development database.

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

Run `npm run check` for lint, Vitest, TypeScript checks, the Vite production build and an HTTP smoke test. The smoke test uses a temporary loopback port. GitHub Actions runs these checks on pushes and pull requests.

To try the compiled client locally, stop the dev servers, run `npm run build`, then `npm start`. Open [the compiled app](http://127.0.0.1:4000/plans).

## Workspaces

| Path | Responsibility |
| --- | --- |
| [apps/web](apps/web) | React, Vite, Tailwind and TanStack Query |
| [apps/api](apps/api) | Express routes, process health and database readiness |
| [apps/worker](apps/worker) | Next scheduled time calculation |
| [packages/shared](packages/shared) | Plan schema, catalogue and eligibility checks |
| [packages/database](packages/database) | Mongoose connection lifecycle |

See [design decisions](DECISIONS.md) and [security notes](SECURITY.md).

<div align="center">

<img src="apps/web/public/flowpilot.svg" alt="FlowPilot Logo" width="64" height="56" />

# FlowPilot

**Automated Website Auditing, Scheduling & AI Remediation Platform**

[![Node.js 24+](https://img.shields.io/badge/Node.js-24%2B-11634f?style=flat-square&logo=node.js&logoColor=white)](.nvmrc)
[![React 19](https://img.shields.io/badge/React-19-1d6d7c?style=flat-square&logo=react&logoColor=white)](apps/web/package.json)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.9-3178c6?style=flat-square&logo=typescript&logoColor=white)](tsconfig.json)
[![Express 5](https://img.shields.io/badge/Express-5-182d27?style=flat-square&logo=express&logoColor=white)](apps/api/package.json)
[![MongoDB](https://img.shields.io/badge/MongoDB-Mongoose_9-11634f?style=flat-square&logo=mongodb&logoColor=white)](packages/database/package.json)
[![Vitest](https://img.shields.io/badge/Tests-18_Files_%7C_130_Passed-11634f?style=flat-square&logo=vitest&logoColor=white)](package.json)

Monitor public websites on automated **daily, hourly, or 15-minute** schedules, inspect **SEO, Performance, Accessibility & Crawlability** scores, and get prioritized **Gemini AI fixes** — backed by Razorpay subscriptions, Brevo transactional emails, and a full Admin Analytics Console.

[Features](#-highlights--best-features) · [Screenshots](#-product-tour) · [Architecture](#-architecture) · [Quick Start](#-quick-start-local-development) · [Env Vars](#-environment-variables) · [Deploy Free](#-cloud-deployment-vercel--render--atlas)

<br />

<img src="docs/screenshots/home.png" alt="FlowPilot Landing Page" width="100%" />

</div>

---

## 📸 Product Tour

<table>
  <tr>
    <td width="50%" valign="top">
      <strong>Member Websites Dashboard</strong><br />
      <sub>Manage monitored sites, search schedules, pause/resume crawls, and jump straight into reports.</sub>
      <br /><br />
      <img src="docs/screenshots/dashboard.png" alt="Member Websites Dashboard" width="100%" />
    </td>
    <td width="50%" valign="top">
      <strong>Audit Report &amp; AI Fixes</strong><br />
      <sub>Weighted health score, 4 category breakdowns, prioritized issues, page timings, and Gemini fix steps.</sub>
      <br /><br />
      <img src="docs/screenshots/audit-report.png" alt="Website Audit Report" width="100%" />
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <strong>Subscriptions &amp; Razorpay Billing</strong><br />
      <sub>Live plan usage meters, seamless upgrades, scheduled Free downgrades, and downloadable receipts.</sub>
      <br /><br />
      <img src="docs/screenshots/billing.png" alt="Billing and Membership" width="100%" />
    </td>
    <td width="50%" valign="top">
      <strong>Admin Console &amp; Revenue Analytics</strong><br />
      <sub>Real-time earnings &amp; MRR, 7-day Earnings/Audits bar graph, plan breakdown, and user controls.</sub>
      <br /><br />
      <img src="docs/screenshots/admin-overview.png" alt="Admin Analytics Console" width="100%" />
    </td>
  </tr>
</table>

---

## ✨ Highlights & Best Features

### 🔐 Security-First Authentication & Sessions
- **Argon2id Password Hashing**: Powered by `@node-rs/argon2` with dummy-hash verification to prevent user enumeration timing leaks.
- **Rotating Refresh Tokens**: Dual `HttpOnly`, `SameSite=Lax` HS256 JWT cookies (`jose`) backed by MongoDB `Session` documents — reuse of a spent refresh token immediately revokes that session family.
- **Strict CSRF & Perimeter Guards**: Every mutation validates `Origin`, requires `X-FlowPilot: web`, enforces strict JSON payloads, and applies `helmet` CSP + `express-rate-limit`.
- **One-Time Password Reset**: SHA-256 hashed 15-minute reset tokens delivered via `#fragment` URLs (never leaked in `Referer` headers) that atomically invalidate old sessions on reset.

### 🕷️ Smart Crawler, Priority Queue & SSRF Defenses
- **SSRF & Private Network Protection** (`@flowpilot/network`): Validates URLs, resolves DNS, and blocks loopback, private, and link-local IP ranges via `ipaddr.js` before connecting.
- **Priority Polling Worker** (`@flowpilot/worker`): Separate non-blocking loops for queueing due sites (`5s`), crawling (`2s`), and AI suggestion generation (`2.5s`) — Business plans automatically get priority.
- **Optional Headless JS Rendering**: Uses `playwright-core` (Chrome/Chromium) for dynamic pages or runs cleanly in lightweight HTML-only mode (`FLOWPILOT_RENDER=off`).
- **Backoff Retries & History**: Transient outages retry automatically (`30s` ➔ `2m`) while preserving historical scores and attempt logs.
- **Gemini AI Fixes**: Paid Pro and Business audits unlock concise, evidence-grounded fix & verification steps via Google Gemini.

### 💳 Billing, Memberships & Admin Console
- **Server-Verified Razorpay Checkout**: Orders are created in integer paise from server prices, reconciled with HMAC checkout & webhook signature checks (`BillingEvent` deduplication), and downgraded gracefully at cycle end.
- **Offline Demo Simulator**: Runs automatically in local development when Razorpay keys are unset so you can test purchases, failures, renewals, and expiry without credentials.
- **Admin Console** (`/admin`):
  - **Overview**: Total & monthly revenue, active MRR, interactive 7-day `Earnings` / `Audits` bar chart, per-plan revenue bars, recent payments, and recent accounts.
  - **Monthly Plans**: Create custom plans, adjust INR pricing, and toggle catalog visibility while protecting active customer terms.
  - **Accounts**: Debounced search, status filtering (`All` / `Active` / `Disabled`), pagination, and one-click disable/re-enable actions.
  - **Settings**: Update admin display name, email, and rotate password across active sessions.

---

## 🏗️ Architecture

```mermaid
flowchart LR
  Web["React 19 + Vite SPA\n(apps/web · :5173)"] -->|"/api/v1/*"| Api["Express 5 REST API\n(apps/api · :4000 / Vercel)"]
  Api -->|"Sessions · Orders · Sites"| Db[("MongoDB\nLocal or Atlas")]
  Api -->|"Orders & Webhooks"| Rzp["Razorpay Gateway"]
  Api -->|"Reset & Purchase Mail"| Mail["Brevo SMTP or REST API"]
  Worker["Background Worker\n(apps/worker · Render)"] -->|"Poll Queue & Save Reports"| Db
  Worker -->|"SSRF-Safe Crawl"| Sites["Public Websites"]
  Worker -->|"AI Fix Suggestions"| Gemini["Google Gemini"]
```

---

## 🧰 Tech Stack

| Layer | Technologies |
| --- | --- |
| **Runtime** | Node.js 24+ (native TypeScript execution via type stripping), npm Workspaces |
| **Frontend** | React 19, TypeScript 5.9, Vite 8, React Router 7, TanStack Query 5, Tailwind CSS 4, Zod 4, `react-hot-toast` |
| **Backend API** | Express 5, Mongoose 9, Argon2 (`@node-rs/argon2`), `jose`, `helmet`, `express-rate-limit`, Zod 4 |
| **Worker & Crawler** | `parse5`, `robots-parser`, `encoding-sniffer`, `playwright-core`, `ipaddr.js`, Google Gemini API |
| **Testing & Tooling** | Vitest 4, Supertest, `mongodb-memory-server-core`, ESLint 10, TypeScript `tsc --noEmit` |

---

## 📁 Project Structure

```text
flowpilot/
├── api/
│   └── index.ts               # Vercel Serverless Express entry point (cached DB connection)
├── apps/
│   ├── api/                   # Express REST API (auth, admin overview, websites, billing, mail)
│   ├── web/                   # React 19 SPA (home, plan finder, dashboard, audits, billing, admin)
│   └── worker/                # Background scheduler, HTML/Playwright crawler, scorer & Gemini runner
├── docs/
│   └── screenshots/           # UI screenshots used in README
├── packages/
│   ├── database/              # Mongoose schemas, indexes & atomic queue helpers
│   ├── network/               # Public URL validation & SSRF-safe HTTP fetching
│   └── shared/                # Shared Zod schemas, plan entitlements & domain types
├── scripts/                   # Local MongoDB runner, admin promoter, Razorpay check & smoke test
├── vercel.json                # Vercel build, /api rewrite & SPA routing config
└── package.json               # Root workspace scripts
```

---

## 🚀 Quick Start (Local Development)

### Prerequisites
- **Node.js `>= 24`** (matching [`.nvmrc`](.nvmrc))
- **npm `>= 10`**

### 1. Install Dependencies
```bash
cd flowpilot
npm ci
```

### 2. Start Local MongoDB
Start the built-in local MongoDB instance (automatically downloads MongoDB binary if needed and bootstraps `.env` with a fresh `AUTH_SECRET`):
```bash
npm run db
```
> Keep this terminal running (`127.0.0.1:27027`, data stored in `.local/mongo`).  
> *(Already have a MongoDB Atlas URI? Skip `npm run db`, copy `.env.example` to `.env`, and set `MONGODB_URI` + `AUTH_SECRET`.)*

### 3. Start Web, API & Worker Together
In a second terminal:
```bash
npm run dev
```
This launches all three services concurrently:
- **Frontend (`@flowpilot/web`)**: `http://127.0.0.1:5173`
- **API (`@flowpilot/api`)**: `http://127.0.0.1:4000/api/v1` (proxied automatically via Vite)
- **Worker (`@flowpilot/worker`)**: Background audit queue & scheduler

### 4. Create an Admin Account
Sign up through the UI at `http://127.0.0.1:5173/signup`, then run:
```bash
npm run make-admin -- admin@example.com
```
Sign out and sign back in to access `/admin`.

### 5. Local Password Reset Testing
For offline development on localhost, leave the Brevo sender email, SMTP login, SMTP key and API key blank. The app writes the latest reset link to `.local/last-reset.txt` and indicates local delivery on the form. Open the full URL including the fragment on the same computer. Treat this file as a secret. Configured Brevo accounts never fall back to file delivery.

---

## 🔑 Environment Variables

Copy [`.env.example`](.env.example) to `.env` for local runs or configure these in your hosting dashboard:

| Variable | Required | Description |
| --- | --- | --- |
| `MONGODB_URI` | Yes | MongoDB connection string (`mongodb://...` or `mongodb+srv://...`) |
| `AUTH_SECRET` | Yes | Random 32+ char hex secret (`node -e "console.log(require('node:crypto').randomBytes(48).toString('hex'))"`) |
| `APP_ORIGIN` | Yes | Exact public origin without trailing slash (`http://127.0.0.1:5173` locally, `https://your-app.vercel.app` in prod) |
| `PORT` | No | API port (defaults to `4000`; worker also opens a `/health` endpoint when set) |
| `RAZORPAY_KEY_ID` | Prod Checkout | Razorpay Test Mode key (`rzp_test_...`). Leave empty locally for the demo simulator |
| `RAZORPAY_KEY_SECRET` | Prod Checkout | Razorpay API secret |
| `RAZORPAY_WEBHOOK_SECRET` | Prod Checkout | Separate secret for `/api/v1/webhooks/razorpay` HMAC verification |
| `FLOWPILOT_GEMINI_API_KEY` | Optional (Worker) | Google AI Studio key for Pro/Business AI fix suggestions |
| `FLOWPILOT_RENDER` | Optional (Worker) | Set to `off` for HTML-only audits on hosts without Chrome/Playwright |
| `FLOWPILOT_CHROME_PATH` | Optional (Worker) | Custom path to Chrome/Chromium executable |
| `BREVO_SMTP_LOGIN` | Optional (Mail) | Login shown in Brevo SMTP settings |
| `BREVO_SMTP_KEY` | Optional (Mail) | SMTP key for that login, stored server-side |
| `BREVO_API_KEY` | Optional (Mail) | Brevo transactional API key when both SMTP fields are blank |
| `BREVO_SENDER_EMAIL` | Optional (Mail) | Verified sender email address configured in Brevo |
| `BREVO_SENDER_NAME` | Optional (Mail) | Sender display name (defaults to `FlowPilot`) |
| `GOOGLE_CLIENT_ID` | Optional (OAuth) | Google Cloud OAuth 2.0 Client ID |
| `GOOGLE_CLIENT_SECRET` | Optional (OAuth) | Google Cloud OAuth 2.0 Client Secret |
| `GITHUB_CLIENT_ID` | Optional (OAuth) | GitHub OAuth App Client ID |
| `GITHUB_CLIENT_SECRET` | Optional (OAuth) | GitHub OAuth App Client Secret |

---

## 📜 Available Scripts

| Command | Purpose |
| --- | --- |
| `npm run dev` | Run Web, API, and Worker concurrently for local development |
| `npm run db` | Start local MongoDB (`127.0.0.1:27027`) and create `.env` if missing |
| `npm start` | Start Express API (`@flowpilot/api`) |
| `npm run worker` | Start background scheduler & crawler (`@flowpilot/worker`) |
| `npm run build` | Typecheck (`tsc --noEmit`) + build production bundle (`apps/web/dist`) |
| `npm run check` | Run full verification: ESLint, Vitest suite, TypeScript, Vite build, and smoke test |
| `npm test` | Run Vitest unit and MongoDB integration tests |
| `npm run lint` | Run ESLint with `--max-warnings=0` |
| `npm run smoke` | Verify compiled web bundle, static assets, and API `/health`/`/plans` |
| `npm run make-admin -- <email>` | Promote an existing user account to `admin` |
| `npm run billing:check` | Read-only Razorpay credentials check |

---

## ☁️ Cloud Deployment (Vercel + Render + Atlas)

FlowPilot is pre-configured for a **100% free tier** deployment:

### 1. Database — MongoDB Atlas (Free M0)
1. Create a free M0 cluster and database user.
2. Allow `0.0.0.0/0` under **Network Access**.
3. Copy your `mongodb+srv://...` URI and append `/flowpilot`.

### 2. Frontend & API — Vercel (Free)
[`vercel.json`](vercel.json) and [`api/index.ts`](api/index.ts) host both the React SPA and the Express `/api/v1/*` backend on the same origin so `HttpOnly` `SameSite=Lax` cookies work natively without CORS.
1. Import the repository on Vercel and select **Node.js `24.x`**.
2. Set `MONGODB_URI`, `AUTH_SECRET`, `APP_ORIGIN` (`https://your-app.vercel.app`), plus optional `RAZORPAY_*` and `BREVO_*`.
3. Deploy (and redeploy once after `APP_ORIGIN` matches your live URL).

### 3. Background Worker — Render Web Service (Free)
[`apps/worker/src/server.ts`](apps/worker/src/server.ts) opens a minimal `/health` HTTP server on `$PORT` automatically on Render while running its polling loops.
1. Create a **Web Service** on Render (Free plan) connected to the same repository.
2. **Build Command**: `npm ci` · **Start Command**: `npm run worker`
3. Set `NODE_VERSION=24`, `MONGODB_URI`, `FLOWPILOT_RENDER=off`, and optional `FLOWPILOT_GEMINI_API_KEY`.
4. Ping the Render worker URL every 5–10 minutes via a free monitor (e.g. UptimeRobot or cron-job.org) to keep it awake.

---

## ✉️ Brevo & OAuth Setup (Email + Google / GitHub Login)

### Brevo (Password Reset & Purchase Receipts)
1. Verify the sender address in Brevo and set `BREVO_SENDER_EMAIL` in the server environment.
2. For [SMTP](https://help.brevo.com/hc/en-us/articles/7924908994450-Send-transactional-emails-using-Brevo-SMTP), use the login shown under **SMTP & API → SMTP** as `BREVO_SMTP_LOGIN` and a dedicated SMTP key as `BREVO_SMTP_KEY`. FlowPilot uses TLS on port 465. For REST, leave both SMTP fields blank and use `BREVO_API_KEY` with transactional email permissions. The app never retries a failed send through another transport.
3. Run `npm run mail:check` after editing `.env`. It verifies the SMTP login or uses [Brevo's REST sandbox](https://developers.brevo.com/docs/using-sandbox-mode) without sending a message. Restart the API to load new environment values.
4. If the check reports an IP block, review [Brevo's Authorized IPs](https://app.brevo.com/security/authorised_ips) for the selected transport and the server's outbound address. The app cannot send from a blocked address. A successful connection check alone does not establish inbox delivery.
5. Set `APP_ORIGIN` to the web app address where recipients open the reset link. A loopback address only works on the computer running FlowPilot.

### Google & GitHub OAuth (Stateless Passport.js)
FlowPilot uses `passport-google-oauth20` and `passport-github2` with `session: false` and signed `HttpOnly` CSRF state cookies, issuing the same rotating JWT cookies used by password auth (fully serverless-compatible).
1. **Google Cloud Console → Credentials → OAuth 2.0 Client ID**:
   - Authorized redirect URIs: `http://127.0.0.1:5173/api/v1/auth/google/callback` (local) and `https://your-app.vercel.app/api/v1/auth/google/callback` (prod).
2. **GitHub → Settings → Developer settings → OAuth Apps**:
   - Authorization callback URL: `http://127.0.0.1:5173/api/v1/auth/github/callback` (local) and `https://your-app.vercel.app/api/v1/auth/github/callback` (prod).
3. Add `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GITHUB_CLIENT_ID`, and `GITHUB_CLIENT_SECRET` to `.env` and Vercel Environment Variables.

---

## ✅ Verification & Testing

Run the full quality gate before pushing:
```bash
npm run check
```
Validates **ESLint** (`--max-warnings=0`), **Vitest** (`18` test files, `130` tests with isolated `mongodb-memory-server-core` databases), **TypeScript** (`tsc --noEmit`), **Vite build**, and **HTTP smoke test** (`scripts/smoke.ts`).

---

## 📚 Further Documentation

- [Design Decisions](DECISIONS.md) — Scoring methodology, architecture choices, and live audit examples
- [Security Notes](SECURITY.md) — Threat model, SSRF defenses, worker isolation, and AI data boundaries

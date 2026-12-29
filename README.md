# FlowPilot

FlowPilot checks public websites on a schedule and shows owners what the crawler measured on each page. It includes account management, subscriptions, an admin user list, recurring background audits and saved reports. Pro and Business users also get prioritized fixes from Gemini.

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

## Manage websites

Open [the dashboard](http://127.0.0.1:5173/dashboard) after sign-in. Enter a public HTML page you are allowed to check. A bare domain defaults to HTTPS. Use a public address without tracking parameters, keys or private links.

1. Choose a permitted interval and select **Add website**. The API checks the address, DNS answers and live HTTP response before saving.
2. Pause the schedule and reload the page. The saved website still occupies a plan slot. Use **Edit** to replace its address or change its interval.
3. Resume to recheck the URL. A failed check leaves the schedule paused. The verification date marks a connectivity check.

Free allows one daily website. Pro allows ten sites at hourly or daily intervals. Business allows unlimited websites with a shortest interval of 15 minutes. The plan finder previews these options.

## Read an audit

1. Adding a site queues its first audit. The worker runs separately from Express and starts with `npm run dev`. You can close the browser. If a run stays queued, check the worker terminal and its database connection.
2. Open **Report** on the dashboard. The page automatically picks up scheduled runs. Choose a date in **Run history** to see a previous result. Older entries load ten at a time.
3. Use **Findings** for evidence and affected URLs, **Pages** for the HTML measurements and **Crawl checks** for robots rules, sitemap and internal link results. The optional PageSpeed preview contains clearly marked sample data. It never contributes to an audit.
4. The worker retries temporary failures after 30 seconds and then two minutes. A server may ask for a longer delay. The dashboard shows the next retry time. Expand a recovered report's attempt history to see what happened. A blocked homepage produces a failure reason without a score.

See [how the score works](DECISIONS.md#scoring-version-1) and [two live audit examples](DECISIONS.md#live-audit-checks).

## Try AI fixes

1. Use a free-tier [Google AI Studio project](https://aistudio.google.com/apikey) with access to [Gemini 3.5 Flash-Lite](https://ai.google.dev/gemini-api/docs/pricing#gemini-3.5-flash-lite). Check the project's billing tier and quota. Set `FLOWPILOT_GEMINI_API_KEY` in the ignored root `.env` for local use. Restart `npm run dev` after editing it. For a hosted deployment, set the key on the worker only.
2. Activate Pro or Business on **Billing**. The local checkout simulator works for this test. Add a site and open **Report**. The audit score is available before Gemini finishes.
3. Select **AI fixes**. Expand a recommendation to see what to change, how to verify it and the measured evidence on the affected pages. An audit with no findings skips the model call.
4. Older reports without suggestions offer **Generate fixes** after an upgrade. If Gemini is busy the worker retries automatically. **Retry AI fixes** requests a fresh analysis after a failure and leaves the audit and its schedule intact.

Without a configured key the worker still produces audit reports. It shows an unavailable state for paid reports that need suggestions. Free users receive the audit only. Model input is limited to scores, sample size and grouped findings. See [the data boundary and provider limitations](SECURITY.md#ai-suggestions).

## Check automatic scheduling

Choose **Business** in the local billing simulator, add a permitted website with **Every 15 min** and wait for the first report. Note the next audit time and close the browser. Keep MongoDB and the worker running. Sign in after the next scheduled time and open **Report**. A new entry should appear in **Run history** once the worker picks it up. Times are shown in the browser's local time zone.

The scheduler checks due sites every five seconds and processes Business jobs first. Pausing prevents future requests from starting. A crawl already in progress can finish. There is no need to click **Run audit**. The button can request a due run if the scheduler hasn't picked it up yet. It cannot bypass the next audit time or a retry delay.

To test the queue without visiting external sites, run `npm test -- apps/worker`. To measure scheduling with 10,000 local fixtures, run `node scripts/measure-queue.ts`. Both commands use a separate temporary MongoDB database.

## Try billing locally

With no Razorpay settings, the local non-production server uses the simulator. Open [Billing](http://127.0.0.1:5173/billing) after signing in. The page identifies the active provider.

1. Choose **Pro**, then **Simulate failure**. The account stays Free. Select **Resume checkout** and **Simulate payment** to activate Pro.
2. Switch to Business. Check that the dashboard allows a 15-minute interval.
3. Cancel the subscription to return to Free. The earliest active website keeps a daily schedule. Extra sites stay saved and paused. To swap active sites, pause the current site and resume a different one.

## Use Razorpay Test Mode

Use a separate development database for each provider. Use only test credentials and keep all secrets in the API environment. The two monthly prices are demo choices for this assignment.

1. Enable Subscriptions on the Razorpay test account. In the ignored root `.env`, set `RAZORPAY_KEY_ID` (starts with `rzp_test_`) and `RAZORPAY_KEY_SECRET` from the same [Test Mode key pair](https://razorpay.com/docs/api/authentication/). Keep `.env.example` blank.
2. Run `npm run billing:setup` once. It checks existing plans named **FlowPilot Pro** and **FlowPilot Business**, creates missing monthly plans at ₹499 and ₹1,299 respectively, and saves missing plan IDs and a separate random webhook secret in `.env`. To reuse plans under other names, set `RAZORPAY_PRO_PLAN_ID` and `RAZORPAY_BUSINESS_PLAN_ID` before setup. The command never creates a subscription or makes a charge. Use `npm run billing:check` for a read-only check of both plans once configured.
3. Register a public HTTPS endpoint ending in `/api/v1/webhooks/razorpay` with the same webhook secret, forwarding the raw JSON to Express. Subscribe to the [subscription events](https://razorpay.com/docs/webhooks/subscriptions/) and `payment.failed`. A local loopback address alone cannot receive Razorpay deliveries.
4. Restart the API and check that the billing page says **Razorpay Test Mode**. Choose a paid plan, select **Open Razorpay** and use the [subscription test instructions](https://razorpay.com/docs/payments/subscriptions/test/). Subscriptions start immediately with twelve monthly cycles. Use **Refresh status** to reconcile a missed callback.
5. Check successful activation, renewal failure, plan change and cancellation. Some cards restrict [in-place changes](https://razorpay.com/docs/payments/subscriptions/update/). If a switch is rejected, the current plan stays in place. The user can separately confirm cancellation before starting another checkout.

If setup returns 401, verify the active key pair in the Test Mode dashboard. For 403, check account permissions and Subscriptions access. A partial configuration disables local checkout. After changing settings, restart the API and use a fresh test account if the previous account has a simulator subscription.

The automated suite uses simulated provider responses and signed webhook fixtures. A real Razorpay test charge and public webhook delivery still require a configured test account.

## Try the plan finder

1. Start with one website, a daily audit and AI fixes off. Free is highlighted.
2. Turn on AI fixes or choose hourly audits. The recommendation changes to Pro.
3. Increase to eleven sites or choose a 15-minute interval. Business is highlighted.
4. Use Reset to restore the first scenario. Toggle the theme and reload to check the preference.

## Verification

Run `npm run check` for lint, Vitest, TypeScript checks, the Vite production build and an HTTP smoke test. Account tests start a separate temporary MongoDB process on a free port. The smoke test uses a temporary loopback port. GitHub Actions runs these checks on pushes and pull requests.

To try the compiled client locally, keep MongoDB running, stop the dev servers and set `APP_ORIGIN=http://127.0.0.1:4000` in `.env`. Run `npm run build`, then `npm start`. Run `npm run worker` in another terminal to process queued audits. Open [the compiled app](http://127.0.0.1:4000/plans). Restore port 5173 in `APP_ORIGIN` when returning to Vite.

## Workspaces

| Path | Responsibility |
| --- | --- |
| [apps/web](apps/web) | React, Vite, Tailwind and TanStack Query |
| [apps/api](apps/api) | Express routes, session management, account permissions and database readiness |
| [apps/worker](apps/worker) | Scheduling, priority, retries, page sampling, HTML analysis, scoring and AI fixes |
| [packages/shared](packages/shared) | Validation, plan rules and report format |
| [packages/database](packages/database) | Mongoose models, indexes and audit queue |
| [packages/network](packages/network) | Public URL validation, verification and limited downloads |

See [design decisions](DECISIONS.md) and [security notes](SECURITY.md).

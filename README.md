# FlowPilot

FlowPilot checks public websites on a schedule and shows owners what the crawler measured on each page. It includes account management, monthly memberships, admin-managed plans, recurring background audits and saved reports. Pro and Business users also get prioritized fixes from Gemini.

## Run locally

Use Node.js 24 and npm 10 or newer. If dependencies are installed and your `.env` already points to a working Atlas database, run `npm run dev` from the repository root. This starts React, Express and the audit worker together. Open [FlowPilot](http://127.0.0.1:5173/).

For a fresh checkout with a local database, run these commands from the repository root.

```sh
npm ci
npm run db
```

Leave this terminal open. The first run downloads MongoDB Community if necessary. On a slow connection, set `MONGOMS_SYSTEM_BINARY` to the full path of an existing `mongod` executable to skip the download. The server binds to loopback on port 27027 and persists data under `.local/mongo`. The script creates an ignored `.env` with a random signing secret when no file exists.

In a second terminal at the repository root, run

```sh
npm run dev
```

Open [FlowPilot](http://127.0.0.1:5173/) and choose **Start free**, or use the [plan finder](http://127.0.0.1:5173/plans) to compare plans. Choosing a paid plan keeps it selected through sign-up or sign-in. Review the monthly amount before confirming checkout. Vite forwards requests under `/api` to Express on port 4000. Use the exact origin configured in `.env`.

To use an existing development database, skip `npm run db`, copy `.env.example` to `.env`, set `MONGODB_URI` and generate `AUTH_SECRET` using the command in that file. Restart the API after configuration changes.

## Verify accounts

1. Sign up with an email and a password of 10 to 128 characters. Open the account menu beside the theme button to check the current plan, reset the password or sign out. A signed-in visit to the home page opens the dashboard.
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
2. Select **Open live report** after adding the site or **View report** in the website list. The dashboard shows the latest score and time or a failure message. The page automatically picks up scheduled runs. Choose a date in **Run history** to see a previous result. Older entries load ten at a time.
3. Use **Findings** for evidence and affected URLs, **Pages** for the HTML measurements and **Crawl checks** for robots rules, sitemap and internal link results. The optional PageSpeed preview contains clearly marked sample data. It never contributes to an audit.
4. The worker retries temporary failures after 30 seconds and then two minutes. A server may ask for a longer delay. The dashboard shows the next retry time. Expand a recovered report's attempt history to see what happened. A blocked homepage produces a failure reason without a score.

See [how the score works](DECISIONS.md#scoring-version-1) and [two live audit examples](DECISIONS.md#live-audit-checks).

## Try AI fixes

1. Use a free-tier [Google AI Studio project](https://aistudio.google.com/apikey) with access to [Gemini 3.5 Flash-Lite](https://ai.google.dev/gemini-api/docs/pricing#gemini-3.5-flash-lite). Check the project's billing tier and quota. Set `FLOWPILOT_GEMINI_API_KEY` in the ignored root `.env` for local use. Restart `npm run dev` after editing it. For a hosted deployment, set the key on the worker only.
2. Activate Pro or Business on **Billing**. The local checkout simulator works for this test. Add a site and select **View report**. The audit score is available before Gemini finishes.
3. Select **AI fixes**. Expand a recommendation to see what to change, how to verify it and the measured evidence on the affected pages. An audit with no findings skips the model call.
4. Older reports without suggestions offer **Generate fixes** after an upgrade. If Gemini is busy the worker retries automatically. **Retry AI fixes** requests a fresh analysis after a failure and leaves the audit and its schedule intact.

Without a configured key the worker still produces audit reports. It shows an unavailable state for paid reports that need suggestions. Free users receive the audit only. Model input is limited to scores, sample size and grouped findings. See [the data boundary and provider limitations](SECURITY.md#ai-suggestions).

## Check automatic scheduling

Choose **Business** in the local billing simulator, add a permitted website with **Every 15 min** and wait for the first report. Note the next audit time and close the browser. Keep MongoDB and the worker running. Sign in after the next scheduled time and select **View report**. A new entry should appear in **Run history** once the worker picks it up. Times are shown in the browser's local time zone.

The scheduler checks due sites every five seconds and processes Business jobs first. Pausing prevents future requests from starting. A crawl already in progress can finish. There is no need to click **Run audit**. The button can request a due run if the scheduler hasn't picked it up yet. It cannot bypass the next audit time or a retry delay.

To test the queue without visiting external sites, run `npm test -- apps/worker`. To measure scheduling with 10,000 local fixtures, run `node scripts/measure-queue.ts`. Both commands use a separate temporary MongoDB database.

## Try billing locally

With no Razorpay settings, the local non-production server uses the simulator. Open [Billing](http://127.0.0.1:5173/billing) after signing in. The page identifies the active provider.

1. Choose **Pro**, then **Simulate failure**. The account stays Free. Select **Resume checkout** and **Simulate payment** to activate Pro.
2. Confirm the dashboard and account menu now show Pro and the expiry date. Open **Billing** again and switch to Business. Check that the dashboard allows a 15-minute interval.
3. In **Billing**, select **Downgrade to Free** and review the confirmation. The earliest active website keeps a daily schedule. Extra sites stay saved and paused. To swap active sites, pause the current site and resume a different one.
4. Open a saved report with findings on Free. Select **AI fixes** and review an eligible plan. Confirm the simulated payment and check that the same report reopens on **AI fixes**. Select **Generate fixes** for a report created on Free.

## Manage monthly plans

Open **Admin → Monthly plans** with the admin account. **New plan** lets you set the monthly price in INR, site limit, shortest audit interval, AI access and priority. Clear **Show in plan finder and billing** to hide a custom plan from new checkouts. The assignment's Free, Pro and Business benefits stay available. Pro and Business prices can be edited. The public plan finder recommends the lowest priced published plan that satisfies the request.

A purchase covers one calendar month. There is no automatic debit. **Renew** adds a month to the existing end date at the displayed price. Buying another plan replaces the current plan immediately without a credit for unused days. Cancellation ends access immediately without a refund. Waiting for expiry preserves access until the end date. An unsuccessful payment leaves the current membership unchanged. Active purchases and open checkouts retain their saved terms when an admin edits a plan.

## Use Razorpay Test Mode

1. In the ignored root `.env`, set `RAZORPAY_KEY_ID` (starts with `rzp_test_`), `RAZORPAY_KEY_SECRET` and a separate random `RAZORPAY_WEBHOOK_SECRET`. See [Razorpay's key instructions](https://razorpay.com/docs/payments/dashboard/account-settings/api-key-secrets). Run `npm run billing:check` for a read-only check. Keep the three values out of source control.
2. Restart the API. Confirm **Razorpay Test Mode** in Billing and choose a plan. The server creates a [Razorpay order](https://razorpay.com/docs/api/orders/create/) in integer paise from the stored price. Razorpay plan IDs and recurring mandates are unnecessary.
3. Select **Open Razorpay**. Use [Razorpay's test payment instructions](https://razorpay.com/docs/payments/payment-gateway/web-integration/standard/integration-steps/). Test success and failure in separate attempts. Verify the paid plan and end date. **Refresh status** reconciles a pending order if a callback was missed. Only a captured payment unlocks the plan.
4. For webhook delivery, [register a public HTTPS endpoint](https://razorpay.com/docs/webhooks/setup-edit-payments/) ending in `/api/v1/webhooks/razorpay`. Use the same webhook secret, forward raw JSON and subscribe to `payment.captured`, `order.paid`, `payment.failed` and `refund.processed`. Check the delivery status in the dashboard. Loopback addresses cannot receive these events.

The automated suite uses simulated payment responses and signed webhook fixtures. It requires no merchant credentials.

## Try the plan finder

With the default catalogue, try the following steps while signed out. Signed-in users start with their plan's fastest audit schedule and AI preference.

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

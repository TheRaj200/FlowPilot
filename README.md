# FlowPilot

FlowPilot helps website owners manage their audit schedules. This build includes a plan finder, MongoDB-backed authentication, subscription billing, website management and an admin user list. Scheduled crawls and AI reports are still in development.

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
3. Resume to recheck the URL. A failed check leaves the schedule paused. The verification date marks a connectivity check. Background audits and report history are pending.

Free allows one daily website. Pro allows ten sites at hourly or daily intervals. Business allows unlimited websites with a shortest interval of 15 minutes. The plan finder previews these options.

## Try billing locally

With no Razorpay settings, the local non-production server uses the simulator. Open [Billing](http://127.0.0.1:5173/billing) after signing in. The page identifies the active provider.

1. Choose **Pro**, then **Simulate failure**. The account stays Free. Select **Resume checkout** and **Simulate payment** to activate Pro.
2. Switch to Business. Check that the dashboard allows a 15-minute interval.
3. Cancel the subscription to return to Free. The earliest active website keeps a daily schedule. Extra sites stay saved and paused. To swap active sites, pause the current site and resume a different one.

## Use Razorpay Test Mode

Use a separate development database for each provider. Use only test credentials and keep all secrets in the API environment. The two monthly prices are demo choices for this assignment.

1. Enable Subscriptions on the Razorpay test account. Set up monthly INR plans with interval 1. Use ₹499 for Pro and ₹1,299 for Business. The API checks both price and period before checkout or plan change.
2. In the ignored root `.env`, set `RAZORPAY_KEY_ID` (starts with `rzp_test_`), `RAZORPAY_KEY_SECRET`, `RAZORPAY_PRO_PLAN_ID` and `RAZORPAY_BUSINESS_PLAN_ID`. Use a separate random value for `RAZORPAY_WEBHOOK_SECRET`.
3. Register a public HTTPS endpoint ending in `/api/v1/webhooks/razorpay` with the same webhook secret, forwarding the raw JSON to Express. Subscribe to the [subscription events](https://razorpay.com/docs/webhooks/subscriptions/) and `payment.failed`. A local loopback address alone cannot receive Razorpay deliveries.
4. Restart the API and check that the billing page says **Razorpay Test Mode**. Choose a paid plan, select **Open Razorpay** and use the [subscription test instructions](https://razorpay.com/docs/payments/subscriptions/test/). Subscriptions start immediately with twelve monthly cycles. Use **Refresh status** to reconcile a missed callback.
5. Check successful activation, renewal failure, plan change and cancellation. Some cards restrict [in-place changes](https://razorpay.com/docs/payments/subscriptions/update/). If a switch is rejected, the current plan stays in place. The user can separately confirm cancellation before starting another checkout.

The automated suite uses simulated provider responses and signed webhook fixtures. A real Razorpay test charge and public webhook delivery still require a configured test account.

## Try the plan finder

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
| [packages/network](packages/network) | Public URL validation and bounded HTTP verification |

See [design decisions](DECISIONS.md) and [security notes](SECURITY.md).

# Security notes

## Current scope

The public plan finder is a recommendation tool. New accounts start on Free. Only the server assigns plans and roles.

- The development servers bind to loopback. Express uses Helmet and disables the framework identification header. Account responses use `Cache-Control: no-store`.
- Passwords use Argon2id with 19 MiB, two iterations and one lane, following the [OWASP password storage guidance](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html). The API only returns allowlisted account fields.
- The API verifies signed JWTs for a fixed issuer, audience and algorithm. It stores only a refresh token hash. Logout removes the sign-in record. Disabled users lose access immediately.
- Access and refresh cookies use HttpOnly, SameSite=Lax and separate paths. HTTPS origins enable Secure. Account writes require JSON, a custom header and a matching Origin when present. The API grants no cross-origin browser access. Vercel responses also set `X-Content-Type-Options: nosniff`, `X-Frame-Options: SAMEORIGIN`, and `Referrer-Policy: strict-origin-when-cross-origin`.
- Optional Google and GitHub OAuth sign-in uses an HMAC-signed `fp_oauth_state` cookie with a 10-minute expiration, rejects unverified provider emails (`email_verified === true` on Google, verified primary/user email on GitHub), and clears any unlinked `passwordHash` while bumping `authVersion` and clearing prior sessions on initial OAuth link to prevent pre-hijacking.
- Sign-up, login and both password recovery endpoints share a limit of 20 requests per IP per 15 minutes. Recovery replies use the same HTTP response for known and unknown accounts. Reset links use 32 random bytes, expire after 15 minutes and are single-use. See the [OWASP recovery guidance](https://cheatsheetseries.owasp.org/cheatsheets/Forgot_Password_Cheat_Sheet.html).
- The admin API checks roles against the current user document. Admins cannot disable themselves. The promotion script requires direct database access. Confirm ownership of the target account before granting a role.
- Environment validation reports invalid field names without printing the database URI. Database errors return a generic status.
- Git ignores local environment files, private key files, logs, the mock inbox and database files.
- The client validates the plan catalogue before rendering. The workflow uses read-only repository access and requires no service credentials.

## Before hosting customer data

Accounts explicitly marked `developmentOnly` can sign in only on a loopback development origin. The hosted API also rejects their existing sessions. Provision a separate reviewer account with a unique password for deployment.

Local MongoDB has no authentication and is for a single developer on a trusted machine. When Brevo credentials are unset in loopback development, the local inbox retains the last link on disk; hosted deployments disable the file fallback and deliver via Brevo. Registration discloses duplicate addresses. Reset response timings may vary.

Configure a dedicated authenticated database, HTTPS, a private signing secret and a trusted reverse proxy before deployment. The current in-process rate limiter resets on restart and is unsuitable for multiple instances. Add a shared limiter and verify client IP handling behind the chosen proxy. Browsers without Web Locks can race during simultaneous refresh and require another login.

## Website requests

The API scopes reads and writes to the authenticated owner and limits writes to 30 per account per minute. The server uses the stored plan to check quotas and schedules. The website form accepts HTTP and HTTPS domain URLs on their default ports. Credentials, IP literals, local hostnames and non-public DNS answers are rejected. Each redirect repeats validation. An explicit address lookup callback pins the request to a checked address while preserving the hostname for TLS. See [OWASP guidance for server-side requests](https://cheatsheetseries.owasp.org/cheatsheets/Server_Side_Request_Forgery_Prevention_Cheat_Sheet.html).

Verification accepts successful HTML responses, limits redirects to four and uses an eight-second total deadline. The client closes the response after reading headers. No incoming cookies or authorization headers are forwarded.

The audit worker identifies itself as FlowPilot/1.0. It uses the same public address checks and a 15-second deadline per download, including redirects. Compressed and decoded responses are limited to 512 KiB for robots.txt, 2 MiB per sitemap, 4 MiB per script and 8 MiB per HTML page. After 75 seconds the worker stops starting further requests. It checks robots rules before fetching pages, scripts, sitemaps and their redirect targets. A missing policy (404 or 410) permits a crawl. Other policy errors stop the crawl, including [unreachable robots.txt](https://www.rfc-editor.org/rfc/rfc9309.html#section-2.3.1.4).

The worker samples at most five internal paths in addition to the homepage. It skips off-origin internal redirects and stops sampling on HTTP 429. Reports retain short text excerpts and paths, omit query strings from URLs and exclude raw HTML. Each report lookup requires the authenticated owner and site ID.

### Rendering JavaScript

Treat every page and script as untrusted. The optional worker renderer starts sandboxed Chromium with a restricted environment and a fresh offline context per document. It supplies the initial HTML and intercepts same-origin JavaScript resources. Only the checked worker transport may download scripts, with at most 14 unique URLs and 8 MiB of accepted script bytes per run. The context blocks service workers and WebSockets. A restrictive content policy excludes frames, connection requests and form submissions. The browser receives no account session. Failed rendering leaves a limited HTML sample.

For hosting, isolate browser processes under an unprivileged user, keep Chromium updated, restrict network egress at the host boundary, and enforce CPU and memory limits. Browser controls alone cannot provide host isolation. Use `FLOWPILOT_RENDER=off` where those controls are unavailable. Never disable the Chromium sandbox.

Before public hosting, add network-level outbound restrictions, cross-account limits per destination and a data retention policy. Pacing currently applies within one audit. Multiple jobs can independently contact the same site.

The app checks public reachability. It does not establish domain ownership. Paths and query strings are stored with the address, so users should supply public URLs only.

Each dispatch checks the stored account, plan and website again. The API exposes the retry time, attempt count and sanitized reasons. Lease tokens remain internal. Pausing or disabling prevents subsequent dispatches. A request already in flight may still finish.

The readiness endpoint checks connection state and database index initialization. Worker liveness and replica health are separate concerns. A sleeping host delays scheduler ticks. The next scan coalesces missed intervals once the process returns. Monitor both queue age and the worker process in a hosted deployment.

## AI suggestions

The worker reads `FLOWPILOT_GEMINI_API_KEY` and sends it in the request header to a fixed Google endpoint. Redirects are disabled. No key is required by the React client. Use a dedicated free-tier project, keep credentials out of source control and recordings, and rotate any credential disclosed in chat or logs. Review the [Gemini API data terms](https://ai.google.dev/gemini-api/terms) before enabling this integration for customer sites.

The worker sends scoring rules, grouped evidence, counts and scores. It excludes HTML, page copy, hostnames, URLs, email addresses, cookies and billing details. The UI renders output as plain text. Only the stored report supplies links. The API accepts a run identifier for analysis and does not forward user prompts. It checks ownership and the current plan. Manual generation is limited to five requests per account per 15 minutes per API process.

Model suggestions can still be incorrect. A human should verify them before editing a site. The service never applies a change. A request already sent cannot be withdrawn on downgrade. Scheduled job volume can exhaust shared model quota. A hosted deployment should monitor quota and enforce provider-wide limits across workers.

## Billing

The API accepts Razorpay Test Mode only. Keep the three merchant settings in the API environment. Checkout receives a public test key ID, an owner-bound order ID and the approved amount. Only an authenticated administrator can edit the catalogue. Price and benefits come from the server's stored order. The API rejects customer-supplied amounts.

The checkout signature uses the API secret and the stored order ID. Webhook signatures use an independent secret and the unparsed body following [Razorpay's verification guidance](https://razorpay.com/docs/webhooks/validate-test/). Oversized and compressed webhook bodies are rejected. Provider reads use a fixed HTTPS host, timeouts and no redirects. Captured payments must match the local order, amount and currency. Closing the checkout triggers reconciliation. A pending or failed payment grants no new access.

Plan selections and report links are navigation hints. Only the server can grant a plan. Return links accept a website ID and a run ID in the expected format, and the report API checks ownership. A public website draft can be held in browser history state while changing schedules. Keep sensitive parameters out of website URLs.

The simulator requires a loopback origin, a non-production environment and empty merchant settings. Keep simulator and hosted databases separate. Webhook delivery needs public HTTPS. Reconcile open orders manually if both callback and webhook delivery fail. A late captured payment on a discarded checkout requires manual review. There is no automatic refund, proration, monetary credit, recurring debit or automatic secret rotation.

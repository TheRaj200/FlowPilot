# Security notes

## Current scope

The public plan finder is a recommendation tool. New accounts start on Free. Only the server assigns plans and roles.

- The development servers bind to loopback. Express uses Helmet and disables the framework identification header. Account responses use `Cache-Control: no-store`.
- Passwords use Argon2id with 19 MiB, two iterations and one lane, following the [OWASP password storage guidance](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html). The API only returns allowlisted account fields.
- The API verifies signed JWTs for a fixed issuer, audience and algorithm. It stores only a refresh token hash. Logout removes the sign-in record. Disabled users lose access immediately.
- Access and refresh cookies use HttpOnly, SameSite=Lax and separate paths. HTTPS origins enable Secure. Account writes require JSON, a custom header and a matching Origin when present. The API grants no cross-origin browser access.
- Sign-up, login and both password recovery endpoints share a limit of 20 requests per IP per 15 minutes. Recovery replies use the same HTTP response for known and unknown accounts. Reset links use 32 random bytes, expire after 15 minutes and are single-use. See the [OWASP recovery guidance](https://cheatsheetseries.owasp.org/cheatsheets/Forgot_Password_Cheat_Sheet.html).
- The admin API checks roles against the current user document. Admins cannot disable themselves. The promotion script requires direct database access. Confirm ownership of the target account before granting a role.
- Environment validation reports invalid field names without printing the database URI. Database errors return a generic status.
- Git ignores local environment files, private key files, logs, the mock inbox and database files.
- The client validates the plan catalogue before rendering. The workflow uses read-only repository access and requires no service credentials.

## Before hosting customer data

Local MongoDB has no authentication and is for a single developer on a trusted machine. The local inbox retains the last link on disk. Email ownership verification and production mail delivery are pending. Registration discloses duplicate addresses. Reset response timings may vary.

Configure a dedicated authenticated database, HTTPS, a private signing secret and a trusted reverse proxy before deployment. The current in-process rate limiter resets on restart and is unsuitable for multiple instances. Add a shared limiter and verify client IP handling behind the chosen proxy. Browsers without Web Locks can race during simultaneous refresh and require another login.

## Website requests

The API scopes reads and writes to the authenticated owner and limits writes to 30 per account per minute. The server uses the stored plan to check quotas and schedules. The website form accepts HTTP and HTTPS domain URLs on their default ports. Credentials, IP literals, local hostnames and non-public DNS answers are rejected. Each redirect repeats validation. An explicit address lookup callback pins the request to a checked address while preserving the hostname for TLS. See [OWASP guidance for server-side requests](https://cheatsheetseries.owasp.org/cheatsheets/Server_Side_Request_Forgery_Prevention_Cheat_Sheet.html).

Verification accepts successful HTML responses, limits redirects to four and uses an eight-second total deadline. The client closes the response after reading headers. No incoming cookies or authorization headers are forwarded.

The audit worker identifies itself as FlowPilot/1.0. It uses the same public address checks and a 15-second deadline per download, including redirects. Compressed and decoded responses are limited to 512 KiB for robots.txt and 2 MiB for other files. After 75 seconds the worker stops starting further requests. It checks robots rules before fetching pages, sitemaps and their redirect targets. A missing policy (404 or 410) permits a crawl. Other policy errors stop the crawl, including [unreachable robots.txt](https://www.rfc-editor.org/rfc/rfc9309.html#section-2.3.1.4).

The worker samples at most five internal paths in addition to the homepage. It skips off-origin internal redirects and stops sampling on HTTP 429. The parser does not execute page scripts. Reports retain short text excerpts and paths, omit query strings from URLs and exclude raw HTML. Each report lookup requires the authenticated owner and site ID.

Before public hosting, add network-level outbound restrictions, cross-account limits per destination and a data retention policy. Pacing currently applies within one audit. Multiple jobs can independently contact the same site.

The app checks public reachability. It does not establish domain ownership. Paths and query strings are stored with the address, so users should supply public URLs only.

Each dispatch checks the stored account, plan and website again. The API exposes the retry time, attempt count and sanitized reasons. Lease tokens remain internal. Pausing or disabling prevents subsequent dispatches. A request already in flight may still finish.

The readiness endpoint checks connection state and database index initialization. Worker liveness and replica health are separate concerns. A sleeping host delays scheduler ticks. The next scan coalesces missed intervals once the process returns. Monitor both queue age and the worker process in a hosted deployment.

## AI suggestions

The worker reads `FLOWPILOT_GEMINI_API_KEY` and sends it in the request header to a fixed Google endpoint. Redirects are disabled. No key is required by the React client. Use a dedicated free-tier project, keep credentials out of source control and recordings, and rotate any credential disclosed in chat or logs. Review the [Gemini API data terms](https://ai.google.dev/gemini-api/terms) before enabling this integration for customer sites.

The worker sends scoring rules, grouped evidence, counts and scores. It excludes HTML, page copy, hostnames, URLs, email addresses, cookies and billing details. The UI renders output as plain text. Only the stored report supplies links. The API accepts a run identifier for analysis and does not forward user prompts. It checks ownership and the current plan. Manual generation is limited to five requests per account per 15 minutes per API process.

Model suggestions can still be incorrect. A human should verify them before editing a site. The service never applies a change. A request already sent cannot be withdrawn on downgrade. Scheduled job volume can exhaust shared model quota. A hosted deployment should monitor quota and enforce provider-wide limits across workers.

## Billing

Keep all merchant settings in the ignored `.env` or the API's private deployment environment. The setup command contacts the fixed Razorpay API host with a Test Mode key pair, rejects redirects and saves missing plan IDs locally. The setup output omits credential values and response bodies. The read-only check verifies both plans. Neither command registers the webhook.

The API checks plan ID, currency, amount and monthly interval before granting a paid tier on a provider refresh. Oversized or compressed webhook requests are rejected. Unverified browser callbacks never grant a tier. Closing the checkout causes a fresh status check to handle a charge that completed before the callback arrived.

Razorpay uses Test Mode only. The client receives the public test key ID and an owner-bound subscription ID. API and webhook secrets stay on the server. Checkout and webhook signatures use separate secrets and timing-safe comparisons. The webhook endpoint verifies the unparsed request body following [Razorpay's validation guidance](https://razorpay.com/docs/webhooks/validate-test/). It does not require a browser session. User-initiated billing writes require authentication and the same origin and header checks as other account actions.

The local simulator requires a loopback application origin, a non-production environment and empty Razorpay settings. Partial or live credentials disable checkout. Use separate databases for demo and hosted environments. Simulator grants are persistent local test data. This build has no automated provider migration, periodic billing reconciliation or secret rotation. Test actual dashboard delivery and retries before relying on hosted billing.

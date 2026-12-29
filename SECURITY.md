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

Verification accepts successful HTML responses, limits redirects to four and uses an eight-second total deadline. The client closes the response after reading headers. No incoming cookies or authorization headers are forwarded. Full page retrieval will require separate body limits and robots rules. Add network-level outbound restrictions before public hosting.

The app checks public reachability. It does not establish domain ownership. Paths and query strings are stored with the address, so users should supply public URLs only.

The readiness endpoint checks connection state and initial account and website index setup. It does not verify replica health.

## Billing

Razorpay uses Test Mode only. The client receives the public test key ID and an owner-bound subscription ID. API and webhook secrets stay on the server. Checkout and webhook signatures use separate secrets and timing-safe comparisons. The webhook endpoint verifies the unparsed request body following [Razorpay's validation guidance](https://razorpay.com/docs/webhooks/validate-test/). It does not require a browser session. User-initiated billing writes require authentication and the same origin and header checks as other account actions.

The local simulator requires a loopback application origin, a non-production environment and empty Razorpay settings. Partial or live credentials disable checkout. Use separate databases for demo and hosted environments. Simulator grants are persistent local test data. This build has no automated provider migration, periodic billing reconciliation or secret rotation. Test actual dashboard delivery and retries before relying on hosted billing.

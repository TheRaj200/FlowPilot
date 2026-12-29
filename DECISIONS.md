# Design decisions

## One repository, separate runtimes

The React client, Express API and worker share a small TypeScript package. A single lockfile keeps setup short. The trade-off is that all checks run together for now. The browser imports plan rules only. Mongoose belongs in the server-side database package.

## React and Vite

The plan finder is an interactive form. Its input changes frequently, and the browser can compute the recommendation from the API catalogue without sending a request on every edit. Public marketing pages could benefit from server rendering later. Vite proxies local API requests so the client uses relative URLs.

## Rules and scheduling

A plan's minimum interval is the shortest allowed gap between audits. A Business customer may still choose a daily schedule. A null site limit represents unlimited sites in JSON. The API uses the stored plan for website operations. Plan finder recommendations have no effect on access.

The worker calculates the first future slot relative to the original due time. For example, a 15-minute schedule due at 10:00 and processed at 10:34 advances to 10:45. This avoids drift and skips a burst of overdue runs. The trade-off is that missed slots are not individually replayed. This is scheduling arithmetic only. Durable job claiming and retries remain to be implemented.

## Runtime

Node.js 24 runs the server's erasable TypeScript directly. CI separately runs the type checker because executing a TypeScript file does not type-check it. An older Node runtime would require an additional compilation or loader step.

## Account sessions

Each successful sign-in creates one MongoDB session with an absolute seven-day expiry. The API signs short access JWTs and separate refresh JWTs with different audiences. An access token expires after ten minutes. A session lookup and account version check on each authenticated request allow immediate logout, account disable and password reset. This costs two indexed reads per request.

The API rotates both cookies on refresh using a conditional update against the current refresh token hash. Replaying a spent, validly signed refresh token removes that session and leaves other sign-ins intact. A lost response can require signing in again. The web client uses Web Locks when available to serialize refresh checks across tabs. See [RFC 9700 section 4.14](https://datatracker.ietf.org/doc/html/rfc9700#section-4.14) for the rotation pattern.

## Password recovery and local mail

A single reset hash and expiry live on each user document. Issuing a new link supersedes the previous one. One MongoDB write verifies expiry, consumes the hash, changes the password and increments the account version. Concurrent submissions can succeed only once. Older sessions stop working even if subsequent cleanup is delayed.

Local development uses a file in the ignored `.local` folder as a one-message inbox. This avoids an email provider and exposes the latest link to anyone with local file access. The adapter only runs on a loopback origin outside production. Production reset delivery is unavailable until a mail adapter is configured.

## MongoDB at development time

`npm run db` starts a standalone MongoDB Community process with a persistent local data directory. Integration tests use the same binary in an isolated temporary database. This avoids Docker and hosted credentials, at the cost of a large first download. These tests do not cover replica-set failover.

## Website identity and quotas

A saved URL belongs to one account. The URL parser normalizes the hostname, default port and fragment. Paths and query strings remain significant. Redirects are checked before saving the submitted address so a temporary redirect cannot silently change what the owner chose to monitor. Redirect aliases can therefore occupy separate slots.

Each create takes the next numbered slot for its owner. A short MongoDB lease serializes website writes and subscription changes per account. A conflicting write returns a retryable error. Two unique indexes prevent duplicate slots and duplicate URLs for one owner. Paused sites count toward the limit for new entries. Editing replaces a URL in place. Deletion is outside this build, so slot numbers remain contiguous.

Edits and toggles compare the submitted version with the stored version and increment it atomically. A stale tab gets a conflict and reloads the latest settings. Each query includes the authenticated owner. URL changes and resumes repeat live verification. A failed check leaves the saved row unchanged. Initial due time is persisted for the future worker. Edits and toggles preserve it.

The browser flow was checked with the public homepages of Apple and Microsoft using a temporary MongoDB database. Automated tests use an isolated HTTP transport for repeatability. Full multi-page audits are pending.

## Subscription reconciliation

The Gateway interface supports Razorpay Test Mode and a local simulator. The simulator has its own collection, so local success and failure actions exercise the same reconciliation and downgrade logic. It has no recurring payment network. This keeps local review possible without merchant credentials.

The API creates a subscription from the selected server-side plan and stores its ID against the owner. A pending checkout can be resumed. Other checkouts are blocked until cancellation or expiry. A successful [Checkout signature check](https://razorpay.com/docs/payments/subscriptions/integration-guide/) triggers a fresh provider lookup. Only a paid, active subscription grants access. A failed first attempt stays Free. Pending, halted, paused or ended subscriptions use Free limits immediately. This conservative rule may pause sites during a transient renewal failure.

The webhook handler checks the raw body before parsing, then upserts the event ID. Completed events are acknowledged without replay. Processing includes a fresh provider read under the account lease, so a late event cannot use an obsolete payload to restore access. Only the current subscription ID can update its owner. A failed delivery stays retryable until processing completes. There is no cross-system transaction. If a provider accepts a create and the local process exits before recording its ID, the unauthorised checkout can expire at the provider. A refresh or a redelivered event can repair partial site updates.

On a Business-to-Free downgrade with 40 active sites, the earliest active slot remains daily and 39 are paused. All stored URLs are retained. Manual pauses survive the change. Faster schedules are clamped to the new minimum. Upgrading does not automatically restart a site or restore its frequency. Tests cover concurrent checkout, signed and tampered callbacks, retries, conflicting events and the 40-site case.

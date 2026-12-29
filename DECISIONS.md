# Design decisions

## One repository, separate runtimes

The React client, Express API and worker share a small TypeScript package. A single lockfile keeps setup short. The trade-off is that all checks run together for now. The browser imports plan rules only. Mongoose belongs in the server-side database package.

## React and Vite

The plan finder is an interactive form. Its input changes frequently, and the browser can compute the recommendation from the API catalogue without sending a request on every edit. Public marketing pages could benefit from server rendering later. Vite proxies local API requests so the client uses relative URLs.

## Rules and scheduling

A plan's minimum interval is the shortest allowed gap between audits. A Business customer may still choose a daily schedule. A null site limit represents unlimited sites in JSON. A recommendation does not grant access to a plan. Future account operations must use the server's verified subscription.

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

Each create takes the next numbered slot for its owner. A unique compound index on owner and slot arbitrates concurrent creates. A losing request recomputes the available slot and repeats the plan check. A second unique index prevents duplicate URLs for one owner. Free and Pro count paused sites toward their limits. Editing replaces a URL in place. Deletion is outside this build, so slot numbers remain contiguous.

Edits and toggles compare the submitted version with the stored version and increment it atomically. A stale tab gets a conflict and reloads the latest settings. Each query includes the authenticated owner. URL changes and resumes repeat live verification. A failed check leaves the saved row unchanged. Initial due time is persisted for the future worker. Edits and toggles preserve it.

The browser flow was checked with the public homepages of Apple and Microsoft using a temporary MongoDB database. Automated tests use an isolated HTTP transport for repeatability. Full multi-page audits and payment-driven plan downgrades remain pending.

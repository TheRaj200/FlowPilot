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

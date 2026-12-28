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

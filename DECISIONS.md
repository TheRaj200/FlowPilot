# Design decisions

## One repository, separate runtimes

The React client, Express API and worker share a small TypeScript package. A single lockfile keeps setup short. The trade-off is that all checks run together for now. The browser imports plan rules and schemas for API data. Mongoose belongs in the server-side database package.

## React and Vite

The plan finder is an interactive form. Its input changes frequently, and the browser can compute the recommendation from the API catalogue without sending a request on every edit. Public marketing pages could benefit from server rendering later. Vite proxies local API requests so the client uses relative URLs.

## Rules and scheduling

A plan's minimum interval is the shortest allowed gap between audits. A Business customer may still choose a daily schedule. A null site limit represents unlimited sites in JSON. The API uses the stored plan for website operations. Plan finder recommendations have no effect on access.

The first audit is due on creation. Before making a request the worker reserves a full interval from the attempt's actual start. A Business site delayed from 10:00 to 10:34 can run once at 10:34 and next at 10:49. This coalesces missed slots after downtime and preserves the minimum gap. A late start can shift future runs. An interval change or plan downgrade recalculates the next due time from the last start. A retry belongs to its existing run and moves the next scheduled start forward.

## Runtime

Node.js 24 runs the server's erasable TypeScript directly. CI separately runs the type checker because executing a TypeScript file does not type-check it. An older Node runtime would require an additional compilation or loader step.

## Account sessions

Each successful sign-in creates one MongoDB session with an absolute seven-day expiry. The API signs short access JWTs and separate refresh JWTs with different audiences. An access token expires after ten minutes. A session lookup and account version check on each authenticated request allow immediate logout, account disable and password reset. This costs two indexed reads per request.

The API rotates both cookies on refresh using a conditional update against the current refresh token hash. Replaying a spent, validly signed refresh token removes that session and leaves other sign-ins intact. A lost response can require signing in again. The web client uses Web Locks when available to serialize refresh checks across tabs. See [RFC 9700 section 4.14](https://datatracker.ietf.org/doc/html/rfc9700#section-4.14) for the rotation pattern.

## Password recovery, email delivery and OAuth

A single reset hash and expiry live on each user document. Issuing a new link supersedes the previous one. One MongoDB write verifies expiry, consumes the hash, changes the password and increments the account version. Concurrent submissions can succeed only once. Older sessions stop working even if subsequent cleanup is delayed.

When Brevo credentials are configured, reset links and purchase receipts send via Brevo (SMTP over TLS on port 465 or REST API). In loopback local development without Brevo credentials, reset links fall back to `.local` as a one-message inbox.

Optional Google and GitHub sign-in uses Passport.js with a stateless HMAC-signed `fp_oauth_state` cookie (`10`-minute expiry, `HttpOnly`, `SameSite=Lax`) instead of server-side session memory so auth works across serverless invocations. On first OAuth link over a previously unlinked password account, the unverified `passwordHash` is cleared and `authVersion` is bumped to prevent pre-hijacking.

## Hosting, bundling and caching

Frontend assets (`apps/web/dist`) and the Express API (`api/index.ts`) deploy together on Vercel using `vercel.json`. Because Node 24 cannot execute `.ts` workspace files inside `/var/task/node_modules`, `apps/api/build.ts` bundles the API and `@flowpilot/*` workspace packages into `api/_app.mjs` with Rolldown while keeping external npm dependencies resolved normally. Public catalogue and admin overview snapshots use short `10`-second TTL in-memory caches with in-flight promise coalescing (bypassed in tests and invalidated on admin edits). The background worker (`apps/worker`) runs as a separate persistent process connected to the same MongoDB database.

## MongoDB at development time

`npm run db` starts a standalone MongoDB Community process with a persistent local data directory. Integration tests use the same binary in an isolated temporary database. This avoids Docker and hosted credentials, at the cost of a large first download. These tests do not cover replica-set failover.

## Website identity and quotas

A saved URL belongs to one account. The URL parser normalizes the hostname, default port and fragment. Paths and query strings remain significant. Redirects are checked before saving the submitted address so a temporary redirect cannot silently change what the owner chose to monitor. Redirect aliases can therefore occupy separate slots.

Each create takes the next numbered slot for its owner. A short MongoDB lease serializes website writes and subscription changes per account. A conflicting write returns a retryable error. Two unique indexes prevent duplicate slots and duplicate URLs for one owner. Paused sites count toward the limit for new entries. Editing replaces a URL in place, and deleting a site removes the site along with its audit runs and frees its slot. Website and admin user lists support server-side pagination and debounced search.

Edits and toggles compare the submitted version with the stored version and increment it atomically. A stale tab gets a conflict and reloads the latest settings. Each query includes the authenticated owner. URL changes and resumes repeat live verification. A failed check leaves the saved row unchanged. Replacing a URL or toggling a pause preserves the next due time. A retry for an earlier address cannot silently switch to the replacement site.

## Background audits and run history

Keeping the queue in MongoDB avoids a separate broker for this deployment. The API saves a site and then upserts its first job. If a process stops between those writes, the scheduler finds the due site. A unique compound key covers the website and scheduled UTC instant. A partial unique index allows only one queued or running job per website, including jobs waiting to retry.

Two polling loops share the worker process. Every five seconds the scheduler looks for up to 100 eligible, unpaused sites without active runs. It checks the current owner plan and excludes disabled accounts. The consumer polls every two seconds when idle and looks for another job immediately after finishing. It checks plan priority at dispatch so a queued plan change takes effect. Business runs come first, then the oldest scheduled time within each class. Running work is never preempted. Strict priority can delay standard jobs under sustained Business traffic.

A worker atomically claims one queued run or a running entry whose three-minute lease expired. It checks the owner, pause state and current plan before starting. A replacement worker receives a new token on the same record. The final update must match that token, so even a very late result cannot replace the new worker's report. A crash may repeat HTTP reads. The unique key and guarded write keep a single final result for each slot.

Temporary network errors, timeouts, a temporarily unreachable robots policy and HTTP 408, 429, 500, 502, 503 or 504 on the homepage can trigger two retries. The worker stores the reason and retry time in MongoDB and releases the lease. Delays are 30 seconds and 120 seconds. A longer valid Retry-After can extend the wait up to ten minutes. Beyond that budget the run fails and the regular schedule applies. A denial such as robots.txt disallow or HTTP 403 ends the run immediately. A single failed internal link remains part of the report.

The worker validates the report before storing the JSON with the run. A failed homepage leaves a reason and no score. Individual link errors remain visible in a partial report. The history API checks both site and owner, returns ten summaries at a time, and loads details for the selected run. A cursor allows older records to load even when a new result arrives.

## Scheduler verification

On 29 December 2026 I ran the standalone worker against a temporary MongoDB database with one Business website, `https://www.apple.com/`. There was no browser, API request or manual trigger. The first request timed out. The worker kept the run ID and retried after a 30-second delay. The table shows UTC times, with one row per saved report.

| Run ID | Due | Successful attempt started | Finished | Attempts | HTML pages | Score |
| --- | --- | --- | --- | ---: | ---: | ---: |
| `6b33a85c5def659a12c275c4` | 12:32:26.818 | 12:33:15.889 | 12:33:45.533 | 2 | 5 | 83 |
| `6b33ac145def659a12c275c5` | 12:48:15.900 | 12:48:22.440 | 12:49:09.173 | 1 | 3 | 83 |

The successful starts were 906.551 seconds apart. The database contained exactly two completed runs. The samples covered different numbers of pages, so an identical score does not imply identical coverage. The local test started before the queue query optimization below. Automated tests cover the optimized query, including Business precedence across a batch of 102 sites. A hosted interval check is still pending.

In a separate offline recovery test I stopped a child worker after it reserved run `6b33a8d6a944e147d8209906` at 12:34:33.312 UTC. Its replacement waited until the three-minute lease expired, reclaimed the same ID at 12:37:33.314 and finished at 12:37:33.409. The test used fixture HTML and real MongoDB timing. It recorded one final report across both attempts. The temporary databases were removed after verification.

## Scheduling at 10,000 users

Assume one hourly site per user, evenly spread. That gives 10,000 / 3,600 ≈ 2.78 runs per second. Six HTML pages per run means up to 16.7 page downloads per second, plus robots, sitemaps, redirects and retries.

On a local Windows run of `node scripts/measure-queue.ts`, 10,000 synthetic schedules produced 14 jobs for the first five seconds. Enqueue took 54 ms and claiming one job took 11 ms. Simulating an hour of downtime took 431 ms to enqueue the next 100 jobs. An earlier query took 4,403 ms for that batch. Sorting before checking active runs lets the lookup stop once the batch is full. These are single local samples of database work. The benchmark makes no HTTP requests.

The first constraint under that steady load is crawl concurrency. The two live samples below took roughly four and nine seconds each. At those durations, 2.78 runs per second would occupy roughly 11 to 27 simultaneous crawl slots before allowing for slower sites or retries. Each current worker runs one crawl at a time. I would first measure queue age and crawl duration, then add bounded consumers, per-host throttling and reserved standard capacity. At larger backlogs, index materialized priority and reconcile it on plan changes to avoid joining every ready job to the owner collection. At 240,000 hourly-plan reports per day, define a retention window and archival policy before scaling storage.

## Scoring version 2

Start with the homepage and try up to five additional paths. Prefer a submitted path, then eligible homepage links, then same-origin locations from a sitemap URL set. Path comparison ignores a trailing slash. A blocked request, redirect to a previously checked URL or a non-HTML result can reduce coverage. We discover up to 5,000 sitemap URLs, skip query strings and do not recursively traverse sitemap indexes.

The worker decodes the original HTML with encoding-sniffer and walks the parse5 tree with an explicit stack. For a likely JavaScript shell with no eligible links, it can also inspect a sandboxed, offline Chromium DOM. Use that DOM if it adds internal paths, headings, images or controls. Keep original HTML transfer time and size. Mark an unresolved shell as limited and record the source per page. Rendering adds CPU and latency to the earlier capacity estimates. Sites that depend on remote APIs or third-party scripts may remain incomplete even after rendering.

| Category | Weight | Checks |
| --- | ---: | --- |
| SEO | 30 | Non-empty document title, meta description and exactly one H1 per page. Check for Schema.org markup across the sample. Flag noindex for review and flag each repeated non-empty title or description after the first, excluding unresolved shells from duplicate checks. |
| Performance | 25 | Each page earns one pass for an HTML response within 1,500 ms and one for a decoded document no larger than 512 KiB. |
| Accessibility | 20 | A page with images passes if every image has an alt attribute. A page with headings passes if its outline starts at H1 and moves down at most one level at a time. For pages with buttons or form fields, check each group for detectable labels. These heuristics require manual confirmation. |
| Crawlability | 25 | HTTPS and a 2xx response per sampled HTML page. Check robots.txt and sitemap XML when available. Count confirmed internal link HTTP errors as failures. |

Version 1 reports retain their original scores. They used static HTML with no sitemap discovery, duplicate metadata review, indexing or control label checks. The weights are unchanged.

Each category is the rounded percentage of passed checks. The final score is the rounded weighted mean of measured categories. For example, 100, 67, 100 and 100 yield 92. When no accessibility checks apply, the category is omitted and the other weights sum to 80. Severity orders findings without multiplying their impact. Blocked links, connection failures and HTTP 401, 403 or 429 are recorded separately from confirmed broken links.

The performance budgets are product choices. Timing includes DNS, redirects and HTML transfer, excluding deliberate waits and robots checks. Empty alt text can be appropriate for [decorative images](https://www.w3.org/WAI/tutorials/images/decorative/). These checks cannot determine whether the alternative is useful or a site meets an accessibility standard. The optional PageSpeed panel uses a fixed, labelled UI sample because this build has no PageSpeed key. The sample stays out of the JSON report and score.

## Live audit checks

A separate version 2 run on a public JavaScript site found 53 sitemap URLs and rendered six pages. Sixty of 66 checks passed. Two form label findings and four heading findings produced scores of 100, 100, 71 and 100 in table order, for 94 overall. Gemini returned two grouped recommendations. A version 2 run on www.apple.com used six initial HTML documents and scored 90. Results depend on site content and response times.

### Earlier HTML measurements

On 29 December 2026, two separate local test accounts added real websites through the compiled React app. A worker invocation processed each queued entry against the live site. The browser displayed both saved results after reload. The temporary database was discarded after the check. These historical IDs document the test and cannot be opened in a new install.

| Site | Run ID | Start to finish in UTC | HTML pages | Scores in table order | Overall | Findings |
| --- | --- | --- | ---: | --- | ---: | ---: |
| www.apple.com | `6b335486b84793e87853ee35` | 06:34:47.372 to 06:34:51.263 | 6 | 100 / 67 / 100 / 100 | 92 | 4 |
| www.microsoft.com | `6b33548fb84793e87853ee36` | 06:34:56.595 to 06:35:06.008 | 5 | 94 / 70 / 70 / 100 | 85 | 7 |

Four Apple documents exceeded 512 KiB, including 885,534 bytes at `/store`. Microsoft's `/en-in/surface` response took 2,692 ms, contained 637,306 bytes and had no H1. A redirect to an already visited page reduced the Microsoft sample. Site content, regional redirects and network timings vary. Automated tests use fixtures so the build does not depend on these sites.

## AI suggestions from stored reports

The worker uses [Gemini 3.5 Flash-Lite](https://ai.google.dev/gemini-api/docs/pricing#gemini-3.5-flash-lite) through its REST API. A free-tier project can run this flow without a paid model subscription. The trade-off is provider availability, quota and the need for a worker credential. Local payment simulation still calls the real model when configured. Automated tests inject a provider and use no external model calls.

The same guarded MongoDB write saves the report and marks the AI stage queued for eligible accounts. A separate loop claims this stage with a 90-second lease and reads the validated report from the database. A slow model cannot block the crawler. It checks the account before sending and again before saving. A downgrade cancels outstanding AI work. Report reads also check the current plan, so the owner retains the underlying measurements after returning to Free.

Repeated findings with the same rule are grouped. The model receives the first issue ID per rule, severity, count and up to three distinct evidence examples, plus scores and page count. [Structured output](https://ai.google.dev/gemini-api/docs/structured-output) restricts the model to a list of up to four recommendations in priority order. Local validation rejects unknown or repeated IDs, malformed fields and embedded links or tags. The UI joins each recommendation to matching pages using the saved report. The model cannot supply destination URLs or change scores.

Requests time out after 30 seconds. Transport failures, HTTP 408, 429, 5xx and unusable answers can retry after 30 seconds and then 120 seconds. A longer Retry-After is respected within the ten-minute retry budget. Once retries are exhausted, the user can request a fresh analysis of the same saved report. A crash after the provider responds can consume another request on recovery. The lease token keeps a stale response from replacing the accepted result.

### Verification on 29 December 2026

A temporary Pro account using simulated checkout audited five pages on www.microsoft.com in run `6b33cfa2f1079e9e9daa5d08`. At 15:20:14.867 UTC the worker saved a score of 82 and eight findings. At 15:20:51.336 UTC Gemini completed its second attempt. Four recommendations referenced measured HTML size, HTML response time, skipped heading levels and a missing main heading. Reload preserved the result. After cancellation the report remained accessible and the AI tab was hidden.

One suggestion assumed the solution was a hosting upgrade. I revised the prompt to ask for repeated measurements before recommending a change. A second Business test used fixture HTML and a real Gemini response. It exercised a missing-key failure, manual retry and a temporary provider error. The retry produced two fixes without another crawl. The slow-response fix asked the reader to isolate the slowest network phase. Browser checks covered 11 widths from 320 to 1920 pixels. The temporary test databases were removed.

## One-month plans and payment reconciliation

The product uses prepaid monthly access and manual renewal. This matches the requested pricing workflow and avoids storing a mandate. Razorpay Orders accepted the test credentials while the recurring Subscriptions endpoints returned 401. The merchant can change pricing in FlowPilot without creating provider plans. Customers must actively renew. An uninterrupted month starts on the payment confirmation date in UTC and ends on the same day next month, clamped to the last day for shorter months.

The three baseline plans come from shared defaults. MongoDB stores administrator overrides and custom plans. Prices use integer paise. Catalogue writes require the current version and admin role. The browser submits a plan ID and version. A stale page gets a conflict before a new order is placed. The API snapshots the amount and benefits on the order. An open checkout can be resumed at the quoted terms. Changing or hiding the catalogue entry leaves paid terms intact. The API and billing page allow manual renewal in the last seven days. Renewal extends the end date and activates the selected terms immediately. The customer can schedule a return to Free and undo that choice before expiry. This suppresses renewal while keeping paid benefits. No recurring charge is created. A paid upgrade must preserve all current benefits and improve at least one. An upgrade replaces remaining time after explicit confirmation. Billing lists the latest 25 paid or refunded orders for this owner. Downloadable test receipts use the order snapshot.

Only one open order can exist per account. Provider calls use an account write lease. The API verifies the [checkout signature](https://razorpay.com/docs/payments/payment-gateway/web-integration/standard/integration-steps/) against the order ID stored for that owner. Webhooks use the raw body and a separate key. Both paths check the provider's payment list for the order, currency, amount and captured status. Processed event IDs are deduplicated. A second event or callback cannot add another month to a settled order. The membership stores the source order ID to recover a crash between granting access and closing the order. An abandoned remote order created before a local save failure has no right to activate an account. A late payment on an explicitly discarded order is marked for review.

A worker sweep and authenticated account reads handle expiry. A repair marker allows a partial quota update to finish after a crash. Expiry or a full refund of the current purchase returns the account to Free. On a Business-to-Free downgrade with 40 active sites the earliest active slot stays daily and 39 are paused. All history is retained. Upgrading leaves paused sites paused.

The local simulator uses the same stored orders and entitlement logic. It is available only on a loopback origin in development when all Razorpay settings are empty. The automated suite uses signed payment fixtures.

## Dashboard and checkout flow

The dashboard joins the two newest runs per website using the owner, website, creation time and scheduled slot index. History uses the same order. An owner-scoped run ID resolves to the cursor pair. The scheduled slot breaks ties in creation time, including records inserted by different processes. One pending run can coexist with the last finished result. The projection excludes full reports and AI content. A failed audit has a time and no score. Replacing a website hides results from its previous public address while preserving report history.

Checkout completion is detected by a change in the verified membership order ID. This handles renewals where the plan name stays the same. The client updates the active account's plan, expiry and limits, clears stale audit access and refreshes the session. Ordinary upgrades return to the dashboard. An upgrade from AI fixes reopens that exact report when the new plan includes AI. Opening Billing with an existing purchase never counts as a fresh payment.

## Local browser checks

On 29 December 2026 a temporary admin created Studio at ₹369.50. Razorpay Test Mode displayed the matching amount for the 36,950-paise order. Selecting success at the mock bank returned a verified checkout to FlowPilot. The API read the captured payment, switched the test account from Free to Studio and set the expiry to 29 January 2027. The account and plan lived in a temporary test database. Public webhook delivery remains a separate hosted check.

The compiled React application ran against Express and a temporary MongoDB database in Chrome. A test admin changed Pro pricing, created a custom Studio plan, and hid it after a purchase. The review included checkout failure, retry, manual renewal, plan switch, scheduling a return to Free, undo and receipt download. The viewport checks covered 11 widths from 320 to 1920 pixels. Account creation, password reset, site editing, pause rollback, audit results, AI fixes and member disablement were also exercised.

Additional Chrome checks used temporary accounts and the local billing simulator. A delayed confirmation updated the dashboard without a reload. The report chooser loaded an older page by keyboard and pointer, and an upgrade from a historical report returned to the same run. Tests also covered the website draft after an upgrade, plan labels after reload, long custom plan names and the mobile account menu.

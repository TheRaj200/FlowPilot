# Design decisions

## One repository, separate runtimes

The React client, Express API and worker share a small TypeScript package. A single lockfile keeps setup short. The trade-off is that all checks run together for now. The browser imports plan rules and schemas for API data. Mongoose belongs in the server-side database package.

## React and Vite

The plan finder is an interactive form. Its input changes frequently, and the browser can compute the recommendation from the API catalogue without sending a request on every edit. Public marketing pages could benefit from server rendering later. Vite proxies local API requests so the client uses relative URLs.

## Rules and scheduling

A plan's minimum interval is the shortest allowed gap between audits. A Business customer may still choose a daily schedule. A null site limit represents unlimited sites in JSON. The API uses the stored plan for website operations. Plan finder recommendations have no effect on access.

The first audit is due on creation. An owner may request a subsequent run once the site is due. The worker reserves a full interval from its start time before contacting the site. A failed network attempt also consumes that interval. This limits repeat traffic but a slow start can shift future runs. Automatic selection of due sites, Business priority and backoff for transient failures are pending.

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

Edits and toggles compare the submitted version with the stored version and increment it atomically. A stale tab gets a conflict and reloads the latest settings. Each query includes the authenticated owner. URL changes and resumes repeat live verification. A failed check leaves the saved row unchanged. Edits and toggles preserve the next due time.

## Background audits and run history

Keeping the queue in MongoDB avoids a second service for a small deployment. Each site and scheduled UTC instant has a unique compound key. The API upserts the first job after saving the site. These are separate writes on standalone MongoDB. If the process stops between them, the site stays due and **Run audit** can enqueue it.

A worker atomically claims one queued run or a running entry whose three-minute lease expired. It checks the owner, pause state and current plan before starting. A replacement worker receives a new token on the same record. The final update must match that token, so even a very late result cannot replace the new worker's report. A crash may repeat HTTP reads. The unique key and guarded write keep a single final result for each slot.

The worker validates the report before storing the JSON with the run. A failed homepage leaves a reason and no score. Individual link errors remain visible in a partial report. The history API checks both site and owner, returns ten summaries at a time, and loads details for the selected run. A cursor allows older records to load even when a new result arrives.

## Scoring version 1

The sample starts at the origin's homepage. It includes up to five distinct internal link attempts, preferring a submitted path and then eligible homepage links in document order. A denied link, duplicate redirect or non-HTML result can reduce coverage. We parse the returned HTML with Cheerio. JavaScript-rendered content and external assets are outside this sample.

| Category | Weight | Checks |
| --- | ---: | --- |
| SEO | 30 | Non-empty document title, meta description and exactly one H1 per page. One additional check looks for Schema.org markup anywhere in the sample. |
| Performance | 25 | Each page earns one pass for an HTML response within 1,500 ms and one for a decoded document no larger than 512 KiB. |
| Accessibility | 20 | A page with images passes if every image has an alt attribute. A page with headings passes if its outline starts at H1 and moves down at most one level at a time. |
| Crawlability | 25 | HTTPS and a 2xx response per sampled HTML page. Check robots.txt and sitemap XML when available. Count confirmed internal link HTTP errors as failures. |

Each category is the rounded percentage of passed checks. The final score is the rounded weighted mean of measured categories. For example, 100, 67, 100 and 100 yield 92. When no accessibility checks apply, the category is omitted and the other weights sum to 80. Severity orders findings without multiplying their impact. Blocked links, connection failures and HTTP 401, 403 or 429 are recorded separately from confirmed broken links.

The performance budgets are product choices. Timing includes DNS, redirects and HTML transfer, excluding deliberate waits and robots checks. Empty alt text can be appropriate for [decorative images](https://www.w3.org/WAI/tutorials/images/decorative/). These checks cannot determine whether the alternative is useful or a site meets an accessibility standard. The optional PageSpeed panel uses a fixed, labelled UI sample because this build has no PageSpeed key. The sample stays out of the JSON report and score.

## Live audit checks

On 29 December 2026, two separate local test accounts added real websites through the compiled React app. A worker invocation processed each queued entry against the live site. The browser displayed both saved results after reload. The temporary database was discarded after the check. These historical IDs document the test and cannot be opened in a new install.

| Site | Run ID | Start to finish in UTC | HTML pages | Scores in table order | Overall | Findings |
| --- | --- | --- | ---: | --- | ---: | ---: |
| www.apple.com | `6b335486b84793e87853ee35` | 06:34:47.372 to 06:34:51.263 | 6 | 100 / 67 / 100 / 100 | 92 | 4 |
| www.microsoft.com | `6b33548fb84793e87853ee36` | 06:34:56.595 to 06:35:06.008 | 5 | 94 / 70 / 70 / 100 | 85 | 7 |

Four Apple documents exceeded 512 KiB, including 885,534 bytes at `/store`. Microsoft's `/en-in/surface` response took 2,692 ms, contained 637,306 bytes and had no H1. A redirect to an already visited page reduced the Microsoft sample. Site content, regional redirects and network timings vary. Automated tests use fixtures so the build does not depend on these sites.

## Subscription reconciliation

The Gateway interface supports Razorpay Test Mode and a local simulator. The simulator has its own collection, so local success and failure actions exercise the same reconciliation and downgrade logic. It has no recurring payment network. This keeps local review possible without merchant credentials.

The API creates a subscription from the selected server-side plan and stores its ID against the owner. A pending checkout can be resumed. Other checkouts are blocked until cancellation or expiry. A successful [Checkout signature check](https://razorpay.com/docs/payments/subscriptions/integration-guide/) triggers a fresh provider lookup. Only a paid, active subscription grants access. A failed first attempt stays Free. Pending, halted, paused or ended subscriptions use Free limits immediately. This conservative rule may pause sites during a transient renewal failure.

The webhook handler checks the raw body before parsing, then upserts the event ID. Completed events are acknowledged without replay. Processing includes a fresh provider read under the account lease, so a late event cannot use an obsolete payload to restore access. Only the current subscription ID can update its owner. A failed delivery stays retryable until processing completes. There is no cross-system transaction. If a provider accepts a create and the local process exits before recording its ID, the unauthorised checkout can expire at the provider. A refresh or a redelivered event can repair partial site updates.

On a Business-to-Free downgrade with 40 active sites, the earliest active slot remains daily and 39 are paused. All stored URLs are retained. Manual pauses survive the change. Faster schedules are clamped to the new minimum. Upgrading does not automatically restart a site or restore its frequency. Tests cover concurrent checkout, signed and tampered callbacks, retries, conflicting events and the 40-site case.

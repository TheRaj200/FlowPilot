# Security notes

## Current scope

The public plan finder has no sign-in, payment submission, crawling or account data. Choosing a plan changes a local recommendation only.

- The development servers bind to loopback. Express uses Helmet and disables the framework identification header.
- Environment validation reports invalid field names without printing the database URI. Database errors return a generic status.
- The repository ignores local environment files, private key files and logs. The example uses a local MongoDB URI.
- The client validates the plan catalogue before rendering. The workflow uses read-only repository access and requires no service credentials.

## Before hosting customer data

Add session rotation and revocation, owner and role checks, abuse limits and server-side quota enforcement. Verify payment events before updating subscriptions. Restrict crawler requests to validated public destinations, including redirects. Keep records of implemented protections and remaining risks as each feature ships.

The local readiness endpoint reports Mongoose connection state. It does not verify collection permissions or replica health.

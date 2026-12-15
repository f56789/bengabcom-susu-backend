# BENGABCOM SUSU AUDIT API (prototype)

Node.js 20 + Fastify + PostgreSQL. Intended for Render Web Service + the existing Render PostgreSQL prototype.

## Included
- PostgreSQL schema/migration for branches, users, customers, deposits, withdrawals, loans, audit_events and approval_requests.
- Integer pesewas storage (no floating point money fields).
- JWT login, bcrypt password hashing, role/branch checks on API routes.
- Append-only audit_events trigger; no destructive transaction endpoints.
- Health endpoint and branch/customer/deposit/withdrawal/loan/audit read APIs.
- Deposit and withdrawal create endpoints default to pending (approval workflow is not yet fully implemented).

## Deploy to Render
1. Push this folder to a private GitHub repository.
2. Create a Render Web Service from that repo, Node runtime, build command npm install, start command npm start, health path /healthz.
3. Set DATABASE_URL to the internal connection string from Render Postgres Connect page, JWT_SECRET to a strong random secret, and CORS_ORIGINS to the exact Lovable app URL.
4. Deploy. The server applies migrations/001_initial.sql on startup. Do not run this against a database containing unrelated data.
5. Create the initial Super Admin using a secure bootstrap procedure before opening user registration. This starter intentionally does not expose public signup.

## Important prototype limits
- The free Render database expires 2027-01-14. It is for testing only; export and migrate before expiry.
- Do not load real customer or bank records until authentication, independent checker approvals, backups, monitoring, and security review are completed.
- Before production: implement loan create/repayment endpoints, approval execution, email verification/password reset, rate limiting, stricter CORS, branch-level database row security, immutable export logs, and automated tests.

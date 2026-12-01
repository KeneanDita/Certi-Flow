# Research and Decisions

Each entry gives the decision, rationale, and alternative considered. The system specification wins over earlier spec defaults.

| ID | Decision | Rationale | Alternative considered |
|----|----------|-----------|------------------------|
| R1 | NestJS REST and Playwright | One language across API, BullMQ, and web | FastAPI/Celery; React-PDF |
| R2 | Embeddings use a separate adapter (Voyage AI default) | [Anthropic has no embedding model](https://platform.claude.com/docs/en/build-with-claude/embeddings) | Claude for both |
| R3 | Claude [structured outputs](https://platform.claude.com/docs/en/build-with-claude/structured-outputs) plus local Zod validation | Schema shape alone does not prove references are valid | Free-form JSON |
| R4 | Separate database roles: `app_user` (RLS), `platform_user` (platform tables only), `verifier_user` (one `SECURITY DEFINER` lookup) | Super-admin and public access need no RLS bypass | Shared bypass role |
| R5 | One account belongs to one tenant; unique `(tenant_id, email)`, with a partial unique index on email where tenant is null | Matches the supplied data model | Memberships table |
| R6 | Full holder name by default; tenant may choose masked | A name exposes a QR copied to another person's certificate | Masked default |
| R7 | Key version comes from the credential row. Rotated keys stay verify-only; retire only on compromise and reissue affected credentials | Retiring a key breaks downloaded PDFs | Retire on schedule |
| R8 | Public IDs have 80 random bits, `CF-YYYY-XXXX-XXXX-XXXX-XXXX` | The 8-character example has only 40 bits | Shorter ID |
| R9 | Verification status is never cached and uses `Cache-Control: no-store` | Indexed lookup meets the target; browser caches cannot be invalidated on revoke | 30-second cache |
| R10 | Expiry is calculated at verification time; the daily job updates stored status and sends reminders | No window of stale "Valid" | Trust stored status |
| R11 | CSV issuance requires a passing result in the same tenant and program; completion date must match it | Otherwise CSV can bypass "earned" | Accept external completions |
| R12 | Short-answer confidence below 0.80, or AI failure, sets the attempt to `pending_review` | No result or credential depends on uncertain grading | Fail immediately |
| R13 | Super-admin may revoke in an emergency, but not issue | Issuance needs an earned result | Emergency issue |
| R14 | URL sources: HTTPS only, public addresses only, checked after DNS resolution and every redirect, pinned for connection | Prevents server-side request forgery | Fetch any URL |
| R15 | Tables missing from the supplied model are added (see data-model.md); `verification_logs` gains nullable `tenant_id` | Required by specified workflows | JSON blobs |
| R16 | Impersonation sessions are read-only in middleware and in the database transaction, limited to 15 minutes, and audited | Two independent controls | UI restriction |
| R17 | SSO and instructor UI are deferred; payment is simulated | Listed as future, v1.1, and non-goal | Build in v1 |
| R18 | `programs.issuance_mode` is `auto` (default) or `manual`; `attempts.issuance_state` tracks awaiting and quota-held issuance | Gives bulk issuance a defined purpose | Always automatic |
| R19 | `/v/{id}` requires a valid signature; `/verify` is a separate, labeled, stricter-rate-limited lookup | Removing `sig` must not bypass the check | Optional signature |
| R20 | `platform_user` has RLS access only to null-tenant `users`, `sessions`, and `audit_logs` (insert only), plus named `SECURITY DEFINER` functions for statistics, audit search, and emergency revoke. Workers list tenant IDs through one function, then use `withTenant()`. Each migration grants its own objects. | Cross-tenant operations without an RLS bypass | Bypass role |
| R21 | Reissue revokes and replaces in one transaction. Uniqueness is on `(tenant_id, attempt_id)` where status is not `revoked`. | Permits corrections but prevents duplicates | Unique attempt |
| R22 | One assessment per program in v1 | Matches the supplied data model | Assessments table |
| R23 | Issuance, finalization, quota, audit, and erasure live in `packages/domain`, used by API and workers | One path from finalized result to credential | Duplicate logic |
| R24 | Quota is reserved atomically in `usage_counters` from Foundational onward | Issuance, invitations, uploads, and AI all depend on it | Add in US9 |
| R26 | All jobs use a transactional outbox: the `jobs` row commits with the work and a dispatcher sends it to BullMQ | A crash after commit cannot lose work | Enqueue after commit |
| R27 | A batch reserves quota once and passes that reservation to issuance | Prevents double counting | Reserve per item |
| R25 | Erasure clears name and contact data, deletes stored certificates, transcripts, exports, bundles, and reports containing the person, and redacts attempt text and log metadata | Database-only erasure leaves names in files | Clear `holder_name` only |
| R28 | Local MinIO uses Chainguard's image, pinned by digest | MinIO's own Docker Hub and Quay images are no longer anonymously pullable | Another S3 server |
| R29 | Cross-tenant `SECURITY DEFINER` functions are owned by `certiflow_definer`, a no-login role with its own narrow policies | Forced RLS applies to owners too, and a `BYPASSRLS` owner would break R4 | Superuser-owned functions |
| R30 | Credentials and AI tokens are counted per UTC calendar month; learners and storage are running totals | The spec sets quotas but no period | Lifetime totals |
| R31 | Rate limits per minute and lockout (5 failures, 15 minutes) are environment settings with defaults in `.env.example` | FR-034 gives no numbers | Fixed limits |
| R32 | TypeScript 6.0 | typescript-eslint does not support 7 | Drop type-aware linting |
| R33 | `verify_credential()` receives the key versions for which the caller's signature matches, and returns nothing unless they include the record's own. A version whose secret is not loaded is an error, not an answer | The API never holds a record it must not show, and misconfiguration cannot look like forgery | Check after reading |
| R34 | Keyed jobs take a UUID derived from tenant, type, and purpose, so the primary key makes them once-only. Reminders are keyed by attempt, which a reissue keeps | No extra columns, and no duplicates under concurrency | `reminders_sent` column |
| R35 | A certificate's storage key is recorded on its job before upload | A crash cannot leave an untracked file containing a name (R25) | Record after upload |
| R36 | `enrollments.progress_json` is `{completedModuleIds: []}` | Issuance needs a defined shape before US3 | Table of completions |
| R37 | Reissue accepts an optional corrected `holderName`. `GET /attempts` lists results awaiting issuance | US1 scenario 7 and the admin issue page need them | Wait for US2 and US3 |

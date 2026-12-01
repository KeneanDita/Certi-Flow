---
description: "Task list for CertiFlow"
---

# Tasks: CertiFlow Multi-Tenant Credentialing and Compliance Platform

**Input**: Design documents from `/specs/001-credentialing-platform/`

**Prerequisites**: [plan.md](plan.md), [spec.md](spec.md), [research.md](research.md), [data-model.md](data-model.md), [contracts/api.md](contracts/api.md), [quickstart.md](quickstart.md), [system-spec.md](system-spec.md) (spec.md and research.md win where they differ)

**Tests**: Included because system-spec.md section 13 and constitution principle V require them. Each story's tests come first.

**Context to load for every task**: the story in spec.md, its tables in data-model.md, its endpoints in contracts/api.md, research.md, and the constitution. Field constraints in data-model.md are binding wherever a task says "exactly per data-model.md". New tenant tables must include RLS and grants in the same migration, new endpoints must add a cross-tenant fixture, and all jobs must be enqueued through packages/domain outbox in the transaction that creates the work. Anything that stores files containing personal data must register the file class with packages/domain erasure.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel with neighboring [P] tasks (different files, no dependency on them)
- Otherwise, tasks run in listed order within a phase

---

## Phase 1: Setup

**Purpose**: Create a runnable workspace.

**Done when**: `docker compose up -d`, `npm run lint`, and `npm test` succeed.

- [X] T001 Create npm-workspace root with the plan.md directories, Node 24 engine, and quickstart.md scripts in package.json
- [X] T002 [P] Configure strict TypeScript project references in tsconfig.base.json
- [X] T003 [P] Configure ESLint and Prettier, including a ban on importing the raw database client outside packages/db, in eslint.config.js
- [X] T004 [P] Configure Vitest unit projects with an 80% threshold for packages/shared, packages/domain, packages/ai, apps/worker, and API services in vitest.config.ts
- [X] T005 [P] Define PostgreSQL+pgvector, Redis, MinIO, Mailhog, and ClamAV with health checks in docker-compose.yml
- [X] T006 [P] Document every variable, with no real secrets, in .env.example
- [X] T007 [P] Create a CI workflow running lint, type-check, unit, integration, security, and Playwright E2E tests in .github/workflows/ci.yml
- [X] T008 [P] Scaffold the NestJS application with a health route in apps/api/src/main.ts
- [X] T009 [P] Scaffold the worker with graceful shutdown in apps/worker/src/main.ts
- [X] T010 [P] Create the Testcontainers PostgreSQL and Redis harness in apps/api/test/setup.ts
- [X] T011 [P] Configure the Playwright E2E project in e2e/playwright.config.ts
- [X] T012 [P] Scaffold React, Vite, Tailwind, and TanStack Query in apps/web/src/main.tsx

**Checkpoint**: `docker compose up -d`, `npm run lint`, and `npm test` succeed.

---

## Phase 2: Foundational

**Purpose**: Isolation, authentication, RBAC, audit, jobs, and storage. Blocks every story.

**Done when**: A seeded user can sign in, and cross-tenant tests fail closed.

- [X] T013 [P] Write a failing test that missing tenant context returns no rows, platform_user reads only null-tenant users and sessions, cross-tenant writes fail, pooled connections do not retain context, and app_user lacks BYPASSRLS in packages/db/test/rls.test.ts
- [X] T014 [P] Write a failing test covering each role and action in spec FR-003 in packages/shared/test/permissions.test.ts
- [X] T015 [P] Write failing tests for login, refresh rotation, token-reuse family revocation, lockout, and CSRF in apps/api/test/integration/auth.test.ts
- [X] T016 [P] Write a failing test that a crash between commit and enqueue neither loses nor duplicates a job in packages/domain/test/outbox.test.ts
- [X] T017 [P] Write failing tests for atomic, concurrent quota reservation and release per research.md R24 in packages/domain/test/quota.test.ts
- [X] T018 [P] Write a failing test that every FR-032 event produces an audit entry, extended as each story adds events, in apps/api/test/integration/audit.test.ts
- [X] T019 [P] Validate environment variables with Zod, failing startup on missing secrets, in packages/shared/src/env.ts
- [X] T020 Create migration for tenants, users, sessions, account_tokens, invitations, jobs, notifications, audit_logs, usage_counters, signing_keys, and feature_flags exactly per data-model.md in packages/db/migrations/0001_foundation.sql
- [X] T021 Create app_user, platform_user, and verifier_user roles with research.md R4 and R20 grants, null-tenant policies, and login, tenant-listing, and audit-search functions with fixed search_path, and deny audit_logs UPDATE and DELETE, in packages/db/migrations/0002_roles.sql
- [X] T022 Create Drizzle definitions matching 0001_foundation.sql in packages/db/src/schema/foundation.ts
- [X] T023 Implement withTenant() using a transaction and SET LOCAL app.tenant_id, plus a separate platform client, in packages/db/src/client.ts
- [X] T024 [P] Define the role-permission map from system-spec.md section 2.3, granting instructor nothing in v1; super_admin may revoke but not issue, in packages/shared/src/permissions.ts
- [X] T025 [P] Implement {code, message, details} errors and cursor pagination schemas in packages/shared/src/http.ts
- [X] T026 Implement tenant resolution from subdomain or /t/{slug} and reject suspended tenants, with explicit exemptions for public verification and platform routes, in apps/api/src/common/tenant.middleware.ts
- [X] T027 Implement Zod validation, the error filter, and OpenAPI generation in apps/api/src/common/http.module.ts
- [X] T028 Implement the append-only audit writer with keyed IP hashes and redaction of secrets in packages/domain/src/audit.ts
- [X] T029 Implement plan tiers and atomic learner, credential, storage, and AI quota reservation in packages/domain/src/quota.ts
- [X] T030 Implement the transactional outbox, which inserts a jobs row in the caller's transaction, in packages/domain/src/outbox.ts
- [X] T031 Implement Argon2id, 15-minute JWTs, rotating HTTP-only refresh cookies, CSRF tokens, lockout, audited sign-ins, and super-admin login through platform_user in apps/api/src/modules/auth/auth.service.ts
- [X] T032 Implement POST /auth/{login,refresh,logout} in apps/api/src/modules/auth/auth.controller.ts
- [X] T033 Implement role guards, with a deny default for routes lacking a permission declaration, in apps/api/src/common/rbac.guard.ts
- [X] T034 Enforce allowed actor scope again in shared query helpers, so learners can query only their own records, in packages/db/src/scoped.ts
- [X] T035 [P] Implement Redis rate limits for auth, verification, upload, and AI with tenant-prefixed keys in apps/api/src/common/rate-limit.guard.ts
- [X] T036 [P] Implement S3 storage with random keys under tenants/{tenantId}/ and 5-minute signed links in packages/platform/src/storage.ts
- [X] T037 [P] Implement BullMQ queues with tenantId payloads, idempotency keys, 3 attempts with backoff, and a dead-letter queue in packages/platform/src/queue.ts
- [X] T038 [P] Implement the email adapter with SMTP and a test transport in packages/platform/src/email.ts
- [X] T039 [P] Implement structured logs and OpenTelemetry traces and metrics for requests and jobs in packages/platform/src/telemetry.ts
- [X] T040 Implement email and in-app notification dispatch for every FR-037 event in apps/worker/src/processors/notify.processor.ts
- [X] T041 Implement the tenant-context job wrapper that records jobs status transitions in apps/worker/src/run-job.ts
- [X] T042 Implement the dispatcher that sends queued jobs rows to BullMQ, idempotently and per tenant, in apps/worker/src/schedules/outbox.ts
- [X] T043 Implement the API client with refresh handling and normalized errors in apps/web/src/app/api.ts
- [X] T044 Implement login and role-based routes in apps/web/src/app/router.tsx
- [X] T045 [P] Build accessible button, form, table, dialog, skeleton, and job-progress components in apps/web/src/components/index.tsx
- [X] T046 Create minimal two-tenant fixtures for every role in packages/db/src/seed/fixtures.ts
- [X] T047 Create a suite that enumerates registered routes, attempts cross-tenant access, and fails when a route has no fixture, in apps/api/test/security/cross-tenant.test.ts

**Checkpoint**: A seeded user can sign in, and cross-tenant tests fail closed.

---

## Phase 3: User Story 1 - Issue a verifiable credential (Priority: P1) 🎯

**Goal**: Issue, verify, and revoke a branded credential.

**Independent Test**: With a seeded passing attempt, issue, scan, revoke, and rescan the same PDF.

- [X] T048 [P] [US1] Write failing tests for HMAC over credentialId+keyVersion, missing or altered signatures, and verify-only and retired keys in packages/shared/src/credentials/signature.test.ts
- [X] T049 [P] [US1] Write failing tests for all status transitions, live expiry, and revoked precedence in packages/shared/src/credentials/status.test.ts
- [X] T050 [P] [US1] Write failing tests for issue (auto, manual, quota-held), verify, signature removal, revoke, reissue, once-only reminders, file-check, suspended tenant, and database failure never showing Valid in apps/api/test/integration/credentials.test.ts
- [X] T051 [P] [US1] Write a failing test that rasterizes a certificate, decodes its QR, compares the payload, and checks the visual snapshot in packages/pdf/test/certificate.test.ts
- [X] T052 [P] [US1] Write a failing test for key rotation and compromise reissue in packages/domain/test/keys.test.ts
- [X] T053 [US1] Create programs, modules, enrollments, attempts, credentials (with the R21 partial unique index), and verification_logs tables with RLS and grants, exactly per data-model.md, in packages/db/migrations/0003_credentials.sql
- [X] T054 [US1] Create the verifier SECURITY DEFINER lookup with fixed search_path, returning public fields and logging the result, in packages/db/migrations/0004_verify_function.sql
- [X] T055 [US1] Create Drizzle definitions for both migrations in packages/db/src/schema/credentials.ts
- [X] T056 [P] [US1] Implement 80-bit CF-YYYY-XXXX-XXXX-XXXX-XXXX IDs in packages/shared/src/credentials/public-id.ts
- [X] T057 [US1] Implement signing and constant-time verification using key versions from the record per research.md R7 in packages/shared/src/credentials/signature.ts
- [X] T058 [US1] Implement the status machine and live expiry in packages/shared/src/credentials/status.ts
- [X] T059 [P] [US1] Implement the Playwright renderer with network access blocked, embedded fonts, metadata, and browser reuse in packages/pdf/src/render.ts
- [X] T060 [P] [US1] Implement SVG QR generation at error correction Q in packages/pdf/src/qr.ts
- [X] T061 [US1] Create the escaped A4-landscape certificate template with all fields in system-spec.md section 6.1 in packages/pdf/templates/certificate/v1.html
- [X] T062 [US1] Implement issuance in the caller's transaction, requiring completed modules and a finalized pass, honoring issuance_mode, reserving quota or setting held_quota unless given an existing reservation, storing holder_name, and auditing, in packages/domain/src/issuance.ts
- [X] T063 [US1] Implement reissue as one audited transaction per research.md R21, preserving original dates and refusing erased holders, in packages/domain/src/reissue.ts
- [X] T064 [US1] Implement the rotate command (old key becomes verify_only) and the compromise command (retires the key and queues reissue) in packages/domain/src/keys.ts
- [X] T065 [US1] Implement the sweep that issues held_quota results when quota allows in apps/worker/src/schedules/held-issuance.ts
- [X] T066 [US1] Implement a reconciliation sweep that enqueues, through the outbox, committed credentials lacking a file_key in apps/worker/src/schedules/certificate-outbox.ts
- [X] T067 [US1] Implement the idempotent certificate job keyed by credential ID and template version, storing the PDF SHA-256 hash, in apps/worker/src/processors/certificate.processor.ts
- [X] T068 [US1] Implement list and download with ownership checks, manual issue, reissue, and revoke with a required private reason, audit, and notification, in apps/api/src/modules/credentials/credentials.controller.ts
- [X] T069 [US1] Implement tenant-scoped GET /jobs/{id} in apps/api/src/modules/jobs/jobs.controller.ts
- [X] T070 [US1] Implement verification with no-store, full or masked name, temporary-error state, and rate limits in apps/api/src/modules/verify/verify.service.ts
- [X] T071 [US1] Implement signed verify, separately rate-limited unsigned lookup, and signed 25 MB in-memory file-check endpoints in apps/api/src/modules/verify/verify.controller.ts
- [X] T072 [US1] Create server-rendered mobile-first /v/{id} and /verify pages that work without JavaScript, rejecting /v/{id} without a valid signature and labeling /verify results as looked up by ID, in apps/api/src/modules/verify/verify.view.ts
- [X] T073 [US1] Implement the daily expiry update and once-only 60, 30, and 7-day reminders in apps/worker/src/schedules/expiry.ts
- [X] T074 [P] [US1] Build the learner wallet with download and share in apps/web/src/features/credentials/Wallet.tsx
- [X] T075 [P] [US1] Build admin credential search, filter, issue, reissue, and revoke in apps/web/src/features/credentials/AdminCredentials.tsx

**Checkpoint**: With a seeded passing attempt, issue, scan, revoke, and rescan the same PDF.

### Phase 3 follow-ups: weak tests

Found by mutation testing on 2026-12-01: removing each guard below left every test that was run against it passing (36 of 42 mutations were caught). The guards are in place; the tests do not prove it.

- [ ] T222 [US1] Test that an attempt with status pending_review and passed = true cannot be issued (packages/domain/src/issuance.ts), in apps/api/test/integration/credentials.test.ts
- [ ] T223 [US1] Test that issuance waits for another transaction's lock on the same attempt (the `.for('update')` in packages/domain/src/issuance.ts), in apps/api/test/integration/credentials.test.ts
- [ ] T224 [US1] Test that a credential revoked while its certificate renders does not keep the file (apps/worker/src/processors/certificate.processor.ts), in apps/api/test/integration/credentials.test.ts
- [ ] T225 [US1] Test that a holder erased while the certificate renders does not keep the file (apps/worker/src/processors/certificate.processor.ts), in apps/api/test/integration/credentials.test.ts
- [ ] T226 [US1] Test that file-check rejects a bad signature before reading the upload (apps/api/src/modules/verify/verify.controller.ts), in apps/api/test/integration/credentials.test.ts
- [ ] T227 [US1] Test request blocking separately from offline mode, or remove the redundancy (packages/pdf/src/render.ts), in packages/pdf/test/certificate.test.ts

---

## Phase 4: User Story 2 - Isolated, branded workspace (Priority: P1) 🎯

**Goal**: Onboard tenants, users, and branding.

**Independent Test**: Onboard two tenants and show that branding and data remain separate.

- [ ] T076 [P] [US2] Write failing tests for provisioning, single-use and expired invitations, join links, and the same email in two tenants in apps/api/test/integration/onboarding.test.ts
- [ ] T077 [P] [US2] Write failing tests for email verification, reset, TOTP, session revocation, invitation notification delivery, and erasure from records and stored files in apps/api/test/integration/account.test.ts
- [ ] T078 [P] [US2] Write failing tests for branding validation and isolation in apps/api/test/integration/branding.test.ts
- [ ] T079 [US2] Create cohorts, cohort_members, and privacy_requests exactly per data-model.md in packages/db/migrations/0005_workspace.sql
- [ ] T080 [US2] Create Drizzle definitions in packages/db/src/schema/workspace.ts
- [ ] T081 [US2] Implement tenant creation, default branding and quotas, pending sign-up, and first-admin invitation, all audited, in apps/api/src/modules/tenants/provisioning.service.ts
- [ ] T082 [US2] Expose GET/POST /tenants and POST /signup in apps/api/src/modules/tenants/tenants.controller.ts
- [ ] T083 [US2] Implement single, CSV, and join-link invitations with 7-day hashed tokens and learner quota reservation in apps/api/src/modules/invitations/invitations.service.ts
- [ ] T084 [US2] Expose invitation, acceptance, and join endpoints in apps/api/src/modules/invitations/invitations.controller.ts
- [ ] T085 [US2] Implement email verification, reset that revokes sessions, and session listing and revocation in apps/api/src/modules/auth/account.service.ts
- [ ] T086 [US2] Implement encrypted TOTP secrets and mandatory production 2FA for admins in apps/api/src/modules/auth/totp.service.ts
- [ ] T087 [US2] Expose account, 2FA, session, and privacy-request endpoints in apps/api/src/modules/auth/account.controller.ts
- [ ] T088 [US2] Implement erasure of records, attempt text, log metadata, and every registered stored file class (research.md R25), with a registry that later stories extend, preserving credential status, in packages/domain/src/erasure.ts
- [ ] T089 [US2] Implement the privacy export and erasure job using the erasure module in apps/worker/src/processors/privacy.processor.ts
- [ ] T090 [US2] Implement user, audited role change, deactivation, and cohort endpoints in apps/api/src/modules/users/users.controller.ts
- [ ] T091 [US2] Implement the content-sniffed file check with ClamAV, used for logos and signatures, in apps/api/src/modules/uploads/upload-security.service.ts
- [ ] T092 [US2] Implement branding with logo, colors meeting contrast, safe-list fonts, signature, issuer, wording, name policy, and email templates in apps/api/src/modules/branding/branding.service.ts
- [ ] T093 [US2] Expose GET/PATCH /settings/branding in apps/api/src/modules/branding/branding.controller.ts
- [ ] T094 [US2] Expose tenant-filtered GET /audit-logs in apps/api/src/modules/audit/audit.controller.ts
- [ ] T095 [US2] Expose notification list and read endpoints in apps/api/src/modules/notifications/notifications.controller.ts
- [ ] T096 [P] [US2] Build invitation acceptance, sign-up, join, and reset pages in apps/web/src/features/account/AccountEntry.tsx
- [ ] T097 [P] [US2] Build profile, 2FA, session, and privacy settings in apps/web/src/features/account/Security.tsx
- [ ] T098 [P] [US2] Build the branding wizard and CSS-variable theme provider in apps/web/src/features/branding/Branding.tsx
- [ ] T099 [P] [US2] Build learner, invitation, and cohort management in apps/web/src/features/users/Users.tsx
- [ ] T100 [P] [US2] Build the notification menu in apps/web/src/features/notifications/Notifications.tsx
- [ ] T101 [P] [US2] Build the tenant audit log page in apps/web/src/features/audit/TenantAudit.tsx

**Checkpoint**: Onboard two tenants and show that branding and data remain separate.

---

## Phase 5: User Story 3 - Programs and assessments (Priority: P1) 🎯

**Goal**: Earn eligibility through a published program.

**Independent Test**: With manual questions, take a learner from enrollment to a passing result.

- [ ] T102 [P] [US3] Write failing tests for all four question types, rounding, and topic breakdown in packages/shared/src/assessment/grading.test.ts
- [ ] T103 [P] [US3] Write failing tests for difficulty balance, randomization, and best-effort avoidance of previous questions in packages/shared/src/assessment/assemble.test.ts
- [ ] T104 [P] [US3] Write failing tests for autosave, server deadlines, double submission, retakes, snapshots, pending review, audited finalization with issuance, and renewal in apps/api/test/integration/attempts.test.ts
- [ ] T105 [P] [US3] Write failing tests for program versioning, publish checks, admin and self enrollment, and module completion in apps/api/test/integration/programs.test.ts
- [ ] T106 [US3] Create questions with RLS and grants exactly per data-model.md in packages/db/migrations/0006_learning.sql
- [ ] T107 [US3] Create Drizzle definitions in packages/db/src/schema/learning.ts
- [ ] T108 [US3] Implement program and module CRUD, ordering, audited versioned publish, and archive in apps/api/src/modules/programs/programs.service.ts
- [ ] T109 [US3] Expose program and module endpoints in apps/api/src/modules/programs/programs.controller.ts
- [ ] T110 [US3] Implement manual questions, where editing an approved question creates a draft version, in apps/api/src/modules/questions/questions.service.ts
- [ ] T111 [US3] Expose GET/POST /questions and PATCH /questions/{id} in apps/api/src/modules/questions/questions.controller.ts
- [ ] T112 [US3] Implement learner and admin enrollment and module completion in apps/api/src/modules/learning/enrollments.service.ts
- [ ] T113 [US3] Expose learner and admin enrollment endpoints in apps/api/src/modules/learning/enrollments.controller.ts
- [ ] T114 [US3] Implement fixed-rule grading and topic breakdown in packages/shared/src/assessment/grading.ts
- [ ] T115 [US3] Implement assembly, with a shorter recert set, in packages/shared/src/assessment/assemble.ts
- [ ] T116 [US3] Implement attempt start (requiring completed modules), autosave, deadline, cooldown, and limits, never sending answers to the client before finalization, in apps/api/src/modules/learning/attempts.service.ts
- [ ] T117 [US3] Implement the single finalization path that writes grading_json and result, audits, and calls issuance in one transaction in packages/domain/src/finalization.ts
- [ ] T118 [US3] Implement locked idempotent submission that grades objective answers, then finalizes or sets pending_review, in apps/api/src/modules/learning/submission.service.ts
- [ ] T119 [US3] Expose attempt endpoints in apps/api/src/modules/learning/attempts.controller.ts
- [ ] T120 [US3] Implement the human grading queue, which records reviewed_by and calls packages/domain finalization, in apps/api/src/modules/grading/grading.controller.ts
- [ ] T121 [US3] Link renewal credentials through previous_credential_id in packages/domain/src/issuance.ts
- [ ] T122 [P] [US3] Build the program (with issuance mode), module, enrollment, and question editors in apps/web/src/features/programs/ProgramEditor.tsx
- [ ] T123 [P] [US3] Build the learner dashboard, program view, and module reader in apps/web/src/features/learning/Learning.tsx
- [ ] T124 [P] [US3] Build the assessment runner with timer, autosave, navigator, and keyboard support in apps/web/src/features/learning/AssessmentRunner.tsx
- [ ] T125 [P] [US3] Build the results page in apps/web/src/features/learning/Results.tsx
- [ ] T126 [P] [US3] Build the short-answer review page in apps/web/src/features/grading/Grading.tsx

**Checkpoint**: With manual questions, take a learner from enrollment to a passing result.

---

## Phase 6: User Story 4 - Grounded question generation (Priority: P2)

**Goal**: Generate traceable drafts that require approval.

**Independent Test**: Upload a known document and confirm only approved, traceable questions reach learners.

- [ ] T127 [P] [US4] Write failing tests for oversized, spoofed, infected, encrypted, and image-only files, and SSRF by redirect and DNS rebinding, in apps/api/test/integration/documents.test.ts
- [ ] T128 [P] [US4] Write failing tests for AI-graded passes issuing a credential, malformed output, unknown chunk IDs, injection text, duplicates, quota, and timeout in packages/ai/test/generate.test.ts
- [ ] T129 [P] [US4] Write failing tests that retrieval cannot return another tenant's chunks and drafts never enter attempts in apps/api/test/integration/ai-isolation.test.ts
- [ ] T130 [US4] Create documents, document_chunks with HNSW index, and ai_usage exactly per data-model.md in packages/db/migrations/0007_ai.sql
- [ ] T131 [US4] Create Drizzle definitions in packages/db/src/schema/ai.ts
- [ ] T132 [P] [US4] Implement PDF, DOCX, and TXT extraction with limits in packages/ai/src/extract.ts
- [ ] T133 [P] [US4] Implement the URL fetcher with every research.md R14 control in packages/ai/src/fetch-url.ts
- [ ] T134 [P] [US4] Implement about-500-token chunking with overlap in packages/ai/src/chunk.ts
- [ ] T135 [P] [US4] Implement the Claude adapter with structured outputs, timeout, backoff, and circuit breaker in packages/ai/src/llm.ts
- [ ] T136 [P] [US4] Implement Voyage and deterministic test embedding adapters in packages/ai/src/embed.ts
- [ ] T137 [US4] Connect AI calls to packages/domain quota and record token, cost, and latency recording in packages/ai/src/usage.ts
- [ ] T138 [US4] Implement document upload with scanning, storage quota reservation, listing, and deletion that preserves question source_excerpt, in apps/api/src/modules/documents/documents.controller.ts
- [ ] T139 [US4] Implement idempotent extract, chunk, and embed processing with statuses in apps/worker/src/processors/ingest.processor.ts
- [ ] T140 [US4] Implement vector search filtered by tenant, program, and module in packages/ai/src/retrieve.ts
- [ ] T141 [US4] Create the question prompt, delimiting sources as untrusted data, in packages/ai/prompts/questions.v1.ts
- [ ] T142 [US4] Implement generation with Zod validation, one retry, chunk-ID checks, duplicate and PII/profanity filters, and second-pass grounding in packages/ai/src/generate.ts
- [ ] T143 [US4] Implement the job that stores drafts with source excerpts, model, prompt version, and flags in apps/worker/src/processors/questions.processor.ts
- [ ] T144 [US4] Implement generate, approve, and reject endpoints that record and audit approver, time, and edits in apps/api/src/modules/questions/review.controller.ts
- [ ] T145 [P] [US4] Create the short-answer grading prompt in packages/ai/prompts/grade.v1.ts
- [ ] T146 [US4] Implement short-answer grading that calls packages/domain finalization (and therefore issuance) when every answer has confidence 0.80 or above, and otherwise leaves pending_review in apps/worker/src/processors/grade.processor.ts
- [ ] T147 [US4] Enqueue grading through packages/domain outbox in the submission transaction in apps/api/src/modules/learning/submission.service.ts
- [ ] T148 [P] [US4] Build the document manager in apps/web/src/features/documents/Documents.tsx
- [ ] T149 [P] [US4] Build the generation form and side-by-side source review queue in apps/web/src/features/questions/ReviewQueue.tsx
- [ ] T150 [P] [US4] Create at least 10 fixture documents with expected properties in packages/ai/eval/fixtures/index.ts
- [ ] T151 [US4] Implement an extensible evaluation runner with suites for question generation (schema validity, grounding, duplicates) and short-answer grading (agreement and confidence routing), including the 100-question human-reviewed benchmark export, in packages/ai/eval/run.ts
- [ ] T152 [US4] Run every registered evaluation suite with a mocked model on any change under packages/ai/prompts, plus a manual live-model run, publishing results and failing below 100% schema validity, 90% grounding, or above 5% duplicates, in .github/workflows/ai-eval.yml

**Checkpoint**: Upload a known document and confirm only approved, traceable questions reach learners.

---

## Phase 7: User Story 5 - Bulk issuance (Priority: P2)

**Goal**: Issue credentials to a cohort without duplicates.

**Independent Test**: Issue 500, interrupt midway, and confirm exactly one credential each.

- [ ] T153 [P] [US5] Write failing tests for archive contents, bundle erasure, CSV errors, rows without a passing result, date mismatch, double submission, crash resume, quota, and retry in apps/api/test/integration/bulk.test.ts
- [ ] T154 [US5] Create batches and batch_items exactly per data-model.md in packages/db/migrations/0008_batches.sql
- [ ] T155 [US5] Create Drizzle definitions in packages/db/src/schema/batches.ts
- [ ] T156 [US5] Implement CSV and cohort preview using research.md R11 in apps/api/src/modules/bulk/preview.service.ts
- [ ] T157 [US5] Implement idempotent confirmation for awaiting_admin and held_quota results, with whole-batch quota reservation, item jobs, progress, and failed-only retry in apps/api/src/modules/bulk/bulk.service.ts
- [ ] T158 [US5] Expose bulk and batch endpoints in apps/api/src/modules/bulk/bulk.controller.ts
- [ ] T159 [US5] Implement the per-item job calling packages/domain issuance with the batch's existing quota reservation, releasing it on permanent failure, in apps/worker/src/processors/batch-item.processor.ts
- [ ] T160 [US5] Implement the streamed ZIP and formula-safe summary CSV, registering bundles with the erasure module, in apps/worker/src/processors/bundle.processor.ts
- [ ] T161 [US5] Build the CSV/cohort wizard with preview and progress in apps/web/src/features/bulk/BulkWizard.tsx

**Checkpoint**: Issue 500, interrupt midway, and confirm exactly one credential each.

---

## Phase 8: User Story 6 - Compliance reports (Priority: P2)

**Goal**: Export reports that reconcile with tenant records.

**Independent Test**: Export from seeded data and reconcile every total.

- [ ] T162 [P] [US6] Write failing tests for totals, filters, overdue learners, link expiry, transcript ownership, erasure of report files, and once-only scheduling in apps/api/test/integration/reports.test.ts
- [ ] T163 [P] [US6] Write failing PDF snapshot tests for report and transcript in packages/pdf/test/report.test.ts
- [ ] T164 [US6] Create reports and report_schedules exactly per data-model.md in packages/db/migrations/0009_reports.sql
- [ ] T165 [US6] Create Drizzle definitions in packages/db/src/schema/reports.ts
- [ ] T166 [US6] Implement repeatable-read aggregates for funnel, scores, topic heatmap, expiry, and overdue, behind RLS-safe queries, in apps/api/src/modules/reports/aggregate.service.ts
- [ ] T167 [P] [US6] Implement accessible server-side SVG charts in packages/pdf/src/charts.ts
- [ ] T168 [US6] Create the paged report template with cover, tables, branding, and optional approved insight in packages/pdf/templates/report/v1.html
- [ ] T169 [P] [US6] Create the transcript template in packages/pdf/templates/transcript/v1.html
- [ ] T170 [US6] Implement PDF, CSV (formula-safe), and transcript generation, registering files with the erasure module, in apps/worker/src/processors/report.processor.ts
- [ ] T171 [US6] Implement weekly and monthly schedules in apps/worker/src/schedules/reports.ts
- [ ] T172 [US6] Expose audited report export and transcript endpoints in apps/api/src/modules/reports/reports.controller.ts
- [ ] T173 [US6] Build the filtered analytics dashboard and export and schedule controls in apps/web/src/features/reports/Reports.tsx

**Checkpoint**: Export from seeded data and reconcile every total.

---

## Phase 9: User Story 7 - Adaptive tutor (Priority: P3)

**Goal**: Recommend targeted review and a next module.

**Independent Test**: Answer one topic incorrectly and confirm the recommended passages cover it.

- [ ] T174 [P] [US7] Write failing tests for weak-topic mapping, perfect score, unpublished sources, invalid chunks, and AI outage in packages/ai/test/tutor.test.ts
- [ ] T175 [US7] Create tutor_plans exactly per data-model.md in packages/db/migrations/0010_tutor.sql
- [ ] T176 [US7] Create Drizzle definitions in packages/db/src/schema/tutor.ts
- [ ] T177 [US7] Create the tutor prompt in packages/ai/prompts/tutor.v1.ts
- [ ] T178 [US7] Create the tutor evaluation suite (schema validity, valid sources, topic match) in packages/ai/eval/tutor.ts
- [ ] T179 [US7] Implement a validated 3-5 passage plan and deterministic next-module selection (next incomplete, otherwise weakest) in packages/ai/src/tutor.ts
- [ ] T180 [US7] Expose POST /attempts/{id}/tutor-plan for the owner's finalized attempt in apps/api/src/modules/learning/tutor.controller.ts
- [ ] T181 [US7] Add the AI-labeled study plan and outage state in apps/web/src/features/learning/Results.tsx

**Checkpoint**: Answer one topic incorrectly and confirm the recommended passages cover it.

---

## Phase 10: User Story 8 - Cohort insights (Priority: P3)

**Goal**: Summarize calculated statistics in plain language.

**Independent Test**: Generate a summary and compare every figure with its statistics.

- [ ] T182 [P] [US8] Write failing tests for no PII in the prompt, fewer than 5 learners, mismatched figures, and unapproved export in packages/ai/test/insights.test.ts
- [ ] T183 [US8] Create insights exactly per data-model.md in packages/db/migrations/0011_insights.sql
- [ ] T184 [US8] Create Drizzle definitions in packages/db/src/schema/insights.ts
- [ ] T185 [US8] Create the aggregates-only insight prompt, requiring statistic references for figures, in packages/ai/prompts/insights.v1.ts
- [ ] T186 [US8] Create the insight evaluation suite (schema validity, no PII, figure match) in packages/ai/eval/insights.ts
- [ ] T187 [US8] Implement generation that substitutes referenced statistics and rejects unreferenced numbers in packages/ai/src/insights.ts
- [ ] T188 [US8] Expose generate, edit (rechecking figures), and audited approve endpoints in apps/api/src/modules/reports/insights.controller.ts
- [ ] T189 [US8] Restrict report inclusion to approved insights in apps/worker/src/processors/report.processor.ts
- [ ] T190 [US8] Build the AI-labeled insight editor beside its statistics in apps/web/src/features/reports/Insights.tsx

**Checkpoint**: Generate a summary and compare every figure with its statistics.

---

## Phase 11: User Story 9 - Platform operations (Priority: P3)

**Goal**: Manage tenants, quotas, and health.

**Independent Test**: Reach a low quota and confirm refusal, audit entries, and continued verification.

- [ ] T191 [P] [US9] Write failing tests for tier quotas, concurrent quota use, suspension, read-only impersonation, retention, and audit search in apps/api/test/integration/platform.test.ts
- [ ] T192 [P] [US9] Write a failing test that records are kept until, and removed after, the 7-year retention period in apps/worker/test/retention.test.ts
- [ ] T193 [US9] Create the emergency-revoke and operations-statistics SECURITY DEFINER functions, granted only to platform_user, in packages/db/migrations/0012_platform.sql
- [ ] T194 [US9] Implement tier assignment and quota adjustment over packages/domain quota in apps/api/src/modules/tenants/quota.service.ts
- [ ] T195 [US9] Implement tenant approve, change, suspend, reactivate, archive, and usage operations, auditing every change, in apps/api/src/modules/tenants/tenants.service.ts
- [ ] T196 [US9] Implement 15-minute impersonation, read-only in middleware and database transaction, with audit, in apps/api/src/modules/tenants/impersonation.service.ts
- [ ] T197 [US9] Implement tenant export and retention-aware deletion that uses the erasure module and keeps verification status in apps/worker/src/processors/tenant-lifecycle.processor.ts
- [ ] T198 [US9] Create a retention function, the only path able to remove expired audit and verification rows, in packages/db/migrations/0013_retention.sql
- [ ] T199 [US9] Implement the scheduled retention purge through that function in apps/worker/src/schedules/retention.ts
- [ ] T200 [US9] Expose US9 tenant endpoints in apps/api/src/modules/tenants/tenants.controller.ts
- [ ] T201 [US9] Implement queue, AI cost, health, latency, and error views in apps/api/src/modules/ops/ops.service.ts
- [ ] T202 [US9] Expose ops endpoints, global audit search, feature flags, and audited emergency revoke through the research.md R20 functions in apps/api/src/modules/ops/ops.controller.ts
- [ ] T203 [P] [US9] Build tenant list, detail, usage, and quota pages in apps/web/src/features/platform/Tenants.tsx
- [ ] T204 [P] [US9] Build health, queue, AI cost, flag, and global audit pages in apps/web/src/features/platform/Operations.tsx
- [ ] T205 [P] [US9] Build the tenant billing-tier and usage page in apps/web/src/features/usage/Usage.tsx

**Checkpoint**: Reach a low quota and confirm refusal, audit entries, and continued verification.

---

## Final Phase: Polish & Cross-Cutting Concerns

**Purpose**: Harden, measure, and prepare the demo.

**Done when**: Every quickstart.md step passes.

- [ ] T206 [P] Build the landing page in apps/web/src/features/landing/Landing.tsx
- [ ] T207 [P] Seed 3 tenants, programs, 200 learners, and credentials in every status in packages/db/src/seed/demo.ts
- [ ] T208 [P] Automate the complete demo in system-spec.md section 16, including QR decoding and JavaScript-disabled verification, in e2e/demo.spec.ts
- [ ] T209 [P] Automate onboarding and cross-role access flows in e2e/onboarding.spec.ts
- [ ] T210 [P] Check WCAG 2.1 AA and keyboard use on primary journeys in e2e/accessibility.spec.ts
- [ ] T211 [P] Load-test API, verification, single-certificate, and 500-certificate targets in e2e/load/targets.js
- [ ] T212 [P] Add security headers and a strict Content Security Policy in apps/api/src/common/security-headers.ts
- [ ] T213 [P] Map controls and evidence to OWASP ASVS Level 2 in docs/security.md
- [ ] T214 [P] Add dependency, SAST, and image scanning in .github/workflows/security.yml
- [ ] T215 [P] Create multi-stage non-root images in infra/docker/Dockerfile
- [ ] T216 [P] Create nightly backups and an automated restore check in infra/backup/backup.sh
- [ ] T217 [P] Configure dashboards and backlog and error-rate alerts in infra/observability/alerts.yml
- [ ] T218 Deploy built images to staging, with production requiring manual approval, in .github/workflows/deploy.yml
- [ ] T219 [P] Document architecture, key rotation, and the dedicated-database upgrade path in docs/architecture.md
- [ ] T220 [P] Write a first-time verifier and new-admin usability script for SC-009 and SC-010 in docs/usability-test.md
- [ ] T221 Run every quickstart.md step and record results in docs/validation.md

**Checkpoint**: Every quickstart.md step passes.

---

## Dependencies & Execution Order

```text
Setup -> Foundational -> US1 -> US2 -> US3 -> US4 -> US7
                                        |-> US5
                                        |-> US6 -> US8
                                        |-> US9 (AI usage views need US4; quota enforcement is Foundational)
All desired stories -> Polish
```

- US1 owns the program, module, enrollment, and attempt tables and uses seeded passing attempts, so it is testable alone.
- US2 provides upload scanning used by US4, and cohorts used by US5.
- US3 works without AI: short answers wait for human review. US4 adds AI grading.
- After US3, US4, US5, and US6 can proceed in parallel, with migrations merged in numeric order.
- US7 needs US4 source passages. US8 needs US6 aggregates and the US4 AI adapter.

## Parallel Examples

- **US1** (T048-T075): signature, status, API, and PDF tests
- **US2** (T076-T101): onboarding, account, and branding tests
- **US3** (T102-T126): grading, assembly, attempt, and program tests
- **US4** (T127-T152): extraction, URL, chunking, LLM, and embedding modules
- **US5** (T153-T161): bulk preview and test fixtures; then bundle processing alongside the wizard
- **US6** (T162-T173): charts and the transcript template
- **US7** (T174-T181): tutor tests alongside the prompt
- **US8** (T182-T190): insight tests alongside the prompt
- **US9** (T191-T205): the three pages

## Implementation Strategy

1. **First demo**: Setup, Foundational, and US1 (T001-T075). Issue, scan, revoke, and rescan.
2. **MVP**: continue through US4 (T001-T152), matching the system-spec.md MVP cut. Within US4, documents and the question pipeline come before AI grading.
3. **Version 1**: add US5 and US6, then US7, US8, and US9.
4. **Release**: complete Polish.

Stop and validate at each checkpoint. Deferred: SSO, instructor UI, payments, dark mode, document summarizer, PDF digital signatures, and section 15 extensions.

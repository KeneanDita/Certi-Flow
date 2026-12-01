CertiFlow: Full System Specification
AI-powered, multi-tenant credentialing and compliance platform. Version 1.0 (portfolio edition)
1. Product Overview
CertiFlow lets organizations (training providers, clinics, trade associations, universities, corporate L&D teams) run a branded workspace where they turn their own training material into assessments, issue tamper-proof PDF credentials with QR verification, and track compliance across their learners.
Problem solved: employers and regulators cannot easily confirm that a credential is authentic, current, and actually earned. Organizations also spend large amounts of time writing quizzes and compiling compliance reports by hand.
Core value:
• AI turns uploaded documents into reviewed, source-grounded assessments.
• Every credential is a PDF with a signed QR code that resolves to a live verification page.
• Each organization is a fully isolated tenant with its own branding, users, and data.
1.1 Goals
• Demonstrate multi-tenant SaaS architecture with strict data isolation.
• Demonstrate responsible applied AI (RAG, structured output, human approval, evaluation).
• Demonstrate production-minded PDF generation (branded, signed, bulk, revocable).
• Demonstrate async job processing, RBAC, auditing, and observability.
1.2 Non-Goals (v1)
• Real payment processing (billing tiers are simulated or use Stripe test mode).
• Native mobile apps (responsive web only).
• Video hosting or live classes.
• Blockchain anchoring (listed as a future extension).
2. Users and Roles
2.1 User List
#
Role
Scope
Authenticated
Description
1
Learner
One tenant
Yes
Enrolls in programs, studies, takes assessments, downloads credentials.
2
Instructor (optional, v1.1)
One tenant
Yes
Reviews AI-generated questions, grades free-text answers, views cohort analytics.
3
Tenant Admin
One tenant
Yes
Owns the workspace: programs, learners, branding, reports, credential policy.
4
Platform Super-Admin
All tenants
Yes
Operates the platform: tenants, quotas, billing tiers, system health, audit logs.
5
Public Verifier
None
No
Employer, regulator, or anyone scanning a QR code or entering a credential ID.
6
System (service accounts)
Internal
Token-based
Background workers, scheduled jobs, webhooks.
2.2 Personas
Amina, Learner. Nurse completing mandatory annual safety training. Wants quick access to material, clear progress, and a certificate she can send to her employer.
David, Tenant Admin. Compliance officer at a clinic group. Uploads policy PDFs, needs quizzes created fast, and needs audit-ready reports showing who is compliant and who is overdue.
Priya, Platform Super-Admin. Runs the SaaS. Provisions tenants, watches AI token usage and job failures, suspends abusive tenants.
Marcus, Public Verifier. HR manager at a hiring company. Scans a QR code on a candidate's certificate and wants an instant, trustworthy answer.
2.3 Permission Matrix
Capability
Learner
Instructor
Tenant Admin
Super-Admin
Public
Register / log in
Yes
Yes
Yes
Yes
No
View own enrollments and progress
Yes
n/a
n/a
n/a
No
Take assessments
Yes
No
No
No
No
Download own credentials
Yes
No
Yes (any in tenant)
No
No
Create / edit programs and modules
No
Draft only
Yes
No
No
Upload source documents
No
Yes
Yes
No
No
Generate AI questions
No
Yes
Yes
No
No
Approve and publish questions
No
Yes
Yes
No
No
Manage learners and invitations
No
No
Yes
No
No
Issue / revoke credentials
No
No
Yes
Yes (emergency)
No
Configure branding and templates
No
No
Yes
No
No
Export compliance reports
No
View
Yes
No
No
Manage tenants and quotas
No
No
No
Yes
No
View cross-tenant audit logs
No
No
No
Yes
No
Verify a credential
Yes
Yes
Yes
Yes
Yes
3. End-to-End Workflows
3.1 Tenant Onboarding
1.  Super-Admin creates a tenant (name, slug, plan tier, region) or a prospective admin self-registers via a public sign-up form (pending approval).
2.  System provisions: tenant record, default roles, default certificate template, storage prefix, and an AI usage quota.
3.  System emails the first Tenant Admin an invitation with a one-time setup link.
4.  Tenant Admin sets a password (or SSO), enables 2FA, and completes the branding wizard (logo, primary color, signature image, issuer name, certificate wording).
5.  Tenant is marked active. Audit log records every step.
3.2 Program and Content Creation (with AI)
1.  Tenant Admin creates a Program (title, description, passing score, validity period, e.g. 12 months).
2.  Admin adds Modules and uploads Source Documents (PDF, DOCX, TXT, URL).
3.  Background job: extract text, chunk (about 500 tokens with overlap), embed, and store vectors in pgvector, scoped by tenant and document.
4.  Admin clicks Generate Questions and chooses module, number, difficulty mix, and question types (multiple choice, true/false, short answer).
5.  AI job retrieves relevant chunks, prompts the LLM for structured JSON questions with the correct answer, distractors, explanation, difficulty, and source chunk references.
6.  Output is schema-validated. Invalid output is retried once, then flagged.
7.  Questions enter Draft state. Admin or Instructor reviews, edits, approves, or rejects each one. A side panel shows the exact source passage.
8.  Approved questions join the Question Bank. Admin publishes the Program.
3.3 Learner Enrollment and Learning
1.  Admin invites learners by email or CSV upload (or learners self-enroll via a tenant join link, if enabled).
2.  Learner accepts the invite, creates an account within that tenant, and sees the tenant-branded dashboard.
3.  Learner opens a Program, reads module content, and marks modules complete.
4.  Progress is tracked per module and per program.
3.4 Assessment and Adaptive Tutoring
1.  Learner starts an assessment. The system assembles an attempt from the question bank (randomized, difficulty-balanced, no repeats from the previous attempt).
2.  Timer, autosave, and answer submission. Server enforces timing.
3.  On submit, objective questions are auto-graded; short-answer questions are graded by the AI against a rubric (low-confidence results are flagged for human review).
4.  Result page shows score, per-topic breakdown, and explanations.
5.  Adaptive tutor: the AI analyzes incorrect answers, maps them to topics and source chunks, and returns a study plan (3 to 5 recommended passages with short explanations).
6.  If the score is below the passing threshold, the retake rules apply (cooldown period, maximum attempts per window).
7.  If the score meets the threshold, the flow continues to credential issuance.
3.5 Credential Issuance
1.  On passing, system creates a Credential record: unique ID (e.g. CF-2026-8H3K-92QX), learner, program, issue date, expiry date, status valid, and a signature.
2.  A generate_certificate job is enqueued.
3.  Worker renders the tenant-branded PDF (see section 6), embeds the QR code, uploads to object storage, and stores the file key and hash.
4.  Learner is notified by email and in-app; the PDF is available through a short-lived signed download URL.
5.  Credential is recorded in the audit log.
3.6 Public Verification
1.  Verifier scans the QR code (or enters the credential ID at /verify).
2.  QR encodes https://app.certiflow.dev/v/{credentialId}?sig={signature}.
3.  Server validates the signature (HMAC-SHA256 over credential ID and key version) and looks up the credential live.
4.  Page displays: status (Valid / Expired / Revoked / Not Found), learner name (configurable: full or masked), program, issuer, issue and expiry dates, and credential ID.
5.  Optional: verifier can upload the PDF; the system hashes it and confirms it matches the issued file.
6.  All verifications are logged (timestamp, hashed IP, result) and are rate-limited.
3.7 Revocation and Expiry
• Revocation: Tenant Admin selects a credential, provides a reason, and confirms. Status flips to revoked immediately; the QR page reflects it even for already-downloaded PDFs. The learner is notified.
• Expiry: a daily scheduled job marks credentials past their expiry date as expired and sends reminder emails at 60, 30, and 7 days before expiry.
• Renewal: the learner retakes a shorter recertification assessment; a new credential is issued linked to the previous one.
3.8 Bulk Issuance
1.  Admin uploads a CSV (email, name, program, completion date) or selects a cohort.
2.  System validates rows and shows a preview with errors.
3.  On confirm, one job per credential is queued. A progress bar shows completed, failed, and pending counts.
4.  Admin downloads a ZIP of all PDFs plus a summary CSV when the batch finishes.
3.9 Compliance Reporting
1.  Admin opens Reports and selects filters (program, cohort, date range, status).
2.  Dashboard shows completion rate, overdue learners, expiring credentials, average scores, and weak topics.
3.  Admin clicks Generate AI Summary: the LLM receives aggregated statistics only (no personal data) and returns plain-language insights and suggested actions.
4.  Admin exports a PDF report (cover page, charts, tables, AI insights, page numbers, tenant branding) or a CSV.
5.  Scheduled reports can be emailed weekly or monthly.
3.10 Platform Administration
1.  Super-Admin views tenant list with plan, usage, status, and health indicators.
2.  Actions: suspend or reactivate tenant, change plan, adjust AI and storage quotas, impersonate a tenant admin (read-only, fully audited).
3.  Monitoring: job queue depth, failure rates, AI cost per tenant, p95 latency, error log.
4.  Compliance tools: global audit log search, data export, and tenant deletion with a retention policy.
3.11 Account Lifecycle (all roles)
Registration or invitation, email verification, login (password plus optional 2FA), password reset, session management (view and revoke devices), data export request, and account deletion request.
4. Functional Requirements by Module
4.1 Authentication and Authorization
• JWT access tokens (15 minutes) plus rotating refresh tokens in HTTP-only cookies.
• Password hashing with Argon2id. Optional TOTP 2FA. Mandatory 2FA for admins in production mode.
• RBAC enforced in middleware and again at the query layer.
• Rate limiting and lockout on repeated failed logins.
4.2 Tenant Management
• Tenant record with slug, plan, status, branding settings, quotas.
• Tenant resolution via subdomain (acme.certiflow.dev) or path prefix; resolved context is attached to every request.
• Branding: logo, colors, fonts (from a safe list), certificate template choice, email templates.
4.3 Program, Module, and Content
• CRUD for programs and modules, versioning for published programs.
• Document upload with virus scan, type and size limits (e.g. 25 MB).
• Content ingestion pipeline with status tracking (uploaded, processing, ready, failed).
4.4 Question Bank and Assessments
• Question types: single choice, multiple choice, true/false, short answer.
• States: draft, approved, rejected, archived.
• Each question stores source chunk IDs, difficulty, topic tags, and AI model and prompt version.
• Attempts: randomization, timer, autosave, per-attempt snapshot of questions (so later edits do not change past attempts).
4.5 Credentials
• Unique, non-guessable IDs. Status machine: valid to expired or revoked.
• Stored: file key, SHA-256 hash of PDF, signature key version.
• Learner wallet page listing all credentials with download and share links.
4.6 Notifications
• Email (transactional provider or SMTP) and in-app notifications.
• Events: invitation, enrollment, assessment result, credential issued, expiring soon, revoked, bulk job complete, report ready.
4.7 Reporting and Analytics
• Aggregate queries with materialized views for large tenants.
• Charts: completion funnel, score distribution, topic weakness heatmap, expiry timeline.
4.8 Audit Logging
• Append-only log: actor, tenant, action, target, before and after summary, IP hash, timestamp.
• Covers logins, role changes, publishing, issuing, revoking, exports, impersonation.
5. AI Specification
5.1 Features
Feature
Input
Output
Human in the loop
Question generation (RAG)
Retrieved chunks, config
JSON list of questions with source references
Required before publishing
Short-answer grading
Question, rubric, learner answer
Score, rationale, confidence
Low confidence flagged for review
Adaptive tutor
Wrong answers, topic tags, chunks
Study plan with passages
Advisory only
Cohort insights
Aggregated stats (no PII)
Plain-language summary and actions
Admin reads and can edit before export
Document summarizer (optional)
Source document
Module overview
Admin approves
5.2 Pipeline
1.  Ingest: extract, clean, chunk, embed, store in document_chunks with tenant_id and document_id.
2.  Retrieve: vector similarity search filtered by tenant, program, and module; optionally hybrid with keyword search.
3.  Generate: prompt with system instructions, retrieved context, and a JSON schema; model must cite chunk IDs.
4.  Validate: schema validation, duplicate detection (embedding similarity), answer-in-context check, and profanity and PII filters.
5.  Store: save with prompt version, model name, token usage.
5.3 Safety and Quality Controls
• Prompt injection defense: treat uploaded content as data, strip instructions, delimit context.
• Grounding check: a second pass verifies each correct answer is supported by its cited passage; failures are flagged.
• No personal data sent to the model for insights; learner answers sent only for grading with minimal identifiers.
• Per-tenant token quotas, timeouts, retries with backoff, and circuit breaker.
• Evaluation harness: a fixed set of documents with expected properties; scripts measure schema validity rate, grounding pass rate, and duplicate rate on each prompt change. Results are shown in CI.
• Prompt versions stored in the repository; each generated item records the version used.
5.4 Cost and Observability
• Log tokens, latency, and cost per request, tagged by tenant and feature.
• Super-Admin dashboard shows usage versus quota.
6. PDF Generation Specification
6.1 Document Types
1.  Certificate (A4 landscape): tenant logo, learner name, program, issue and expiry dates, credential ID, signature image and signer name, QR code, footer verification URL.
2.  Transcript (A4 portrait, multi-page): all credentials and scores for one learner.
3.  Compliance report (A4 portrait, multi-page): cover, summary metrics, charts, tables, AI insights, page numbers.
4.  Bulk bundle (ZIP): all certificates in a batch plus an index CSV.
6.2 Rendering Approach
• HTML and CSS templates rendered by Playwright (Chromium) in a dedicated worker, or React-PDF as an alternative. Templates are versioned and tenant-themed through CSS variables.
• Charts rendered server-side as SVG and inlined.
• Fonts embedded. Output is PDF/A-compatible where feasible; metadata (title, author, credential ID) is set.
6.3 QR Code and Integrity
• QR payload: https://{host}/v/{credentialId}?sig={hmac}.
• Signature: HMAC-SHA256 over credentialId + keyVersion, with key rotation supported; the page works with any non-retired key version.
• QR generated as SVG (crisp at any size) with error correction level Q or H.
• SHA-256 hash of the final PDF stored; verification page offers "upload PDF to confirm it is unaltered."
• Optional extension: embed a digital signature in the PDF using a platform certificate.
6.4 Performance and Reliability
• Target: single certificate under 3 seconds; 500 certificates in a batch under 10 minutes with 4 workers.
• Jobs are idempotent (keyed by credential ID and template version), retried up to 3 times, with a dead-letter queue.
• Output stored in S3-compatible storage; downloads via signed URLs expiring in 5 minutes.
7. System Architecture
7.1 Components
Component
Technology (suggested)
Responsibility
Web client
React, TypeScript, Vite, Tailwind, TanStack Query
Role-based UI, tenant theming
API server
NestJS (Node.js) or FastAPI
REST/OpenAPI, auth, business logic
Database
PostgreSQL with pgvector
Relational data and embeddings
Cache and queue
Redis, BullMQ (or Celery)
Jobs, rate limiting, sessions
Workers
Node/Python processes
Ingestion, AI calls, PDF rendering, emails
Object storage
S3 or MinIO
Documents, PDFs, bundles
LLM provider
Claude API (or any provider via an adapter)
Generation and grading
Email
Resend, SES, or Mailhog in dev
Notifications
Observability
OpenTelemetry, Prometheus, Grafana, Sentry
Metrics, traces, errors
Infra
Docker, Docker Compose, GitHub Actions, optional Terraform
Local dev, CI/CD
7.2 Request Flow (example: issue credential)
1.  Client calls POST /api/assessments/{id}/submit.
2.  API authenticates, resolves tenant, authorizes, grades, and writes the result in a transaction.
3.  If passed, API inserts a credential and enqueues generate_certificate.
4.  Worker renders PDF, uploads, updates the credential, emits a credential.issued event.
5.  Notification worker sends the email; client receives the update via polling or SSE.
7.3 Multi-Tenancy Strategy
• Model: shared database, shared schema, tenant_id on every tenant-owned table.
• Enforcement: PostgreSQL Row-Level Security policies using SET LOCAL app.tenant_id per transaction; the application role cannot bypass RLS.
• Storage: object keys prefixed tenants/{tenantId}/....
• Vectors: every similarity query filters by tenant_id.
• Cache keys include tenant ID.
• Tests: an automated suite attempts cross-tenant reads and writes on every endpoint and must fail closed.
• Upgrade path: large tenants can be moved to a dedicated schema or database (documented, not built in v1).
8. Data Model (Core Tables)
Table
Key Fields
tenants
id, slug, name, plan, status, branding_json, quotas_json, created_at
users
id, tenant_id (null for super-admin), email, password_hash, role, status, totp_secret, last_login
invitations
id, tenant_id, email, role, token_hash, expires_at, accepted_at
programs
id, tenant_id, title, description, pass_score, validity_months, status, version
modules
id, tenant_id, program_id, title, order, content
documents
id, tenant_id, program_id, module_id, file_key, mime, status, uploaded_by
document_chunks
id, tenant_id, document_id, content, embedding (vector), position
questions
id, tenant_id, program_id, module_id, type, body, options_json, answer_json, explanation, difficulty, topic_tags, source_chunk_ids, status, ai_meta_json
enrollments
id, tenant_id, user_id, program_id, status, progress_json, enrolled_at
attempts
id, tenant_id, enrollment_id, questions_snapshot_json, answers_json, score, passed, started_at, submitted_at
credentials
id, tenant_id, public_id, user_id, program_id, status, issued_at, expires_at, revoked_at, revoke_reason, file_key, file_hash, key_version, previous_credential_id
jobs
id, tenant_id, type, status, payload_json, attempts, error, created_at, finished_at
ai_usage
id, tenant_id, feature, model, input_tokens, output_tokens, cost, created_at
verification_logs
id, credential_id, result, ip_hash, user_agent, created_at
audit_logs
id, tenant_id, actor_id, action, target_type, target_id, metadata_json, ip_hash, created_at
notifications
id, tenant_id, user_id, type, payload_json, read_at, created_at
Indexes: (tenant_id, ...) composite indexes on all tenant tables; unique index on credentials.public_id; HNSW or IVFFlat index on document_chunks.embedding.
9. API Outline (REST, versioned under /api/v1)
Auth: POST /auth/login, POST /auth/refresh, POST /auth/logout, POST /auth/2fa/enable, POST /auth/password/reset, POST /auth/accept-invite
Tenants (super-admin): GET/POST /tenants, PATCH /tenants/{id}, POST /tenants/{id}/suspend, GET /tenants/{id}/usage
Tenant settings (admin): GET/PATCH /settings/branding, GET/POST /users, POST /invitations, POST /invitations/bulk
Programs: GET/POST /programs, PATCH /programs/{id}, POST /programs/{id}/publish, POST /programs/{id}/documents
AI: POST /programs/{id}/questions/generate, GET /questions?status=draft, PATCH /questions/{id}, POST /questions/{id}/approve, POST /attempts/{id}/tutor-plan, POST /reports/insights
Learning: GET /me/enrollments, POST /enrollments, POST /programs/{id}/attempts, PUT /attempts/{id}/answers, POST /attempts/{id}/submit
Credentials: GET /credentials, GET /credentials/{id}/download, POST /credentials/{id}/revoke, POST /credentials/bulk, GET /jobs/{id}
Reports: GET /reports/summary, POST /reports/export (PDF or CSV), POST /reports/schedule
Public (no auth): GET /public/verify/{publicId}?sig=..., POST /public/verify/{publicId}/file-check
Admin ops: GET /audit-logs, GET /ops/queues, GET /ops/ai-usage
All endpoints: OpenAPI-documented, validated with schema validators, paginated lists, consistent error format {code, message, details}.
10. Frontend Specification
10.1 Pages by Role
Public: landing page, login, accept invitation, verification page (/v/:id), manual verify form.
Learner: dashboard (active programs, upcoming expiries), program view, module reader, assessment runner (timer, autosave, question navigator), results with tutor plan, credential wallet, profile and security.
Tenant Admin: overview dashboard, programs list and editor, document manager, AI question review queue (side-by-side with source passage), question bank, learners and invitations, cohorts, credentials (search, filter, revoke), bulk issuance wizard, reports and analytics, branding and template settings, audit log, billing and usage.
Super-Admin: tenant list and detail, usage and quotas, system health and queues, global audit log, feature flags.
10.2 UX Requirements
• Fully responsive; accessible to WCAG 2.1 AA (keyboard navigation, labels, contrast).
• Tenant theming via CSS variables loaded at login.
• Optimistic updates where safe; skeleton loaders; clear job-progress indicators for long tasks.
• Dark mode (optional).
• Verification page is fast, minimal, mobile-first, and works without JavaScript for basic status display (server-rendered).
11. Security Requirements
• OWASP ASVS Level 2 as the target baseline.
• Input validation on every endpoint; output encoding; CSRF protection for cookie flows.
• File upload hardening: type sniffing, size limits, malware scan, random object keys.
• Secrets in environment or a secrets manager; HMAC keys versioned and rotatable.
• Rate limits: auth endpoints, public verification, AI generation.
• Verification page reveals minimal personal data by default; tenant can choose masked names.
• Dependency scanning and SAST in CI.
• Privacy: data export and deletion workflows, retention policy, IP hashing.
• Backups: nightly database dump, tested restore procedure.
12. Non-Functional Requirements
Area
Target
API latency
p95 under 300 ms for non-AI endpoints
Verification page
p95 under 200 ms, cacheable for 30 seconds with instant revoke invalidation
Availability (demo deployment)
99%
Scalability
Stateless API and workers, horizontal scaling behind a load balancer
Data isolation
Zero cross-tenant leaks, verified by automated tests
Test coverage
At least 80% on business logic; E2E on critical flows
Accessibility
WCAG 2.1 AA
Observability
Structured logs, traces for every request and job, alerting on queue backlog and error rate
13. Testing and DevOps
• Unit tests: grading logic, signature generation and validation, status machine, permission checks.
• Integration tests: API with a real PostgreSQL container, RLS cross-tenant attack tests, job pipelines.
• E2E tests: Playwright flows covering onboarding, AI question review, assessment, issuance, verification, revocation.
• AI evaluation: harness described in section 5.3, run in CI against fixtures with a mocked or low-cost model.
• PDF tests: snapshot tests (visual regression) of certificate templates; QR decode test confirming payload correctness.
• CI/CD: GitHub Actions: lint, type-check, test, build images, scan, deploy to staging.
• Environments: local (Docker Compose), staging, production demo.
• Seed data: script creating 3 tenants, sample programs, 200 learners, and credentials in all statuses for demos.
14. Delivery Roadmap
Phase
Scope
Duration (solo)
1. Foundation
Repo, Docker, auth, tenants, RLS, RBAC, audit log
2 weeks
2. Content and Assessments
Programs, modules, uploads, question bank, assessment runner
2 weeks
3. AI Layer
Ingestion, RAG generation, review queue, grading, evaluation harness
2 weeks
4. Credentials and PDF
Templates, QR signing, job queue, public verification, revocation
2 weeks
5. Reporting and Admin
Analytics, AI insights, PDF reports, super-admin console, bulk issuance
2 weeks
6. Hardening and Polish
Security pass, accessibility, E2E tests, docs, demo video, deployment
1 to 2 weeks
MVP cut (4 weeks): auth, one tenant plus tenant switching, programs, AI question generation with review, assessments, certificate PDF with QR, public verification, revocation.
15. Future Extensions
• SSO (SAML and OIDC) per tenant.
• Open Badges 3.0 and W3C Verifiable Credentials export.
• Blockchain or transparency-log anchoring of credential hashes.
• Learner-to-LinkedIn credential sharing.
• Webhooks and public API for tenants.
• Multi-language content and certificates.
• Proctoring integrations.
• Per-tenant dedicated databases for enterprise tier.
16. How This Project Demonstrates Your Skills
Skill Area
Evidence in the Project
System design
Multi-tenancy with RLS, async jobs, idempotency, key rotation
Backend
RBAC, REST/OpenAPI, transactions, background workers, audit trail
Frontend
Role-based UI, tenant theming, complex flows (review queue, assessment runner), accessibility
Applied AI
RAG with pgvector, structured output, grounding checks, human approval, evaluation harness, cost tracking
PDF engineering
Branded templates, charts, signed QR codes, bulk generation, integrity hashing
Security
Signed links, cross-tenant leak tests, upload hardening, privacy controls
DevOps
Docker, CI/CD, observability, seed data, staging deployment
Suggested demo script (5 minutes): create a tenant, upload a policy PDF, generate and approve questions, take an assessment as a learner, download the certificate, scan the QR with a phone, revoke the credential, rescan to show it is now revoked, and show the cross-tenant isolation test passing in CI.
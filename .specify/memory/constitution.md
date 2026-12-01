# CertiFlow Constitution

## Core Principles

### I. Tenant Isolation (NON-NEGOTIABLE)

- Every tenant-owned table MUST have a tenant ID and forced row-level security. The application
  role MUST NOT be able to bypass it. Nullable tenant IDs require explicit policies.
- Files, vector queries, cache keys, and jobs MUST be tenant-scoped.
- Every endpoint MUST be covered by an automated cross-tenant test and MUST fail closed.

Rationale: one leak ends trust in the platform.

### II. Verifiable Credentials

- Every credential MUST be backed by a recorded, finalized passing result.
- QR links MUST be signed, and missing or invalid signatures MUST be rejected.
- Status MUST be read live. Revocation MUST take effect for PDFs already downloaded.
- Routine key rotation MUST NOT invalidate issued credentials.

Rationale: an employer must be able to rely on the answer.

### III. Responsible AI

- AI-generated questions MUST be human-approved before learners see them and MUST cite sources.
- AI output MUST be schema-validated. Uploaded content MUST be treated as data, not instructions.
- Uncertain or failed AI grading MUST go to human review.
- Cohort-insight prompts MUST NOT contain personal data.
- Prompts MUST be versioned and evaluated in CI whenever they change.

Rationale: AI assists people and does not act unchecked.

### IV. Reliable Background Work

- Slow work MUST run in background jobs that are idempotent, retried at most 3 times, and dead-lettered.
- Work MUST NOT be lost between a committed transaction and its job, and MUST NOT create duplicates.

Rationale: bulk issuance must be safe to interrupt and repeat.

### V. Test-First Verification

- Each story's tests MUST be written before its implementation and MUST fail first.
- CI MUST run unit, integration (real PostgreSQL), security, and end-to-end tests.
- Business logic MUST have at least 80% coverage.

Rationale: security claims need repeatable evidence.

### VI. Privacy and Accountability

- Sign-ins, role changes, publishing, approvals, issuance, revocation, exports, impersonation, and
  tenant changes MUST be recorded in an append-only audit log.
- Erasure MUST cover stored files as well as records. A retention policy MUST be enforced.
- IP addresses MUST be stored only as keyed hashes. Secrets MUST NOT be committed or logged.

Rationale: the platform holds personal records used in regulated settings.

## Technical Constraints

- The stack is the one recorded in the feature plan. Changes MUST be recorded in research.md.
- The security baseline is OWASP ASVS Level 2. Primary journeys MUST meet WCAG 2.1 AA.
- Verification MUST show status without JavaScript.
- Downloads MUST use signed links that expire within 5 minutes.

## Development Workflow and Quality Gates

- Work MUST follow specify, plan, tasks, analyze, then implement.
- Implementation MUST NOT start while analysis reports a CRITICAL or HIGH finding.
- A story is done only when its independent test and all CI checks pass.

## Governance

- This constitution takes precedence over other project documents.
- Amendments MUST state the change, its rationale, and any migration, and be approved by the owner.
- Versions follow semantic versioning: MAJOR for removed or redefined principles, MINOR for added
  principles or material expansion, PATCH for clarification.
- Every plan and review MUST check compliance. Exceptions MUST be justified in Complexity Tracking.

**Version**: 1.0.0 | **Ratified**: 2026-12-01 | **Last Amended**: 2026-12-01

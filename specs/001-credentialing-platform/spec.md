# Feature Specification: CertiFlow Multi-Tenant Credentialing and Compliance Platform

**Feature Branch**: `001-credentialing-platform`

**Created**: 2026-12-01

**Status**: Draft

**Input**: User description (condensed; technology preferences are deferred to planning): "CertiFlow is an AI-powered, multi-tenant platform where organizations run a branded workspace to design assessments, issue verifiable credentials, and track compliance training, so employers and regulators can quickly confirm that a credential is authentic, current, and earned. Roles: learner, tenant admin, platform super-admin, and public verifier (no login). AI features: quiz questions grounded in uploaded documents, an adaptive tutor, and cohort insights, with validated outputs and human approval before anything is published. Branded certificates carry a tamper-proof QR code; revocation takes effect instantly; bulk issuance runs in the background."

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Issue a credential anyone can verify (Priority: P1)

A tenant admin issues a branded certificate to a learner who met a program's requirements. An employer or regulator scans its QR code and, without logging in, sees whether it is valid, expired, or revoked.

**Why this priority**: Trustworthy verification is the core business problem. Everything else feeds it.

**Independent Test**: With a seeded tenant and a learner marked eligible, issue a certificate, scan it, revoke it, and scan the same file again.

**Acceptance Scenarios**:

1. **Given** an eligible learner, **When** a credential is issued automatically or by the admin, **Then** a certificate with tenant branding, a unique credential ID, and a QR code becomes available to the learner.
2. **Given** a current credential, **When** anyone scans its QR code, **Then** they see "Valid", the issuer, and the issue date without logging in.
3. **Given** a certificate already downloaded, **When** the admin revokes it, **Then** scanning that same file shows "Revoked".
4. **Given** a credential past its expiry date, **When** it is scanned, **Then** the page shows "Expired".
5. **Given** an altered or invented verification link, **When** it is opened, **Then** the page says the credential cannot be verified and reveals no credential data.
6. **Given** a genuine link with its signature removed, **When** it is opened, **Then** it is rejected in the same way.
7. **Given** a certificate with a wrong name, **When** the admin corrects the name and reissues it, **Then** the old credential shows "Revoked" and a linked replacement has a new ID and the original dates.
8. **Given** a credential with an expiry date, **When** it is 60, 30, or 7 days from expiry, **Then** the learner receives exactly one reminder for that point.

---

### User Story 2 - Run an isolated, branded workspace (Priority: P1)

A super-admin creates a tenant and invites its first admin, who sets the branding and invites learners. No tenant can see or affect another tenant's data.

**Why this priority**: Organizations will not entrust learner records to the platform without isolation, and it cannot safely be added later.

**Independent Test**: Create two tenants with similar data and attempt every access path from one to the other.

**Acceptance Scenarios**:

1. **Given** two tenants, **When** a user of one requests a record of the other by its identifier, **Then** the response is the same as for a record that does not exist.
2. **Given** an admin changes the logo and colors, **When** a member of that tenant next loads the workspace, **Then** the new branding appears and other tenants are unaffected.
3. **Given** the same email registered in two tenants, **When** the person signs in to one, **Then** only that account, role, and data apply.
4. **Given** a learner, **When** they attempt an admin action, **Then** it is denied.
5. **Given** an admin in production without two-factor sign-in, **When** they sign in, **Then** they can only set it up.
6. **Given** a user with several sessions, **When** they revoke one or reset their password, **Then** that session, or every session respectively, stops working.
7. **Given** an approved erasure request, **When** it completes, **Then** the person's name is gone from records and stored files, and verification shows only the credential's status and non-personal details.
8. **Given** any event listed in FR-037, **When** it occurs, **Then** the affected user receives one email and one in-app notification.

---

### User Story 3 - Build a program and take its assessments (Priority: P1)

An admin builds a program of ordered modules with assessments. Learners enroll, take the assessments, and see their progress until they become eligible for a credential.

**Why this priority**: It establishes that a credential was earned, and works with manually written questions.

**Independent Test**: Publish a program with manual questions and take a learner from enrollment to eligibility.

**Acceptance Scenarios**:

1. **Given** a published program, **When** a learner completes every module and passes its assessment, **Then** they become eligible for its credential.
2. **Given** a learner below the pass mark, **When** attempts remain, **Then** they may retake it; **when** none remain, **Then** they are told to contact their admin.
3. **Given** partial completion, **When** the learner opens the dashboard, **Then** it shows completed modules, scores, and remaining requirements.
4. **Given** an interrupted attempt, **When** the learner returns within any time limit, **Then** saved answers are intact.
5. **Given** a failed attempt inside the cooldown or at the attempt limit, **When** the learner tries again, **Then** it is refused with the time or reason.
6. **Given** a bank with at least twice the attempt's question count, **When** a learner retakes, **Then** no question from the previous attempt appears.
7. **Given** a published program, **When** an admin enrolls a learner, **Then** it appears on that learner's dashboard.
8. **Given** a credential due for renewal, **When** the learner passes recertification, **Then** the new credential links to the previous one.

---

### User Story 4 - Generate grounded questions with human review (Priority: P2)

An admin uploads training material and requests draft questions. Each shows its source passage. The admin edits, approves, or rejects each one before learners can see it.

**Why this priority**: This is the main time-saver for admins, but programs can run without it.

**Independent Test**: Upload a known document, generate questions, and confirm that only approved ones reach a learner and each traces to its passage.

**Acceptance Scenarios**:

1. **Given** processed material, **When** the admin requests questions, **Then** drafts appear, each linked to the source passage it came from.
2. **Given** unapproved drafts, **When** a learner takes the assessment, **Then** none of them appear.
3. **Given** generated output that is malformed or has no traceable passage, **When** it is checked, **Then** it is discarded and never enters the review queue.
4. **Given** too little relevant material, **When** generation runs, **Then** fewer questions or none are produced, with an explanation.

---

### User Story 5 - Issue and deliver credentials in bulk (Priority: P2)

An admin selects a cohort and issues all its credentials at once, continuing other work while progress is shown.

**Why this priority**: Organizations certify cohorts. Single issuance already delivers the basic value.

**Independent Test**: Issue to 500 learners, interrupt processing midway, and confirm each ends with exactly one credential.

**Acceptance Scenarios**:

1. **Given** 500 eligible learners in a program set to admin confirmation, **When** bulk issuance starts, **Then** the admin gets immediate confirmation and can see counts of completed, pending, and failed items.
2. **Given** some items fail, **When** the batch ends, **Then** the others are unaffected and only the failures can be retried.
3. **Given** a batch is submitted twice or resumed after interruption, **When** it finishes, **Then** no learner has a duplicate credential.
4. **Given** a finished batch, **When** the admin downloads it, **Then** the archive holds every issued certificate and a summary that matches the batch.

---

### User Story 6 - Export compliance reports (Priority: P2)

An admin exports a branded, multi-page report with charts showing completion and credential status for an audit.

**Why this priority**: Compliance evidence is a key buying reason, but relies on data from earlier stories.

**Independent Test**: Export a report from seeded data and reconcile every total.

**Acceptance Scenarios**:

1. **Given** chosen programs and a date range, **When** the admin requests a report, **Then** it is produced in the background and offered for download.
2. **Given** a finished report, **When** its totals are compared with the tenant's records at the stated generation time, **Then** they match.
3. **Given** a download link past its lifetime, **When** it is opened, **Then** access is denied and an authorized user can request a new one.
4. **Given** a weekly or monthly schedule, **When** it falls due, **Then** one report is produced and its recipients are notified.
5. **Given** a learner with credentials, **When** they request a transcript, **Then** it lists all of their credentials and scores and no one else's.

---

### User Story 7 - Get targeted tutoring (Priority: P3)

After an assessment, a learner sees which topics they missed, what to review, and which module to take next.

**Why this priority**: It improves learning outcomes but is not needed to earn a credential.

**Independent Test**: Submit answers that are wrong on one known topic and check the recommendations.

**Acceptance Scenarios**:

1. **Given** wrong answers on a topic, **When** the learner opens their feedback, **Then** it recommends review material from that program covering the topic and suggests a next module.
2. **Given** the tutor is unavailable, **When** the learner finishes an assessment, **Then** scores and progress still work and the missing recommendations are explained.
3. **Given** a learner who answered everything correctly, **When** they open their feedback, **Then** it suggests the next module without remedial material.

---

### User Story 8 - Understand cohort performance (Priority: P3)

An admin reads a plain-language summary of how a cohort is doing, such as "78% of learners struggled with module 4, mostly on risk classification".

**Why this priority**: Valuable to admins, but the underlying figures are available without it.

**Independent Test**: Generate a summary from a seeded cohort and compare every figure with the calculated statistics.

**Acceptance Scenarios**:

1. **Given** a cohort with results, **When** the admin requests insights, **Then** every figure in the summary matches the calculated statistics shown with it.
2. **Given** fewer than 5 learners with results, **When** insights are requested, **Then** the system explains that there is too little data.
3. **Given** a generated summary, **When** the admin has not approved it, **Then** it cannot be included in a report.

---

### User Story 9 - Operate the platform (Priority: P3)

A super-admin manages tenants, billing tiers, and quotas, and monitors audit logs and system health.

**Why this priority**: Needed to run at scale. Early tenants can operate with default limits.

**Independent Test**: Assign a low quota to a tenant, reach it, and confirm that limits and audit entries behave as specified.

**Acceptance Scenarios**:

1. **Given** a tenant at its quota, **When** it attempts another limited action, **Then** the action is refused with the limit stated, and verification still works.
2. **Given** a suspended tenant, **When** its members sign in, **Then** access is refused, while its issued credentials remain verifiable.
3. **Given** a sensitive action by any role, **When** the audit log is searched, **Then** the actor, action, target, tenant, and time are shown.

### Edge Cases

- **Altered certificate**: a genuine QR code is copied onto a document bearing another person's name (see FR-024).
- **Signing secret replaced**: certificates issued earlier must remain verifiable after routine replacement.
- **Learner data erased**: verification must still report the credential's status without exposing the erased personal data.
- **Revoked and expired**: "Revoked" takes precedence.
- **Corrected name or mistaken issue**: the old credential is revoked and a replacement is issued with a new ID.
- **Unreadable upload**: encrypted, corrupt, image-only, oversized, or unsupported files are rejected with a reason.
- **Instructions hidden in uploads**: text in material that tries to direct the AI is treated only as content.
- **Source material deleted**: approved questions keep the passage they were based on.
- **Question edited mid-attempt**: learners finish with the version they started.
- **Quota reached mid-batch**: the whole batch is checked against the quota before it starts.
- **Verification record unavailable**: the page reports a temporary failure and never shows "Valid" by default.
- **Scanning abuse**: excessive requests to the verification page are throttled.

## Requirements *(mandatory)*

### Functional Requirements

**Tenancy and access**

- **FR-001**: System MUST associate every tenant-owned record with exactly one tenant and prevent cross-tenant reading or modification.
- **FR-002**: Tenant isolation MUST be enforced where data is stored, so that a mistake in application logic alone cannot expose another tenant's data. It MUST also cover files, AI retrieval, and background work.
- **FR-003**: System MUST support learner, tenant admin, and super-admin roles, and deny any action not granted to the acting role.
- **FR-004**: Learners MUST join a tenant by invitation, or by its join link when enabled; each account belongs to one tenant. Authentication is required for everything except verification, sign-up requests, and account-entry pages.
- **FR-005**: Tenant admins MUST be able to set a name, logo, and colors, applied to the workspace, certificates, and reports.
- **FR-006**: Tenant admins MUST be able to invite, enroll in a published program, and deactivate learners in their own tenant.

**Programs and assessments**

- **FR-007**: Tenant admins MUST be able to create, order, publish, and archive programs and modules, and manage the one assessment each program has, including manually written questions.
- **FR-008**: Admins MUST be able to set a pass mark, attempt limit, optional time limit, and optional credential validity period.
- **FR-009**: System MUST score objective answers by fixed rules and snapshot the questions, answers, and score of each attempt. AI may score short answers against a rubric; low-confidence or failed grading MUST await human review before a result is final.
- **FR-010**: Learners MUST be able to enroll in available programs, resume attempts, view progress, and download their own credentials.

**AI assistance**

- **FR-011**: Admins MUST be able to add PDF, DOCX, TXT, and web-page sources and see whether processing succeeded. Slides may be uploaded as PDF.
- **FR-012**: System MUST generate draft questions using only the tenant's own uploaded material, each linked to at least one source passage.
- **FR-013**: System MUST check every AI output against a defined structure and reject any that does not conform.
- **FR-014**: AI-generated questions MUST NOT be visible to learners until a tenant admin approves them. The approver, time, and any edits MUST be recorded.
- **FR-015**: System MUST analyze a learner's wrong answers and recommend review passages and a next module drawn only from that program's published content.
- **FR-016**: Tutor recommendations MUST be advisory and appear immediately, citing only published program content.
- **FR-017**: System MUST summarize cohort results in plain language using calculated statistics, reject summaries whose figures disagree, and require admin approval before sharing.
- **FR-018**: AI-generated content MUST be labeled as such. AI outages MUST NOT block objective scoring, issuance for finalized results, or verification; affected short answers await human review.

**Credentials and verification**

- **FR-019**: Each program MUST be set to issue automatically or on admin confirmation, singly or in bulk. Every credential MUST be backed by completed modules and a finalized passing result, and have a unique, non-guessable ID. If the credential quota is exhausted, the result MUST stand and issuance MUST be held until quota is available.
- **FR-020**: Each certificate MUST carry tenant branding, learner name, program, issue date, any expiry date, credential ID, and a QR code for a tamper-evident verification link.
- **FR-021**: System MUST reject any QR verification link with a missing, altered, or foreign signature. Lookup by typed credential ID MUST be a separate page that states the link was not verified.
- **FR-022**: Anyone MUST be able to view a credential's current status, issuer, and issue date without an account.
- **FR-023**: Admins MUST be able to revoke a credential with a reason. Verification MUST reflect this immediately, including for downloaded files. The reason MUST remain private to the tenant.
- **FR-024**: The public page MUST show the holder's full name by default, or a masked name if the tenant chooses, and allow a verifier to upload a PDF to confirm it is unaltered.
- **FR-025**: Verification MUST keep working for issued credentials when a tenant is suspended, over quota, or archived.

**Documents and background work**

- **FR-026**: System MUST generate certificates and multi-page compliance reports with charts as fixed-layout PDFs, without blocking other use of the platform.
- **FR-027**: Background work MUST show progress, retry temporary failures, report permanent ones, and never issue duplicates.
- **FR-028**: Stored files MUST be reachable only through time-limited links given to authorized users.

**Platform operations**

- **FR-029**: Super-admins MUST be able to create, suspend, reactivate, and archive tenants.
- **FR-030**: Super-admins MUST be able to assign fixed tiers with quotas for learners, credentials, storage, and AI use to tenants, and adjust a tenant's quotas. System MUST enforce those quotas.
- **FR-031**: Billing MUST be simulated through tier assignment and quotas. No payment is collected.
- **FR-032**: System MUST keep an audit log, not alterable by any role, of sign-ins, role changes, publishing, approvals, issuance, revocation, reissue, exports, impersonation, and tenant changes. Tenant admins see only their tenant's entries.
- **FR-033**: Super-admins MUST be able to view service availability, background work backlog, and failure rates. They MUST NOT view learner records except through explicitly audited access.
- **FR-034**: System MUST limit request rates for sign-in, public verification, uploads, and AI generation.

**Account lifecycle and renewal**

- **FR-035**: Users MUST be able to verify email, reset passwords, use two-factor sign-in (mandatory for admins in production), view and revoke sessions, and request data export or account deletion.
- **FR-036**: System MUST remind learners 60, 30, and 7 days before expiry, and link renewed credentials to the previous one.
- **FR-037**: System MUST notify users of invitations, enrollment, results, issuance, upcoming expiry, revocation, finished batches, and finished reports, by email and in the app.
- **FR-038**: System MUST enforce the FR-008 limits and retake cooldowns, and avoid questions from the previous attempt while the bank holds at least twice the attempt's question count.
- **FR-039**: Admins MUST be able to download a batch's certificates with a summary, learners MUST be able to obtain a transcript, and reports MUST be schedulable weekly or monthly.

### Key Entities

- **Tenant**: An organization, with branding, status, and tier. Owns all other tenant data.
- **User**: An account with one role in one tenant. Super-admins belong to no tenant.
- **Tier and Usage**: Limits available to a tenant and its consumption against them.
- **Program and Module**: Ordered training content with one assessment, drawn from the program's approved questions.
- **Source Document and Passage**: Uploaded material and the traceable extracts within it.
- **Question**: A versioned item with origin (manual or AI), review state, and source passages.
- **Enrollment and Attempt**: A learner's participation, answers, scores, and progress.
- **Recommendation and Insight**: AI guidance for a learner, and an AI summary for a cohort.
- **Credential**: A verifiable award linking learner and program, with ID, dates, status, and revocation details.
- **Generation Job**: Background work, with items, progress, and outcomes.
- **Report**: A compliance document with scope and generation time.
- **Audit Entry**: A permanent record of actor, action, target, tenant, and time.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: 95% of verifiers see a credential's status within 2 seconds of opening the scanned link.
- **SC-002**: Any check begun 5 seconds or more after revocation shows "Revoked", for 100% of credentials.
- **SC-003**: 100% of altered or invented verification links are rejected in testing.
- **SC-004**: Zero cross-tenant disclosures or changes occur in tests covering every access path and role.
- **SC-005**: Certificates for 500 learners are ready within 10 minutes, with no duplicates, while 95% of other user actions complete within 2 seconds.
- **SC-006**: 100% of AI-generated questions shown to learners have a recorded approver and source passage.
- **SC-007**: In a reviewed benchmark of at least 100 generated questions, 90% are judged supported by their cited passage.
- **SC-008**: 100% of figures in displayed cohort summaries match the calculated statistics.
- **SC-009**: A new admin can go from first sign-in to a published program with 10 reviewed questions in under 30 minutes.
- **SC-010**: 90% of first-time verifiers in usability testing correctly state a credential's status without help.
- **SC-011**: Compliance reports covering 1,000 learners are ready within 2 minutes, with all totals matching tenant records.
- **SC-012**: Public verification is available 99% of each month (demo deployment).

## Assumptions

- The initial release targets at least 100 tenants and 1,000 active learners per tenant.
- The interface is web-based, responsive, in English, and meets WCAG 2.1 AA for primary journeys. Native mobile apps are out of scope.
- Sign-in uses email and password. Organizational single sign-on is out of scope.
- Question types are single choice, multiple choice, true/false, and short answer. Long essays and proctoring are out of scope.
- Programs issue automatically unless set to admin confirmation. Credentials without a validity period do not expire.
- Uploads are limited to 25 MB and must contain selectable text. Reading scanned images is out of scope.
- Audit entries and credential verification records are kept for 7 years by default.
- Download links last 5 minutes by default.
- Custom domains, external learning-system integrations, and third-party credential-wallet standards are out of scope.
- CertiFlow supplies compliance evidence and does not itself guarantee conformity with any regulation.
- The platform depends on an external AI provider, email delivery, and durable file storage. Tenant content is not used to train the provider's models.
- The instructor role is deferred to v1.1. Tenant admins perform question and short-answer review in v1.

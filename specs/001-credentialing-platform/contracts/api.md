# API Contract

Base `/api/v1`; JSON; Zod-validated and OpenAPI-documented; lists use `?cursor=&limit=` (max 100). Errors are `{code, message, details}`. Cross-tenant IDs return the same 404 as missing IDs. Tenant is resolved from the subdomain, or `/t/{slug}` locally.

| Story | Access | Endpoints |
|-------|--------|-----------|
| Foundation | public/user | POST /auth/{login,refresh,logout} |
| US1 | admin/learner | GET /credentials, GET /credentials/{id}/download, POST /credentials/{id}/{revoke,reissue}, POST /attempts/{id}/issue, GET /attempts (awaiting issuance), GET /jobs/{id} |
| US1 | public | GET /public/verify/{publicId}?sig= (sig required), GET /public/lookup/{publicId} (unsigned, labeled, stricter limit), POST /public/verify/{publicId}/file-check?sig=; HTML: GET /v/{publicId}?sig= (sig required), GET /verify |
| US2 | public/user | POST /signup, /auth/accept-invite, /auth/verify-email, /auth/password/{forgot,reset}, /auth/2fa/{enable,confirm}, /auth/join/{token}; GET /me/sessions, DELETE /me/sessions/{id}; POST /me/privacy-requests; GET /me/notifications, POST /me/notifications/{id}/read |
| US2 | admin | GET/PATCH /settings/branding, GET/POST /users, PATCH /users/{id}, POST /invitations, POST /invitations/bulk, GET/POST /cohorts, PUT /cohorts/{id}/members, GET /audit-logs |
| US2 | super-admin | GET/POST /tenants |
| US3 | admin | GET/POST /programs, PATCH /programs/{id}, POST /programs/{id}/{publish,archive}, POST /programs/{id}/modules, POST /programs/{id}/enrollments, PATCH/DELETE /modules/{id}, GET/POST /questions, PATCH /questions/{id}, GET /grading, POST /grading/{attemptId} |
| US3 | learner | GET /me/enrollments, POST /enrollments, POST /enrollments/{id}/modules/{moduleId}/complete, POST /programs/{id}/attempts, GET /attempts/{id}, PUT /attempts/{id}/answers, POST /attempts/{id}/submit |
| US4 | admin | POST /programs/{id}/documents, GET /documents, DELETE /documents/{id}, POST /programs/{id}/questions/generate, POST /questions/{id}/{approve,reject} |
| US5 | admin | POST /credentials/bulk/preview, POST /credentials/bulk, GET /batches/{id}, POST /batches/{id}/retry, GET /batches/{id}/download |
| US6 | admin/learner | GET /reports/summary, POST /reports/export, GET /reports/{id}/download, POST /reports/schedule; GET /me/transcript |
| US7 | learner | POST /attempts/{id}/tutor-plan |
| US8 | admin | POST /reports/insights, PATCH /reports/insights/{id}, POST /reports/insights/{id}/approve |
| US9 | super-admin | PATCH /tenants/{id}, POST /tenants/{id}/{approve,suspend,reactivate,archive,impersonate}, GET /tenants/{id}/usage, POST /tenants/{id}/{export,deletion}, POST /ops/credentials/{publicId}/revoke, GET /ops/{queues,ai-usage,health,errors,audit-logs}, GET/PATCH /ops/feature-flags |

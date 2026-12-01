# Quickstart Validation

Prerequisites: Node.js 24, npm, Docker. Copy `.env.example` to `.env`.

```bash
npm ci
docker compose up -d
npm run db:migrate && npm run db:seed
npm run dev
npm test && npm run test:integration && npm run test:security && npm run test:e2e
npm run ai:eval
```

Expected end to end (automated by `e2e/demo.spec.ts`):

1. A super-admin creates a tenant; its admin accepts the invitation.
2. The admin uploads a policy PDF, then generates and approves questions.
3. A learner passes, and downloads the certificate.
4. Scanning its QR shows "Valid" with JavaScript disabled.
5. After revocation, the same QR shows "Revoked".
6. The cross-tenant suite passes for every registered endpoint.

/** Role-permission map from system-spec.md section 2.3. Anything not listed is denied. */
export const ROLES = ['learner', 'instructor', 'tenant_admin', 'super_admin'] as const;
export type Role = (typeof ROLES)[number];

export const ACTIONS = [
  'session.use',
  'enrollment.view_own',
  'enrollment.create_own',
  'attempt.take',
  'credential.view_own',
  'credential.view_any',
  'credential.download_own',
  'credential.download_any',
  'credential.issue',
  'credential.revoke',
  'program.manage',
  'document.upload',
  'question.generate',
  'question.approve',
  'grading.review',
  'learner.manage',
  'branding.manage',
  'report.export',
  'audit.view_tenant',
  'audit.view_all',
  'tenant.manage',
  'ops.view',
] as const;
export type Action = (typeof ACTIONS)[number];

const GRANTS: ReadonlyMap<Role, ReadonlySet<Action>> = new Map<Role, ReadonlySet<Action>>([
  [
    'learner',
    new Set<Action>([
      'session.use',
      'enrollment.view_own',
      'enrollment.create_own',
      'attempt.take',
      'credential.view_own',
      'credential.download_own',
    ]),
  ],
  // Deferred to v1.1 (R17). Holding no permission also means an instructor cannot sign in.
  ['instructor', new Set<Action>()],
  [
    'tenant_admin',
    new Set<Action>([
      'session.use',
      'credential.view_any',
      'credential.download_any',
      'credential.issue',
      'credential.revoke',
      'program.manage',
      'document.upload',
      'question.generate',
      'question.approve',
      'grading.review',
      'learner.manage',
      'branding.manage',
      'report.export',
      'audit.view_tenant',
    ]),
  ],
  // May revoke in an emergency but never issue (R13).
  [
    'super_admin',
    new Set<Action>([
      'session.use',
      'credential.revoke',
      'tenant.manage',
      'audit.view_all',
      'ops.view',
    ]),
  ],
]);

export function can(role: Role, action: Action): boolean {
  return GRANTS.get(role)?.has(action) ?? false;
}

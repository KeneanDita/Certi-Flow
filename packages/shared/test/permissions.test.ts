import { describe, expect, it } from 'vitest';
import { ACTIONS, can, ROLES, type Action, type Role } from '../src/index.js';

// Written out independently of the implementation, from system-spec.md section 2.3 and FR-003.
const granted: Record<Role, Action[]> = {
  learner: [
    'session.use',
    'enrollment.view_own',
    'enrollment.create_own',
    'attempt.take',
    'credential.view_own',
    'credential.download_own',
  ],
  instructor: [],
  tenant_admin: [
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
  ],
  super_admin: ['session.use', 'credential.revoke', 'tenant.manage', 'audit.view_all', 'ops.view'],
};

describe('permission matrix', () => {
  for (const role of ROLES) {
    for (const action of ACTIONS) {
      const expected = granted[role].includes(action);
      it(`${role} ${expected ? 'may' : 'may not'} ${action}`, () => {
        expect(can(role, action)).toBe(expected);
      });
    }
  }

  it('covers every role and has no action that nobody holds', () => {
    expect(Object.keys(granted).sort()).toEqual([...ROLES].sort());
    for (const action of ACTIONS) expect(ROLES.some((r) => can(r, action))).toBe(true);
  });

  it('denies unknown roles, unknown actions, and inherited property names', () => {
    expect(can('root' as Role, 'session.use')).toBe(false);
    expect(can('tenant_admin', 'nope' as Action)).toBe(false);
    expect(can('__proto__' as Role, 'session.use')).toBe(false);
    expect(can('constructor' as Role, 'session.use')).toBe(false);
  });

  it('lets a super-admin revoke but never issue (R13)', () => {
    expect(can('super_admin', 'credential.revoke')).toBe(true);
    expect(can('super_admin', 'credential.issue')).toBe(false);
  });
});

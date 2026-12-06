import { describe, expect, it } from 'vitest';
import { hasPermission, parseUserRole } from '../rbac';

describe('RBAC permission matrix', () => {
  it('defaults unknown roles to least-privilege viewer', () => {
    expect(parseUserRole('superadmin')).toBe('viewer');
    expect(parseUserRole(null)).toBe('viewer');
    expect(parseUserRole('admin')).toBe('admin');
  });

  it('restricts viewer to read-only access', () => {
    expect(hasPermission('viewer', 'ticket:read')).toBe(true);
    expect(hasPermission('viewer', 'ticket:triage')).toBe(false);
    expect(hasPermission('viewer', 'ticket:approve_reply')).toBe(false);
    expect(hasPermission('viewer', 'webhook:dispatch')).toBe(false);
  });

  it('allows agent to triage and approve replies but not override severity or dispatch webhooks', () => {
    expect(hasPermission('agent', 'ticket:create')).toBe(true);
    expect(hasPermission('agent', 'ticket:triage')).toBe(true);
    expect(hasPermission('agent', 'ticket:approve_reply')).toBe(true);
    expect(hasPermission('agent', 'ticket:override_severity')).toBe(false);
    expect(hasPermission('agent', 'webhook:dispatch')).toBe(false);
  });

  it('grants admin full workspace permissions', () => {
    expect(hasPermission('admin', 'ticket:override_severity')).toBe(true);
    expect(hasPermission('admin', 'webhook:dispatch')).toBe(true);
    expect(hasPermission('admin', 'workspace:reset')).toBe(true);
  });
});

import type { UserRole } from './types';

export type Permission =
  | 'ticket:read'
  | 'ticket:create'
  | 'ticket:triage'
  | 'ticket:approve_reply'
  | 'ticket:resolve'
  | 'ticket:override_severity'
  | 'webhook:dispatch'
  | 'workspace:reset';

const ROLE_PERMISSIONS: Record<UserRole, ReadonlySet<Permission>> = {
  viewer: new Set<Permission>(['ticket:read']),
  agent: new Set<Permission>([
    'ticket:read',
    'ticket:create',
    'ticket:triage',
    'ticket:approve_reply',
    'ticket:resolve',
  ]),
  admin: new Set<Permission>([
    'ticket:read',
    'ticket:create',
    'ticket:triage',
    'ticket:approve_reply',
    'ticket:resolve',
    'ticket:override_severity',
    'webhook:dispatch',
    'workspace:reset',
  ]),
};

export function parseUserRole(raw: string | null | undefined): UserRole {
  if (raw === 'admin' || raw === 'agent' || raw === 'viewer') return raw;
  return 'viewer';
}

export function hasPermission(role: UserRole, permission: Permission): boolean {
  return ROLE_PERMISSIONS[role].has(permission);
}

export function listPermissions(role: UserRole): Permission[] {
  return Array.from(ROLE_PERMISSIONS[role]);
}

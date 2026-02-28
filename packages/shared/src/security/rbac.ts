export type Role = 'OWNER' | 'ADMIN' | 'AGENT' | 'VIEWER' | 'SERVICE_ACCOUNT';

export type Permission =
  | 'telemetry:read'
  | 'telemetry:ingest'
  | 'tickets:read'
  | 'tickets:write'
  | 'kb:read'
  | 'kb:write'
  | 'webhooks:read'
  | 'webhooks:write'
  | 'audit:read'
  | 'users:write'
  | 'tenant:delete'
  | 'ai:triage';

const ROLE_PERMISSIONS: Record<Role, ReadonlySet<Permission>> = {
  OWNER: new Set<Permission>([
    'telemetry:read',
    'telemetry:ingest',
    'tickets:read',
    'tickets:write',
    'kb:read',
    'kb:write',
    'webhooks:read',
    'webhooks:write',
    'audit:read',
    'users:write',
    'tenant:delete',
    'ai:triage',
  ]),
  ADMIN: new Set<Permission>([
    'telemetry:read',
    'telemetry:ingest',
    'tickets:read',
    'tickets:write',
    'kb:read',
    'kb:write',
    'webhooks:read',
    'webhooks:write',
    'audit:read',
    'users:write',
    'ai:triage',
  ]),
  AGENT: new Set<Permission>([
    'telemetry:read',
    'tickets:read',
    'tickets:write',
    'kb:read',
    'webhooks:read',
    'ai:triage',
  ]),
  VIEWER: new Set<Permission>(['telemetry:read', 'tickets:read', 'kb:read', 'webhooks:read']),
  SERVICE_ACCOUNT: new Set<Permission>(['telemetry:ingest', 'tickets:write']),
};

export function getPermissionsForRole(role: Role): ReadonlySet<Permission> {
  return ROLE_PERMISSIONS[role];
}

export function hasPermission(role: Role, permission: Permission): boolean {
  return ROLE_PERMISSIONS[role].has(permission);
}

export function hasAllPermissions(role: Role, permissions: readonly Permission[]): boolean {
  const granted = ROLE_PERMISSIONS[role];
  return permissions.every((perm) => granted.has(perm));
}

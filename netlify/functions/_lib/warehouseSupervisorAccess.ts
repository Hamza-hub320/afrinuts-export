export function normalizedSupervisorBusinessRoles(value: unknown): string[] {
    const roles = Array.isArray(value) ? value : typeof value === 'string' ? value.split(',') : [];
    return [...new Set(roles.filter((role): role is string => typeof role === 'string')
        .map(role => role.trim().toUpperCase().replace(/[ -]+/g, '_')).filter(Boolean))];
}

export function hasNdcSupervisorAccess(role: unknown, businessRoles: unknown): boolean {
    if (role !== 'SUPERVISOR') return false;
    const roles = normalizedSupervisorBusinessRoles(businessRoles);
    return roles.includes('NDC_SUPERVISOR') && !roles.includes('FIELD_SUPERVISOR');
}

export function canConfirmWarehouse(role: unknown, businessRoles: unknown): boolean {
    if (role === 'SUPERVISOR') return hasNdcSupervisorAccess(role, businessRoles);
    return ['OWNER', 'CEO', 'MANAGER', 'OPERATOR', 'FORKLIFT_OPERATOR'].includes(String(role));
}

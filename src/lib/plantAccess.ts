export function canViewPlant(role: unknown, businessRoles: unknown = []): boolean {
    return canViewPlantManagement(role, businessRoles) || role === 'COMPLIANCE_OFFICER';
}

export function canViewPlantManagement(role: unknown, businessRoles: unknown = []): boolean {
    if (role === 'OWNER' || role === 'CEO') return true;
    if (role !== 'MANAGER' || !Array.isArray(businessRoles)) return false;
    return businessRoles.some(value => typeof value === 'string' && ['COO', 'CFO'].includes(value));
}

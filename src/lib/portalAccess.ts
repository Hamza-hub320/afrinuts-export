export type PortalRole = string | null | undefined;

export function normalizedBusinessRoles(value: unknown): string[] {
    const roles = Array.isArray(value) ? value : typeof value === 'string' ? value.split(',') : [];
    return [...new Set(roles.filter((role): role is string => typeof role === 'string')
        .map(role => role.trim().toUpperCase().replace(/[ -]+/g, '_')).filter(Boolean))];
}

export function portalFinanceCapacity(role: PortalRole, businessRoles: unknown): 'CEO' | 'CFO' | 'COMMERCIAL_DIRECTOR' | null {
    if (role === 'OWNER' || role === 'CEO') return 'CEO';
    if (role !== 'MANAGER') return null;
    const roles = normalizedBusinessRoles(businessRoles);
    if (roles.includes('CFO')) return 'CFO';
    return roles.includes('COMMERCIAL_DIRECTOR') ? 'COMMERCIAL_DIRECTOR' : null;
}

export function canManageBuyerManagement(role: PortalRole, businessRoles: unknown): boolean {
    return portalFinanceCapacity(role, businessRoles) !== null;
}

export function canDeleteBuyer(role: PortalRole): boolean {
    return role === 'OWNER' || role === 'CEO';
}

export function canViewFinancials(role: PortalRole, businessRoles: unknown, investorTier?: string | null): boolean {
    return (role === 'INVESTOR' && ['NDA_SIGNED', 'INVESTED'].includes(investorTier || '')) || ['CEO', 'CFO'].includes(portalFinanceCapacity(role, businessRoles) || '');
}

export function canViewInvestor(role: PortalRole): boolean {
    return role === 'INVESTOR' || role === 'OWNER' || role === 'CEO';
}

export function canViewPlantManagement(role: PortalRole, businessRoles: unknown): boolean {
    if (role === 'OWNER' || role === 'CEO') return true;
    if (role !== 'MANAGER') return false;
    return normalizedBusinessRoles(businessRoles).some(value => ['COO', 'CFO', 'NDC_MANAGER'].includes(value));
}

export function canViewPortalPath(path: string, role: PortalRole, businessRoles: unknown, investorTier?: string | null): boolean {
    if (role === 'SUPERVISOR') return false;
    if (path === '/dashboard/buyers') return canManageBuyerManagement(role, businessRoles);
    if (path === '/dashboard/financials') return canViewFinancials(role, businessRoles, investorTier);
    if (path === '/investor') return canViewInvestor(role);
    if (path === '/dashboard/plant') return canViewPlantManagement(role, businessRoles) || role === 'COMPLIANCE_OFFICER';
    return true;
}

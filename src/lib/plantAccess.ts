import { canViewPlantManagement as sharedCanViewPlantManagement } from './portalAccess';

export function canViewPlant(role: unknown, businessRoles: unknown = []): boolean {
    return canViewPlantManagement(role, businessRoles) || role === 'COMPLIANCE_OFFICER';
}

export function canViewPlantManagement(role: unknown, businessRoles: unknown = []): boolean {
    return sharedCanViewPlantManagement(typeof role === 'string' ? role : undefined, businessRoles);
}

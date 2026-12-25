function normalizeBusinessRoles(value) {
    const entries = Array.isArray(value) ? value : typeof value === 'string' ? value.split(',') : [];
    return [...new Set(entries.filter(x => typeof x === 'string').map(x => x.trim().toUpperCase().replace(/[ -]+/g, '_')).filter(Boolean))];
}
function financialSummaryCapacity(user) {
    if (!user || user.isActive === false) return null;
    const role = String(user.role || '');
    if (role === 'OWNER' || role === 'CEO') return 'CEO';
    if (role !== 'MANAGER') return null;
    return normalizeBusinessRoles(user.businessRoles).includes('CFO') ? 'CFO' : null;
}
function canReadFinancialSummaries(user) { return financialSummaryCapacity(user) !== null; }
module.exports = { normalizeBusinessRoles, financialSummaryCapacity, canReadFinancialSummaries };

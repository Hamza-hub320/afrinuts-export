function normalizeBusinessRoles(value) {
    const entries = Array.isArray(value) ? value : typeof value === 'string' ? value.split(',') : [];
    return [...new Set(entries.filter(x => typeof x === 'string').map(x => x.trim().toUpperCase().replace(/[ -]+/g, '_')).filter(Boolean))];
}
module.exports = { normalizeBusinessRoles };

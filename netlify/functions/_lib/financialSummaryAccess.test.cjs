const test = require('node:test');
const assert = require('node:assert/strict');
const { financialSummaryCapacity, canReadFinancialSummaries } = require('./roles.cjs');

test('only Owner, CEO and Manager with stored CFO capacity can read financial summaries', () => {
    assert.equal(financialSummaryCapacity({ role: 'OWNER' }), 'CEO');
    assert.equal(financialSummaryCapacity({ role: 'CEO' }), 'CEO');
    assert.equal(financialSummaryCapacity({ role: 'MANAGER', businessRoles: ['CFO'] }), 'CFO');
    for (const user of [
        { role: 'MANAGER' },
        { role: 'MANAGER', businessRoles: ['COMMERCIAL_DIRECTOR'] },
        { role: 'MANAGER', businessRoles: ['FARM_DIRECTOR'] },
        { role: 'MANAGER', businessRoles: ['NDC_MANAGER'] },
        { role: 'COMPLIANCE_OFFICER' }, { role: 'WORKER' }, { role: 'INVESTOR' },
        { role: 'MANAGER', businessRoles: ['CFO'], isActive: false },
    ]) assert.equal(financialSummaryCapacity(user), null, JSON.stringify(user));
    assert.equal(canReadFinancialSummaries({ role: 'MANAGER', businessRoles: 'cfo' }), true);
});

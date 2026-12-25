const test = require('node:test');
const assert = require('node:assert/strict');
const { financialSummaryCapacity, canReadFinancialSummaries, canReadInvestorFinancialSummary } = require('./roles.cjs');
const { buildInvestorFinancialSummary } = require('./investorFinancialSummary.cjs');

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

test('investor tiers can read aggregates only, never the raw summary doors', () => {
    for (const tier of ['NDA_SIGNED', 'INVESTED']) {
        const user = { role: 'INVESTOR', investorTier: tier };
        assert.equal(canReadFinancialSummaries(user), false);
        assert.equal(canReadInvestorFinancialSummary(user), true);
    }
    assert.equal(canReadInvestorFinancialSummary({ role: 'INVESTOR', investorTier: 'PROSPECT' }), false);
    assert.equal(canReadInvestorFinancialSummary({ role: 'MANAGER' }), false);
    assert.equal(canReadInvestorFinancialSummary({ role: 'MANAGER', businessRoles: ['COMMERCIAL_DIRECTOR'] }), false);
});

test('investor aggregate excludes SIM and contains no row-identifying data', () => {
    const summary = buildInvestorFinancialSummary([
        { totalAmount: 1000, supplierId: 10, quality: 'PREMIUM', buyer: 'Private Buyer', batchId: 'LOT-1', harvestDate: 1735689600000 },
        { totalAmount: 250, supplierId: 22, supplierName: 'Private Supplier', quality: 'STANDARD', buyer: 'Other Buyer', createdAt: 1735689600000 },
        { totalAmount: 999999, isSimulation: true, buyer: 'SIM Buyer' },
    ], [
        { amount: 200, category: 'OPERATIONS', buyer: 'Private Buyer', date: 1735689600000 },
        { amount: 999999, simulation: true, category: 'SIM' },
    ]);
    assert.equal(summary.totalRevenue, 1250);
    assert.equal(summary.totalExpenses, 200);
    assert.equal(summary.netProfit, 1050);
    assert.deepEqual(summary.revenueBySource, { ownFarm: 1000, suppliers: 250, supplierCount: 1 });
    assert.equal(summary.expensesByCategory.OPERATIONS, 200);
    assert.equal(Object.hasOwn(summary, 'revenues'), false);
    assert.equal(Object.hasOwn(summary, 'expenses'), false);
    const serialized = JSON.stringify(summary);
    for (const secret of ['Private Buyer', 'Private Supplier', 'LOT-1', 'buyer', 'supplierName', 'batchId']) {
        assert.equal(serialized.includes(secret), false);
    }
});

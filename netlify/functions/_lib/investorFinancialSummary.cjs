function isSimulation(record) {
    return record?.isSimulation === true || record?.simulation === true
        || String(record?.environment || '').toUpperCase() === 'SIMULATION'
        || /^SIM(?:\s|[-_]|$)/i.test(String(record?.buyerName || ''));
}

function buildInvestorFinancialSummary(revenues, expenses) {
    const realRevenue = revenues.filter(row => !isSimulation(row));
    const realExpenses = expenses.filter(row => !isSimulation(row));
    const totalRevenue = realRevenue.reduce((sum, row) => sum + (Number(row.totalAmount) || 0), 0);
    const totalExpenses = realExpenses.reduce((sum, row) => sum + (Number(row.amount) || 0), 0);
    const monthly = new Map();
    for (const row of realRevenue) {
        const raw = Number(row.harvestDate || row.createdAt || 0);
        if (!raw) continue;
        const date = new Date(raw);
        if (Number.isNaN(date.getTime())) continue;
        const month = `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`;
        const value = monthly.get(month) || { month, revenue: 0, expenses: 0 };
        value.revenue += Number(row.totalAmount) || 0;
        monthly.set(month, value);
    }
    const expensesByCategory = {};
    for (const row of realExpenses) {
        const category = String(row.category || 'Other');
        expensesByCategory[category] = (expensesByCategory[category] || 0) + (Number(row.amount) || 0);
        const raw = Number(row.date || row.createdAt || 0);
        if (raw) {
            const date = new Date(raw);
            if (!Number.isNaN(date.getTime())) {
                const month = `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`;
                const value = monthly.get(month) || { month, revenue: 0, expenses: 0 };
                value.expenses += Number(row.amount) || 0;
                monthly.set(month, value);
            }
        }
    }
    const revenueBySource = realRevenue.reduce((result, row) => {
        const own = Number(row.supplierId) === 10;
        result[own ? 'ownFarm' : 'suppliers'] += Number(row.totalAmount) || 0;
        if (!own && row.supplierId != null) result._supplierIds.add(String(row.supplierId));
        return result;
    }, { ownFarm: 0, suppliers: 0, supplierCount: 0, _supplierIds: new Set() });
    revenueBySource.supplierCount = revenueBySource._supplierIds.size;
    delete revenueBySource._supplierIds;
    const qualityCounts = {};
    for (const row of realRevenue) {
        const quality = String(row.quality || 'Unspecified');
        qualityCounts[quality] = (qualityCounts[quality] || 0) + 1;
    }
    const netProfit = totalRevenue - totalExpenses;
    return {
        totalRevenue, totalExpenses, netProfit,
        profitMargin: totalRevenue > 0 ? (netProfit / totalRevenue) * 100 : 0,
        monthly: [...monthly.values()].sort((a, b) => a.month.localeCompare(b.month)),
        expensesByCategory, revenueBySource, qualityCounts,
    };
}

module.exports = { buildInvestorFinancialSummary };

const admin = require('firebase-admin');
const { canReadFinancialSummaries, canReadAccountingLedger, canReadInvestorFinancialSummary } = require('./_lib/roles.cjs');
const { buildInvestorFinancialSummary } = require('./_lib/investorFinancialSummary.cjs');

// Initialize Firebase Admin only once
if (!admin.apps.length) {
    admin.initializeApp({
        credential: admin.credential.cert({
            projectId: process.env.FIREBASE_PROJECT_ID,
            privateKey: process.env.FIREBASE_PRIVATE_KEY.replace(/\\n/g, '\n'),
            clientEmail: process.env.FIREBASE_CLIENT_EMAIL,
        }),
    });
}

const db = admin.firestore();

// CORS headers for all responses
const headers = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Content-Type': 'application/json',
};

exports.handler = async (event, context) => {
    // Handle preflight OPTIONS request
    if (event.httpMethod === 'OPTIONS') {
        return { statusCode: 204, headers, body: '' };
    }

    // Public homepage door: exposes aggregate farm counts only, never block records.
    const { action, farmId } = JSON.parse(event.body || '{}');

    // For public stats (no auth required)
    if (action === 'getPublicFarmStats') {
        try {
            const blocksSnapshot = await db.collection('farms').doc('1').collection('blocks').get();

            const blocks = [];
            blocksSnapshot.forEach(doc => blocks.push({ id: doc.id, ...doc.data() }));

            const harvestedBlocks = blocks.filter(b => b.status === 'HARVESTED').length;
            const seedlingBlocks = blocks.filter(b => b.status === 'SEEDLING').length;
            const plantedBlocks = blocks.filter(b => b.status === 'PLANTED').length;
            const activeBlocks = blocks.filter(b =>
                b.status === 'SEEDLING' || b.status === 'CLEARED' || b.status === 'PLOWED' || b.status === 'PLANTED' || b.status === 'HARVESTED'
            ).length;
            const totalTreesPlanted = (seedlingBlocks + plantedBlocks + harvestedBlocks) * 100;
            const aliveTrees = blocks.reduce((sum, b) => {
                const rate = b.survivalRate || 0;
                return sum + Math.round(rate * 100 / 100);
            }, 0);

            return {
                statusCode: 200,
                headers,
                body: JSON.stringify({
                    success: true,
                    stats: {
                        totalBlocks: blocks.length,
                        seedlingBlocks: seedlingBlocks,
                        activeBlocks: activeBlocks,
                        harvestedBlocks: harvestedBlocks,
                        plantedBlocks: plantedBlocks,
                        totalTreesPlanted: totalTreesPlanted,
                        aliveTrees: aliveTrees,
                        survivalRate: (seedlingBlocks + plantedBlocks + harvestedBlocks) > 0
                            ? blocks.filter(b => b.status === 'SEEDLING' || b.status === 'PLANTED' || b.status === 'HARVESTED')
                            .reduce((sum, b) => sum + (b.survivalRate || 0), 0) / (seedlingBlocks + plantedBlocks + harvestedBlocks)
                            : 0,
                    },
                }),
            };
        } catch (error) {
            console.error('Public farm stats error:', error);
            return {
                statusCode: 500,
                headers,
                body: JSON.stringify({ success: false, error: error.message }),
            };
        }
    }

    // For authenticated requests - verify token
    const authHeader = event.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
        return {
            statusCode: 401,
            headers,
            body: JSON.stringify({ success: false, error: 'Unauthorized - No token provided' }),
        };
    }

    const idToken = authHeader.split(' ')[1];

    try {
        const decodedToken = await admin.auth().verifyIdToken(idToken);
        const userDoc = await db.collection('users').doc(decodedToken.uid).get();
        if (!userDoc.exists || userDoc.data()?.isActive === false) {
            return { statusCode: 403, headers, body: JSON.stringify({ success: false, error: 'not_authorized' }) };
        }
        const userData = userDoc.data() || {};
        const userRole = userData.role || '';
        const actorFarmId = String(userData.farmId ?? '1');
        if (farmId && String(farmId) !== actorFarmId) {
            return { statusCode: 403, headers, body: JSON.stringify({ success: false, error: 'not_authorized' }) };
        }
        const investorTier = userData.investorTier || null;
        const isInternalRole = ['OWNER', 'CEO', 'COMPLIANCE_OFFICER', 'MANAGER', 'FIELD_OFFICER'].includes(userRole);
        const canReadInvestorMonitoring = userRole === 'INVESTOR' && investorTier === 'NDA_SIGNED';
        const canReadInvestorPortalData = isInternalRole || (userRole === 'INVESTOR' && (investorTier === 'NDA_SIGNED' || investorTier === 'INVESTED'));
        const canReadSummaries = canReadFinancialSummaries(userData);

        if (action === 'getAccountingLedger') {
            if (!canReadAccountingLedger(userData)) return { statusCode: 403, headers, body: JSON.stringify({ success: false, error: 'Accounting ledger is available to Owner, CEO and CFO capacities only.' }) };
            const [accountsSnap, entriesSnap] = await Promise.all([
                db.collection('farms').doc(actorFarmId).collection('accounts').get(),
                db.collection('farms').doc(actorFarmId).collection('journal_entries').get(),
            ]);
            return { statusCode: 200, headers, body: JSON.stringify({ success: true,
                accounts: accountsSnap.docs.map(doc => ({ id: doc.id, ...doc.data() })),
                entries: entriesSnap.docs.map(doc => ({ id: doc.id, ...doc.data() })),
            }) };
        }

        // Farm summary is available to internal roles and NDA-signed or invested investors.
        if (action === 'getFarmSummary' && canReadInvestorPortalData) {
            const farmDoc = await db.collection('farms').doc(actorFarmId).get();
            const blocksSnapshot = await db.collection('farms').doc(actorFarmId).collection('blocks').get();

            const blocks = [];
            blocksSnapshot.forEach(doc => blocks.push({ id: doc.id, ...doc.data() }));

            const plantedBlocks = blocks.filter(b => b.status === 'PLANTED').length;
            const seedlingBlocks = blocks.filter(b => b.status === 'SEEDLING').length;
            const aliveTrees = blocks.reduce((sum, b) => sum + (b.survivalRate || 0), 0);

            return {
                statusCode: 200,
                headers,
                body: JSON.stringify({
                    success: true,
                    farm: farmDoc.data(),
                    stats: {
                        totalBlocks: blocks.length,
                        seedlingBlocks: seedlingBlocks,
                        plantedBlocks: plantedBlocks,
                        totalTrees: blocks.length * 100,
                        aliveTrees: aliveTrees,
                        survivalRate: (aliveTrees / (blocks.length * 100)) * 100,
                    },
                }),
            };
        }

        // Get Tasks - accessible by internal roles and NDA-signed investors only.
        if (action === 'getTasks' && (isInternalRole || canReadInvestorMonitoring)) {
            const tasksSnapshot = await db.collection('farms').doc(actorFarmId).collection('tasks').get();
            const tasks = [];
            tasksSnapshot.forEach(doc => tasks.push({ id: doc.id, ...doc.data() }));

            return {
                statusCode: 200,
                headers,
                body: JSON.stringify({ success: true, tasks }),
            };
        }

        // Get Assignments - accessible by internal roles and NDA-signed investors only.
        if (action === 'getAssignments' && (isInternalRole || canReadInvestorMonitoring)) {
            try {
                const assignmentsSnapshot = await db.collection('farms')
                    .doc(actorFarmId)
                    .collection('task_assignments')
                    .orderBy('assignedAt', 'desc')
                    .get();

                const assignments = [];
                assignmentsSnapshot.forEach(doc => assignments.push({ id: doc.id, ...doc.data() }));

                return {
                    statusCode: 200,
                    headers,
                    body: JSON.stringify({ success: true, assignments }),
                };
            } catch (error) {
                // If collection doesn't exist yet, return empty
                console.log('Assignments query error (may not exist yet):', error.message);
                return {
                    statusCode: 200,
                    headers,
                    body: JSON.stringify({ success: true, assignments: [] }),
                };
            }
        }

        // Get Blocks - accessible by internal roles and NDA-signed or invested investors.
        if (action === 'getBlocks' && canReadInvestorPortalData) {
            const blocksSnapshot = await db.collection('farms').doc(actorFarmId).collection('blocks').get();
            const blocks = [];
            blocksSnapshot.forEach(doc => blocks.push({ id: doc.id, ...doc.data() }));

            return {
                statusCode: 200,
                headers,
                body: JSON.stringify({ success: true, blocks }),
            };
        }

        // Revenue rows are chief-only. Investor tiers use the aggregate-only action below.
        if (action === 'getRevenueSummary' && canReadSummaries) {
            const revenuesSnapshot = await db.collection('farms').doc(actorFarmId).collection('revenues').get();
            const revenues = [];
            revenuesSnapshot.forEach(doc => revenues.push({ id: doc.id, ...doc.data() }));

            const totalRevenue = revenues.reduce((sum, r) => sum + (r.totalAmount || 0), 0);

            return {
                statusCode: 200,
                headers,
                body: JSON.stringify({ success: true, revenues, totalRevenue }),
            };
        }

        // Expense rows are chief-only. Investor tiers use the aggregate-only action below.
        if (action === 'getExpenseSummary' && canReadSummaries) {
            const expensesSnapshot = await db.collection('farms').doc(actorFarmId).collection('expenses').get();
            const expenses = [];
            expensesSnapshot.forEach(doc => expenses.push({ id: doc.id, ...doc.data() }));

            const totalExpenses = expenses.reduce((sum, e) => sum + (e.amount || 0), 0);

            return {
                statusCode: 200,
                headers,
                body: JSON.stringify({ success: true, expenses, totalExpenses }),
            };
        }

        if (action === 'getInvestorFinancialSummary' && canReadInvestorFinancialSummary(userData)) {
            const farmRef = db.collection('farms').doc(actorFarmId);
            const [revenuesSnapshot, expensesSnapshot] = await Promise.all([
                farmRef.collection('revenues').get(), farmRef.collection('expenses').get(),
            ]);
            const summary = buildInvestorFinancialSummary(
                revenuesSnapshot.docs.map(doc => doc.data()),
                expensesSnapshot.docs.map(doc => doc.data()),
            );
            return { statusCode: 200, headers, body: JSON.stringify({ success: true, summary }) };
        }

        return {
            statusCode: 403,
            headers,
            body: JSON.stringify({ success: false, error: 'Insufficient permissions for action: ' + action }),
        };
    } catch (error) {
        console.error('FarmData function error:', error);
        return {
            statusCode: 500,
            headers,
            body: JSON.stringify({ success: false, error: error.message }),
        };
    }
};

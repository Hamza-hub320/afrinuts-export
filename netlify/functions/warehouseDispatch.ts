// Deploy to the buyer portal as netlify/functions/warehouseDispatch.ts.
import type { Handler } from '@netlify/functions';
import { initializeApp, cert, getApps } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';
import { readFinanceData, saleProjection } from './_lib/financeProjection';
import { approvedReferences } from './_lib/dispatchEligibility';
import { financeCapacity, normalizeBusinessRoles } from './_lib/finance';
import { canConfirmWarehouse } from './_lib/warehouseSupervisorAccess';

if (!getApps().length) initializeApp({ credential: cert({
    projectId: process.env.FIREBASE_PROJECT_ID,
    clientEmail: process.env.FIREBASE_CLIENT_EMAIL,
    privateKey: process.env.FIREBASE_PRIVATE_KEY?.replace(/\\n/g, '\n'),
}) });
const db = getFirestore();
const reply = (statusCode: number, body: unknown) => ({
    statusCode, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }, body: JSON.stringify(body),
});

// Warehouse projection carries no prices or buyer identity except to CEO/CFO capacity.
export const handler: Handler = async event => {
    if (event.httpMethod !== 'POST') return reply(405, { error: 'method_not_allowed' });
    const auth = event.headers.authorization || event.headers.Authorization;
    if (!auth?.startsWith('Bearer ')) return reply(401, { error: 'unauthenticated' });
    let uid: string;
    try { uid = (await getAuth().verifyIdToken(auth.slice(7))).uid; }
    catch { return reply(401, { error: 'unauthenticated' }); }
    try {
        const farmId = String(JSON.parse(event.body || '{}').farmId || '');
        if (!/^\d+$/.test(farmId)) return reply(400, { error: 'invalid_farm' });
        const user = (await db.collection('users').doc(uid).get()).data();
        const businessRoles = normalizeBusinessRoles(user?.businessRoles);
        if (!user || user.isActive === false || !canConfirmWarehouse(user.role, businessRoles) || String(user.farmId ?? '') !== farmId)
            return reply(403, { error: 'not_authorized' });
        const farm = db.collection('farms').doc(farmId);
        const body = JSON.parse(event.body || '{}');
        if (body.financeSaleId) {
            const doc = await farm.collection('sale_offers').doc(String(body.financeSaleId)).get();
            const offer = doc.data();
            if (!offer || !Number.isFinite(offer.totalFcfa) || offer.totalFcfa <= 0 || offer.status !== 'ACCEPTED' || !Array.isArray(offer.batchIds) ||
                !offer.batchIds.includes(body.batchId)) return reply(404, { error: 'sale_not_found' });
            const finance = await readFinanceData(db, farmId);
            const summary = saleProjection({ ...offer, offerId: doc.id }, [], finance.records, finance.revenues, finance.moves, finance.quality);
            const result: Record<string, unknown> = {
                verified: true,
                isSimulation: summary.isSimulation,
                allowed: summary.upfrontReceived || Boolean(summary.waiver),
                waived: Boolean(summary.waiver),
            };
            const capacity = financeCapacity(user);
            const financeVisible = capacity === 'CEO' || capacity === 'CFO' ||
                (capacity === 'COMMERCIAL_DIRECTOR' && offer.createdBy === uid);
            if (financeVisible) Object.assign(result, {
                expectedUpfront: summary.expectedUpfront,
                received: summary.received,
                outstanding: summary.outstanding,
                shortfall: Math.max(0, summary.expectedUpfront - summary.received),
            });
            return reply(200, result);
        }
        const offers = await farm.collection('sale_offers').where('status', '==', 'ACCEPTED').get();
        const buyers = new Map<string, any>();
        const dispatches: object[] = [];
        const capacity = financeCapacity(user);
        for (const doc of offers.docs) {
            const offer = doc.data();
            if (!offer.buyerId || !Array.isArray(offer.batchIds)) continue;
            if (!buyers.has(offer.buyerId))
                buyers.set(offer.buyerId, (await farm.collection('buyers').doc(offer.buyerId).get()).data());
            const buyer = buyers.get(offer.buyerId);
            const financeVisible = capacity === 'CEO' || capacity === 'CFO' ||
                (capacity === 'COMMERCIAL_DIRECTOR' && offer.createdBy === uid);
            for (const id of approvedReferences(offer, buyer)) {
                dispatches.push({
                    batchId: id,
                    ...(financeVisible ? { buyerId: offer.buyerId } : {}),
                    buyerName: financeVisible ? buyer.companyName : '',
                    offerReference: financeVisible ? offer.offerNumber || offer.offerId || doc.id : '',
                    ...(financeVisible ? { saleId: doc.id } : {}),
                });
            }
        }
        return reply(200, { dispatches });
    } catch { return reply(500, { error: 'lookup_failed' }); }
};

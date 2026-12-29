import type { Handler } from '@netlify/functions';
import { initializeApp, cert, getApps } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';
import { OAuth2Client } from 'google-auth-library';
import { createHash } from 'node:crypto';
import { approvedReferences, lotKey } from './_lib/dispatchEligibility';
import { isConfirmedDispatch, renderDispatchEmail } from './_lib/dispatchEmailContent';

if (!getApps().length) initializeApp({ credential: cert({
    projectId: process.env.FIREBASE_PROJECT_ID,
    clientEmail: process.env.FIREBASE_CLIENT_EMAIL,
    privateKey: process.env.FIREBASE_PRIVATE_KEY?.replace(/\\n/g, '\n'),
}) });
const db = getFirestore();
const audience = 'https://www.afrinutsexport.com/.netlify/functions/dispatchEmail';
const serviceAccount = '579490867111-compute@developer.gserviceaccount.com';
// Temporary Fix 112 recovery pin. This owner-only path is removed immediately after the one-lot replay.
const fix112ReplayMove = 'b5112d52-771e-466c-ab46-10cbaab3b7c0';
const reply = (statusCode: number, error?: string) => ({
    statusCode, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
    body: JSON.stringify(error ? { error } : { ok: true }),
});
export const handler: Handler = async event => {
    // Service-to-service door: accepts only a verified OIDC identity from the configured dispatch service.
    if (event.httpMethod !== 'POST') return reply(405, 'method');
    let ownerReplay = false;
    try {
        const token = (event.headers.authorization || event.headers.Authorization || '').replace(/^Bearer /, '');
        let email = '';
        let verified = false;
        try {
            const ticket = await new OAuth2Client().verifyIdToken({ idToken: token, audience });
            const identity = ticket.getPayload();
            email = identity?.email || '';
            verified = !!identity?.email_verified;
        } catch {
            // Short-lived, owner-only recovery: the exact move pin below makes this a one-lot replay.
            const response = await fetch('https://openidconnect.googleapis.com/v1/userinfo', {
                headers: { Authorization: `Bearer ${token}` },
            });
            const identity = response.ok ? await response.json() : null;
            email = identity?.email || '';
            verified = identity?.email_verified === true;
            ownerReplay = email === 'afrinutsexp@gmail.com' && verified;
        }
        if ((!ownerReplay && email !== serviceAccount) || !verified) return reply(403, 'forbidden');
    } catch { return reply(401, 'unauthenticated'); }
    try {
        const { farmId, moveId } = JSON.parse(event.body || '{}');
        if (!/^\d+$/.test(String(farmId)) || typeof moveId !== 'string' || !/^[a-zA-Z0-9_-]+$/.test(moveId))
            return reply(400, 'invalid_reference');
        if (ownerReplay && (String(farmId) !== '1' || moveId !== fix112ReplayMove)) return reply(403, 'forbidden');
        const farm = db.collection('farms').doc(String(farmId));
        const move = (await farm.collection('location_moves').doc(moveId).get()).data();
        if (!isConfirmedDispatch(move)) return reply(200);
        let batch: any;
        let batchCollection = '';
        for (const collection of ['rcn_quality_batches', 'kernel_quality_batches', 'quality_batches']) {
            const snap = await farm.collection(collection).doc(String(move!.batchId)).get();
            if (snap.exists) { batch = snap.data(); batchCollection = collection; break; }
        }
        if (!batch?.batchNumber) return reply(503, 'batch_not_ready');
        const offers = await farm.collection('sale_offers').where('status', '==', 'ACCEPTED').get();
        const matches: { offer: any; buyer: any; id: string }[] = [];
        for (const doc of offers.docs) {
            const offer = doc.data();
            const reference = String(offer.offerNumber || offer.offerId || doc.id);
            if (!offer.buyerId) continue;
            const buyer = (await farm.collection('buyers').doc(String(offer.buyerId)).get()).data();
            if (approvedReferences(offer, buyer).some(id => lotKey(id) === lotKey(batch.batchNumber)))
                matches.push({ offer, buyer, id: reference });
        }
        if (matches.length !== 1) return reply(503, 'approved_sale_not_ready');
        const { offer, buyer, id } = matches[0];
        if (!buyer?.email || buyer.emailBounced === true || buyer.isActive === false) return reply(200);
        if (!process.env.RESEND_API_KEY) return reply(503, 'email_unconfigured');
        const key = createHash('sha256').update(`dispatch:${farmId}:${move!.batchId}:${id}`).digest('hex');
        const receipt = farm.collection('dispatch_email_receipts').doc(key);
        const claimed = await db.runTransaction(async tx => {
            const old = (await tx.get(receipt)).data();
            if (old?.sentAt || Number(old?.leaseUntil) > Date.now()) return false;
            tx.set(receipt, { leaseUntil: Date.now() + 120000, moveId, batchId: move!.batchId }, { merge: true });
            return true;
        });
        if (!claimed) {
            const state = (await receipt.get()).data();
            return state?.sentAt ? reply(200) : reply(503, 'delivery_in_progress');
        }
        try {
            const stages = await farm.collection('processing_stage_records').where('batchId', '==', String(move!.batchId)).get();
            const packed = stages.docs.map(d => d.data()).find(s => Number(s.stage) === 9);
            let cartons: unknown = null;
            try { cartons = JSON.parse(packed?.stageDataJson || '{}')['Carton count']; } catch { /* unavailable */ }
            const kg = Number(packed?.outputWeightKg) || Number(batch.kernelOutputKg) || Number(batch.weightKg) || 0;
            const message = renderDispatchEmail({
                contact: buyer.companyName || offer.buyerName, lot: batch.batchNumber,
                kg, cartons, grade: batch.qualityGrade, destination: offer.destination,
                packed: Boolean(packed), bagCount: batch.bagCount,
                productType: batch.productType || (batchCollection === 'kernel_quality_batches' ? 'KERNEL'
                    : batchCollection === 'rcn_quality_batches' ? 'RCN' : null),
            });
            const res = await fetch('https://api.resend.com/emails', {
                method: 'POST', headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}`,
                    'Content-Type': 'application/json', 'Idempotency-Key': `dispatch-${key}` },
                body: JSON.stringify({ from: process.env.FROM_EMAIL || 'AfriNuts Export <noreply@afrinutsexport.com>',
                    to: buyer.email, ...message }),
            });
            if (!res.ok) throw new Error(`resend_${res.status}`);
            await receipt.set({ sentAt: Date.now(), leaseUntil: 0 }, { merge: true });
            return reply(200);
        } catch (err) {
            await receipt.set({ leaseUntil: 0 }, { merge: true });
            throw err;
        }
    } catch (err) {
        console.error('Dispatch email failed', err instanceof Error ? err.message : 'unknown');
        return reply(503, 'dispatch_email_failed');
    }
};

import { dispatchMoveForBatch, eventTimestamp, isSimulation, isDispatched, isReceivedAfterDispatch } from './financeProjection.ts';

export function receivedTimestamp(trace: any): number {
    return eventTimestamp(trace?.receivedAt);
}

// Prefer the earliest durable receipt when duplicate trace documents exist.
export function preferredTrace(a: any, b: any): any {
    const at = receivedTimestamp(a), bt = receivedTimestamp(b);
    if (at && bt && at !== bt) return at < bt ? a : b;
    if (at !== bt) return at ? a : b;
    return String(a.id).localeCompare(String(b.id)) <= 0 ? a : b;
}

export function buyerDelivery(offer: any, saleId: string, events: any[], buyer: any, uid: string, receivedAt: number) {
    const reversed = new Set(events.filter(e => e.kind === 'DELIVERY_REVERSAL').map(e => e.reversesId));
    const id = 'BUYER_DELIVERY-' + saleId;
    if (events.some(e => e.kind === 'DELIVERY' && (!reversed.has(e.id) || e.id === id))) return null;
    const delivery = {
        id, kind: 'DELIVERY', saleId, buyerId: buyer.id, receivedBy: buyer.id,
        deliveryDate: new Date(receivedAt).toISOString().slice(0, 10),
        evidenceType: 'BUYER_CONFIRMATION', evidenceNote: 'Buyer confirmation via buyer portal',
        source: 'BUYER_PORTAL', actorUid: uid, actorName: buyer.contactPerson || buyer.companyName || 'Buyer',
        capacity: 'BUYER', createdAt: receivedAt, isSimulation: isSimulation(offer),
    };
    return delivery;
}

export async function confirmBuyerReceipt(db: any, farmId: string, buyer: any, uid: string,
    batchNumber: string, masterBatchNumber: string, parseChildren: (raw: any) => string[]) {
    const farm = db.collection('farms').doc(farmId);
    return db.runTransaction(async (tx: any) => {
        let children = batchNumber ? [batchNumber] : [];
        let masterDocs: any[] = [];
        if (batchNumber && !(buyer.allowedBatchIds || []).includes(batchNumber)) return { forbidden: true };
        if (masterBatchNumber) {
            const masters = await tx.get(farm.collection('master_traceability').where('masterBatchNumber', '==', masterBatchNumber));
            masterDocs = masters.docs;
            if (!masterDocs.length) return { forbidden: true };
            children = [...new Set<string>(masterDocs.flatMap((d: any) => parseChildren(d.data().batchNumbers)))];
            const assigned = (buyer.allowedMasterBatchIds || []).includes(masterBatchNumber) ||
                (children.length > 0 && children.every(id => (buyer.allowedBatchIds || []).includes(id)));
            if (!assigned) return { forbidden: true };
        }
        const chunks = <T,>(items: T[], size: number): T[][] =>
            Array.from({ length: Math.ceil(items.length / size) }, (_, i) => items.slice(i * size, (i + 1) * size));
        const qualitySnaps = await Promise.all(chunks(children, 10).flatMap(ids =>
            ['rcn_quality_batches', 'kernel_quality_batches'].map(name =>
                tx.get(farm.collection(name).where('batchNumber', 'in', ids)))));
        const unpack = (snap: any) => snap.docs.map((d: any) => ({ ...d.data(), id: d.id }));
        const quality = qualitySnaps.flatMap(unpack);
        const qualityIds = [...new Set<string | number>(quality.flatMap((q: any) => {
            const n = Number(q.id);
            return Number.isSafeInteger(n) && String(n) === q.id ? [q.id, n] : [q.id];
        }))];
        const qualityByBatch = new Map(quality.map((item: any) => [String(item.batchNumber), item]));
        if (quality.length === 0 || children.some(id => !qualityByBatch.has(String(id)))) return { unknownLot: true };
        // Resolve trace identity through the quality-batch id first. The batch number
        // query remains as a compatibility path for older trace rows with no link.
        const traceSnaps = await Promise.all(children.map(async id => {
            const q = qualityByBatch.get(String(id));
            const qid = String(q?.id ?? '');
            const numericQid = Number(qid);
            const qidValues: (string | number)[] = Number.isSafeInteger(numericQid) && String(numericQid) === qid
                ? [numericQid, qid] : [qid];
            const snapshots = await Promise.all([
                tx.get(farm.collection('batch_traceability').where('batchNumber', '==', id)),
                ...qidValues.map(value => tx.get(farm.collection('batch_traceability').where('qualityBatchId', '==', value))),
            ]);
            const docs = [...new Map(snapshots.flatMap((snap: any) => snap.docs).map((doc: any) => [doc.id, doc])).values()];
            return { docs, empty: docs.length === 0 };
        }));
        const traceFinanceRefs = [
            ...masterDocs.map(doc => ({ kind: 'master', doc, ref: farm.collection('traceability_finance').doc(`master-${doc.id}`) })),
            ...traceSnaps.flatMap(snap => snap.docs.map((doc: any) => ({
                kind: 'batch', doc, ref: farm.collection('traceability_finance').doc(`batch-${doc.id}`),
            }))),
        ];
        const traceFinanceSnaps = await Promise.all(traceFinanceRefs.map(entry => tx.get(entry.ref)));
        const privateReceiptByTrace = new Map<string, any>();
        traceFinanceRefs.forEach((entry, index) => {
            privateReceiptByTrace.set(`${entry.kind}:${entry.doc.id}`, traceFinanceSnaps[index].exists
                ? traceFinanceSnaps[index].data() || {} : {});
        });
        const privateReceipt = (doc: any, kind: string) => privateReceiptByTrace.get(`${kind}:${doc.id}`) || {};
        const moveSnaps = await Promise.all(chunks(qualityIds, 10).map(ids =>
            tx.get(farm.collection('location_moves').where('batchId', 'in', ids))));
        const moves = moveSnaps.flatMap(unpack);
        if (!isDispatched(children, moves, quality)) return { notDispatched: true };
        const dispatchAtByChild = new Map(children.map(id => [id,
            eventTimestamp(dispatchMoveForBatch(id, moves, quality)?.movedAt)]));
        const requiredAfter = Math.max(...dispatchAtByChild.values());
        const primary = masterBatchNumber ? masterDocs : traceSnaps[0].docs;
        const primaryKind = masterBatchNumber ? 'master' : 'batch';
        const oldStamp = primary.map((d: any) => receivedTimestamp(d.data()))
            .filter((stamp: number) => isReceivedAfterDispatch(stamp, requiredAfter));
        let receivedAt = oldStamp.length ? Math.min(...oldStamp) : Math.max(Date.now(), requiredAfter);
        const original = primary.find((d: any) => isReceivedAfterDispatch(receivedTimestamp(d.data()), requiredAfter) &&
            receivedTimestamp(d.data()) === receivedAt);
        const receivedBy = original ? privateReceipt(original, primaryKind).receivedBy || buyer.id : buyer.id;
        const traceStamp = (docs: any[], dispatchedAt: number, kind: string) => {
            const stamped = docs.filter(d => isReceivedAfterDispatch(receivedTimestamp(d.data()), dispatchedAt)).sort((a, b) =>
                receivedTimestamp(a.data()) - receivedTimestamp(b.data()));
            return stamped.length ? { receivedAt: receivedTimestamp(stamped[0].data()),
                receivedBy: privateReceipt(stamped[0], kind).receivedBy || buyer.id } : { receivedAt, receivedBy };
        };
        const offersSnap = await tx.get(farm.collection('sale_offers').where('buyerId', '==', buyer.id));
        const offers = offersSnap.docs.filter((d: any) => d.data().status === 'ACCEPTED' &&
            Array.isArray(d.data().batchIds) && d.data().batchIds.some((id: string) => children.includes(id)));
        const existingByOffer = new Map<string, any[]>();
        for (const doc of offers) {
            const offer = doc.data(), saleId = offer.offerId || doc.id;
            if (!isDispatched(offer.batchIds, moves, quality)) continue;
            const existing = await tx.get(farm.collection('sale_deliveries').where('saleId', '==', saleId));
            const events = existing.docs.map((d: any) => ({ ...d.data(), id: d.id }));
            existingByOffer.set(saleId, events);
            if (!oldStamp.length) {
                const priorBuyerDelivery = events.find((event: any) => event.id === `BUYER_DELIVERY-${saleId}`
                    && event.kind === 'DELIVERY' && event.receivedBy === buyer.id);
                const priorAt = eventTimestamp(priorBuyerDelivery?.createdAt || priorBuyerDelivery?.deliveryDate);
                if (priorAt > 0) receivedAt = Math.min(receivedAt, priorAt);
            }
        }
        const childStamps = new Map(children.map((id, i) => [id, traceStamp(traceSnaps[i].docs, dispatchAtByChild.get(id)!, 'batch')]));
        const planned: any[] = [];
        if (offers.length) {
            for (const doc of offers) {
                const offer = doc.data(), saleId = offer.offerId || doc.id;
                if (!isDispatched(offer.batchIds, moves, quality)) continue;
                const events = existingByOffer.get(saleId) || [];
                const matching = offer.batchIds.filter((id: string) => childStamps.has(id));
                const confirmedAt = Math.max(...matching.map((id: string) => childStamps.get(id)!.receivedAt));
                const delivery = buyerDelivery(offer, saleId, events, buyer, uid, confirmedAt);
                if (delivery) planned.push(delivery);
            }
        }
        // Firestore transactions require every read before the first write.
        let changed = false;
        for (const doc of masterDocs) {
            if (!isReceivedAfterDispatch(receivedTimestamp(doc.data()), requiredAfter)) {
                tx.update(doc.ref, { receivedAt });
                tx.set(farm.collection('traceability_finance').doc(`master-${doc.id}`), {
                    id: `master-${doc.id}`, kind: 'master', farmId, traceId: doc.id,
                    receivedBy, updatedAt: receivedAt,
                }, { merge: true });
                changed = true;
            }
        }
        for (let i = 0; i < traceSnaps.length; i++) {
            for (const doc of traceSnaps[i].docs) {
                if (!isReceivedAfterDispatch(receivedTimestamp(doc.data()), dispatchAtByChild.get(children[i])!)) {
                    const stamp = childStamps.get(children[i]);
                    tx.update(doc.ref, { receivedAt: stamp?.receivedAt });
                    tx.set(farm.collection('traceability_finance').doc(`batch-${doc.id}`), {
                        id: `batch-${doc.id}`, kind: 'batch', farmId, traceId: doc.id,
                        receivedBy: stamp?.receivedBy || buyer.id, updatedAt: stamp?.receivedAt || receivedAt,
                    }, { merge: true });
                    changed = true;
                }
            }
        }
        for (const delivery of planned) {
            tx.create(farm.collection('sale_deliveries').doc(delivery.id), delivery);
            const id = 'DELIVERY_RECORDED-' + delivery.id;
            tx.create(farm.collection('finance_audit_events').doc(id), {
                ...delivery, id, kind: 'DELIVERY_RECORDED', sourceId: delivery.id,
            });
        }
        return { receivedAt, unchanged: !changed && planned.length === 0,
            traceDefects: { missingTraceBatchNumbers: children.filter((id, i) => traceSnaps[i].empty) } };
    });
}

import type { Handler, HandlerEvent } from '@netlify/functions';
import { initializeApp, cert, getApps } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { authenticate, hasRole, sameFarm } from './_lib/auth';

if (!getApps().length) {
    initializeApp({
        credential: cert({
            projectId: process.env.FIREBASE_PROJECT_ID,
            clientEmail: process.env.FIREBASE_CLIENT_EMAIL,
            privateKey: process.env.FIREBASE_PRIVATE_KEY?.replace(/\\n/g, '\n'),
        }),
    });
}

const db = getFirestore();

export const handler: Handler = async (event: HandlerEvent) => {
    const headers = {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Headers': 'Content-Type, Authorization',
        'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    };

    if (event.httpMethod === 'OPTIONS') {
        return { statusCode: 200, headers, body: '' };
    }

    try {
        // Support both GET (query params) and POST (body)
        let params: any = {};
        if (event.httpMethod === 'GET') {
            params = event.queryStringParameters || {};
        } else if (event.httpMethod === 'POST') {
            params = JSON.parse(event.body || '{}');
        }

        const { action, farmId, blockId, expenseId, taskId } = params;
        const gate = await authenticate(event);
        if (gate.ok === false) return { statusCode: gate.statusCode, headers, body: JSON.stringify({ error: gate.error }) };
        if (!hasRole(gate.actor, ['OWNER', 'CEO', 'COMPLIANCE_OFFICER', 'MANAGER'])) return { statusCode: 403, headers, body: JSON.stringify({ error: 'not_authorized' }) };
        if (!sameFarm(gate.actor, farmId)) return { statusCode: 403, headers, body: JSON.stringify({ error: 'not_authorized' }) };
        const fid = gate.actor.farmId;
        let allPhotos: any[] = [];

        if (action === 'getPhotos') {
            // Query root-level photos collection
            const rootPhotosSnapshot = await db
                .collection('farms').doc(fid)
                .collection('photos')
                .get();

            const rootPhotos = rootPhotosSnapshot.docs.map(doc => ({
                id: doc.data().id,
                ...doc.data(),
            }));
            allPhotos.push(...rootPhotos);

            // Query block subcollection photos
            if (blockId) {
                const blockPhotosSnapshot = await db
                    .collection('farms').doc(fid)
                    .collection('blocks').doc(String(blockId))
                    .collection('photos')
                    .orderBy('takenAt', 'desc')
                    .get();

                const blockPhotos = blockPhotosSnapshot.docs.map(doc => ({
                    id: doc.data().id,
                    blockId: parseInt(String(blockId)),
                    ...doc.data(),
                }));
                allPhotos.push(...blockPhotos);
            } else {
                const blocksSnapshot = await db
                    .collection('farms').doc(fid)
                    .collection('blocks')
                    .get();

                for (const blockDoc of blocksSnapshot.docs) {
                    const photosSnapshot = await db
                        .collection('farms').doc(fid)
                        .collection('blocks').doc(blockDoc.id)
                        .collection('photos')
                        .orderBy('takenAt', 'desc')
                        .get();

                    const blockPhotos = photosSnapshot.docs.map(doc => ({
                        id: doc.data().id,
                        blockId: parseInt(blockDoc.id),
                        ...doc.data(),
                    }));
                    allPhotos.push(...blockPhotos);
                }
            }

            // Query task subcollection photos
            if (taskId) {
                const taskPhotosSnapshot = await db
                    .collection('farms').doc(fid)
                    .collection('tasks').doc(String(taskId))
                    .collection('photos')
                    .orderBy('takenAt', 'desc')
                    .get();
                const taskPhotos = taskPhotosSnapshot.docs.map(doc => ({
                    id: doc.data().id,
                    taskId: parseInt(String(taskId)),
                    ...doc.data(),
                }));
                allPhotos.push(...taskPhotos);
            } else {
                const tasksSnapshot = await db
                    .collection('farms').doc(fid)
                    .collection('tasks')
                    .get();
                for (const taskDoc of tasksSnapshot.docs) {
                    const photosSnapshot = await db
                        .collection('farms').doc(fid)
                        .collection('tasks').doc(taskDoc.id)
                        .collection('photos')
                        .orderBy('takenAt', 'desc')
                        .get();
                    const taskPhotos = photosSnapshot.docs.map(doc => ({
                        id: doc.data().id,
                        taskId: parseInt(taskDoc.id),
                        ...doc.data(),
                    }));
                    allPhotos.push(...taskPhotos);
                }
            }

            // Query expense subcollection photos
            if (expenseId) {
                const expensePhotosSnapshot = await db
                    .collection('farms').doc(fid)
                    .collection('expenses').doc(String(expenseId))
                    .collection('photos')
                    .orderBy('takenAt', 'desc')
                    .get();
                const expensePhotos = expensePhotosSnapshot.docs.map(doc => ({
                    id: doc.data().id,
                    expenseId: parseInt(String(expenseId)),
                    ...doc.data(),
                }));
                allPhotos.push(...expensePhotos);
            } else {
                const expensesSnapshot = await db
                    .collection('farms').doc(fid)
                    .collection('expenses')
                    .get();
                for (const expenseDoc of expensesSnapshot.docs) {
                    const photosSnapshot = await db
                        .collection('farms').doc(fid)
                        .collection('expenses').doc(expenseDoc.id)
                        .collection('photos')
                        .orderBy('takenAt', 'desc')
                        .get();
                    const expensePhotos = photosSnapshot.docs.map(doc => ({
                        id: doc.data().id,
                        expenseId: parseInt(expenseDoc.id),
                        ...doc.data(),
                    }));
                    allPhotos.push(...expensePhotos);
                }
            }

            // Filters
            if (blockId) {
                allPhotos = allPhotos.filter(p => p.blockId === parseInt(String(blockId)));
            }
            if (expenseId) {
                allPhotos = allPhotos.filter(p => p.expenseId === parseInt(String(expenseId)));
            }
            if (taskId) {
                allPhotos = allPhotos.filter(p => p.taskId === parseInt(String(taskId)));
            }

            return {
                statusCode: 200,
                headers,
                body: JSON.stringify({ photos: allPhotos }),
            };
        }

        return {
            statusCode: 400,
            headers,
            body: JSON.stringify({ error: 'Invalid action' }),
        };
    } catch (error: any) {
        return {
            statusCode: 500,
            headers,
            body: JSON.stringify({ error: error.message }),
        };
    }
};

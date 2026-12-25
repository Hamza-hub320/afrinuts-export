import type { Handler, HandlerEvent } from '@netlify/functions';
import { initializeApp, cert, getApps } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { authenticate } from './_lib/auth';

if (!getApps().length) {
    initializeApp({
        credential: cert({
            projectId: process.env.FIREBASE_PROJECT_ID,
            clientEmail: process.env.FIREBASE_CLIENT_EMAIL,
            privateKey: process.env.FIREBASE_PRIVATE_KEY?.replace(/\\n/g, '\n'),
        }),
    });
}

const auth = getAuth();

export const handler: Handler = async (event: HandlerEvent) => {
    const headers = {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Headers': 'Content-Type, Authorization',
        'Access-Control-Allow-Methods': 'POST, OPTIONS',
    };

    if (event.httpMethod === 'OPTIONS') {
        return { statusCode: 200, headers, body: '' };
    }

    try {
        const { password } = JSON.parse(event.body || '{}');

        const gate = await authenticate(event);
        if (!gate.ok) return { statusCode: gate.statusCode, headers, body: JSON.stringify({ error: gate.error }) };
        const decoded = gate.actor.token;
        const authTime = Number(decoded.auth_time || 0);
        if (!authTime || Date.now() / 1000 - authTime > 10 * 60) return { statusCode: 401, headers, body: JSON.stringify({ error: 'recent_auth_required' }) };

        if (!password || password.length < 6) {
            return {
                statusCode: 400,
                headers,
                body: JSON.stringify({ error: 'Password must be at least 6 characters' }),
            };
        }

        await auth.updateUser(decoded.uid, { password });

        return {
            statusCode: 200,
            headers,
            body: JSON.stringify({ success: true, message: 'Password updated successfully' }),
        };
    } catch (error: any) {
        return {
            statusCode: 500,
            headers,
            body: JSON.stringify({ error: error.message }),
        };
    }
};

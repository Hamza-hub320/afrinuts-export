import type { Handler, HandlerEvent, HandlerContext } from '@netlify/functions';
const requestCounts = new Map<string, { count: number; resetAt: number }>();

export const handler: Handler = async (event: HandlerEvent, context: HandlerContext) => {
    // Public door returns a short forecast; location is public caller input, days is bounded to the site-used range.
    // Add CORS headers
    const headers = {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Headers': 'Content-Type',
        'Access-Control-Allow-Methods': 'GET, OPTIONS',
    };

    // Handle OPTIONS request for CORS
    if (event.httpMethod === 'OPTIONS') {
        return {
            statusCode: 200,
            headers,
            body: '',
        };
    }

    const location = event.queryStringParameters?.location || "Odienne";
    const days = event.queryStringParameters?.days || "3";
    if (!/^[1-3]$/.test(days)) return { statusCode: 400, headers, body: JSON.stringify({ error: 'invalid_days' }) };
    const ip = (event.headers['x-nf-client-connection-ip'] || event.headers['x-forwarded-for'] || 'unknown').split(',')[0].trim();
    const now = Date.now();
    const bucket = requestCounts.get(ip);
    if (bucket && bucket.resetAt > now && bucket.count >= 30) return { statusCode: 429, headers, body: JSON.stringify({ error: 'rate_limited' }) };
    requestCounts.set(ip, !bucket || bucket.resetAt <= now ? { count: 1, resetAt: now + 60_000 } : { count: bucket.count + 1, resetAt: bucket.resetAt });
    const API_KEY = process.env.WEATHER_API_KEY;

    if (!API_KEY) {
        return {
            statusCode: 500,
            headers,
            body: JSON.stringify({ error: 'API key not configured' })
        };
    }

    try {
        const response = await fetch(
            `https://api.weatherapi.com/v1/forecast.json?key=${API_KEY}&q=${encodeURIComponent(location)}&days=${days}&aqi=no`
        );

        const data = await response.json();

        if (!response.ok) {
            return {
                statusCode: response.status,
                headers,
                body: JSON.stringify({ error: data.error?.message || 'Weather data fetch failed' })
            };
        }

        return {
            statusCode: 200,
            headers,
            body: JSON.stringify(data)
        };
    } catch (error: unknown) {
        const errorMessage = error instanceof Error ? error.message : 'Unknown error';
        return {
            statusCode: 500,
            headers,
            body: JSON.stringify({ error: 'Failed to fetch weather data: ' + errorMessage })
        };
    }
};

import React from 'react'
import { renderToReadableStream } from 'react-dom/server.browser'

type PrerenderData = { url: string }

const fallbackMetadata: Record<string, { title: string; description: string }> = {
    '/blog': {
        title: 'AfriNuts Blog | Cashew Farming, Industry Insights & Sustainability',
        description: 'Expert insights on cashew farming, sustainable agriculture, and the West African nut industry. Articles on organic farming, market trends, and behind-the-scenes at our Odienné farm.',
    },
    '/news': {
        title: 'AfriNuts News & Updates | Cashew Industry News & Farm Updates',
        description: "Latest updates from AfriNuts Export — farm progress, industry news, processing center developments, and community impact stories from Odienné, Côte d'Ivoire.",
    },
    '/trace': {
        title: 'AfriNuts Batch Traceability | AfriNuts Traceability',
        description: 'Traceability record for AfriNuts batches. View harvest data, quality metrics, GPS coordinates, and certification verification. Powered by AfriNuts Farm OS.',
    },
    '/privacy-policy': {
        title: 'Privacy Policy | AfriNuts Export',
        description: 'Learn how AfriNuts collects, uses, and protects your personal information. We are committed to transparency, privacy, and safeguarding your data when you interact with our services.',
    },
    '/terms': {
        title: 'Terms of Service | AfriNuts Export',
        description: 'Our Terms of Service outline your rights and responsibilities when using AfriNuts services, ensuring transparency, safety, and a clear understanding of how we operate.',
    },
    '/accessibility': {
        title: 'Accessibility Statement | AfriNuts Export',
        description: 'AfriNuts Export is committed to ensuring digital accessibility for people of all abilities. We are continually improving the user experience and applying the relevant accessibility standards.',
    },
}

const decodeHtml = (value: string) => value
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')

export async function prerender(data: PrerenderData) {
    Object.assign(globalThis, {
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
        dispatchEvent: () => true,
        devicePixelRatio: 1,
        screen: { deviceXDPI: 96, logicalXDPI: 96 },
        document: {
            cookie: '',
            createElement: () => ({ style: {}, setAttribute: () => undefined }),
            documentElement: {
                style: { setProperty: () => undefined, removeProperty: () => undefined },
                addEventListener: () => undefined,
                removeEventListener: () => undefined,
            },
            body: {
                appendChild: () => undefined,
                removeChild: () => undefined,
                addEventListener: () => undefined,
                removeEventListener: () => undefined,
            },
            addEventListener: () => undefined,
            removeEventListener: () => undefined,
        },
        localStorage: { getItem: () => null, setItem: () => undefined, removeItem: () => undefined },
    })
    Object.defineProperty(globalThis, 'window', { configurable: true, value: globalThis })
    const [{ default: App }, { AuthProvider }, { HelmetProvider }, { StaticRouter }] = await Promise.all([
        import('./App'),
        import('./contexts/AuthContext'),
        import('react-helmet-async'),
        import('react-router'),
    ])
    const helmetContext: Record<string, unknown> = {}
    const stream = await renderToReadableStream(
        <React.StrictMode>
            <AuthProvider>
                <HelmetProvider context={helmetContext}>
                    <StaticRouter location={data.url}>
                        <App />
                    </StaticRouter>
                </HelmetProvider>
            </AuthProvider>
        </React.StrictMode>,
    )
    await stream.allReady
    const reader = stream.getReader()
    const decoder = new TextDecoder()
    let html = ''
    while (true) {
        const { done, value } = await reader.read()
        if (done) break
        html += decoder.decode(value, { stream: true })
    }
    html += decoder.decode()

    const helmet = (helmetContext as {
        helmet?: {
            title?: { toString(): string }
            meta?: { toString(): string }
            link?: { toString(): string }
        }
    }).helmet
    const titleMarkup = helmet?.title?.toString() || html.match(/<title\b[^>]*>[\s\S]*?<\/title>/i)?.[0] || ''
    const title = decodeHtml(titleMarkup.replace(/<\/?title[^>]*>/gi, '').trim())
    const fallback = fallbackMetadata[data.url]
    const elements = new Set<string>()
    const helmetMarkup = `${helmet?.meta?.toString() ?? ''}${helmet?.link?.toString() ?? ''}`
    for (const tag of helmetMarkup.match(/<(?:meta|link)\b[^>]*>/gi) ?? []) elements.add(tag)

    // React 19 hoists Helmet tags into the stream. Move those tags into the
    // document head, where the prerender plugin expects them, and keep only
    // the page markup inside #root.
    for (const tag of html.match(/<(?:meta|link)\b[^>]*>/gi) ?? []) elements.add(tag)
    html = html.replace(/<title\b[^>]*>[\s\S]*?<\/title>/gi, '').replace(/<(?:meta|link)\b[^>]*>/gi, '')

    const routeCanonical = `https://www.afrinutsexport.com${data.url === '/' ? '' : data.url}`
    if (!Array.from(elements).some((tag) => /rel=["']canonical["']/i.test(tag))) {
        elements.add(`<link rel="canonical" href="${routeCanonical}">`)
    }
    if (!Array.from(elements).some((tag) => /name=["']description["']/i.test(tag)) && fallback?.description) {
        elements.add(`<meta name="description" content="${fallback.description}">`)
    }

    return {
        html,
        head: {
            title: title || fallback?.title || 'AfriNuts Export',
            elements,
        },
    }
}

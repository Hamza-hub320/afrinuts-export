import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Helmet } from 'react-helmet-async';
import { FaArrowDown, FaArrowRight, FaClipboardCheck, FaBoxes, FaIndustry, FaFileAlt, FaSeedling, FaShieldAlt, FaWarehouse, FaRoute, FaUsers, FaHistory, FaLock, FaMapMarkerAlt, FaCheckCircle } from 'react-icons/fa';
import Section from '@/components/Section/Section';
import { Typography } from '@/components/Typography/Typography';
import { InfoCard } from '@/components/InfoCard/InfoCard';
import JsonLd from '@/components/Seo/JsonLd';
import heroImage from '@/assets/images/processing-vision.webp';

const journeyIcons = [FaSeedling, FaClipboardCheck, FaWarehouse, FaIndustry, FaBoxes];
const outcomeIcons = [FaRoute, FaWarehouse, FaShieldAlt, FaUsers, FaHistory];
const formName = 'farm-os-investor-access';

export default function FarmOSTeaser() {
    const { t, i18n } = useTranslation('farmOsTeaser');
    const [status, setStatus] = useState<'idle' | 'sending' | 'success' | 'error'>('idle');
    const language = i18n.resolvedLanguage || i18n.language;
    const journey = t('journey.items', { returnObjects: true }) as string[];
    const outcomes = t('outcomes.items', { returnObjects: true }) as { title: string; body: string }[];
    const unlock = t('access.unlock', { returnObjects: true }) as string[];
    const faq = t('faq.items', { returnObjects: true }) as { question: string; answer: string }[];

    async function submit(event: React.FormEvent<HTMLFormElement>) {
        event.preventDefault();
        if (status === 'sending') return;
        const form = event.currentTarget;
        const body = new URLSearchParams();
        new FormData(form).forEach((value, key) => body.append(key, String(value)));
        setStatus('sending');
        try {
            const response = await fetch('/', {
                method: 'POST',
                headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
                body: body.toString(),
            });
            if (!response.ok) throw new Error('Submission failed');
            form.reset();
            setStatus('success');
        } catch {
            setStatus('error');
        }
    }

    return (
        <div className="font-sans text-text-dark">
            <Helmet>
                <html lang={language} dir={language === 'ar' ? 'rtl' : 'ltr'} />
                <title>{t('seo.title')}</title>
                <meta name="description" content={t('seo.description')} />
                <link rel="canonical" href="https://www.afrinutsexport.com/farm-os-teaser" />
                <meta property="og:title" content={t('seo.title')} />
                <meta property="og:description" content={t('seo.description')} />
                <meta property="og:url" content="https://www.afrinutsexport.com/farm-os-teaser" />
            </Helmet>
            <JsonLd data={{
                '@context': 'https://schema.org',
                '@type': 'WebPage',
                name: t('seo.title'),
                description: t('seo.description'),
                inLanguage: language,
                url: 'https://www.afrinutsexport.com/farm-os-teaser',
            }} />
            <Section animate={false} noContainer
                className="flex min-h-[75vh] items-center justify-center text-center text-white">
                <img src={heroImage} alt={t('hero.imageAlt')} className="absolute inset-0 h-full w-full object-cover" />
                <div className="absolute inset-0 bg-black/65" />
                <div className="relative z-10 mx-auto max-w-4xl px-6 py-16">
                    <p className="mb-5 text-sm font-semibold tracking-[0.2em]">{t('hero.eyebrow')}</p>
                    <h1 className="mb-5 font-display text-5xl font-bold leading-tight md:text-7xl">{t('hero.title')}</h1>
                    <p className="mx-auto mb-5 max-w-2xl text-lg leading-relaxed md:text-2xl">{t('hero.lead')}</p>
                    <p className="mb-7 inline-block rounded-full border border-white/40 bg-white/10 px-4 py-2 text-sm">{t('hero.status')}</p>
                    <div className="flex flex-wrap justify-center gap-3">
                        <a href="#request-access" className="inline-flex items-center gap-2 rounded-full bg-primary px-6 py-3 font-semibold text-white hover:bg-accent">
                            {t('hero.request')} <FaArrowDown aria-hidden />
                        </a>
                        <Link to="/contact" className="rounded-full border border-white/70 px-6 py-3 font-semibold text-white hover:bg-white/15">{t('hero.contact')}</Link>
                    </div>
                </div>
            </Section>
            <Section animate={false}>
                <div className="mx-auto max-w-6xl">
                    <Typography variant="h2" className="mb-8 text-center">{t('journey.title')}</Typography>
                    <ol className="grid grid-cols-2 gap-4 md:grid-cols-5">
                        {journey.map((label, index) => {
                            const Icon = journeyIcons[index];
                            return <li key={label} className="flex flex-col items-center gap-3 rounded-2xl border border-primary/20 bg-primary/5 p-5 text-center">
                                <Icon className="text-3xl text-primary" aria-hidden />
                                <span className="font-semibold">{label}</span>
                            </li>;
                        })}
                    </ol>
                </div>
            </Section>
            <Section animate={false} className="bg-primary/5">
                <div className="mx-auto max-w-6xl">
                    <Typography variant="h2" className="mb-8 text-center">{t('outcomes.title')}</Typography>
                    <div className="grid gap-5 md:grid-cols-2 lg:grid-cols-3">
                        {outcomes.map((item, index) => <InfoCard key={item.title} icon={outcomeIcons[index]} title={item.title} variant={index % 2 ? 'accent' : 'primary'}>
                            <p className="leading-relaxed">{item.body}</p>
                        </InfoCard>)}
                    </div>
                </div>
            </Section>
            <Section animate={false}>
                <div className="mx-auto max-w-4xl text-center">
                    <Typography variant="h2" className="mb-5">{t('built.title')}</Typography>
                    <p className="mb-6 text-lg leading-relaxed">{t('built.body')}</p>
                    <div className="grid gap-4 text-start md:grid-cols-3">
                        {(t('built.cards', { returnObjects: true }) as { title: string; body: string }[]).map((item, index) =>
                            <InfoCard key={item.title} icon={[FaSeedling, FaMapMarkerAlt, FaCheckCircle][index]} title={item.title} variant="secondary">
                                <p>{item.body}</p>
                            </InfoCard>
                        )}
                    </div>
                </div>
            </Section>
            <Section id="request-access" animate={false} className="scroll-mt-24 bg-primary/5">
                <div className="mx-auto grid max-w-5xl gap-8 lg:grid-cols-2">
                    <div>
                        <FaLock className="mb-4 text-3xl text-primary" aria-hidden />
                        <Typography variant="h2" className="mb-4">{t('access.title')}</Typography>
                        <p className="mb-4">{t('access.body')}</p>
                        <ul className="mb-5 list-inside list-disc space-y-2">{unlock.map(item => <li key={item}>{item}</li>)}</ul>
                        <p>{t('access.deck')}</p>
                        <a href="mailto:contact@afrinutsexport.com" className="mt-3 inline-block text-primary underline">{t('access.email')}</a>
                    </div>
                    <form name={formName} method="POST" data-netlify="true" onSubmit={submit} className="space-y-4 rounded-2xl bg-white p-6 shadow-sm">
                        <input type="hidden" name="form-name" value={formName} />
                        {(['name', 'email', 'company', 'role'] as const).map(field => <label key={field} className="block font-medium">
                            {t('form.' + field)}
                            <input name={field} type={field === 'email' ? 'email' : 'text'} required
                                autoComplete={{ name: 'name', email: 'email', company: 'organization', role: 'organization-title' }[field]}
                                className="mt-1 block w-full rounded-lg border border-gray-300 bg-white px-3 py-2" />
                        </label>)}
                        <label className="block font-medium">{t('form.message')}
                            <textarea name="message" rows={3} className="mt-1 block w-full rounded-lg border border-gray-300 bg-white px-3 py-2" />
                        </label>
                        <button disabled={status === 'sending'} className="rounded-full bg-primary px-6 py-3 font-semibold text-white disabled:opacity-60">
                            {t(status === 'sending' ? 'form.sending' : 'form.submit')}
                        </button>
                        <p role="status" aria-live="polite">{status === 'success' ? t('form.success') : status === 'error' ? t('form.error') : ''}</p>
                    </form>
                </div>
            </Section>
            <Section animate={false}>
                <div className="mx-auto max-w-4xl">
                    <Typography variant="h2" className="mb-6">{t('faq.title')}</Typography>
                    {faq.map(item => <details key={item.question} className="border-b border-primary/20 py-4">
                        <summary className="cursor-pointer font-semibold">{item.question}</summary>
                        <p className="mt-3">{item.answer}</p>
                    </details>)}
                    <Link to="/contact" className="mt-6 inline-flex items-center gap-2 font-semibold text-primary">{t('hero.contact')} <FaArrowRight className="rtl:rotate-180" aria-hidden /></Link>
                </div>
            </Section>
        </div>
    );
}

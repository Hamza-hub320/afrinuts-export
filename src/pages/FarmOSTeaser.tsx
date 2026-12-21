import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Helmet } from 'react-helmet-async';
import { motion } from 'framer-motion';
import { fadeIn, staggerContainer } from '@/utils/animations';
import { FaArrowDown, FaMobile, FaArrowRight, FaEnvelope, FaPaperPlane, FaChevronDown, FaClipboardCheck, FaBoxes, FaIndustry, FaFileAlt, FaSeedling, FaShieldAlt, FaWarehouse, FaRoute, FaUsers, FaHistory, FaLock, FaMapMarkerAlt, FaCheckCircle } from 'react-icons/fa';
import Section from '@/components/Section/Section';
import { Typography } from '@/components/Typography/Typography';
import { InfoCard } from '@/components/InfoCard/InfoCard';
import JsonLd from '@/components/Seo/JsonLd';
import heroImage from '@/assets/images/farm-os-hero.webp';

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
            <Section animate={false} className="flex min-h-[90vh] items-center justify-center">
                <motion.div className="mx-auto flex w-full max-w-6xl flex-col items-center gap-6 px-4 py-8 sm:px-6 lg:flex-row lg:gap-20 lg:px-8 lg:py-12"
                    initial="hidden" animate="visible" variants={staggerContainer}>
                    <motion.div className="w-full flex-1 text-center lg:max-w-xl lg:text-start" variants={fadeIn}>
                        <Typography variant="subhead" className="mb-3 uppercase tracking-widest text-primary">
                            <FaMobile className="me-2 inline text-accent" aria-hidden />{t('hero.eyebrow')}
                        </Typography>
                        <motion.h1 className="mb-4 font-display text-3xl leading-tight text-text-dark md:text-4xl lg:text-5xl"
                            style={{ letterSpacing: '-0.03em' }}>{t('hero.title')}</motion.h1>
                        <Typography variant="body" className="mb-5 text-base text-text-dark lg:text-lg">{t('hero.lead')}</Typography>
                        <motion.div variants={fadeIn} className="mb-5 text-start">
                            <InfoCard icon={FaMobile} title={t('hero.cardTitle')} variant="secondary" showInfoBadge={false}>
                                <Typography variant="small" className="text-gray-600">{t('hero.cardBody')}</Typography>
                            </InfoCard>
                        </motion.div>
                        <motion.div variants={fadeIn} className="mb-5 inline-flex items-center gap-2 rounded-full border border-primary/20 bg-primary/10 px-3 py-1.5 text-xs font-medium text-primary">
                            <FaMobile className="text-[10px]" aria-hidden />{t('hero.status')}
                        </motion.div>
                        <motion.div variants={fadeIn} className="flex flex-wrap gap-2.5 justify-center lg:justify-start">
                            <a href="#request-access" className="relative bg-gradient-to-r from-primary to-accent hover:from-accent hover:to-primary text-white px-5 py-2.5 rounded-full text-sm font-medium shadow-md inline-flex items-center gap-1.5">
                                <FaArrowDown className="text-xs" aria-hidden />{t('hero.request')}
                            </a>
                            <Link to="/contact" className="relative border border-primary/40 text-primary hover:bg-primary/5 px-5 py-2.5 rounded-full text-sm font-medium inline-flex items-center gap-1.5 bg-white/50 backdrop-blur-sm">
                                <FaEnvelope className="text-xs" aria-hidden />{t('hero.contact')}
                            </Link>
                        </motion.div>
                    </motion.div>
                    <motion.div className="w-full max-w-sm shrink-0 lg:ms-auto lg:w-[420px] lg:max-w-none" variants={fadeIn}>
                        <motion.div className="relative h-80 overflow-hidden rounded-[2rem] border-2 border-white/40 shadow-2xl lg:h-[690px]"
                            whileHover={{ scale: 1.02 }} transition={{ duration: 0.3 }}>
                            <img src={heroImage} alt={t('hero.imageAlt')} className="h-full w-full object-cover" />
                            <div className="absolute bottom-3 start-3 end-3 rounded-full bg-white/80 px-3 py-1 text-center backdrop-blur-sm">
                                <span className="text-xs font-semibold text-primary">{t('hero.imageLabel')}</span>
                            </div>
                        </motion.div>
                    </motion.div>
                </motion.div>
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
            <Section animate={false}>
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
            <Section id="request-access" animate={false} className="scroll-mt-24">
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
                        <button disabled={status === 'sending'} className="relative bg-gradient-to-r from-primary to-accent hover:from-accent hover:to-primary text-white px-5 py-2.5 rounded-full text-sm font-medium shadow-md inline-flex items-center gap-1.5 disabled:opacity-60">
                            <FaPaperPlane className="text-xs" aria-hidden />{t(status === 'sending' ? 'form.sending' : 'form.submit')}
                        </button>
                        <p role="status" aria-live="polite">{status === 'success' ? t('form.success') : status === 'error' ? t('form.error') : ''}</p>
                    </form>
                </div>
            </Section>
            <Section animate={false}>
                <div className="mx-auto max-w-3xl px-4 sm:px-6">
                    <Typography variant="h2" className="text-center text-primary mb-8">{t('faq.title')}</Typography>
                    <div className="space-y-3">
                        {faq.map(item => <details key={item.question} className="group bg-white/50 backdrop-blur-sm rounded-xl border border-white/30 overflow-hidden">
                            <summary className="flex items-center justify-between gap-3 p-4 cursor-pointer list-none hover:bg-white/30 transition-colors">
                                <span className="text-sm font-semibold text-primary">{item.question}</span>
                                <FaChevronDown className="shrink-0 text-accent text-xs transition-transform group-open:rotate-180" aria-hidden />
                            </summary>
                            <div className="px-4 pb-4">
                                <p className="text-gray-600 text-sm leading-relaxed">{item.answer}</p>
                            </div>
                        </details>)}
                    </div>
                    <Link to="/contact" className="mt-6 inline-flex items-center gap-2 font-semibold text-primary">{t('hero.contact')} <FaArrowRight className="rtl:rotate-180" aria-hidden /></Link>
                </div>
            </Section>
        </div>
    );
}

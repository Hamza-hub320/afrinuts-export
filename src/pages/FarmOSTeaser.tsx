import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Helmet } from 'react-helmet-async';
import { motion } from 'framer-motion';
import emailjs from '@emailjs/browser';
import {
    FaArrowDown, FaEnvelope, FaPaperPlane, FaLock, FaMobile, FaMobileAlt, FaCode, FaWifi, FaChartBar,
} from 'react-icons/fa';
import {
    LuSprout, LuLayers, LuSearchCheck, LuWarehouse, LuSun, LuGlobe, LuBook,
    LuMapPin, LuShieldCheck, LuUsers, LuFileText, LuWifiOff, LuChartNoAxesColumn,
} from 'react-icons/lu';
import Section from '@/components/Section/Section';
import { Typography } from '@/components/Typography/Typography';
import { InfoCard } from '@/components/InfoCard/InfoCard';
import JsonLd from '@/components/Seo/JsonLd';
import { fadeIn, staggerContainer } from '@/utils/animations';
import { trackCtaClick } from '@/utils/analytics';
import heroImage from '@/assets/images/farm-os-hero.webp';

const journeyIcons = [LuSprout, LuLayers, LuSearchCheck, LuWarehouse, LuSun, LuGlobe];
const outcomeIcons = [LuBook, LuMapPin, LuShieldCheck, LuUsers, LuFileText];
const builtIcons = [LuMapPin, LuGlobe, LuWifiOff, LuMapPin, LuChartNoAxesColumn];
const heroFacts = [
    { key: 'built', Icon: FaCode, style: 'bg-primary/10 text-primary' },
    { key: 'offline', Icon: FaWifi, style: 'bg-green-50 text-green-700' },
    { key: 'evidence', Icon: FaChartBar, style: 'bg-amber-50 text-amber-700' },
] as const;
type Field = 'name' | 'email' | 'company' | 'role' | 'message' | 'website';
type FormData = Record<Field, string>;
type Errors = Partial<Record<Field, string>>;
const emptyForm: FormData = { name: '', email: '', company: '', role: '', message: '', website: '' };
const canonical = 'https://www.afrinutsexport.com/farm-os-teaser';

export default function FarmOSTeaser() {
    const { t, i18n } = useTranslation('farmOsTeaser');
    const language = i18n.resolvedLanguage || i18n.language;
    const [data, setData] = useState<FormData>(emptyForm);
    const [errors, setErrors] = useState<Errors>({});
    const [status, setStatus] = useState<'idle' | 'sending' | 'success' | 'error'>('idle');
    const journey = t('journey.items', { returnObjects: true }) as { title: string; body: string }[];
    const outcomes = t('outcomes.items', { returnObjects: true }) as { title: string; body: string }[];
    const built = t('built.items', { returnObjects: true }) as { title: string; body: string }[];
    const unlock = t('access.unlock', { returnObjects: true }) as string[];
    const faq = t('faq.items', { returnObjects: true }) as { question: string; answer: string }[];

    function change(field: Field, value: string) {
        setData(previous => ({ ...previous, [field]: value }));
        setErrors(previous => ({ ...previous, [field]: undefined }));
        if (status === 'success' || status === 'error') setStatus('idle');
    }

    async function submit(event: React.FormEvent<HTMLFormElement>) {
        event.preventDefault();
        if (status === 'sending' || data.website.trim()) return;
        const next: Errors = {};
        for (const field of ['name', 'email', 'company', 'role'] as const) {
            if (!data[field].trim()) next[field] = t('form.required');
        }
        if (data.email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(data.email.trim())) {
            next.email = t('form.invalidEmail');
        }
        setErrors(next);
        if (Object.keys(next).length) return;
        setStatus('sending');
        try {
            const response = await emailjs.send('service_qftryeh', 'template_fktuno4', {
                from_name: data.name.trim(),
                from_email: data.email.trim(),
                request_type: 'farm-os-teaser-access',
                subject: t('form.subject'),
                message: [
                    t('form.company') + ': ' + data.company.trim(),
                    t('form.role') + ': ' + data.role.trim(),
                    t('form.message') + ': ' + data.message.trim(),
                ].join('\n'),
            }, 'BuIYx9hnXwuMJjbhE');
            if (response.status !== 200) throw new Error('Submission failed');
            setData(emptyForm);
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
                <link rel="canonical" href={canonical} />
                <meta property="og:title" content={t('seo.title')} />
                <meta property="og:description" content={t('seo.description')} />
                <meta property="og:url" content={canonical} />
            </Helmet>
            <JsonLd data={{
                '@context': 'https://schema.org',
                '@type': 'WebPage',
                name: t('seo.title'),
                description: t('seo.description'),
                inLanguage: language,
                url: canonical,
            }} />
            <section className="px-4 pb-10 pt-24 sm:px-6 md:pt-48 lg:pb-16 lg:pt-40">
                <motion.div className="mx-auto grid max-w-6xl items-center gap-8 lg:grid-cols-2 lg:gap-16"
                    initial="hidden" animate="visible" variants={staggerContainer}>
                    <div className="flex flex-col items-center text-center lg:block lg:text-start">
                        <motion.p variants={fadeIn} className="mb-4 flex max-w-full items-center justify-center gap-1.5 text-[10px] font-bold tracking-[0.12em] text-text-dark sm:text-sm sm:tracking-[0.18em] lg:justify-start">
                            <FaMobile className="shrink-0 text-sm text-accent sm:text-lg" aria-hidden />
                            <span>{t('hero.eyebrow')}</span>
                        </motion.p>
                        <motion.h1 variants={fadeIn} className="mb-5 font-display text-5xl font-bold leading-tight text-text-dark md:text-7xl">{t('hero.title')}</motion.h1>
                        <motion.p variants={fadeIn} className="mx-auto max-w-xl text-lg leading-relaxed md:text-xl lg:mx-0">{t('hero.lead')}</motion.p>
                        <motion.div variants={fadeIn} className="mt-6 w-full">
                            <InfoCard icon={FaMobileAlt} iconColor="text-accent" title={t('hero.cardTitle')}
                                variant="secondary" showInfoBadge={false}
                                className="[&>div.relative]:items-center lg:[&>div.relative]:items-start">
                                <Typography variant="small">{t('hero.cardBody')}</Typography>
                            </InfoCard>
                        </motion.div>
                        <motion.div variants={fadeIn} className="mt-5 flex flex-wrap justify-center gap-2 lg:justify-start">
                            {heroFacts.map(({ key, Icon, style }) => <span key={key}
                                className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-medium ${style}`}>
                                <Icon className="shrink-0 text-[10px]" aria-hidden />
                                {t('hero.facts.' + key + '.title')}
                            </span>)}
                        </motion.div>
                        <motion.div variants={fadeIn} className="mt-6 flex flex-wrap justify-center gap-2.5 lg:justify-start">
                            <a href="#request-access" onClick={() => trackCtaClick('request_investor_access', 'farm_os_teaser')}
                                className="inline-flex items-center gap-2 rounded-full bg-gradient-to-r from-primary to-accent px-5 py-2.5 text-sm font-medium text-white shadow-md hover:from-accent hover:to-primary">
                                {t('hero.request')}
                            </a>
                            <a href="#journey" className="inline-flex items-center gap-2 rounded-full border border-primary/40 bg-white/50 px-5 py-2.5 text-sm font-medium text-primary backdrop-blur-sm hover:bg-primary/5">
                                {t('hero.explore')}<FaArrowDown className="text-xs" aria-hidden />
                            </a>
                        </motion.div>
                        <motion.p variants={fadeIn} className="mt-5 inline-flex items-center gap-2 rounded-full border border-primary/30 bg-white/50 px-4 py-1.5 text-sm font-medium text-primary">
                            <span className="h-2 w-2 rounded-full bg-accent" aria-hidden />{t('hero.status')}
                        </motion.p>
                    </div>
                    <motion.div variants={fadeIn} className="w-full max-w-[450px] justify-self-center overflow-hidden rounded-[2rem] border-2 border-white/40 shadow-2xl transform-gpu"
                        style={{ transformStyle: 'preserve-3d', perspective: '1000px' }}
                        whileHover={{ scale: 1.03, rotateY: 2, transition: { duration: 0.3 } }}>
                        <img src={heroImage} alt={t('hero.imageAlt')} className="aspect-[3/4] w-full object-cover lg:aspect-auto lg:h-[690px]" />
                    </motion.div>
                </motion.div>
            </section>
            <Section id="journey" animate={false} className="scroll-mt-24">
                <div className="mx-auto max-w-6xl">
                    <p className="mb-2 text-sm font-bold tracking-[0.18em] text-primary">{t('journey.eyebrow')}</p>
                    <Typography variant="h2" className="mb-4">{t('journey.title')}</Typography>
                    <p className="mb-10 max-w-3xl text-lg leading-relaxed">{t('journey.intro')}</p>
                    <ol className="grid gap-x-6 gap-y-8 sm:grid-cols-2 lg:grid-cols-6">
                        {journey.map((item, index) => {
                            const Icon = journeyIcons[index];
                            return <li key={item.title} className={`relative text-start ${index < journey.length - 1
                                ? 'lg:after:absolute lg:after:start-14 lg:after:top-7 lg:after:w-[calc(100%+1.5rem)] lg:after:border-t-2 lg:after:border-dashed lg:after:border-primary/40'
                                : ''}`}>
                                <span className="relative z-10 mb-5 inline-flex h-14 w-14 items-center justify-center rounded-full bg-primary text-white">
                                    <Icon className="text-2xl" aria-hidden />
                                </span>
                                <p className="mb-1 text-xs font-bold uppercase tracking-widest text-accent">{t('journey.step', { number: index + 1 })}</p>
                                <h3 className="mb-2 text-lg font-semibold text-text-dark">{item.title}</h3>
                                <p className="text-sm leading-relaxed">{item.body}</p>
                            </li>;
                        })}
                    </ol>
                </div>
            </Section>
            <Section animate={false}>
                <div className="mx-auto max-w-6xl">
                    <p className="mb-2 text-sm font-bold tracking-[0.18em] text-primary">{t('outcomes.eyebrow')}</p>
                    <Typography variant="h2" className="mb-4">{t('outcomes.title')}</Typography>
                    <p className="mb-10 max-w-3xl text-lg leading-relaxed">{t('outcomes.intro')}</p>
                    <div className="grid gap-5 lg:grid-cols-3">
                        {[0, 2, 1, 3, 4].map(index => <InfoCard key={outcomes[index].title} icon={outcomeIcons[index]} title={outcomes[index].title}
                            iconColor={index === 0 ? 'text-white' : index === 2 || index === 4 ? 'text-accent' : 'text-primary'}
                            variant={(['primary', 'secondary', 'accent', 'secondary', 'accent'] as const)[index]}
                            showInfoBadge={false}
                            className={index === 0
                                ? 'h-full lg:col-span-2 !bg-none !bg-[#174c3b] !border-[#174c3b] [&_h3]:!text-white'
                                : index === 2 || index === 4 ? 'h-full !bg-none !bg-[#f1e6d2] !border-[#e7d3a6]' : 'h-full !bg-none !bg-white/80 !border-[#d4ded5]'}>
                            <Typography variant="small" className={index === 0 ? '!text-white/80' : ''}>{outcomes[index].body}</Typography>
                        </InfoCard>)}
                    </div>
                </div>
            </Section>
            <Section animate={false}>
                <div className="mx-auto max-w-6xl">
                    <p className="mb-2 text-sm font-bold tracking-[0.18em] text-primary">{t('built.eyebrow')}</p>
                    <Typography variant="h2" className="mb-4 max-w-3xl">{t('built.title')}</Typography>
                    <p className="mb-10 max-w-3xl text-lg leading-relaxed">{t('built.intro')}</p>
                    <div className="grid gap-5 lg:grid-cols-3">
                        {built.map((item, index) => <InfoCard key={item.title} icon={builtIcons[index]} title={item.title}
                            iconColor={index === 3 ? 'text-accent' : index === 4 ? 'text-white' : 'text-primary'}
                            variant={index === 3 ? 'accent' : index === 4 ? 'primary' : 'secondary'} showInfoBadge={false}
                            className={index === 3 ? 'h-full lg:col-span-2 !bg-none !bg-[#f1e6d2] !border-[#e7d3a6]' : index === 4
                                ? 'h-full !bg-none !bg-[#174c3b] !border-[#174c3b] [&_h3]:!text-white'
                                : 'h-full !bg-none !bg-white/80 !border-[#d4ded5]'}>
                            <Typography variant="small" className={index === 4 ? '!text-white/80' : ''}>{item.body}</Typography>
                        </InfoCard>)}
                    </div>
                    <div className="mt-5 grid gap-6 rounded-2xl bg-[#122923] p-6 text-white sm:p-10 lg:grid-cols-2 lg:items-center">
                        <div>
                            <h3 className="mb-4 font-display text-3xl leading-tight md:text-4xl">{t('built.statusTitle')}</h3>
                            <p className="leading-relaxed text-white/75">{t('built.statusBody')}</p>
                        </div>
                        <blockquote className="border-s-4 border-accent ps-5 text-lg font-semibold">{t('built.statusQuote')}</blockquote>
                    </div>
                </div>
            </Section>
            <Section id="request-access" animate={false} className="scroll-mt-24">
                <div className="mx-auto grid max-w-6xl gap-8 lg:grid-cols-2 lg:items-start lg:gap-16">
                    <div>
                        <p className="mb-2 text-sm font-bold tracking-[0.18em] text-primary">{t('access.eyebrow')}</p>
                        <Typography variant="h2" className="mb-4">{t('access.title')}</Typography>
                        <p className="mb-6 text-lg leading-relaxed">{t('access.intro')}</p>
                        <ul className="mb-6 border-y border-primary/20">
                            {unlock.map(item => <li key={item} className="flex items-center gap-3 border-b border-primary/20 py-3 last:border-b-0">
                                <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary">
                                    <FaLock aria-hidden />
                                </span>
                                <span className="font-semibold">{item}</span>
                            </li>)}
                        </ul>
                        <p>{t('access.deck')}</p>
                    </div>
                    <form onSubmit={submit} noValidate className="rounded-2xl border border-primary/15 bg-white/70 p-6 shadow-sm sm:p-8">
                        <h3 className="mb-2 text-xl font-bold text-text-dark">{t('form.title')}</h3>
                        <p className="mb-6 text-sm leading-relaxed">{t('form.intro')}</p>
                        <div className="grid gap-4 sm:grid-cols-2">
                        {(['name', 'email', 'company', 'role', 'message'] as const).map(field =>
                            <div key={field} className={field === 'message' ? 'sm:col-span-2' : ''}>
                                <label htmlFor={'teaser-' + field} className="block text-sm font-semibold">{t('form.' + field)}</label>
                                {field === 'message'
                                    ? <textarea id={'teaser-' + field} name={field} rows={3} value={data[field]}
                                        placeholder={t('form.placeholders.' + field)}
                                        onChange={e => change(field, e.target.value)}
                                        className="mt-1 block w-full rounded-xl border border-primary/20 bg-white/80 px-3 py-2 focus:border-primary focus:outline-none" />
                                    : <input id={'teaser-' + field} name={field} type={field === 'email' ? 'email' : 'text'} required
                                        placeholder={t('form.placeholders.' + field)}
                                        autoComplete={{ name: 'name', email: 'email', company: 'organization', role: 'organization-title' }[field]}
                                        value={data[field]} onChange={e => change(field, e.target.value)}
                                        aria-invalid={!!errors[field]} aria-describedby={errors[field] ? 'error-' + field : undefined}
                                        className="mt-1 block w-full rounded-xl border border-primary/20 bg-white/80 px-3 py-2 focus:border-primary focus:outline-none" />}
                                {errors[field] && <p id={'error-' + field} className="mt-1 text-sm text-red-700" role="alert">{errors[field]}</p>}
                            </div>
                        )}
                        </div>
                        <div className="hidden" aria-hidden="true">
                            <label>{t('form.website')}<input name="website" tabIndex={-1} autoComplete="off"
                                value={data.website} onChange={e => change('website', e.target.value)} /></label>
                        </div>
                        <button type="submit" disabled={status === 'sending'}
                            className="mt-5 inline-flex w-full items-center justify-center gap-1.5 rounded-full bg-gradient-to-r from-primary to-accent px-5 py-2.5 text-sm font-medium text-white shadow-md hover:from-accent hover:to-primary disabled:opacity-60">
                            <FaPaperPlane className="text-xs" aria-hidden />{t(status === 'sending' ? 'form.sending' : 'form.submit')}
                        </button>
                        <p role="status" aria-live="polite" className={status === 'error' ? 'text-red-700' : 'text-primary'}>
                            {status === 'success' ? t('form.success') : status === 'error' ? t('form.error') : ''}
                        </p>
                        <p className="mt-3 text-center text-sm">{t('form.emailPrompt')}{' '}
                            <a className="font-semibold text-primary underline" href="mailto:contact@afrinutsexport.com">{t('form.emailLink')}</a>
                        </p>
                    </form>
                </div>
            </Section>
            <Section animate={false}>
                <div className="mx-auto max-w-6xl">
                    <div className="max-w-4xl">
                    <p className="mb-2 text-sm font-bold tracking-[0.18em] text-primary">{t('faq.eyebrow')}</p>
                    <Typography variant="h2" className="mb-10">{t('faq.title')}</Typography>
                    <div className="border-t border-primary/20">
                        {faq.map((item, index) => <details key={item.question} name="farm-os-faq" open={index === 0 ? true : undefined}
                            className="group border-b border-primary/20">
                            <summary className="flex cursor-pointer list-none items-center justify-between gap-3 py-5 text-lg font-semibold text-text-dark focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary [&::-webkit-details-marker]:hidden">
                                <span>{item.question}</span>
                                <span aria-hidden className="shrink-0 text-2xl font-medium text-primary">
                                    <span className="group-open:hidden">+</span><span className="hidden group-open:inline">−</span>
                                </span>
                            </summary>
                            <p className="max-w-3xl pb-6 text-base leading-relaxed">{item.answer}</p>
                        </details>)}
                    </div>
                    <div className="mt-8 flex flex-wrap items-center gap-4">
                        <span>{t('faq.contactPrompt')}</span>
                        <Link to="/contact" className="inline-flex items-center justify-center rounded-full bg-gradient-to-r from-primary to-accent px-6 py-3 text-sm font-semibold text-white shadow-md hover:from-accent hover:to-primary">
                            {t('hero.contact')}
                        </Link>
                    </div>
                    </div>
                </div>
            </Section>
        </div>
    );
}

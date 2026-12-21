import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import LanguageDetector from 'i18next-browser-languagedetector';

// English translations
import homeEN from './locales/en/home.json';
import commonEN from './locales/en/common.json';
import aboutEN from './locales/en/about.json';
import productsEN from './locales/en/products.json';
import farmEN from './locales/en/farm.json';
import contactEN from './locales/en/contact.json';
import footerEN from './locales/en/footer.json';
import sustainabilityEN from './locales/en/sustainability.json';
import visionEN from './locales/en/vision.json';
import privacyEN from './locales/en/privacy.json';
import termsEN from './locales/en/terms.json';
import cookiesEN from './locales/en/cookies.json';
import newsEN from './locales/en/news.json';
import faqEN from './locales/en/faq.json';
import chatbotEN from './locales/en/chatbot.json';
import executiveEN from './locales/en/executive.json';
import storyEN from './locales/en/story.json';
import traceEN from './locales/en/trace.json';
import cookiePolicyEN from './locales/en/cookiePolicy.json';
import processingEN from './locales/en/processing.json';
import facilityEN from './locales/en/facility.json';
import certificationsEN from './locales/en/certifications.json';
import accessibilityEN from './locales/en/accessibility.json';
import investEN from './locales/en//invest.json';
import wholesaleEN from './locales/en//wholesale.json';
import partnersEN from './locales/en/partners.json';
import farmOsTeaserEN from './locales/en/farmOsTeaser.json';
import farmOsEN from './locales/en/farmOs.json'
import feedbackEN from './locales/en/feedback.json'
import communityEN from './locales/en/community.json'

// French translations
import homeFR from './locales/fr/home.json';
import commonFR from './locales/fr/common.json';
import aboutFR from './locales/fr/about.json';
import productsFR from './locales/fr/products.json';
import farmFR from './locales/fr/farm.json';
import contactFR from './locales/fr/contact.json';
import footerFR from './locales/fr/footer.json';
import sustainabilityFR from './locales/fr/sustainability.json';
import visionFR from './locales/fr/vision.json';
import privacyFR from './locales/fr/privacy.json';
import termsFR from './locales/fr/terms.json';
import cookiesFR from './locales/fr/cookies.json';
import newsFR from './locales/fr/news.json'
import faqFR from './locales/fr/faq.json';
import chatbotFR from './locales/fr/chatbot.json';
import executiveFR from './locales/fr/executive.json';
import storyFR from './locales/fr/story.json';
import traceFR from './locales/fr/trace.json';
import cookiePolicyFR from './locales/fr/cookiePolicy.json';
import processingFR from './locales/fr/processing.json';
import facilityFR from './locales/fr/facility.json';
import certificationsFR from './locales/fr/certifications.json';
import accessibilityFR from './locales/fr/accessibility.json';
import investFR from './locales/fr//invest.json';
import wholesaleFR from './locales/fr/wholesale.json';
import partnersFR from './locales/fr/partners.json';
import farmOsTeaserFR from './locales/fr/farmOsTeaser.json';
import farmOsFR from './locales/fr/farmOs.json';
import feedbackFR from './locales/fr/feedback.json';
import communityFR from './locales/fr/community.json';

// Arabic translations
import homeAR from './locales/ar/home.json';
import commonAR from './locales/ar/common.json';
import aboutAR from './locales/ar/about.json';
import productsAR from './locales/ar/products.json';
import farmAR from './locales/ar/farm.json';
import contactAR from './locales/ar/contact.json';
import footerAR from './locales/ar/footer.json';
import sustainabilityAR from './locales/ar/sustainability.json';
import visionAR from './locales/ar/vision.json';
import privacyAR from './locales/ar/privacy.json';
import termsAR from './locales/ar/terms.json';
import cookiesAR from './locales/ar/cookies.json';
import newsAR from './locales/ar/news.json'
import faqAR from './locales/ar/faq.json';
import chatbotAR from './locales/ar/chatbot.json';
import executiveAR from './locales/ar/executive.json';
import storyAR from './locales/ar/story.json';
import traceAR from './locales/ar/trace.json';
import cookiePolicyAR from './locales/ar/cookiePolicy.json';
import processingAR from './locales/ar/processing.json';
import facilityAR from './locales/ar/facility.json';
import certificationsAR from './locales/ar/certifications.json';
import accessibilityAR from './locales/ar/accessibility.json';
import investAR from './locales/ar/invest.json';
import wholesaleAR from './locales/ar/wholesale.json';
import partnersAR from './locales/ar/partners.json';
import farmOsTeaserAR from './locales/ar/farmOsTeaser.json';
import farmOsAR from './locales/ar/farmOs.json';
import feedbackAR from './locales/ar/feedback.json';
import communityAR from './locales/ar/community.json';



// Type definitions
type SupportedLanguages = 'en' | 'fr' | 'ar';

interface TranslationResources {
    home: typeof homeEN;
    common: typeof commonEN;
    about: typeof aboutEN;
    products: typeof productsEN;
    farm: typeof farmEN;
    contact: typeof contactEN;
    footer: typeof footerEN;
    sustainability: typeof sustainabilityEN;
    vision: typeof visionEN;
    privacy: typeof privacyEN;
    terms:  typeof termsEN;
    cookies: typeof cookiesEN;
    news: typeof newsEN;
    faq: typeof faqEN;
    chatbot: typeof chatbotEN;
    executive: typeof executiveEN;
    story: typeof storyEN;
    trace: typeof traceEN;
    cookiePolicy: typeof cookiePolicyEN;
    processing: typeof processingEN;
    facility: typeof facilityEN;
    certifications: typeof certificationsEN;
    accessibility: typeof accessibilityEN;
    invest: typeof investEN;
    wholesale: typeof wholesaleEN;
    partnersEN: typeof partnersEN;
    farmOsTeaser: typeof farmOsTeaserEN;
    farmOs: typeof farmOsEN,
    feedback: typeof feedbackEN,
    community: typeof communityEN
}

interface I18nOptions {
    fallbackLng: SupportedLanguages;
    debug: boolean;
    supportedLngs: SupportedLanguages[];
    ns: Array<keyof TranslationResources>;
    defaultNS: keyof TranslationResources;
    resources: Record<SupportedLanguages, TranslationResources>;
    interpolation: {
        escapeValue: boolean;
    };
    detection: {
        order: string[];
        caches: string[];
        lookupQuerystring: string;
        lookupCookie: string;
        lookupLocalStorage: string;
    };
}

const resources: Record<SupportedLanguages, TranslationResources> = {
    en: {
        home: homeEN,
        common: commonEN,
        about: aboutEN,
        products: productsEN,
        farm: farmEN,
        contact: contactEN,
        footer: footerEN,
        sustainability: sustainabilityEN,
        vision: visionEN,
        privacy: privacyEN,
        terms: termsEN,
        cookies: cookiesEN,
        news: newsEN,
        faq: faqEN,
        chatbot: chatbotEN,
        executive: executiveEN,
        story: storyEN,
        trace: traceEN,
        cookiePolicy: cookiePolicyEN,
        processing: processingEN,
        facility: facilityEN,
        certifications: certificationsEN,
        accessibility: accessibilityEN,
        invest: investEN,
        wholesale: wholesaleEN,
        partners: partnersEN,
        farmOsTeaser: farmOsTeaserEN,
        farmOs: farmOsEN,
        feedback: feedbackEN,
        community: communityEN
    },
    fr: {
        home: homeFR,
        common: commonFR,
        about: aboutFR,
        products: productsFR,
        farm: farmFR,
        contact: contactFR,
        footer: footerFR,
        sustainability: sustainabilityFR,
        vision: visionFR,
        privacy: privacyFR,
        terms: termsFR,
        cookies: cookiesFR,
        news: newsFR,
        faq: faqFR,
        chatbot: chatbotFR,
        executive: executiveFR,
        story: storyFR,
        trace: traceFR,
        cookiePolicy: cookiePolicyFR,
        processing: processingFR,
        facility: facilityFR,
        certifications: certificationsFR,
        accessibility: accessibilityFR,
        invest: investFR,
        wholesale: wholesaleFR,
        partners: partnersFR,
        farmOsTeaser: farmOsTeaserFR,
        farmOs: farmOsFR,
        feedback: feedbackFR,
        community: communityFR
    },
    ar: {
        home: homeAR,
        common: commonAR,
        about: aboutAR,
        products: productsAR,
        farm: farmAR,
        contact: contactAR,
        footer: footerAR,
        sustainability: sustainabilityAR,
        vision: visionAR,
        privacy: privacyAR,
        terms: termsAR,
        cookies: cookiesAR,
        news: newsAR,
        faq: faqAR,
        chatbot: chatbotAR,
        executive: executiveAR,
        story: storyAR,
        trace: traceAR,
        cookiePolicy: cookiePolicyAR,
        processing: processingAR,
        facility: facilityAR,
        certifications: certificationsAR,
        accessibility: accessibilityAR,
        invest: investAR,
        wholesale: wholesaleAR,
        partners: partnersAR,
        farmOsTeaser: farmOsTeaserAR,
        farmOs: farmOsAR,
        feedback: feedbackAR,
        community: communityAR
    }
};

const options: I18nOptions = {
    fallbackLng: 'en',
    debug: process.env.NODE_ENV === 'development',
    supportedLngs: ['en', 'fr', 'ar'],
    ns: ['home', 'common', 'about', 'products', 'farm', 'contact', 'footer', 'sustainability', 'vision', 'privacy', 'terms', 'cookies',
        'cookiePolicy', 'news', 'faq', 'chatbot', 'executive', 'story','trace', 'processing', 'facility',
        'certifications', 'accessibility', 'invest', 'wholesale', 'partners', 'farmOsTeaser', 'farmOs', 'feedback', 'community'],
    defaultNS: 'common',
    resources,
    interpolation: {
        escapeValue: false
    },
    detection: {
        order: ['querystring', 'cookie', 'localStorage', 'navigator', 'htmlTag'],
        caches: ['localStorage', 'cookie'],
        lookupQuerystring: 'lng',
        lookupCookie: 'i18next',
        lookupLocalStorage: 'i18nextLng'
    },
    returnObjects: true
};

i18n
    .use(LanguageDetector)
    .use(initReactI18next)
    .init(options)
    .then(() => {
        console.log('i18n initialized successfully');
        // Set RTL/LTR direction based on language
        document.documentElement.dir = i18n.language === 'ar' ? 'rtl' : 'ltr';
        document.documentElement.lang = i18n.language;
    })
    .catch((err) => {
        console.error('i18n initialization failed:', err);
    });

// Handle language changes
i18n.on('languageChanged', (lng) => {
    document.documentElement.dir = lng === 'ar' ? 'rtl' : 'ltr';
    document.documentElement.lang = lng;
});

export default i18n;
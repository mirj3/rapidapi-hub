import dns from 'node:dns/promises';

const DEFAULT_HEADERS = {
    'User-Agent': 'Mozilla/5.0 (compatible; PodcastSponsorLeadFinder/1.0; +https://apify.com)',
    Accept: 'application/rss+xml, application/xml, text/xml, application/json, */*',
};

const HOSTING_PROVIDERS = [
    { name: 'Megaphone (Spotify DAI)', re: /megaphone\.fm/i },
    { name: 'Spotify for Podcasters (Anchor)', re: /anchor\.fm|spotify\.com/i },
    { name: 'Buzzsprout', re: /buzzsprout\.com/i },
    { name: 'Captivate', re: /captivate\.fm/i },
    { name: 'Libsyn', re: /libsyn\.com/i },
    { name: 'Simplecast', re: /simplecast\.com/i },
    { name: 'Transistor', re: /transistor\.fm/i },
    { name: 'Podbean', re: /podbean\.com/i },
    { name: 'Acast', re: /acast\.com/i },
    { name: 'Omny Studio', re: /omny\.fm|omnycontent\.com/i },
    { name: 'Spreaker', re: /spreaker\.com/i },
    { name: 'RedCircle', re: /redcircle\.com/i },
    { name: 'Substack', re: /substack\.com/i },
    { name: 'Blubrry', re: /blubrry\.com/i },
    { name: 'ART19', re: /art19\.com/i },
    { name: 'SoundCloud', re: /soundcloud\.com/i },
];

const IGNORED_EMAIL_DOMAINS = [
    'anchor.fm', 'buzzsprout.com', 'libsyn.com', 'captivate.fm', 'podbean.com',
    'simplecast.com', 'transistor.fm', 'spreaker.com', 'acast.com', 'megaphone.fm',
    'apple.com', 'spotify.com', 'example.com', 'test.com', 'email.com',
];

const NON_SPONSOR_URL_DOMAINS = [
    'apple.com', 'podcasts.apple.com', 'spotify.com', 'open.spotify.com',
    'youtube.com', 'youtu.be', 'instagram.com', 'twitter.com', 'x.com',
    'linkedin.com', 'facebook.com', 'tiktok.com', 'threads.net', 'patreon.com',
    'anchor.fm', 'buzzsprout.com', 'captivate.fm', 'libsyn.com', 'podbean.com',
    'simplecast.com', 'transistor.fm', 'megaphone.fm', 'acast.com', 'linktr.ee',
    'w3.org', 'schema.org',
];

const mxCache = new Map();

async function checkEmailMx(email) {
    if (!email || !email.includes('@')) return false;
    const domain = email.split('@')[1].toLowerCase().trim();
    if (!domain) return false;
    if (mxCache.has(domain)) return mxCache.get(domain);

    try {
        const records = await Promise.race([
            dns.resolveMx(domain),
            new Promise((_, reject) => setTimeout(() => reject(new Error('DNS timeout')), 3000)),
        ]);
        const valid = Array.isArray(records) && records.length > 0;
        mxCache.set(domain, valid);
        return valid;
    } catch {
        mxCache.set(domain, false);
        return false;
    }
}

function cleanXmlValue(raw) {
    if (!raw) return '';
    return String(raw)
        .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
        .replace(/<[^>]+>/g, ' ')
        .replace(/&amp;/g, '&')
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&quot;/g, '"')
        .replace(/&#39;|&apos;/g, "'")
        .replace(/&nbsp;/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
}

function extractTag(xml, tagName) {
    const re = new RegExp(`<${tagName}[^>]*>([\\s\\S]*?)<\\/${tagName}>`, 'i');
    const m = xml.match(re);
    return m ? cleanXmlValue(m[1]) : '';
}

function extractEmailsFromText(text) {
    if (!text) return [];
    const matches = text.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,8}/g) || [];
    const out = [];
    const seen = new Set();
    for (const raw of matches) {
        const email = raw.toLowerCase();
        if (seen.has(email)) continue;
        if (/^(noreply|no-reply|donotreply|support|privacy|legal|abuse|dmca)@/i.test(email)) continue;
        const domain = email.split('@')[1] || '';
        if (IGNORED_EMAIL_DOMAINS.some((d) => domain === d || domain.endsWith(`.${d}`))) continue;
        seen.add(email);
        out.push(email);
    }
    return out;
}

function detectHostingProvider(feedUrl) {
    if (!feedUrl) return 'Unknown / Self-Hosted';
    for (const p of HOSTING_PROVIDERS) {
        if (p.re.test(feedUrl)) return p.name;
    }
    return 'Custom / Other';
}

function extractSponsorsAndCodes(episodesText) {
    const sponsors = new Set();
    const promoCodes = new Set();
    const sponsorUrls = new Set();

    // 1. Sponsor brand mentions
    const sponsorPatterns = [
        /(?:sponsored by|brought to you by|presented by|made possible by|supported by|partnered with)\s+([A-Z][A-Za-z0-9&.'-]{1,30}(?:\s+[A-Z][A-Za-z0-9&.'-]{1,20}){0,2})/g,
        /thanks to\s+([A-Z][A-Za-z0-9&.'-]{1,30}(?:\s+[A-Z][A-Za-z0-9&.'-]{1,20}){0,2})\s+for\s+(?:sponsoring|supporting)/gi,
    ];
    for (const re of sponsorPatterns) {
        let m;
        while ((m = re.exec(episodesText)) !== null) {
            const brand = m[1].replace(/[.,:;!?]+$/, '').trim();
            if (brand.length >= 2 && !/^(The|This|Our|Your|Today|Episode|Podcast)$/i.test(brand)) {
                sponsors.add(brand);
            }
        }
    }

    // 2. Promo / discount codes
    const codePatterns = [
        /(?:use\s+(?:promo\s+|discount\s+|offer\s+)?code|promo\s+code|discount\s+code|coupon\s+code)\s*[:\-]?\s*["']?([A-Z0-9]{3,20})["']?/gi,
    ];
    for (const re of codePatterns) {
        let m;
        while ((m = re.exec(episodesText)) !== null) {
            const code = m[1].toUpperCase();
            if (!/^(THE|FOR|AND|WITH|OFF|GET|FREE|HERE|LINK|CODE|PROMO|YOUR|THIS|THAT|FROM|SAVE)$/i.test(code)) {
                promoCodes.add(code);
            }
        }
    }

    // 3. Sponsor-context URLs
    const sponsorLineRe = /(?:sponsor|partner|promo|discount|offer|code|deal)[^\n]{0,160}?(https?:\/\/[^\s"'<>)\]]+)/gi;
    let um;
    while ((um = sponsorLineRe.exec(episodesText)) !== null) {
        try {
            const u = new URL(um[1].replace(/[.,;!?]+$/, ''));
            const host = u.hostname.replace(/^www\./, '').toLowerCase();
            if (!NON_SPONSOR_URL_DOMAINS.some((d) => host === d || host.endsWith(`.${d}`))) {
                sponsorUrls.add(host);
            }
        } catch {
            // ignore malformed URL
        }
    }

    return {
        detectedSponsors: Array.from(sponsors).slice(0, 10),
        detectedPromoCodes: Array.from(promoCodes).slice(0, 10),
        sponsorDomains: Array.from(sponsorUrls).slice(0, 10),
    };
}

export async function searchApplePodcasts(term, country = 'US', limit = 25) {
    const url = `https://itunes.apple.com/search?media=podcast&entity=podcast&country=${encodeURIComponent(country)}&limit=${Math.min(200, limit)}&term=${encodeURIComponent(term)}`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 12000);
    try {
        const res = await fetch(url, { headers: DEFAULT_HEADERS, signal: controller.signal });
        if (!res.ok) return [];
        const data = await res.json();
        return Array.isArray(data.results) ? data.results : [];
    } catch {
        return [];
    } finally {
        clearTimeout(timer);
    }
}

export async function auditPodcastFeed(appleShow, options = {}) {
    const {
        maxDaysSinceLastEpisode = 90,
        verifyEmailMx = true,
        episodesToScanForSponsors = 5,
        searchTerm = '',
    } = options;

    const feedUrl = appleShow.feedUrl || null;
    const base = {
        searchTerm,
        appleId: appleShow.collectionId ? String(appleShow.collectionId) : null,
        podcastName: appleShow.collectionName || appleShow.trackName || '',
        author: appleShow.artistName || '',
        primaryGenre: appleShow.primaryGenreName || '',
        genres: Array.isArray(appleShow.genres) ? appleShow.genres : [],
        country: appleShow.country || '',
        episodeCount: appleShow.trackCount ?? null,
        applePodcastUrl: appleShow.collectionViewUrl || null,
        feedUrl,
        hostingProvider: detectHostingProvider(feedUrl),
    };

    if (!feedUrl) {
        return {
            ...base,
            websiteUrl: null,
            hostEmail: null,
            allEmailsFound: [],
            emailMxValid: false,
            isActiveShow: false,
            daysSinceLastEpisode: null,
            avgDaysBetweenEpisodes: null,
            lastEpisodeDate: null,
            hasActiveSponsors: false,
            detectedSponsors: [],
            detectedPromoCodes: [],
            sponsorDomains: [],
            outreachScore: 0,
            error: 'No RSS feedUrl available from Apple Podcasts',
            analyzedAt: new Date().toISOString(),
        };
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 12000);
    let xml = '';
    try {
        const res = await fetch(feedUrl, { headers: DEFAULT_HEADERS, redirect: 'follow', signal: controller.signal });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        // Read up to 450KB to avoid downloading massive 10MB feeds
        const text = await res.text();
        xml = text.slice(0, 450000);
    } catch (err) {
        return {
            ...base,
            websiteUrl: null,
            hostEmail: null,
            allEmailsFound: [],
            emailMxValid: false,
            isActiveShow: false,
            daysSinceLastEpisode: null,
            avgDaysBetweenEpisodes: null,
            lastEpisodeDate: null,
            hasActiveSponsors: false,
            detectedSponsors: [],
            detectedPromoCodes: [],
            sponsorDomains: [],
            outreachScore: 0,
            error: `RSS fetch failed: ${err.message}`,
            analyzedAt: new Date().toISOString(),
        };
    } finally {
        clearTimeout(timer);
    }

    // Split channel header vs <item> episodes
    const firstItemIdx = xml.search(/<item[\s>]/i);
    const channelXml = firstItemIdx > -1 ? xml.slice(0, firstItemIdx) : xml;

    const websiteUrl = extractTag(channelXml, 'link') || null;
    const itunesEmail = extractTag(channelXml, 'itunes:email');
    const managingEditor = extractTag(channelXml, 'managingEditor');
    const channelDesc = extractTag(channelXml, 'description');
    const itunesSummary = extractTag(channelXml, 'itunes:summary');

    const candidateEmails = [
        ...extractEmailsFromText(itunesEmail),
        ...extractEmailsFromText(managingEditor),
        ...extractEmailsFromText(channelDesc),
        ...extractEmailsFromText(itunesSummary),
    ];
    const uniqueEmails = Array.from(new Set(candidateEmails));
    const hostEmail = uniqueEmails[0] || null;

    const emailMxValid = hostEmail && verifyEmailMx ? await checkEmailMx(hostEmail) : false;

    // Extract recent episodes
    const itemMatches = xml.match(/<item[\s>][\s\S]*?<\/item>/gi) || [];
    const recentItems = itemMatches.slice(0, Math.max(episodesToScanForSponsors, 5));

    const epDates = [];
    const sponsorTexts = [];
    for (let i = 0; i < recentItems.length; i++) {
        const itemXml = recentItems[i];
        const pubRaw = extractTag(itemXml, 'pubDate');
        if (pubRaw) {
            const d = new Date(pubRaw);
            if (!Number.isNaN(d.getTime())) epDates.push(d);
        }
        if (i < episodesToScanForSponsors) {
            const desc = extractTag(itemXml, 'content:encoded') || extractTag(itemXml, 'description') || extractTag(itemXml, 'itunes:summary');
            if (desc) sponsorTexts.push(desc);
        }
    }

    epDates.sort((a, b) => b.getTime() - a.getTime());
    const lastEpisodeDate = epDates[0] ? epDates[0].toISOString() : null;
    const daysSinceLastEpisode = epDates[0]
        ? Math.max(0, Math.round((Date.now() - epDates[0].getTime()) / (1000 * 60 * 60 * 24)))
        : null;

    let avgDaysBetweenEpisodes = null;
    if (epDates.length >= 2) {
        const spanDays = (epDates[0].getTime() - epDates[epDates.length - 1].getTime()) / (1000 * 60 * 60 * 24);
        avgDaysBetweenEpisodes = Number((spanDays / (epDates.length - 1)).toFixed(1));
    }

    const isActiveShow = daysSinceLastEpisode !== null && daysSinceLastEpisode <= maxDaysSinceLastEpisode;
    const { detectedSponsors, detectedPromoCodes, sponsorDomains } = extractSponsorsAndCodes(sponsorTexts.join('\n'));
    const hasActiveSponsors = detectedSponsors.length > 0 || detectedPromoCodes.length > 0 || sponsorDomains.length > 0;

    // Compute 0-100 Outreach Readiness Score
    let outreachScore = 0;
    if (isActiveShow) outreachScore += 30;
    if (daysSinceLastEpisode !== null && daysSinceLastEpisode <= 21) outreachScore += 10;
    if (hostEmail) outreachScore += 20;
    if (emailMxValid) outreachScore += 15;
    if (hasActiveSponsors) outreachScore += 15;
    if ((base.episodeCount || 0) >= 30) outreachScore += 10;
    outreachScore = Math.min(100, outreachScore);

    return {
        ...base,
        websiteUrl,
        hostEmail,
        allEmailsFound: uniqueEmails.slice(0, 5),
        emailMxValid,
        isActiveShow,
        daysSinceLastEpisode,
        avgDaysBetweenEpisodes,
        lastEpisodeDate,
        hasActiveSponsors,
        detectedSponsors,
        detectedPromoCodes,
        sponsorDomains,
        outreachScore,
        analyzedAt: new Date().toISOString(),
    };
}

export function buildSummaryReport(leads) {
    const active = leads.filter((l) => l.isActiveShow);
    const withEmail = leads.filter((l) => l.hostEmail);
    const mxValid = leads.filter((l) => l.emailMxValid);
    const withSponsors = leads.filter((l) => l.hasActiveSponsors);

    const sorted = [...leads].sort((a, b) => b.outreachScore - a.outreachScore);

    const lines = [];
    lines.push('# Podcast Host Email & Sponsor Lead Report');
    lines.push(`*Total Audited: ${leads.length} | Active Shows: ${active.length} | With Email: ${withEmail.length} (MX Valid: ${mxValid.length}) | Active Sponsors Detected: ${withSponsors.length}*`);
    lines.push('');
    lines.push('| Podcast | Score | Active | Host Email | MX | Sponsors / Codes | Hosting |');
    lines.push('|---|---:|---|---|---|---:|---|');

    for (const l of sorted.slice(0, 40)) {
        const sp = [...(l.detectedSponsors || []), ...(l.detectedPromoCodes || []).map((c) => `CODE:${c}`)].slice(0, 3).join(', ') || '—';
        lines.push(`| **${l.podcastName.slice(0, 40)}** | **${l.outreachScore}** | ${l.isActiveShow ? `Yes (${l.daysSinceLastEpisode}d)` : 'No'} | ${l.hostEmail || '—'} | ${l.emailMxValid ? '✅' : '—'} | ${sp} | ${l.hostingProvider} |`);
    }

    return {
        summaryJson: {
            generatedAt: new Date().toISOString(),
            totalAudited: leads.length,
            activeShowsCount: active.length,
            withEmailCount: withEmail.length,
            mxVerifiedEmailCount: mxValid.length,
            withActiveSponsorsCount: withSponsors.length,
            topLeads: sorted.slice(0, 20).map((l) => ({
                podcastName: l.podcastName,
                outreachScore: l.outreachScore,
                hostEmail: l.hostEmail,
                emailMxValid: l.emailMxValid,
                daysSinceLastEpisode: l.daysSinceLastEpisode,
                detectedSponsors: l.detectedSponsors,
                detectedPromoCodes: l.detectedPromoCodes,
                hostingProvider: l.hostingProvider,
            })),
        },
        markdown: lines.join('\n'),
    };
}

const DEFAULT_HEADERS = {
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
    Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
    'Accept-Language': 'en-US,en;q=0.9',
};

const AD_PIXELS = [
    { name: 'Meta Pixel', re: /connect\.facebook\.net|fbevents\.js|\bfbq\s*\(/i },
    { name: 'Google Ads / GA4', re: /googletagmanager\.com|googleadservices\.com|\bgtag\s*\(/i },
    { name: 'TikTok Pixel', re: /analytics\.tiktok\.com|\bttq\./i },
    { name: 'Pinterest Tag', re: /s\.pinimg\.com\/ct\/core\.js|\bpintrk\s*\(/i },
    { name: 'Snapchat Pixel', re: /sc-static\.net\/scevent/i },
    { name: 'Microsoft / Bing Ads', re: /bat\.bing\.com/i },
    { name: 'Reddit Pixel', re: /redditstatic\.com\/ads|\brdt\s*\(/i },
];

const SHOPIFY_APPS = [
    // Email & SMS Marketing
    { name: 'Klaviyo', re: /klaviyo\.com|static\.klaviyo/i },
    { name: 'Omnisend', re: /omnisend\.com|omnisnippet/i },
    { name: 'Attentive', re: /attn\.tv|attentivemobile/i },
    { name: 'Postscript', re: /postscript\.io/i },
    { name: 'Privy', re: /privy\.com/i },
    { name: 'Mailchimp', re: /chimpstatic\.com|mailchimp\.com/i },
    // Reviews & UGC
    { name: 'Yotpo', re: /yotpo\.com|staticw2\.yotpo/i },
    { name: 'Judge.me', re: /judge\.me/i },
    { name: 'Okendo', re: /okendo\.io/i },
    { name: 'Loox', re: /loox\.io/i },
    { name: 'Stamped.io', re: /stamped\.io/i },
    { name: 'Junip', re: /juniphq\.com/i },
    { name: 'Trustpilot', re: /trustpilot\.com/i },
    // Support & Chat
    { name: 'Gorgias', re: /gorgias\.chat|gorgias\.io/i },
    { name: 'Zendesk', re: /zdassets\.com|zendesk\.com/i },
    { name: 'Intercom', re: /widget\.intercom\.io/i },
    { name: 'Tidio', re: /tidio\.co/i },
    // Subscriptions, Returns, Loyalty & Analytics
    { name: 'Recharge', re: /rechargepayments\.com|rechargeapps\.com/i },
    { name: 'Skio', re: /skio\.com/i },
    { name: 'Loop Returns', re: /loopreturns\.com/i },
    { name: 'AfterShip', re: /aftership\.com/i },
    { name: 'Smile.io', re: /smile\.io/i },
    { name: 'Rebuy', re: /rebuyengine\.com/i },
    { name: 'Triple Whale', re: /triplewhale\.com/i },
    { name: 'Hotjar', re: /static\.hotjar\.com/i },
    { name: 'Microsoft Clarity', re: /clarity\.ms\/tag/i },
    { name: 'OneTrust / Cookiebot', re: /cdn\.cookielaw\.org|consent\.cookiebot\.com/i },
    { name: 'Shop Pay', re: /shop\.app\/pay|shopify-accelerated-checkout/i },
];

const JUNK_EMAIL_DOMAINS = [
    'example.com', 'sentry.io', 'shopify.com', 'wixpress.com', 'w3.org',
    'klaviyo.com', 'yotpo.com', 'gorgias.io', 'zendesk.com', 'google.com',
    'facebook.com', 'instagram.com', 'domain.com', 'email.com', 'yoursite.com',
];

export function normalizeDomain(raw) {
    return String(raw || '')
        .trim()
        .toLowerCase()
        .replace(/^https?:\/\//, '')
        .replace(/^www\./, '')
        .split('/')[0]
        .split('?')[0]
        .trim();
}

async function fetchSafe(url, timeoutMs = 12000) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
        const res = await fetch(url, {
            headers: DEFAULT_HEADERS,
            redirect: 'follow',
            signal: controller.signal,
        });
        const text = await res.text();
        return { ok: res.ok, status: res.status, text, finalUrl: res.url };
    } catch (err) {
        return { ok: false, status: 0, text: '', error: err.message };
    } finally {
        clearTimeout(timer);
    }
}

function extractMeta(html) {
    const title = (html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] || '')
        .replace(/\s+/g, ' ')
        .trim();
    const descMatch = html.match(/<meta[^>]+name=["']description["'][^>]+content=["']([^"']+)["']/i)
        || html.match(/<meta[^>]+content=["']([^"']+)["'][^>]+name=["']description["']/i);
    const description = descMatch ? descMatch[1].trim() : null;

    const currencyMatch = html.match(/"currency"\s*:\s*"([A-Z]{3})"/i)
        || html.match(/Shopify\.currency\s*=\s*\{[^}]*"active"\s*:\s*"([A-Z]{3})"/i);
    const currency = currencyMatch ? currencyMatch[1].toUpperCase() : 'USD';

    return { title, description, currency };
}

function extractEmails(text) {
    if (!text) return [];
    const matches = text.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,8}/g) || [];
    const clean = new Set();
    for (const raw of matches) {
        const email = raw.toLowerCase();
        if (/\.(png|jpg|jpeg|gif|svg|webp|css|js|woff|woff2)$/i.test(email)) continue;
        const domain = email.split('@')[1] || '';
        if (JUNK_EMAIL_DOMAINS.some((d) => domain === d || domain.endsWith(`.${d}`))) continue;
        if (email.length > 65) continue;
        clean.add(email);
    }
    return Array.from(clean).slice(0, 6);
}

function extractSocials(html) {
    const pick = (re) => {
        const m = html.match(re);
        return m ? m[0].replace(/["'<>\\]+$/, '') : null;
    };
    return {
        instagramUrl: pick(/https?:\/\/(?:www\.)?instagram\.com\/[a-zA-Z0-9._-]+/i),
        tiktokUrl: pick(/https?:\/\/(?:www\.)?tiktok\.com\/@[a-zA-Z0-9._-]+/i),
        facebookUrl: pick(/https?:\/\/(?:www\.)?facebook\.com\/[a-zA-Z0-9._-]+/i),
        youtubeUrl: pick(/https?:\/\/(?:www\.)?youtube\.com\/(?:@|c\/|channel\/|user\/)[a-zA-Z0-9._-]+/i),
        linkedinUrl: pick(/https?:\/\/(?:www\.)?linkedin\.com\/company\/[a-zA-Z0-9._-]+/i),
        pinterestUrl: pick(/https?:\/\/(?:www\.)?pinterest\.com\/[a-zA-Z0-9._-]+/i),
    };
}

function round2(n) {
    return Number(Number(n).toFixed(2));
}

function computeQualityScore({ isShopify, productCount, avgPrice, adPixels, installedApps, emails }) {
    if (!isShopify) return { score: 0, tier: 'Non-Shopify' };

    let score = 15; // Base for verified live Shopify store
    if (productCount >= 100) score += 20;
    else if (productCount >= 25) score += 14;
    else if (productCount > 0) score += 8;

    if (avgPrice !== null) {
        if (avgPrice >= 100) score += 15;
        else if (avgPrice >= 50) score += 10;
        else if (avgPrice >= 20) score += 5;
    }

    // Active ad pixels = strong paid marketing budget signal
    score += Math.min(25, adPixels.length * 8);

    // Installed paid Shopify apps = proven software spending willingness
    score += Math.min(20, installedApps.length * 4);

    // Reachability
    if (emails.length > 0) score += 5;

    score = Math.min(100, Math.round(score));
    let tier = 'Starter';
    if (score >= 75) tier = 'Enterprise / High-Spend';
    else if (score >= 50) tier = 'Growth';

    return { score, tier };
}

export async function qualifyStore(rawDomain, checkContactPage = true) {
    const domain = normalizeDomain(rawDomain);
    if (!domain) {
        return { domain: String(rawDomain), error: 'Invalid domain', isShopify: false, merchantQualityScore: 0 };
    }

    const baseUrl = `https://${domain}`;
    const [homeRes, productsRes] = await Promise.all([
        fetchSafe(baseUrl),
        fetchSafe(`${baseUrl}/products.json?limit=250`),
    ]);

    if (!homeRes.ok && !productsRes.ok) {
        return {
            domain,
            url: baseUrl,
            isShopify: false,
            merchantQualityScore: 0,
            storeTier: 'Unreachable',
            error: `HTTP ${homeRes.status || 'ERR'} (${homeRes.error || 'unreachable'})`,
            analyzedAt: new Date().toISOString(),
        };
    }

    const html = homeRes.text || '';
    let products = [];
    let productsApiAccessible = false;
    if (productsRes.ok && productsRes.text.trim().startsWith('{')) {
        try {
            const parsed = JSON.parse(productsRes.text);
            if (Array.isArray(parsed.products)) {
                products = parsed.products;
                productsApiAccessible = true;
            }
        } catch {
            // Non-JSON response
        }
    }

    const isShopify = productsApiAccessible
        || /cdn\.shopify\.com|Shopify\.shop|shopify-features|myshopify\.com/i.test(html);

    const meta = extractMeta(html);
    const adPixels = AD_PIXELS.filter((p) => p.re.test(html)).map((p) => p.name);
    const installedApps = SHOPIFY_APPS.filter((a) => a.re.test(html)).map((a) => a.name);
    const socials = extractSocials(html);

    let emails = extractEmails(html);
    if (emails.length === 0 && checkContactPage && isShopify) {
        const contactRes = await fetchSafe(`${baseUrl}/pages/contact`, 8000);
        if (contactRes.ok) {
            emails = extractEmails(contactRes.text);
        }
    }

    // Catalog stats
    const prices = [];
    const typeCounts = {};
    let newestPublishedAt = null;
    for (const p of products) {
        if (p.product_type) {
            typeCounts[p.product_type] = (typeCounts[p.product_type] || 0) + 1;
        }
        if (p.published_at && (!newestPublishedAt || p.published_at > newestPublishedAt)) {
            newestPublishedAt = p.published_at;
        }
        const firstPrice = Number(p.variants?.[0]?.price);
        if (Number.isFinite(firstPrice) && firstPrice > 0) {
            prices.push(firstPrice);
        }
    }

    prices.sort((a, b) => a - b);
    const avgPrice = prices.length ? round2(prices.reduce((s, x) => s + x, 0) / prices.length) : null;
    const minPrice = prices.length ? round2(prices[0]) : null;
    const maxPrice = prices.length ? round2(prices[prices.length - 1]) : null;
    const medianPrice = prices.length ? round2(prices[Math.floor(prices.length / 2)]) : null;
    const topProductTypes = Object.entries(typeCounts)
        .sort((a, b) => b[1] - a[1])
        .slice(0, 5)
        .map(([t]) => t);

    const { score, tier } = computeQualityScore({
        isShopify,
        productCount: products.length,
        avgPrice,
        adPixels,
        installedApps,
        emails,
    });

    return {
        domain,
        url: homeRes.finalUrl || baseUrl,
        isShopify,
        merchantQualityScore: score,
        storeTier: tier,
        storeTitle: meta.title || null,
        metaDescription: meta.description,
        currency: meta.currency,
        productsApiAccessible,
        productCountSampled: products.length,
        hasMoreThan250Products: products.length >= 250,
        avgPrice,
        medianPrice,
        minPrice,
        maxPrice,
        topProductTypes,
        newestProductPublishedAt: newestPublishedAt,
        adPixelsCount: adPixels.length,
        adPixels,
        installedAppsCount: installedApps.length,
        installedApps,
        emails,
        ...socials,
        analyzedAt: new Date().toISOString(),
    };
}

export function buildSummaryReport(stores) {
    const shopifyStores = stores.filter((s) => s.isShopify);
    const highSpend = shopifyStores.filter((s) => s.merchantQualityScore >= 75);
    const withEmails = shopifyStores.filter((s) => s.emails?.length > 0);

    const lines = [];
    lines.push('# Shopify Store Lead Qualification Report');
    lines.push(`*Analyzed: ${stores.length} domains | Verified Shopify: ${shopifyStores.length} | High-Spend Tier: ${highSpend.length} | With Emails: ${withEmails.length}*`);
    lines.push('');
    lines.push('| Domain | Score | Tier | Products | Avg Price | Ad Pixels | Top Installed Apps | Emails |');
    lines.push('|---|---:|---|---:|---:|---|---|---|');

    const sorted = [...stores].sort((a, b) => b.merchantQualityScore - a.merchantQualityScore);
    for (const s of sorted.slice(0, 50)) {
        const px = (s.adPixels || []).slice(0, 3).join(', ') || '—';
        const apps = (s.installedApps || []).slice(0, 4).join(', ') || '—';
        const em = (s.emails || []).slice(0, 2).join(', ') || '—';
        const priceStr = s.avgPrice !== null && s.avgPrice !== undefined ? `${s.currency || 'USD'} ${s.avgPrice}` : '—';
        lines.push(`| **${s.domain}** | **${s.merchantQualityScore}** | ${s.storeTier} | ${s.productCountSampled ?? 0} | ${priceStr} | ${px} | ${apps} | ${em} |`);
    }

    return {
        summaryJson: {
            generatedAt: new Date().toISOString(),
            totalDomainsAnalyzed: stores.length,
            verifiedShopifyCount: shopifyStores.length,
            highSpendTierCount: highSpend.length,
            storesWithEmailsCount: withEmails.length,
            topStores: sorted.slice(0, 20).map((s) => ({
                domain: s.domain,
                score: s.merchantQualityScore,
                tier: s.storeTier,
                avgPrice: s.avgPrice,
                adPixels: s.adPixels,
                installedApps: s.installedApps,
                emails: s.emails,
            })),
        },
        markdown: lines.join('\n'),
    };
}

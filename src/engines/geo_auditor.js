const DEFAULT_HEADERS = {
    'User-Agent': 'Mozilla/5.0 (compatible; GEOAiReadinessAuditor/1.0; +https://apify.com)',
    Accept: 'text/html,application/xhtml+xml,text/plain,application/xml,*/*;q=0.8',
    'Accept-Language': 'en-US,en;q=0.9',
};

const AI_BOTS = [
    'GPTBot',
    'OAI-SearchBot',
    'ClaudeBot',
    'PerplexityBot',
    'Google-Extended',
    'CCBot',
    'Applebot-Extended',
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

async function fetchSafe(url, timeoutMs = 10000) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
        const res = await fetch(url, {
            headers: DEFAULT_HEADERS,
            redirect: 'follow',
            signal: controller.signal,
        });
        const contentType = (res.headers.get('content-type') || '').toLowerCase();
        const text = await res.text();
        return { ok: res.ok, status: res.status, contentType, text, finalUrl: res.url };
    } catch (err) {
        return { ok: false, status: 0, contentType: '', text: '', error: err.message };
    } finally {
        clearTimeout(timer);
    }
}

function isValidPlainTextDoc(res) {
    if (!res.ok || !res.text) return false;
    const trimmed = res.text.trim();
    if (trimmed.length < 20) return false;
    // Reject soft-404 HTML pages masquerading as 200 OK
    if (/^<!doctype\s+html|^<html[\s>]/i.test(trimmed)) return false;
    if (res.contentType.includes('text/html') && /<head[\s>]|<body[\s>]/i.test(trimmed.slice(0, 500))) return false;
    return true;
}

function parseRobotsTxt(robotsText) {
    const rulesByAgent = new Map();
    const sitemaps = [];
    if (!robotsText) return { rulesByAgent, sitemaps };

    const lines = robotsText.split(/\r?\n/);
    let currentAgents = [];

    for (const rawLine of lines) {
        const line = rawLine.split('#')[0].trim();
        if (!line) continue;

        const colonIdx = line.indexOf(':');
        if (colonIdx === -1) continue;

        const directive = line.slice(0, colonIdx).trim().toLowerCase();
        const value = line.slice(colonIdx + 1).trim();

        if (directive === 'sitemap' && value) {
            sitemaps.push(value);
        } else if (directive === 'user-agent') {
            const agent = value.toLowerCase();
            // Start a new group if previous line wasn't user-agent
            currentAgents.push(agent);
            if (!rulesByAgent.has(agent)) {
                rulesByAgent.set(agent, { disallow: [], allow: [] });
            }
        } else if ((directive === 'disallow' || directive === 'allow') && currentAgents.length > 0) {
            for (const agent of currentAgents) {
                const entry = rulesByAgent.get(agent);
                if (entry) entry[directive].push(value);
            }
            // Reset currentAgents only when next user-agent appears; handled via helper flag below
        }
    }

    // Re-parse cleanly with proper group boundary tracking
    const cleanRules = new Map();
    let groupAgents = [];
    let sawRule = false;
    for (const rawLine of lines) {
        const line = rawLine.split('#')[0].trim();
        if (!line) continue;
        const colonIdx = line.indexOf(':');
        if (colonIdx === -1) continue;
        const directive = line.slice(0, colonIdx).trim().toLowerCase();
        const value = line.slice(colonIdx + 1).trim();

        if (directive === 'user-agent') {
            if (sawRule) {
                groupAgents = [];
                sawRule = false;
            }
            const agent = value.toLowerCase();
            groupAgents.push(agent);
            if (!cleanRules.has(agent)) cleanRules.set(agent, { disallow: [], allow: [] });
        } else if (directive === 'disallow' || directive === 'allow') {
            sawRule = true;
            for (const agent of groupAgents) {
                cleanRules.get(agent)[directive].push(value);
            }
        }
    }

    return { rulesByAgent: cleanRules, sitemaps };
}

function evaluateBotAccess(botName, rulesByAgent) {
    const key = botName.toLowerCase();
    const specific = rulesByAgent.get(key);
    const wildcard = rulesByAgent.get('*');
    const rule = specific || wildcard;

    if (!rule) return 'allowed';
    const blocksRoot = rule.disallow.some((d) => d === '/' || d === '/*');
    const allowsRoot = rule.allow.some((a) => a === '/' || a === '/*');
    if (blocksRoot && !allowsRoot) return 'blocked';
    return 'allowed';
}

function extractJsonLdTypes(html) {
    const types = new Set();
    const scriptRe = /<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
    let m;
    const walk = (node) => {
        if (!node || typeof node !== 'object') return;
        if (Array.isArray(node)) {
            node.forEach(walk);
            return;
        }
        if (node['@type']) {
            if (Array.isArray(node['@type'])) {
                node['@type'].forEach((t) => types.add(String(t)));
            } else {
                types.add(String(node['@type']));
            }
        }
        if (node['@graph']) walk(node['@graph']);
    };

    while ((m = scriptRe.exec(html)) !== null) {
        try {
            const parsed = JSON.parse(m[1].trim());
            walk(parsed);
        } catch {
            // ignore malformed JSON-LD
        }
    }
    return Array.from(types);
}

function analyzeSsrContent(html) {
    const title = (html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] || '').replace(/\s+/g, ' ').trim();
    const hasMetaDescription = /<meta[^>]+name=["']description["'][^>]+content=["'][^"']{15,}/i.test(html)
        || /<meta[^>]+content=["'][^"']{15,}["'][^>]+name=["']description["']/i.test(html);
    const hasCanonical = /<link[^>]+rel=["']canonical["']/i.test(html);
    const hasOpenGraph = /<meta[^>]+property=["']og:title["']/i.test(html);
    const h1Count = (html.match(/<h1[\s>]/gi) || []).length;
    const h2Count = (html.match(/<h2[\s>]/gi) || []).length;

    const bodyMatch = html.match(/<body[\s\S]*?<\/body>/i);
    const bodyHtml = bodyMatch ? bodyMatch[0] : html;
    const visibleText = bodyHtml
        .replace(/<script[\s\S]*?<\/script>/gi, ' ')
        .replace(/<style[\s\S]*?<\/style>/gi, ' ')
        .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
        .replace(/<svg[\s\S]*?<\/svg>/gi, ' ')
        .replace(/<[^>]+>/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();

    const words = visibleText ? visibleText.split(/\s+/).filter((w) => w.length >= 2) : [];
    const ssrVisibleWordCount = words.length;
    const isLikelyJsOnlySpa = ssrVisibleWordCount < 80;

    return {
        title,
        hasMetaDescription,
        hasCanonical,
        hasOpenGraph,
        h1Count,
        h2Count,
        ssrVisibleWordCount,
        isLikelyJsOnlySpa,
    };
}

function gradeFromScore(score) {
    if (score >= 90) return 'A+';
    if (score >= 80) return 'A';
    if (score >= 70) return 'B';
    if (score >= 55) return 'C';
    if (score >= 40) return 'D';
    return 'F';
}

export async function auditDomainGeo(rawDomain) {
    const domain = normalizeDomain(rawDomain);
    if (!domain) {
        return { domain: String(rawDomain), geoReadinessScore: 0, grade: 'F', error: 'Invalid domain' };
    }

    const baseUrl = `https://${domain}`;

    // Run all 5 lightweight probes in parallel!
    const [homeRes, robotsRes, llmsRes, llmsFullRes, sitemapRes] = await Promise.all([
        fetchSafe(baseUrl),
        fetchSafe(`${baseUrl}/robots.txt`, 8000),
        fetchSafe(`${baseUrl}/llms.txt`, 8000),
        fetchSafe(`${baseUrl}/llms-full.txt`, 8000),
        fetchSafe(`${baseUrl}/sitemap.xml`, 8000),
    ]);

    if (!homeRes.ok) {
        return {
            domain,
            url: baseUrl,
            httpStatus: homeRes.status,
            geoReadinessScore: 0,
            grade: 'F',
            error: `Homepage unreachable (HTTP ${homeRes.status || 'ERR'}: ${homeRes.error || 'failed'})`,
            auditedAt: new Date().toISOString(),
        };
    }

    const html = homeRes.text || '';
    const hasRobotsTxt = isValidPlainTextDoc(robotsRes);
    const { rulesByAgent, sitemaps: robotsSitemaps } = parseRobotsTxt(hasRobotsTxt ? robotsRes.text : '');

    const aiBotAccess = {};
    const aiBotsAllowed = [];
    const aiBotsBlocked = [];
    for (const bot of AI_BOTS) {
        const status = evaluateBotAccess(bot, rulesByAgent);
        aiBotAccess[bot] = status;
        if (status === 'allowed') aiBotsAllowed.push(bot);
        else aiBotsBlocked.push(bot);
    }

    const hasLlmsTxt = isValidPlainTextDoc(llmsRes);
    const llmsTxtWordCount = hasLlmsTxt ? llmsRes.text.trim().split(/\s+/).length : 0;
    const llmsTxtLinkCount = hasLlmsTxt ? (llmsRes.text.match(/https?:\/\/[^\s)]+/g) || []).length : 0;

    const hasLlmsFullTxt = isValidPlainTextDoc(llmsFullRes);
    const hasSitemapXml = (sitemapRes.ok && /<urlset|<sitemapindex/i.test(sitemapRes.text.slice(0, 1000)))
        || robotsSitemaps.length > 0;

    const jsonLdTypes = extractJsonLdTypes(html);
    const ssr = analyzeSsrContent(html);

    // Score Breakdown (0-100)
    let score = 0;
    const recommendations = [];

    // 1. llms.txt & llms-full.txt (25 pts)
    if (hasLlmsTxt) {
        score += 20;
        if (hasLlmsFullTxt) score += 5;
    } else {
        recommendations.push('Publish `/llms.txt` (and optionally `/llms-full.txt`) summarizing your core pages, pricing, and docs for AI agents.');
    }

    // 2. AI Crawler Accessibility in robots.txt (25 pts)
    const botRatio = aiBotsAllowed.length / AI_BOTS.length;
    score += Math.round(botRatio * 25);
    if (aiBotsBlocked.length > 0) {
        recommendations.push(`Unblock key AI search crawlers in robots.txt (currently blocking: ${aiBotsBlocked.join(', ')}).`);
    }

    // 3. Schema.org JSON-LD Structured Data (20 pts)
    if (jsonLdTypes.length >= 3) score += 20;
    else if (jsonLdTypes.length >= 1) {
        score += 12;
        recommendations.push('Expand Schema.org JSON-LD markup (add FAQPage, Product, Organization, or SoftwareApplication schemas) to boost AI citations.');
    } else {
        recommendations.push('Add Schema.org JSON-LD structured data to your homepage and key landing pages.');
    }

    // 4. SSR Content Extractability (20 pts)
    if (ssr.ssrVisibleWordCount >= 300 && ssr.h1Count >= 1) {
        score += 20;
    } else if (ssr.ssrVisibleWordCount >= 120) {
        score += 12;
        recommendations.push('Increase server-side rendered (SSR) descriptive copy and ensure a clear H1/H2 hierarchy for LLM parsers.');
    } else {
        score += 3;
        recommendations.push('CRITICAL: Page renders very little SSR text (<80 words). Implement SSR/SSG so AI crawlers that skip heavy JS can read your content.');
    }

    // 5. Technical Discovery Hygiene: Sitemap + Meta + Canonical (10 pts)
    if (hasSitemapXml) score += 4;
    else recommendations.push('Expose a valid `/sitemap.xml` and reference it in `/robots.txt`.');
    if (ssr.hasMetaDescription) score += 3;
    else recommendations.push('Add a clear `<meta name="description">` summarizing your value proposition.');
    if (ssr.hasCanonical && ssr.hasOpenGraph) score += 3;

    score = Math.min(100, Math.round(score));

    return {
        domain,
        url: homeRes.finalUrl || baseUrl,
        httpStatus: homeRes.status,
        geoReadinessScore: score,
        grade: gradeFromScore(score),
        hasLlmsTxt,
        llmsTxtWordCount,
        llmsTxtLinkCount,
        hasLlmsFullTxt,
        hasRobotsTxt,
        aiBotsAllowedCount: aiBotsAllowed.length,
        aiBotsTotalChecked: AI_BOTS.length,
        aiBotsBlocked,
        aiBotAccess,
        hasSitemapXml,
        robotsSitemapUrls: robotsSitemaps.slice(0, 5),
        jsonLdCount: jsonLdTypes.length,
        jsonLdTypes,
        pageTitle: ssr.title || null,
        hasMetaDescription: ssr.hasMetaDescription,
        hasCanonical: ssr.hasCanonical,
        hasOpenGraph: ssr.hasOpenGraph,
        h1Count: ssr.h1Count,
        h2Count: ssr.h2Count,
        ssrVisibleWordCount: ssr.ssrVisibleWordCount,
        isLikelyJsOnlySpa: ssr.isLikelyJsOnlySpa,
        topRecommendations: recommendations,
        auditedAt: new Date().toISOString(),
    };
}

export function buildGeoBenchmarkReport(audits) {
    const sorted = [...audits].sort((a, b) => (b.geoReadinessScore || 0) - (a.geoReadinessScore || 0));
    const avgScore = audits.length
        ? Number((audits.reduce((s, x) => s + (x.geoReadinessScore || 0), 0) / audits.length).toFixed(1))
        : 0;
    const withLlmsTxt = audits.filter((a) => a.hasLlmsTxt).length;

    const lines = [];
    lines.push('# GEO & AI-Search Readiness Competitor Audit Report');
    lines.push(`*Domains Audited: ${audits.length} | Avg GEO Score: ${avgScore}/100 | With llms.txt: ${withLlmsTxt}/${audits.length}*`);
    lines.push('');
    lines.push('| Rank | Domain | GEO Score | Grade | llms.txt | AI Bots Allowed | JSON-LD Types | SSR Words | Top Fix |');
    lines.push('|---:|---|---:|---|---|---|---:|---:|---|');

    sorted.forEach((a, idx) => {
        const bots = `${a.aiBotsAllowedCount ?? 0}/${a.aiBotsTotalChecked ?? 7}`;
        const fix = a.topRecommendations?.[0] ? a.topRecommendations[0].slice(0, 65) : 'All major checks passed!';
        lines.push(`| ${idx + 1} | **${a.domain}** | **${a.geoReadinessScore ?? 0}** | ${a.grade || 'F'} | ${a.hasLlmsTxt ? '✅' : '❌'} | ${bots} | ${a.jsonLdCount ?? 0} | ${a.ssrVisibleWordCount ?? 0} | ${fix} |`);
    });

    return {
        summaryJson: {
            generatedAt: new Date().toISOString(),
            domainsAudited: audits.length,
            averageGeoScore: avgScore,
            llmsTxtAdoptionCount: withLlmsTxt,
            leaderboard: sorted.map((a) => ({
                domain: a.domain,
                geoReadinessScore: a.geoReadinessScore,
                grade: a.grade,
                hasLlmsTxt: a.hasLlmsTxt,
                aiBotsBlocked: a.aiBotsBlocked,
                jsonLdTypes: a.jsonLdTypes,
                topRecommendations: a.topRecommendations,
            })),
        },
        markdown: lines.join('\n'),
    };
}

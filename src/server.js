import http from 'node:http';
import { fetchAssetData } from './engines/portfolio_fetcher.js';
import { normalizePortfolioInput, analyzePortfolio, buildMarkdownReport as buildPortfolioMd } from './engines/portfolio_analyzer.js';
import { fetchCompanyJobs } from './engines/ats_fetcher.js';
import { enrichJob, buildCompanySummary, buildMarkdownReport as buildAtsMd } from './engines/ats_signals.js';
import { qualifyStore, buildSummaryReport as buildShopifySummary } from './engines/shopify_qualifier.js';
import { searchApplePodcasts, auditPodcastFeed, buildSummaryReport as buildPodcastSummary } from './engines/podcast_parser.js';
import { auditDomainGeo, buildGeoBenchmarkReport } from './engines/geo_auditor.js';

const PORT = Number(process.env.PORT || 3000);
const RAPIDAPI_PROXY_SECRET = (process.env.RAPIDAPI_PROXY_SECRET || '').trim();

function sendJson(res, statusCode, payload) {
    const body = JSON.stringify(payload);
    res.writeHead(statusCode, {
        'Content-Type': 'application/json; charset=utf-8',
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Headers': 'Content-Type, X-RapidAPI-Proxy-Secret, X-RapidAPI-Key, X-RapidAPI-Host',
        'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    });
    res.end(body);
}

async function readJsonBody(req) {
    return new Promise((resolve, reject) => {
        let data = '';
        req.on('data', (chunk) => {
            data += chunk;
            if (data.length > 1_000_000) {
                reject(new Error('Request body too large (max 1MB).'));
            }
        });
        req.on('end', () => {
            if (!data.trim()) return resolve({});
            try {
                resolve(JSON.parse(data));
            } catch {
                reject(new Error('Invalid JSON body.'));
            }
        });
        req.on('error', reject);
    });
}

function checkRapidApiAuth(req) {
    if (!RAPIDAPI_PROXY_SECRET) return true;
    const headerVal = req.headers['x-rapidapi-proxy-secret'];
    return headerVal === RAPIDAPI_PROXY_SECRET;
}

async function handlePortfolio(body) {
    const {
        portfolio,
        totalCapitalUsd = 50000,
        mergeShareClasses = true,
        concentrationAlertThresholdPct = 10,
        topNUnderlying = 25,
        includeMarkdownReport = false,
    } = body;

    if (!Array.isArray(portfolio) || portfolio.length === 0) {
        throw Object.assign(new Error('`portfolio` must be a non-empty array of { symbol, weight | amount }.'), { statusCode: 400 });
    }
    if (portfolio.length > 40) {
        throw Object.assign(new Error('Maximum 40 holdings per API request.'), { statusCode: 400 });
    }

    const { positions, totalCapitalUsd: resolvedCapital } = normalizePortfolioInput(portfolio, totalCapitalUsd);
    const assetDataMap = new Map();
    const fetched = await Promise.all(
        positions.map(async (p) => [p.symbol, await fetchAssetData(p.symbol, p.explicitAssetType)]),
    );
    for (const [sym, data] of fetched) assetDataMap.set(sym, data);

    const analysis = analyzePortfolio({
        positions,
        assetDataMap,
        totalCapitalUsd: resolvedCapital,
        mergeShareClasses,
        concentrationAlertThresholdPct,
        topNUnderlying,
    });
    if (includeMarkdownReport) {
        analysis.markdownReport = buildPortfolioMd(analysis);
    }
    return analysis;
}

async function handleHiringSignals(body) {
    const {
        companies,
        keywords = [],
        buyingSignalFilter = [],
        remoteOnly = false,
        includeDescriptionText = false,
        maxJobsPerCompany = 30,
    } = body;

    if (!Array.isArray(companies) || companies.length === 0) {
        throw Object.assign(new Error('`companies` must be a non-empty array of slugs or ATS URLs.'), { statusCode: 400 });
    }
    const capped = companies.slice(0, 15);
    const kwLower = (Array.isArray(keywords) ? keywords : []).map((k) => String(k).trim().toLowerCase()).filter(Boolean);
    const sigSet = new Set((Array.isArray(buyingSignalFilter) ? buyingSignalFilter : []).map((s) => String(s).trim().toUpperCase()).filter(Boolean));

    const results = await Promise.all(capped.map((c) => fetchCompanyJobs(c)));
    const allJobs = [];
    const errors = [];

    for (const res of results) {
        if (res.error) {
            errors.push(res.error);
            continue;
        }
        let jobs = res.jobs.map((j) => enrichJob(j, includeDescriptionText));
        if (remoteOnly) jobs = jobs.filter((j) => j.isRemote);
        if (kwLower.length > 0) {
            jobs = jobs.filter((j) => {
                const hay = `${j.title} ${j.department || ''} ${j.mentionedTools.join(' ')}`.toLowerCase();
                return kwLower.some((kw) => hay.includes(kw));
            });
        }
        if (sigSet.size > 0) {
            jobs = jobs.filter((j) => j.buyingSignals.some((s) => sigSet.has(s)));
        }
        if (maxJobsPerCompany > 0 && jobs.length > maxJobsPerCompany) {
            jobs = jobs.slice(0, maxJobsPerCompany);
        }
        allJobs.push(...jobs);
    }

    const summary = buildCompanySummary(allJobs, errors);
    return {
        summary,
        markdownReport: buildAtsMd(summary),
        jobs: allJobs,
    };
}

async function handleShopifyQualify(body) {
    const { domains, shopifyOnly = false, minQualityScore = 0, checkContactPage = true } = body;
    if (!Array.isArray(domains) || domains.length === 0) {
        throw Object.assign(new Error('`domains` must be a non-empty array of store domains.'), { statusCode: 400 });
    }
    const capped = domains.slice(0, 20);
    const results = await Promise.all(capped.map((d) => qualifyStore(d, checkContactPage)));
    const filtered = results.filter((r) => {
        if (shopifyOnly && !r.isShopify) return false;
        if (minQualityScore > 0 && (r.merchantQualityScore || 0) < minQualityScore) return false;
        return true;
    });
    const { summaryJson } = buildShopifySummary(filtered);
    return { summary: summaryJson, stores: filtered };
}

async function handlePodcastLeads(body) {
    const {
        searchTerm,
        country = 'US',
        limit = 15,
        activeOnly = false,
        maxDaysSinceLastEpisode = 90,
        requireEmail = false,
        verifyEmailMx = true,
        episodesToScanForSponsors = 5,
    } = body;

    if (!searchTerm || !String(searchTerm).trim()) {
        throw Object.assign(new Error('`searchTerm` is required (e.g., "saas", "personal finance").'), { statusCode: 400 });
    }
    const safeLimit = Math.max(1, Math.min(30, Number(limit) || 15));
    const shows = await searchApplePodcasts(String(searchTerm).trim(), country, safeLimit);
    const results = await Promise.all(
        shows.map((show) =>
            auditPodcastFeed(show, {
                maxDaysSinceLastEpisode,
                verifyEmailMx,
                episodesToScanForSponsors,
                searchTerm,
            }),
        ),
    );
    const filtered = results.filter((r) => {
        if (activeOnly && !r.isActiveShow) return false;
        if (requireEmail && !r.hostEmail) return false;
        return true;
    });
    const { summaryJson } = buildPodcastSummary(filtered);
    return { summary: summaryJson, leads: filtered };
}

async function handleGeoAudit(body) {
    const { domains } = body;
    if (!Array.isArray(domains) || domains.length === 0) {
        throw Object.assign(new Error('`domains` must be a non-empty array of website domains.'), { statusCode: 400 });
    }
    const capped = domains.slice(0, 20);
    const results = await Promise.all(capped.map((d) => auditDomainGeo(d)));
    const { summaryJson, markdown } = buildGeoBenchmarkReport(results);
    return { summary: summaryJson, markdownReport: markdown, audits: results };
}

const server = http.createServer(async (req, res) => {
    if (req.method === 'OPTIONS') {
        res.writeHead(204, {
            'Access-Control-Allow-Origin': '*',
            'Access-Control-Allow-Headers': 'Content-Type, X-RapidAPI-Proxy-Secret, X-RapidAPI-Key, X-RapidAPI-Host',
            'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
        });
        res.end();
        return;
    }

    const parsedUrl = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
    const pathname = parsedUrl.pathname.replace(/\/+$/, '') || '/';

    if (req.method === 'GET' && (pathname === '/' || pathname === '/health')) {
        return sendJson(res, 200, {
            status: 'ok',
            service: 'rapidapi-5in1-b2b-fintech-hub',
            endpoints: [
                'POST /v1/portfolio/analyze',
                'POST /v1/b2b/hiring-signals',
                'POST /v1/shopify/qualify',
                'POST /v1/podcasts/leads',
                'POST /v1/geo/audit',
            ],
            timestamp: new Date().toISOString(),
        });
    }

    if (!checkRapidApiAuth(req)) {
        return sendJson(res, 403, { error: 'Forbidden: invalid or missing X-RapidAPI-Proxy-Secret header.' });
    }

    try {
        if (req.method === 'POST' && pathname === '/v1/portfolio/analyze') {
            const body = await readJsonBody(req);
            return sendJson(res, 200, await handlePortfolio(body));
        }
        if (req.method === 'POST' && pathname === '/v1/b2b/hiring-signals') {
            const body = await readJsonBody(req);
            return sendJson(res, 200, await handleHiringSignals(body));
        }
        if (req.method === 'POST' && pathname === '/v1/shopify/qualify') {
            const body = await readJsonBody(req);
            return sendJson(res, 200, await handleShopifyQualify(body));
        }
        if (req.method === 'POST' && pathname === '/v1/podcasts/leads') {
            const body = await readJsonBody(req);
            return sendJson(res, 200, await handlePodcastLeads(body));
        }
        if (req.method === 'POST' && pathname === '/v1/geo/audit') {
            const body = await readJsonBody(req);
            return sendJson(res, 200, await handleGeoAudit(body));
        }

        // Convenient GET shortcuts for quick RapidAPI browser testing
        if (req.method === 'GET' && pathname === '/v1/geo/audit') {
            const d = parsedUrl.searchParams.get('domain') || parsedUrl.searchParams.get('domains') || '';
            const domains = d.split(',').map((x) => x.trim()).filter(Boolean);
            return sendJson(res, 200, await handleGeoAudit({ domains }));
        }
        if (req.method === 'GET' && pathname === '/v1/shopify/qualify') {
            const d = parsedUrl.searchParams.get('domain') || parsedUrl.searchParams.get('domains') || '';
            const domains = d.split(',').map((x) => x.trim()).filter(Boolean);
            return sendJson(res, 200, await handleShopifyQualify({ domains }));
        }
        if (req.method === 'GET' && pathname === '/v1/podcasts/leads') {
            const searchTerm = parsedUrl.searchParams.get('searchTerm') || '';
            const limit = Number(parsedUrl.searchParams.get('limit') || 10);
            const country = parsedUrl.searchParams.get('country') || 'US';
            return sendJson(res, 200, await handlePodcastLeads({ searchTerm, limit, country }));
        }

        return sendJson(res, 404, { error: `Route not found: ${req.method} ${pathname}` });
    } catch (err) {
        const code = err.statusCode || 500;
        return sendJson(res, code, { error: err.message || 'Internal server error' });
    }
});

server.listen(PORT, '0.0.0.0', () => {
    console.log(`[rapidapi-5in1-hub] Listening on http://0.0.0.0:${PORT} (RapidAPI secret check: ${RAPIDAPI_PROXY_SECRET ? 'ENABLED' : 'OPEN'})`);
});

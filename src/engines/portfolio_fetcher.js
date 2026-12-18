const DEFAULT_HEADERS = {
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
    'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
    'Accept-Language': 'en-US,en;q=0.9',
};

const CASH_SYMBOLS = new Set(['CASH', 'USD', 'MMF', 'SPAXX', 'VMFXX', 'SWVXX', 'FDRXX']);
const SHORT_TREASURY_ETFS = new Set(['SGOV', 'BIL', 'SHV', 'USFR', 'TFLO', 'CLIP', 'GBIL', 'VBIL']);
const BOND_ETFS = new Set(['BND', 'AGG', 'TLT', 'IEF', 'SHY', 'LQD', 'HYG', 'VCIT', 'VCSH', 'TIP', 'MUB', 'BNDX', 'VGIT', 'VGSH']);

export function normalizeSymbol(raw) {
    return String(raw || '')
        .trim()
        .toUpperCase()
        .replace(/^\$/, '')
        .replace(/-/g, '.');
}

function toUrlSlug(symbol) {
    return symbol.toLowerCase();
}

function parseNumber(val) {
    if (val === null || val === undefined) return null;
    const cleaned = String(val).replace(/[$,%,\s]/g, '').trim();
    if (!cleaned || cleaned === '-' || cleaned === 'N/A' || cleaned === 'n/a') return null;
    const num = Number(cleaned);
    return Number.isFinite(num) ? num : null;
}

async function fetchTextWithRetry(url, retries = 2) {
    let lastError;
    for (let attempt = 0; attempt <= retries; attempt++) {
        try {
            const controller = new AbortController();
            const timeout = setTimeout(() => controller.abort(), 12000);
            const res = await fetch(url, {
                headers: DEFAULT_HEADERS,
                redirect: 'follow',
                signal: controller.signal,
            });
            clearTimeout(timeout);
            if (res.status === 404) return { status: 404, text: '' };
            if (!res.ok) {
                throw new Error(`HTTP ${res.status} for ${url}`);
            }
            const text = await res.text();
            return { status: res.status, text };
        } catch (err) {
            lastError = err;
            if (attempt < retries) {
                await new Promise((r) => setTimeout(r, 500 * (attempt + 1)));
            }
        }
    }
    throw lastError;
}

function extractSectorBreakdown(html) {
    const match = html.match(/\[\{name:"[^"]+",y:[0-9.]+\}(?:,\{name:"[^"]+",y:[0-9.]+\})*\]/);
    if (!match) return [];
    const sectors = [];
    const itemRe = /\{name:"([^"]+)",y:([0-9.]+)\}/g;
    let m;
    while ((m = itemRe.exec(match[0])) !== null) {
        const name = m[1].trim();
        const weightPct = parseFloat(m[2]);
        if (name && Number.isFinite(weightPct)) {
            sectors.push({ sector: name, weightPct });
        }
    }
    return sectors;
}

function stripTags(html) {
    return String(html || '')
        .replace(/<[^>]+>/g, ' ')
        .replace(/&amp;/g, '&')
        .replace(/&nbsp;/g, ' ')
        .replace(/&#x27;/g, "'")
        .replace(/&quot;/g, '"')
        .replace(/\s+/g, ' ')
        .trim();
}

function extractHoldingsFromHtml(html) {
    // Method 1: Parse the first HTML table body rows directly (zero external deps)
    const holdings = [];
    const tableMatch = html.match(/<table[\s\S]*?<\/table>/i);
    if (tableMatch) {
        const tbodyMatch = tableMatch[0].match(/<tbody[\s\S]*?<\/tbody>/i);
        const rowsHtml = (tbodyMatch ? tbodyMatch[0] : tableMatch[0]).match(/<tr[\s\S]*?<\/tr>/gi) || [];
        for (const tr of rowsHtml) {
            const tds = tr.match(/<td[\s\S]*?<\/td>/gi) || [];
            if (tds.length >= 4) {
                const rawSym = stripTags(tds[1]);
                const name = stripTags(tds[2]);
                const weightPct = parseNumber(stripTags(tds[3]));
                const shares = tds.length >= 5 ? parseNumber(stripTags(tds[4])) : null;
                const price = tds.length >= 6 ? parseNumber(stripTags(tds[5])) : null;
                const symbol = normalizeSymbol(rawSym);
                if (symbol && symbol !== 'N/A' && weightPct !== null && weightPct > 0) {
                    holdings.push({ symbol, name, weightPct, shares, price });
                }
            }
        }
    }

    if (holdings.length > 0) return holdings;

    // Method 2: Fallback regex on embedded SvelteKit payload
    const re = /\["\$([A-Z0-9.\-]+)","([^"]+)",([0-9.]+)/g;
    let m;
    while ((m = re.exec(html)) !== null) {
        const symbol = normalizeSymbol(m[1]);
        const weightPct = parseFloat(m[3]);
        if (symbol && Number.isFinite(weightPct) && weightPct > 0) {
            holdings.push({ symbol, name: m[2], weightPct, shares: null, price: null });
        }
    }
    return holdings;
}

function extractPriceAndMeta(html) {
    const titleMatch = html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i);
    const title = titleMatch ? stripTags(titleMatch[1]) : '';

    const priceMatch = html.match(/<div[^>]*class="[^"]*text-4xl[^"]*"[^>]*>([\s\S]*?)<\/div>/i);
    const price = priceMatch ? parseNumber(stripTags(priceMatch[1])) : null;

    const kv = {};
    const trMatches = html.match(/<tr[\s\S]*?<\/tr>/gi) || [];
    for (const tr of trMatches) {
        const tds = tr.match(/<td[\s\S]*?<\/td>/gi) || [];
        if (tds.length === 2) {
            const k = stripTags(tds[0]).toLowerCase();
            const v = stripTags(tds[1]);
            if (k && v) kv[k] = v;
        }
    }

    const beta = parseNumber(kv['beta'] || kv['beta (5y)']);
    const peRatio = parseNumber(kv['pe ratio'] || kv['pe ratio (ttm)']);
    const forwardPe = parseNumber(kv['forward pe']);
    const expenseRatio = parseNumber(kv['expense ratio']);
    const dividendYield = parseNumber(kv['dividend yield']);

    let sector = null;
    const sectorMatch = html.match(/Sector<\/span>\s*<a[^>]*>([^<]+)</i)
        || html.match(/Sector[\s\S]{0,120}?<a[^>]*href="\/stocks\/sector\/[^"]*"[^>]*>([^<]+)</i);
    if (sectorMatch) {
        sector = stripTags(sectorMatch[1]);
    }

    return {
        title,
        price,
        beta,
        peRatio,
        forwardPe,
        expenseRatio,
        dividendYield,
        sector,
    };
}

export async function fetchAssetData(rawSymbol, explicitType = null) {
    const symbol = normalizeSymbol(rawSymbol);

    if (CASH_SYMBOLS.has(symbol)) {
        return {
            symbol,
            name: 'Cash / Money Market',
            assetType: 'cash',
            price: 1.0,
            beta: 0.0,
            sector: 'Cash & Short-Term Treasury',
            peRatio: null,
            forwardPe: null,
            holdings: [],
            sectors: [{ sector: 'Cash & Short-Term Treasury', weightPct: 100 }],
            topHoldingsCoveragePct: 100,
        };
    }

    const slug = toUrlSlug(symbol);

    // 1. Try ETF holdings endpoint first unless explicitly marked as stock
    if (explicitType !== 'stock') {
        try {
            const etfHoldingsRes = await fetchTextWithRetry(`https://stockanalysis.com/etf/${slug}/holdings/`);
            if (etfHoldingsRes.status === 200 && etfHoldingsRes.text.length > 5000) {
                const holdings = extractHoldingsFromHtml(etfHoldingsRes.text);
                const sectors = extractSectorBreakdown(etfHoldingsRes.text);
                const meta = extractPriceAndMeta(etfHoldingsRes.text);

                // Also grab overview page quickly for beta/expense ratio if needed
                let overviewMeta = {};
                try {
                    const overviewRes = await fetchTextWithRetry(`https://stockanalysis.com/etf/${slug}/`, 1);
                    if (overviewRes.status === 200) {
                        overviewMeta = extractPriceAndMeta(overviewRes.text);
                    }
                } catch {
                    // Non-critical
                }

                const isShortTreasury = SHORT_TREASURY_ETFS.has(symbol);
                const isBond = BOND_ETFS.has(symbol) || (holdings.length === 0 && sectors.length === 0);
                const topHoldingsCoveragePct = Number(
                    holdings.reduce((acc, h) => acc + h.weightPct, 0).toFixed(2),
                );

                const assetType = isShortTreasury ? 'cash_etf' : isBond ? 'bond_etf' : 'equity_etf';
                const defaultBeta = isShortTreasury ? 0.0 : isBond ? 0.15 : 1.0;

                return {
                    symbol,
                    name: overviewMeta.title || meta.title || symbol,
                    assetType,
                    price: overviewMeta.price ?? meta.price,
                    beta: overviewMeta.beta ?? meta.beta ?? defaultBeta,
                    sector: isShortTreasury
                        ? 'Cash & Short-Term Treasury'
                        : isBond
                            ? 'Fixed Income / Bonds'
                            : 'Multi-Sector ETF',
                    peRatio: overviewMeta.peRatio ?? meta.peRatio,
                    forwardPe: null,
                    expenseRatio: overviewMeta.expenseRatio ?? meta.expenseRatio,
                    dividendYield: overviewMeta.dividendYield ?? meta.dividendYield,
                    holdings: isShortTreasury || isBond ? [] : holdings,
                    sectors: sectors.length > 0
                        ? sectors
                        : [{
                            sector: isShortTreasury ? 'Cash & Short-Term Treasury' : 'Fixed Income / Bonds',
                            weightPct: 100,
                        }],
                    topHoldingsCoveragePct: isShortTreasury || isBond ? 100 : topHoldingsCoveragePct,
                };
            }
        } catch {
            // Fall through to stock endpoint
        }
    }

    // 2. Fetch as individual stock
    const stockRes = await fetchTextWithRetry(`https://stockanalysis.com/stocks/${slug}/`);
    if (stockRes.status === 200 && stockRes.text.length > 5000) {
        const meta = extractPriceAndMeta(stockRes.text);
        const sector = meta.sector || 'Other Equity';
        return {
            symbol,
            name: meta.title || symbol,
            assetType: 'stock',
            price: meta.price,
            beta: meta.beta ?? 1.0,
            sector,
            peRatio: meta.peRatio,
            forwardPe: meta.forwardPe,
            holdings: [],
            sectors: [{ sector, weightPct: 100 }],
            topHoldingsCoveragePct: 100,
        };
    }

    // 3. Graceful fallback if ticker not found
    return {
        symbol,
        name: symbol,
        assetType: 'unknown',
        price: null,
        beta: 1.0,
        sector: 'Unclassified',
        peRatio: null,
        forwardPe: null,
        holdings: [],
        sectors: [{ sector: 'Unclassified', weightPct: 100 }],
        topHoldingsCoveragePct: 0,
        warning: `Could not fetch live metadata for ${symbol}; defaulted to beta=1.0.`,
    };
}

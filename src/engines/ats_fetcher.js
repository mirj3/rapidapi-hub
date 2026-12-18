const DEFAULT_HEADERS = {
    'User-Agent': 'Mozilla/5.0 (compatible; B2BHiringSignalRadar/1.0; +https://apify.com)',
    Accept: 'application/json',
};

function decodeHtmlEntities(str) {
    return String(str || '')
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&amp;/g, '&')
        .replace(/&quot;/g, '"')
        .replace(/&#39;/g, "'")
        .replace(/&nbsp;/g, ' ');
}

export function stripHtml(html) {
    if (!html) return '';
    const decoded = decodeHtmlEntities(html);
    return decoded
        .replace(/<script[\s\S]*?<\/script>/gi, ' ')
        .replace(/<style[\s\S]*?<\/style>/gi, ' ')
        .replace(/<[^>]+>/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
}

export function parseCompanyInput(raw) {
    const trimmed = String(raw || '').trim();
    if (!trimmed) return null;

    // Greenhouse URL: https://boards.greenhouse.io/stripe or https://job-boards.greenhouse.io/stripe
    const ghMatch = trimmed.match(/greenhouse\.io\/([a-zA-Z0-9_-]+)/i);
    if (ghMatch) return { slug: ghMatch[1].toLowerCase(), provider: 'greenhouse' };

    // Lever URL: https://jobs.lever.co/palantir
    const lvMatch = trimmed.match(/lever\.co\/([a-zA-Z0-9_-]+)/i);
    if (lvMatch) return { slug: lvMatch[1].toLowerCase(), provider: 'lever' };

    // Ashby URL: https://jobs.ashbyhq.com/ramp
    const abMatch = trimmed.match(/ashbyhq\.com\/([a-zA-Z0-9_-]+)/i);
    if (abMatch) return { slug: abMatch[1].toLowerCase(), provider: 'ashby' };

    // Domain or bare slug: strip protocol/www/tld if domain-like
    const slug = trimmed
        .replace(/^https?:\/\//i, '')
        .replace(/^www\./i, '')
        .split('/')[0]
        .replace(/\.(com|io|ai|co|org|net|app|dev)$/i, '')
        .toLowerCase()
        .replace(/[^a-z0-9_-]/g, '');

    if (!slug) return null;
    return { slug, provider: null };
}

async function fetchJson(url, timeoutMs = 15000) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
        const res = await fetch(url, { headers: DEFAULT_HEADERS, signal: controller.signal });
        if (!res.ok) return null;
        return await res.json();
    } catch {
        return null;
    } finally {
        clearTimeout(timer);
    }
}

async function fetchGreenhouse(slug) {
    const data = await fetchJson(`https://boards-api.greenhouse.io/v1/boards/${slug}/jobs?content=true`);
    if (!data || !Array.isArray(data.jobs) || data.jobs.length === 0) return null;

    return {
        provider: 'greenhouse',
        slug,
        jobs: data.jobs.map((j) => ({
            company: slug,
            atsProvider: 'greenhouse',
            jobId: String(j.id),
            title: j.title || '',
            department: j.departments?.[0]?.name || '',
            location: j.location?.name || '',
            employmentType: j.metadata?.find((m) => /type/i.test(m.name))?.value || '',
            jobUrl: j.absolute_url || `https://boards.greenhouse.io/${slug}/jobs/${j.id}`,
            postedAt: j.updated_at || j.first_published || null,
            descriptionText: stripHtml(j.content || ''),
            apiSalaryMin: null,
            apiSalaryMax: null,
            apiSalaryCurrency: null,
        })),
    };
}

async function fetchLever(slug) {
    const data = await fetchJson(`https://api.lever.co/v0/postings/${slug}?mode=json`);
    if (!Array.isArray(data) || data.length === 0) return null;

    return {
        provider: 'lever',
        slug,
        jobs: data.map((j) => {
            const listsText = (j.lists || [])
                .map((l) => `${l.text || ''} ${stripHtml(l.content || '')}`)
                .join(' ');
            const fullDesc = `${j.descriptionPlain || stripHtml(j.description)} ${listsText} ${j.additionalPlain || stripHtml(j.additional)}`.trim();

            return {
                company: slug,
                atsProvider: 'lever',
                jobId: String(j.id),
                title: j.text || '',
                department: j.categories?.department || j.categories?.team || '',
                location: j.categories?.location || j.workplaceType || '',
                employmentType: j.categories?.commitment || '',
                jobUrl: j.hostedUrl || j.applyUrl || `https://jobs.lever.co/${slug}/${j.id}`,
                postedAt: j.createdAt ? new Date(j.createdAt).toISOString() : null,
                descriptionText: fullDesc,
                apiSalaryMin: j.salaryRange?.min ?? null,
                apiSalaryMax: j.salaryRange?.max ?? null,
                apiSalaryCurrency: j.salaryRange?.currency || null,
            };
        }),
    };
}

async function fetchAshby(slug) {
    const data = await fetchJson(`https://api.ashbyhq.com/posting-api/job-board/${slug}?includeCompensation=true`);
    if (!data || !Array.isArray(data.jobs) || data.jobs.length === 0) return null;

    return {
        provider: 'ashby',
        slug,
        jobs: data.jobs.map((j) => {
            let apiSalaryMin = null;
            let apiSalaryMax = null;
            let apiSalaryCurrency = null;

            const comp = j.compensation?.compensationTiers?.[0]?.components?.find(
                (c) => c.compensationType === 'Salary' || c.interval === '1 YEAR',
            );
            if (comp) {
                apiSalaryMin = comp.minValue ?? null;
                apiSalaryMax = comp.maxValue ?? null;
                apiSalaryCurrency = comp.currencyCode || 'USD';
            }

            return {
                company: slug,
                atsProvider: 'ashby',
                jobId: String(j.id),
                title: j.title || '',
                department: j.department || j.team || '',
                location: j.location || (j.isRemote ? 'Remote' : ''),
                employmentType: j.employmentType || '',
                jobUrl: j.jobUrl || j.applyUrl || `https://jobs.ashbyhq.com/${slug}/${j.id}`,
                postedAt: j.publishedAt || null,
                descriptionText: j.descriptionPlain || stripHtml(j.descriptionHtml || ''),
                apiSalaryMin,
                apiSalaryMax,
                apiSalaryCurrency,
                apiIsRemote: typeof j.isRemote === 'boolean' ? j.isRemote : null,
            };
        }),
    };
}

export async function fetchCompanyJobs(rawInput) {
    const parsed = parseCompanyInput(rawInput);
    if (!parsed) return { slug: String(rawInput), provider: null, jobs: [], error: 'Invalid company input' };

    const { slug, provider } = parsed;

    if (provider === 'greenhouse') {
        const res = await fetchGreenhouse(slug);
        return res || { slug, provider, jobs: [], error: `No public Greenhouse board found for "${slug}"` };
    }
    if (provider === 'lever') {
        const res = await fetchLever(slug);
        return res || { slug, provider, jobs: [], error: `No public Lever board found for "${slug}"` };
    }
    if (provider === 'ashby') {
        const res = await fetchAshby(slug);
        return res || { slug, provider, jobs: [], error: `No public Ashby board found for "${slug}"` };
    }

    // Auto-detect across all 3 ATS APIs in parallel; prefer the board with the most active jobs
    // (handles companies that migrated ATS and left a stale board with 1-2 old postings)
    const [gh, ab, lv] = await Promise.all([
        fetchGreenhouse(slug),
        fetchAshby(slug),
        fetchLever(slug),
    ]);

    const candidates = [gh, ab, lv]
        .filter(Boolean)
        .sort((a, b) => b.jobs.length - a.jobs.length);
    if (candidates.length > 0) return candidates[0];

    return {
        slug,
        provider: null,
        jobs: [],
        error: `Could not auto-detect a public Greenhouse, Ashby, or Lever board for "${slug}".`,
    };
}

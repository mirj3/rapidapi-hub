const TECH_TOOLS = [
    // CRM & RevOps
    { name: 'Salesforce', re: /\bsalesforce\b|\bsfdc\b/i },
    { name: 'HubSpot', re: /\bhubspot\b/i },
    { name: 'Marketo', re: /\bmarketo\b/i },
    { name: 'Outreach', re: /\boutreach\.io\b|\boutreach\b/i },
    { name: 'Salesloft', re: /\bsalesloft\b/i },
    { name: 'Gong', re: /\bgong\.io\b|\bgong\b/i },
    { name: 'Clay', re: /\bclay\.com\b/i },
    { name: 'Apollo', re: /\bapollo\.io\b/i },
    { name: 'ZoomInfo', re: /\bzoominfo\b/i },
    { name: 'Zendesk', re: /\bzendesk\b/i },
    { name: 'Intercom', re: /\bintercom\b/i },
    // Cloud & Infra
    { name: 'AWS', re: /\baws\b|amazon web services/i },
    { name: 'GCP', re: /\bgcp\b|google cloud/i },
    { name: 'Azure', re: /\bazure\b/i },
    { name: 'Kubernetes', re: /\bkubernetes\b|\bk8s\b/i },
    { name: 'Docker', re: /\bdocker\b/i },
    { name: 'Terraform', re: /\bterraform\b/i },
    { name: 'Datadog', re: /\bdatadog\b/i },
    { name: 'Cloudflare', re: /\bcloudflare\b/i },
    // Data & Analytics
    { name: 'Snowflake', re: /\bsnowflake\b/i },
    { name: 'Databricks', re: /\bdatabricks\b/i },
    { name: 'BigQuery', re: /\bbigquery\b/i },
    { name: 'dbt', re: /\bdbt\b/i },
    { name: 'Airflow', re: /\bairflow\b/i },
    { name: 'Kafka', re: /\bkafka\b/i },
    { name: 'Spark', re: /\bapache spark\b|\bpyspark\b/i },
    { name: 'Looker', re: /\blooker\b/i },
    { name: 'Tableau', re: /\btableau\b/i },
    { name: 'Segment', re: /\bsegment\b/i },
    { name: 'Amplitude', re: /\bamplitude\b/i },
    { name: 'Mixpanel', re: /\bmixpanel\b/i },
    { name: 'PostgreSQL', re: /\bpostgres(?:ql)?\b/i },
    // AI / ML
    { name: 'PyTorch', re: /\bpytorch\b/i },
    { name: 'TensorFlow', re: /\btensorflow\b/i },
    { name: 'OpenAI', re: /\bopenai\b/i },
    { name: 'Anthropic', re: /\banthropic\b|\bclaude\b/i },
    { name: 'LangChain', re: /\blangchain\b|\blanggraph\b/i },
    { name: 'Hugging Face', re: /hugging\s?face/i },
    { name: 'CUDA', re: /\bcuda\b/i },
    // Payments / ERP / Finance / HR
    { name: 'Stripe', re: /\bstripe\b/i },
    { name: 'NetSuite', re: /\bnetsuite\b/i },
    { name: 'SAP', re: /\bsap\b/i },
    { name: 'Workday', re: /\bworkday\b/i },
    { name: 'Shopify', re: /\bshopify\b/i },
    // Security & Compliance
    { name: 'SOC 2', re: /\bsoc\s?2\b/i },
    { name: 'ISO 27001', re: /iso\s?27001/i },
    { name: 'HIPAA', re: /\bhipaa\b/i },
    { name: 'GDPR', re: /\bgdpr\b/i },
    { name: 'Okta', re: /\bokta\b/i },
    { name: 'CrowdStrike', re: /\bcrowdstrike\b/i },
    { name: 'Splunk', re: /\bsplunk\b/i },
    // Languages / Frameworks
    { name: 'Python', re: /\bpython\b/i },
    { name: 'TypeScript', re: /\btypescript\b/i },
    { name: 'React', re: /\breact(?:\.js|js)?\b/i },
    { name: 'Next.js', re: /\bnext\.?js\b/i },
    { name: 'Rust', re: /\brust\b/i },
    { name: 'Java', re: /\bjava\b/i },
    { name: 'Kotlin', re: /\bkotlin\b/i },
];

const SIGNAL_RULES = [
    {
        code: 'AI_INITIATIVE',
        re: /\b(llm|generative ai|gen\s?ai|ai agent|machine learning|mlops|rag|foundation model|ai engineer|applied ai|prompt engineer|langchain|pytorch)\b/i,
    },
    {
        code: 'SALES_EXPANSION',
        re: /\b(account executive|sales development|sdr|bdr|revenue operations|revops|vp of sales|head of sales|enterprise sales|salesloft|outreach|gong|hubspot|salesforce)\b/i,
    },
    {
        code: 'CLOUD_DATA_MIGRATION',
        re: /\b(snowflake|databricks|data platform|data engineer|analytics engineer|kubernetes|terraform|cloud migration|bigquery|kafka|airflow)\b/i,
    },
    {
        code: 'SECURITY_COMPLIANCE',
        re: /\b(soc\s?2|iso\s?27001|fedramp|hipaa|gdpr|infosec|security engineer|grc|compliance|appsec|devsecops|penetration testing)\b/i,
    },
    {
        code: 'FINANCE_IPO_READINESS',
        re: /\b(sox\b|sec reporting|ipo readiness|netsuite|corporate controller|fp&a|technical accounting|treasury|audit)\b/i,
    },
    {
        code: 'LEADERSHIP_HIRE',
        re: /\b(chief\s+\w+\s+officer|\bc[a-z]o\b|vp\b|vice president|head of\b|director of\b|svp\b|evp\b)\b/i,
    },
];

export function detectSeniority(title) {
    const t = String(title || '');
    if (/\b(chief\s+\w+\s+officer|ceo|cfo|cto|coo|cmo|cro|ciso|svp|evp|vp|vice president)\b/i.test(t)) {
        return 'Executive / VP';
    }
    if (/\b(head of|director)\b/i.test(t)) return 'Director / Head';
    if (/\b(manager|lead|team lead)\b/i.test(t)) return 'Manager / Lead';
    if (/\b(principal|staff|distinguished|senior|sr\.?)\b/i.test(t)) return 'Senior / Staff';
    if (/\b(intern|internship|new grad|junior|jr\.?|entry|associate)\b/i.test(t)) return 'Junior / Entry';
    return 'Mid-Level / IC';
}

export function detectRemote(job) {
    if (typeof job.apiIsRemote === 'boolean') return job.apiIsRemote;
    const loc = `${job.location || ''} ${job.title || ''}`;
    return /\b(remote|work from home|distributed|anywhere)\b/i.test(loc);
}

export function extractSalaryFromText(text) {
    if (!text) return { min: null, max: null, currency: null };
    // Match patterns like "$150,000 - $210,000" or "$150k - $200k" or "$150,000 to $220,000"
    const re = /\$\s?(\d{2,3}(?:,\d{3})|\d{2,3}\s?[kK])\s*(?:-|–|—|to)\s*\$?\s?(\d{2,3}(?:,\d{3})|\d{2,3}\s?[kK])/;
    const m = text.match(re);
    if (!m) return { min: null, max: null, currency: null };

    const parseVal = (raw) => {
        const s = raw.replace(/,/g, '').trim().toLowerCase();
        if (s.endsWith('k')) return Math.round(parseFloat(s.slice(0, -1)) * 1000);
        return Math.round(parseFloat(s));
    };

    const min = parseVal(m[1]);
    const max = parseVal(m[2]);
    if (min >= 30000 && max >= min && max <= 2000000) {
        return { min, max, currency: 'USD' };
    }
    return { min: null, max: null, currency: null };
}

export function enrichJob(rawJob, includeDescriptionText = false) {
    const combinedText = `${rawJob.title} ${rawJob.department} ${rawJob.descriptionText}`;

    const mentionedTools = [];
    for (const tool of TECH_TOOLS) {
        if (tool.re.test(combinedText)) {
            mentionedTools.push(tool.name);
        }
    }

    const buyingSignals = [];
    for (const rule of SIGNAL_RULES) {
        const target = rule.code === 'LEADERSHIP_HIRE' ? rawJob.title : combinedText;
        if (rule.re.test(target)) {
            buyingSignals.push(rule.code);
        }
    }

    let salaryMin = rawJob.apiSalaryMin;
    let salaryMax = rawJob.apiSalaryMax;
    let salaryCurrency = rawJob.apiSalaryCurrency;

    if (salaryMin === null && salaryMax === null) {
        const parsed = extractSalaryFromText(rawJob.descriptionText);
        salaryMin = parsed.min;
        salaryMax = parsed.max;
        salaryCurrency = parsed.currency;
    }

    const enriched = {
        company: rawJob.company,
        atsProvider: rawJob.atsProvider,
        jobId: rawJob.jobId,
        title: rawJob.title,
        department: rawJob.department || null,
        location: rawJob.location || null,
        isRemote: detectRemote(rawJob),
        seniorityLevel: detectSeniority(rawJob.title),
        employmentType: rawJob.employmentType || null,
        buyingSignals,
        mentionedTools,
        salaryMin,
        salaryMax,
        salaryCurrency,
        jobUrl: rawJob.jobUrl,
        postedAt: rawJob.postedAt,
        scrapedAt: new Date().toISOString(),
    };

    if (includeDescriptionText) {
        enriched.descriptionText = rawJob.descriptionText.slice(0, 3000);
    }

    return enriched;
}

export function buildCompanySummary(enrichedJobs, errors = []) {
    const byCompany = new Map();

    for (const job of enrichedJobs) {
        const entry = byCompany.get(job.company) || {
            company: job.company,
            atsProvider: job.atsProvider,
            totalJobsMatched: 0,
            remoteJobsCount: 0,
            leadershipHiresCount: 0,
            signalCounts: {},
            toolCounts: {},
            sampleLeadershipRoles: [],
        };

        entry.totalJobsMatched += 1;
        if (job.isRemote) entry.remoteJobsCount += 1;
        if (job.buyingSignals.includes('LEADERSHIP_HIRE')) {
            entry.leadershipHiresCount += 1;
            if (entry.sampleLeadershipRoles.length < 5) {
                entry.sampleLeadershipRoles.push(job.title);
            }
        }
        for (const sig of job.buyingSignals) {
            entry.signalCounts[sig] = (entry.signalCounts[sig] || 0) + 1;
        }
        for (const tool of job.mentionedTools) {
            entry.toolCounts[tool] = (entry.toolCounts[tool] || 0) + 1;
        }

        byCompany.set(job.company, entry);
    }

    const companies = Array.from(byCompany.values()).map((c) => {
        const topTools = Object.entries(c.toolCounts)
            .sort((a, b) => b[1] - a[1])
            .slice(0, 12)
            .map(([tool, count]) => ({ tool, count }));

        const activeSignals = Object.entries(c.signalCounts)
            .sort((a, b) => b[1] - a[1])
            .map(([signal, count]) => ({ signal, count }));

        // Heuristic 0-100 B2B Buying-Intent Score based on volume, signal breadth, and leadership hires
        const volumeScore = Math.min(35, c.totalJobsMatched * 0.7);
        const breadthScore = Math.min(35, activeSignals.length * 7);
        const leaderScore = Math.min(30, c.leadershipHiresCount * 6);
        const buyingIntentScore = Math.min(100, Math.round(volumeScore + breadthScore + leaderScore));

        return {
            company: c.company,
            atsProvider: c.atsProvider,
            buyingIntentScore,
            totalJobsMatched: c.totalJobsMatched,
            remoteJobsCount: c.remoteJobsCount,
            leadershipHiresCount: c.leadershipHiresCount,
            sampleLeadershipRoles: c.sampleLeadershipRoles,
            activeSignals,
            topMentionedTools: topTools,
        };
    });

    companies.sort((a, b) => b.buyingIntentScore - a.buyingIntentScore);

    return {
        generatedAt: new Date().toISOString(),
        totalCompaniesAnalyzed: companies.length,
        totalJobsReturned: enrichedJobs.length,
        companies,
        errors,
    };
}

export function buildMarkdownReport(summary) {
    const lines = [];
    lines.push('# B2B Hiring & Buying-Intent Signal Report');
    lines.push(`*Generated at: ${summary.generatedAt} | Companies: ${summary.totalCompaniesAnalyzed} | Jobs: ${summary.totalJobsReturned}*`);
    lines.push('');
    lines.push('## Company Buying-Intent Leaderboard');
    lines.push('| Company | ATS | Intent Score | Jobs | Leadership Hires | Top Buying Signals | Top Detected Tech Stack |');
    lines.push('|---|---|---:|---:|---:|---|---|');

    for (const c of summary.companies) {
        const sigs = c.activeSignals.slice(0, 3).map((s) => `${s.signal}(${s.count})`).join(', ') || '—';
        const tools = c.topMentionedTools.slice(0, 5).map((t) => t.tool).join(', ') || '—';
        lines.push(`| **${c.company}** | ${c.atsProvider} | **${c.buyingIntentScore}/100** | ${c.totalJobsMatched} | ${c.leadershipHiresCount} | ${sigs} | ${tools} |`);
    }

    if (summary.errors.length > 0) {
        lines.push('');
        lines.push('## Warnings / Unresolved Slugs');
        for (const e of summary.errors) lines.push(`- ${e}`);
    }

    return lines.join('\n');
}

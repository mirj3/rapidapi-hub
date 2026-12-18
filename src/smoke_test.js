import { spawn } from 'node:child_process';

const PORT = 3456;
const BASE = `http://127.0.0.1:${PORT}`;
const child = spawn(process.execPath, ['src/server.js'], {
    env: { ...process.env, PORT: String(PORT) },
    stdio: ['ignore', 'pipe', 'pipe'],
});

await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Server start timeout')), 5000);
    child.stdout.on('data', (d) => {
        if (d.toString().includes('Listening')) {
            clearTimeout(timer);
            resolve();
        }
    });
    child.stderr.on('data', (d) => process.stderr.write(d));
});

const tests = [
    ['HEALTH', 'GET', '/health', null],
    ['1. Portfolio', 'POST', '/v1/portfolio/analyze', { portfolio: [{ symbol: 'SPY', weight: 60 }, { symbol: 'NVDA', weight: 20 }, { symbol: 'SGOV', weight: 20 }], totalCapitalUsd: 10000 }],
    ['2. B2B Hiring', 'POST', '/v1/b2b/hiring-signals', { companies: ['ramp'], maxJobsPerCompany: 5 }],
    ['3. Shopify', 'POST', '/v1/shopify/qualify', { domains: ['brooklinen.com'] }],
    ['4. Podcasts', 'POST', '/v1/podcasts/leads', { searchTerm: 'saas', limit: 3 }],
    ['5. GEO Audit', 'POST', '/v1/geo/audit', { domains: ['apify.com'] }],
];

let failed = 0;
try {
    for (const [label, method, path, body] of tests) {
        const t0 = Date.now();
        const res = await fetch(`${BASE}${path}`, {
            method,
            headers: body ? { 'Content-Type': 'application/json' } : {},
            body: body ? JSON.stringify(body) : undefined,
        });
        const json = await res.json();
        const ms = Date.now() - t0;
        if (res.status === 200 && !json.error) {
            console.log(`PASS [${res.status}] ${label} (${ms}ms)`);
        } else {
            failed++;
            console.error(`FAIL [${res.status}] ${label}:`, json);
        }
    }
} finally {
    child.kill();
}

if (failed > 0) process.exit(1);
console.log('\nALL 5 RAPIDAPI ENDPOINTS VERIFIED LIVE!');

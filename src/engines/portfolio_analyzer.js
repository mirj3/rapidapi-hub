import { normalizeSymbol } from './portfolio_fetcher.js';

const SHARE_CLASS_MAP = {
    GOOG: 'GOOGL',
    'BRK.A': 'BRK.B',
    FOX: 'FOXA',
    NWS: 'NWSA',
    'BF.A': 'BF.B',
};

const STRESS_PRESETS = [
    {
        id: 'moderate_pullback',
        name: 'Moderate Market Pullback',
        description: 'Broad equity correction (-15% market, -25% Tech/Comm, -10% Financials/Defensives, 0% Cash)',
        marketShockPct: -15,
        sectorShocks: {
            Technology: -25,
            'Communication Services': -22,
            'Consumer Discretionary': -20,
            Financials: -12,
            Industrials: -15,
            Healthcare: -10,
            'Consumer Staples': -8,
            Utilities: -10,
            Energy: -15,
            Materials: -15,
            'Real Estate': -14,
            'Fixed Income / Bonds': -2,
            'Cash & Short-Term Treasury': 0,
        },
    },
    {
        id: 'severe_bear_market',
        name: 'Severe Bear Market (Left-Tail)',
        description: 'Recessionary bear market (-25% market, -40% Tech/AI, -18% Defensives, +1% T-Bills)',
        marketShockPct: -25,
        sectorShocks: {
            Technology: -40,
            'Communication Services': -35,
            'Consumer Discretionary': -32,
            Financials: -22,
            Industrials: -25,
            Healthcare: -18,
            'Consumer Staples': -12,
            Utilities: -16,
            Energy: -25,
            Materials: -25,
            'Real Estate': -24,
            'Fixed Income / Bonds': 2,
            'Cash & Short-Term Treasury': 1,
        },
    },
    {
        id: 'tech_ai_capex_bust',
        name: 'Tech / AI Valuation Compression',
        description: 'Higher-for-longer rates + AI CapEx slowdown (-12% broad market, -35% Tech, -5% Defensives)',
        marketShockPct: -12,
        sectorShocks: {
            Technology: -35,
            'Communication Services': -28,
            'Consumer Discretionary': -18,
            Financials: -8,
            Industrials: -12,
            Healthcare: -6,
            'Consumer Staples': -4,
            Utilities: -15,
            Energy: -8,
            Materials: -10,
            'Real Estate': -12,
            'Fixed Income / Bonds': -5,
            'Cash & Short-Term Treasury': 0.5,
        },
    },
];

function canonicalizeSymbol(sym, mergeShareClasses) {
    const norm = normalizeSymbol(sym);
    if (!mergeShareClasses) return norm;
    return SHARE_CLASS_MAP[norm] || norm;
}

function round2(n) {
    return Number(Number(n).toFixed(2));
}

export function normalizePortfolioInput(rawPortfolio, explicitCapitalUsd = 0) {
    if (!Array.isArray(rawPortfolio) || rawPortfolio.length === 0) {
        throw new Error('`portfolio` must be a non-empty array of { symbol, weight | amount }.');
    }

    const hasAmounts = rawPortfolio.every((p) => typeof p.amount === 'number' && p.amount > 0);
    let totalCapitalUsd = explicitCapitalUsd > 0 ? explicitCapitalUsd : 0;

    const aggregated = new Map();
    for (const item of rawPortfolio) {
        const symbol = normalizeSymbol(item.symbol);
        if (!symbol) continue;
        const val = hasAmounts ? Number(item.amount) : Number(item.weight);
        if (!Number.isFinite(val) || val <= 0) continue;

        const existing = aggregated.get(symbol) || {
            symbol,
            rawValue: 0,
            assetType: item.assetType || null,
        };
        existing.rawValue += val;
        aggregated.set(symbol, existing);
    }

    const totalRaw = Array.from(aggregated.values()).reduce((sum, x) => sum + x.rawValue, 0);
    if (totalRaw <= 0) {
        throw new Error('Portfolio weights or amounts must sum to a positive number.');
    }

    if (hasAmounts && totalCapitalUsd <= 0) {
        totalCapitalUsd = totalRaw;
    }

    const positions = Array.from(aggregated.values()).map((x) => {
        const weightPct = (x.rawValue / totalRaw) * 100;
        return {
            symbol: x.symbol,
            weightPct: round2(weightPct),
            weightDec: x.rawValue / totalRaw,
            dollarValue: totalCapitalUsd > 0 ? round2((x.rawValue / totalRaw) * totalCapitalUsd) : null,
            explicitAssetType: x.assetType,
        };
    });

    return {
        positions,
        totalCapitalUsd: totalCapitalUsd > 0 ? round2(totalCapitalUsd) : null,
    };
}

export function analyzePortfolio({
    positions,
    assetDataMap,
    totalCapitalUsd,
    mergeShareClasses = true,
    concentrationAlertThresholdPct = 10,
    topNUnderlying = 25,
}) {
    // 1. Underlying Look-Through Aggregation
    const underlyingMap = new Map();
    const sectorMap = new Map();
    const etfPositions = [];
    const warnings = [];

    let weightedBetaSum = 0;
    let totalEquityWeightDec = 0;
    let totalCashBondWeightDec = 0;

    const enrichedPositions = positions.map((pos) => {
        const data = assetDataMap.get(pos.symbol);
        if (data?.warning) warnings.push(data.warning);

        const beta = data?.beta ?? 1.0;
        weightedBetaSum += pos.weightDec * beta;

        if (data?.assetType === 'cash' || data?.assetType === 'cash_etf' || data?.assetType === 'bond_etf') {
            totalCashBondWeightDec += pos.weightDec;
        } else {
            totalEquityWeightDec += pos.weightDec;
        }

        // Accumulate Sector Look-Through (using 100% ETF sector breakdown!)
        const sectors = data?.sectors?.length ? data.sectors : [{ sector: 'Unclassified', weightPct: 100 }];
        const sectorTotal = sectors.reduce((s, x) => s + x.weightPct, 0) || 100;
        for (const sec of sectors) {
            const normShare = sec.weightPct / sectorTotal;
            const contribPct = pos.weightPct * normShare;
            sectorMap.set(sec.sector, (sectorMap.get(sec.sector) || 0) + contribPct);
        }

        // Accumulate Underlying Single-Stock Look-Through
        if (data?.assetType === 'equity_etf' && data.holdings.length > 0) {
            etfPositions.push({ pos, data });
            for (const h of data.holdings) {
                const canon = canonicalizeSymbol(h.symbol, mergeShareClasses);
                const contribPct = (pos.weightPct * h.weightPct) / 100;
                const entry = underlyingMap.get(canon) || {
                    symbol: canon,
                    name: h.name,
                    directWeightPct: 0,
                    etfLookthroughPct: 0,
                    totalWeightPct: 0,
                    sources: [],
                };
                entry.etfLookthroughPct += contribPct;
                entry.totalWeightPct += contribPct;
                entry.sources.push({ via: pos.symbol, weightPct: round2(contribPct) });
                underlyingMap.set(canon, entry);
            }
        } else if (data?.assetType === 'stock' || data?.assetType === 'unknown') {
            const canon = canonicalizeSymbol(pos.symbol, mergeShareClasses);
            const entry = underlyingMap.get(canon) || {
                symbol: canon,
                name: data?.name || canon,
                directWeightPct: 0,
                etfLookthroughPct: 0,
                totalWeightPct: 0,
                sources: [],
            };
            entry.directWeightPct += pos.weightPct;
            entry.totalWeightPct += pos.weightPct;
            entry.sources.push({ via: 'DIRECT', weightPct: round2(pos.weightPct) });
            underlyingMap.set(canon, entry);
        }

        return {
            symbol: pos.symbol,
            name: data?.name || pos.symbol,
            assetType: data?.assetType || 'unknown',
            weightPct: pos.weightPct,
            dollarValue: pos.dollarValue,
            price: data?.price ?? null,
            beta: round2(beta),
            sector: data?.sector || 'Unclassified',
            peRatio: data?.peRatio ?? null,
            forwardPe: data?.forwardPe ?? null,
            etfTopHoldingsCoveragePct: data?.assetType === 'equity_etf' ? data.topHoldingsCoveragePct : null,
        };
    });

    // Sort underlying holdings
    const allUnderlying = Array.from(underlyingMap.values())
        .map((u) => ({
            symbol: u.symbol,
            name: u.name,
            directWeightPct: round2(u.directWeightPct),
            etfLookthroughPct: round2(u.etfLookthroughPct),
            totalWeightPct: round2(u.totalWeightPct),
            dollarExposureUsd: totalCapitalUsd ? round2((u.totalWeightPct / 100) * totalCapitalUsd) : null,
            sources: u.sources.sort((a, b) => b.weightPct - a.weightPct),
        }))
        .sort((a, b) => b.totalWeightPct - a.totalWeightPct);

    const topUnderlyingExposure = allUnderlying.slice(0, topNUnderlying);

    // 2. ETF Pairwise Overlap Matrix
    const etfOverlapMatrix = [];
    for (let i = 0; i < etfPositions.length; i++) {
        for (let j = i + 1; j < etfPositions.length; j++) {
            const a = etfPositions[i];
            const b = etfPositions[j];
            const mapA = new Map();
            for (const h of a.data.holdings) {
                const c = canonicalizeSymbol(h.symbol, mergeShareClasses);
                mapA.set(c, (mapA.get(c) || 0) + h.weightPct);
            }
            const mapB = new Map();
            for (const h of b.data.holdings) {
                const c = canonicalizeSymbol(h.symbol, mergeShareClasses);
                mapB.set(c, (mapB.get(c) || 0) + h.weightPct);
            }
            let overlapWeightPct = 0;
            const sharedSymbols = [];
            for (const [c, wB] of mapB.entries()) {
                if (mapA.has(c)) {
                    const minW = Math.min(mapA.get(c), wB);
                    overlapWeightPct += minW;
                    sharedSymbols.push({ symbol: c, overlapPct: round2(minW) });
                }
            }
            sharedSymbols.sort((x, y) => y.overlapPct - x.overlapPct);
            etfOverlapMatrix.push({
                etfA: a.pos.symbol,
                etfB: b.pos.symbol,
                topHoldingsOverlapPct: round2(overlapWeightPct),
                sharedTopHoldingsCount: sharedSymbols.length,
                topSharedSymbols: sharedSymbols.slice(0, 8).map((s) => s.symbol),
            });
        }
    }

    // 3. Sector Breakdown
    const sectorBreakdown = Array.from(sectorMap.entries())
        .map(([sector, weightPct]) => ({
            sector,
            weightPct: round2(weightPct),
            dollarExposureUsd: totalCapitalUsd ? round2((weightPct / 100) * totalCapitalUsd) : null,
        }))
        .sort((a, b) => b.weightPct - a.weightPct);

    // 4. Concentration Metrics (HHI & Effective Number of Bets on visible positions)
    const top5ConcentrationPct = round2(
        allUnderlying.slice(0, 5).reduce((s, x) => s + x.totalWeightPct, 0),
    );
    const top10ConcentrationPct = round2(
        allUnderlying.slice(0, 10).reduce((s, x) => s + x.totalWeightPct, 0),
    );
    const hhi = round2(
        enrichedPositions.reduce((s, p) => s + Math.pow(p.weightPct / 100, 2), 0) * 10000,
    );
    const effectiveNumberOfBets = hhi > 0 ? round2(10000 / hhi) : 0;
    const portfolioBeta = round2(weightedBetaSum);

    // 5. Multi-Scenario Stress Tests (Sector + Beta hybrid)
    const stressTests = STRESS_PRESETS.map((preset) => {
        let totalImpactPct = 0;
        const positionImpacts = enrichedPositions.map((p) => {
            const data = assetDataMap.get(p.symbol);
            let shockPct;
            if (data?.assetType === 'cash' || data?.assetType === 'cash_etf') {
                shockPct = preset.sectorShocks['Cash & Short-Term Treasury'] ?? 0;
            } else if (data?.assetType === 'bond_etf') {
                shockPct = preset.sectorShocks['Fixed Income / Bonds'] ?? -2;
            } else if (data?.assetType === 'equity_etf' && data.sectors?.length) {
                const secTotal = data.sectors.reduce((s, x) => s + x.weightPct, 0) || 100;
                shockPct = data.sectors.reduce((acc, sec) => {
                    const sShock = preset.sectorShocks[sec.sector] ?? preset.marketShockPct;
                    return acc + (sec.weightPct / secTotal) * sShock;
                }, 0);
            } else {
                // Individual stock: blend sector shock and beta-scaled market shock
                const secShock = preset.sectorShocks[p.sector] ?? preset.marketShockPct;
                const betaShock = Math.max(-60, Math.min(10, preset.marketShockPct * Math.max(0.3, Math.min(2.2, p.beta))));
                shockPct = (secShock * 0.6) + (betaShock * 0.4);
            }

            const contributionPct = (p.weightPct / 100) * shockPct;
            totalImpactPct += contributionPct;
            return {
                symbol: p.symbol,
                weightPct: p.weightPct,
                assumedShockPct: round2(shockPct),
                portfolioImpactPct: round2(contributionPct),
                dollarImpactUsd: totalCapitalUsd ? round2((contributionPct / 100) * totalCapitalUsd) : null,
            };
        });

        positionImpacts.sort((a, b) => a.portfolioImpactPct - b.portfolioImpactPct);

        return {
            scenarioId: preset.id,
            scenarioName: preset.name,
            description: preset.description,
            estimatedDrawdownPct: round2(totalImpactPct),
            estimatedDollarLossUsd: totalCapitalUsd ? round2((totalImpactPct / 100) * totalCapitalUsd) : null,
            projectedPortfolioValueUsd: totalCapitalUsd
                ? round2(totalCapitalUsd * (1 + totalImpactPct / 100))
                : null,
            topLossContributors: positionImpacts.slice(0, 5),
        };
    });

    // 6. Automated Risk Alerts
    const riskAlerts = [];
    for (const u of allUnderlying) {
        if (u.totalWeightPct >= concentrationAlertThresholdPct) {
            riskAlerts.push({
                severity: u.totalWeightPct >= concentrationAlertThresholdPct * 1.5 ? 'HIGH' : 'MEDIUM',
                type: 'SINGLE_STOCK_CONCENTRATION',
                symbol: u.symbol,
                message: `${u.symbol} true look-through exposure is ${u.totalWeightPct}% (Direct ${u.directWeightPct}% + ETFs ${u.etfLookthroughPct}%), exceeding your ${concentrationAlertThresholdPct}% threshold.`,
            });
        }
    }
    for (const ov of etfOverlapMatrix) {
        if (ov.topHoldingsOverlapPct >= 25) {
            riskAlerts.push({
                severity: ov.topHoldingsOverlapPct >= 40 ? 'HIGH' : 'MEDIUM',
                type: 'ETF_OVERLAP',
                message: `${ov.etfA} and ${ov.etfB} share ${ov.topHoldingsOverlapPct}% overlap in their top holdings (${ov.topSharedSymbols.slice(0, 5).join(', ')}). Consider consolidating to reduce hidden concentration.`,
            });
        }
    }
    const techAndCommPct = round2(
        (sectorMap.get('Technology') || 0) + (sectorMap.get('Communication Services') || 0),
    );
    if (techAndCommPct >= 45) {
        riskAlerts.push({
            severity: techAndCommPct >= 55 ? 'HIGH' : 'MEDIUM',
            type: 'SECTOR_CONCENTRATION',
            message: `Combined Technology + Communication Services look-through exposure is ${techAndCommPct}%. Portfolio is heavily tilted toward growth/AI factors.`,
        });
    }
    if (portfolioBeta >= 1.25) {
        riskAlerts.push({
            severity: 'MEDIUM',
            type: 'HIGH_BETA',
            message: `Weighted portfolio Beta is ${portfolioBeta} (> 1.25), indicating materially higher volatility than the S&P 500.`,
        });
    }

    const result = {
        analyzedAt: new Date().toISOString(),
        totalCapitalUsd,
        equityAllocationPct: round2(totalEquityWeightDec * 100),
        cashAndBondAllocationPct: round2(totalCashBondWeightDec * 100),
        portfolioBeta,
        effectiveNumberOfBets,
        top5UnderlyingConcentrationPct: top5ConcentrationPct,
        top10UnderlyingConcentrationPct: top10ConcentrationPct,
        techPlusCommExposurePct: techAndCommPct,
        positions: enrichedPositions,
        topUnderlyingExposure,
        etfOverlapMatrix,
        sectorBreakdown,
        stressTests,
        riskAlerts,
        warnings,
    };

    return result;
}

export function buildMarkdownReport(analysis) {
    const lines = [];
    lines.push('# Portfolio Look-Through & Stress-Test Report');
    lines.push(`*Generated at: ${analysis.analyzedAt}*`);
    lines.push('');
    lines.push('## 1. Executive Summary');
    lines.push(`- **Total Capital**: ${analysis.totalCapitalUsd ? `$${analysis.totalCapitalUsd.toLocaleString()}` : 'Not specified'}`);
    lines.push(`- **Asset Mix**: Equity **${analysis.equityAllocationPct}%** | Cash & Fixed Income **${analysis.cashAndBondAllocationPct}%**`);
    lines.push(`- **Portfolio Beta**: **${analysis.portfolioBeta}** | **Effective Bets**: **${analysis.effectiveNumberOfBets}**`);
    lines.push(`- **Tech + Comm Services Look-Through**: **${analysis.techPlusCommExposurePct}%**`);
    lines.push(`- **Top 5 / Top 10 Underlying Concentration**: **${analysis.top5UnderlyingConcentrationPct}%** / **${analysis.top10UnderlyingConcentrationPct}%**`);
    lines.push('');

    if (analysis.riskAlerts.length > 0) {
        lines.push('## 2. Risk Alerts');
        for (const a of analysis.riskAlerts) {
            lines.push(`- **[${a.severity}] ${a.type}**: ${a.message}`);
        }
        lines.push('');
    }

    lines.push('## 3. Top 10 True Look-Through Holdings');
    lines.push('| Rank | Symbol | Direct % | Via ETFs % | True Total % | Exposure (USD) |');
    lines.push('|---:|---|---:|---:|---:|---:|');
    analysis.topUnderlyingExposure.slice(0, 10).forEach((u, idx) => {
        const usd = u.dollarExposureUsd !== null ? `$${u.dollarExposureUsd.toLocaleString()}` : '—';
        lines.push(`| ${idx + 1} | **${u.symbol}** | ${u.directWeightPct}% | ${u.etfLookthroughPct}% | **${u.totalWeightPct}%** | ${usd} |`);
    });
    lines.push('');

    if (analysis.etfOverlapMatrix.length > 0) {
        lines.push('## 4. ETF Overlap Matrix (Top Holdings)');
        for (const ov of analysis.etfOverlapMatrix) {
            lines.push(`- **${ov.etfA} ↔ ${ov.etfB}**: **${ov.topHoldingsOverlapPct}%** overlap (${ov.sharedTopHoldingsCount} shared top holdings: ${ov.topSharedSymbols.join(', ')})`);
        }
        lines.push('');
    }

    lines.push('## 5. True Sector Look-Through');
    for (const s of analysis.sectorBreakdown.slice(0, 8)) {
        lines.push(`- **${s.sector}**: ${s.weightPct}%`);
    }
    lines.push('');

    lines.push('## 6. Multi-Scenario Stress Tests');
    lines.push('| Scenario | Est. Drawdown % | Est. Dollar Loss | Projected Value |');
    lines.push('|---|---:|---:|---:|');
    for (const st of analysis.stressTests) {
        const loss = st.estimatedDollarLossUsd !== null ? `$${st.estimatedDollarLossUsd.toLocaleString()}` : '—';
        const val = st.projectedPortfolioValueUsd !== null ? `$${st.projectedPortfolioValueUsd.toLocaleString()}` : '—';
        lines.push(`| **${st.scenarioName}** | **${st.estimatedDrawdownPct}%** | ${loss} | ${val} |`);
    }

    return lines.join('\n');
}

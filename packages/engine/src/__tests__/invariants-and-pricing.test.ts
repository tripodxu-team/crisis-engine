import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  priceAmericanCrr,
  priceBlackScholes,
  priceCdsReducedForm,
  priceStructuredTrancheCopula,
  solveEisenbergNoe,
  synthesizeConstrainedIntradayPath,
} from '../index.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ENGINE_SRC_DIR = path.resolve(__dirname, '..');

function collectTsFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    if (entry === '__tests__') continue;
    const full = path.join(dir, entry);
    const st = statSync(full);
    if (st.isDirectory()) out.push(...collectTsFiles(full));
    else if (entry.endsWith('.ts')) out.push(full);
  }
  return out;
}

describe('@crisis/engine architecture & quantitative invariants', () => {
  it('enforces ZERO scenario hardcoding inside packages/engine/src', () => {
    const forbiddenTokens = ['1929', '2008', 'LEHMAN', 'BEAR_STEARNS', 'DJIA', 'BERNANKE', 'HOOVER'];
    const files = collectTsFiles(ENGINE_SRC_DIR);
    expect(files.length).toBeGreaterThanOrEqual(8);
    for (const file of files) {
      const content = readFileSync(file, 'utf-8').toUpperCase();
      for (const token of forbiddenTokens) {
        expect(content, `Hardcoded scenario token "${token}" found in ${file}`).not.toContain(token);
      }
    }
  });

  it('satisfies Black-Scholes Put-Call Parity across randomized inputs (fast-check)', () => {
    fc.assert(
      fc.property(
        fc.double({ min: 10, max: 2000, noNaN: true }),
        fc.double({ min: 10, max: 2000, noNaN: true }),
        fc.double({ min: 0.05, max: 3.0, noNaN: true }),
        fc.double({ min: 0.0, max: 0.15, noNaN: true }),
        fc.double({ min: 0.08, max: 1.5, noNaN: true }),
        (S, K, T, r, sigma) => {
          const call = priceBlackScholes('CALL', S, K, T, r, sigma, 0);
          const put = priceBlackScholes('PUT', S, K, T, r, sigma, 0);
          const lhs = call.price - put.price;
          const rhs = S - K * Math.exp(-r * T);
          expect(Math.abs(lhs - rhs)).toBeLessThan(1e-4 * Math.max(S, K));
          expect(call.greeks.delta).toBeGreaterThanOrEqual(0);
          expect(call.greeks.delta).toBeLessThanOrEqual(1);
          expect(put.greeks.delta).toBeGreaterThanOrEqual(-1);
          expect(put.greeks.delta).toBeLessThanOrEqual(0);
          // American put >= European put
          const amerPut = priceAmericanCrr('PUT', S, K, T, r, sigma, 30);
          expect(amerPut + 1e-2 * Math.max(S, K)).toBeGreaterThanOrEqual(put.price);
        }
      ),
      { numRuns: 50 }
    );
  });

  it('satisfies CDS reduced-form no-arbitrage bounds', () => {
    const narrow = priceCdsReducedForm(50, 100, 5, 0.03, 0.4);
    const wide = priceCdsReducedForm(700, 100, 5, 0.03, 0.4);
    expect(wide.hazardRateAnnual).toBeGreaterThan(narrow.hazardRateAnnual);
    expect(wide.survivalProbAtTenor).toBeLessThan(narrow.survivalProbAtTenor);
    expect(wide.upfrontFraction).toBeGreaterThan(0);
    expect(narrow.upfrontFraction).toBeLessThan(0);
  });

  it('conserves total pool loss across a complete CDO tranche stack and shows senior correlation collapse', () => {
    const pd = 0.22;
    const lgd = 0.6;
    const expectedPoolLoss = pd * lgd;
    const tranches: Array<[number, number]> = [
      [0.0, 0.03],
      [0.03, 0.10],
      [0.10, 0.25],
      [0.25, 1.0],
    ];

    let weightedLossSum = 0;
    for (const [att, det] of tranches) {
      const val = priceStructuredTrancheCopula(pd, lgd, att, det, 0.2, 0.5);
      weightedLossSum += (det - att) * val.expectedTrancheLossPct;
    }
    expect(Math.abs(weightedLossSum - expectedPoolLoss)).toBeLessThan(0.002);

    // Correlation breakdown: AAA senior tranche [0.25, 1.00] suffers MUCH higher loss as panic raises correlation!
    const calmSenior = priceStructuredTrancheCopula(0.15, 0.6, 0.25, 1.0, 0.15, 0.0);
    const crisisSenior = priceStructuredTrancheCopula(0.15, 0.6, 0.25, 1.0, 0.15, 0.95);
    expect(crisisSenior.effectiveCorrelation).toBeGreaterThan(calmSenior.effectiveCorrelation);
    expect(crisisSenior.expectedTrancheLossPct).toBeGreaterThan(calmSenior.expectedTrancheLossPct * 2);
  });

  it('solves cyclic Eisenberg-Noe networks monotonically and converges cleanly', () => {
    // 3-bank cycle PLUS outside clearing creditor EXT so net system debt is strictly positive
    const buildRing = (bankAExt: number) =>
      solveEisenbergNoe([
        {
          id: 'A',
          externalLiquidAssets: bankAExt,
          obligations: [
            { creditorId: 'B', amount: 100 },
            { creditorId: 'EXT', amount: 50 },
          ],
        },
        { id: 'B', externalLiquidAssets: 5, obligations: [{ creditorId: 'C', amount: 100 }] },
        { id: 'C', externalLiquidAssets: 5, obligations: [{ creditorId: 'A', amount: 100 }] },
        { id: 'EXT', externalLiquidAssets: 0, obligations: [] },
      ]);

    const solvent = buildRing(90);
    expect(solvent.paymentRatio['A']).toBe(1);
    expect(solvent.paymentRatio['B']).toBe(1);
    expect(solvent.paymentRatio['C']).toBe(1);
    expect(solvent.defaultedIds).toHaveLength(0);

    const distressed = buildRing(20);
    expect(distressed.defaultedIds).toContain('A');
    expect(distressed.paymentRatio['B']!).toBeLessThan(1);
    expect(distressed.paymentRatio['C']!).toBeLessThan(1);

    const worse = buildRing(5);
    expect(worse.paymentRatio['A']!).toBeLessThan(distressed.paymentRatio['A']!);
    expect(worse.paymentRatio['B']!).toBeLessThan(distressed.paymentRatio['B']!);
    expect(worse.paymentRatio['C']!).toBeLessThan(distressed.paymentRatio['C']!);
  });

  it('generates constrained intraday paths matching exact daily (O, H, L, C, V)', () => {
    fc.assert(
      fc.property(
        fc.double({ min: 20, max: 500, noNaN: true }),
        fc.double({ min: 0.5, max: 40, noNaN: true }),
        fc.double({ min: 0.5, max: 40, noNaN: true }),
        fc.integer({ min: 1000, max: 50_000_000 }),
        fc.integer({ min: 1, max: 100000 }),
        (base, up, dn, vol, seed) => {
          const o = Number(base.toFixed(2));
          const h = Number((base + up).toFixed(2));
          const l = Number(Math.max(1, base - dn).toFixed(2));
          const c = Number((l + (h - l) * 0.45).toFixed(2));
          const bars = synthesizeConstrainedIntradayPath({ o, h, l, c, v: vol }, 0.6, 39, seed);
          expect(bars).toHaveLength(39);
          expect(bars[0]!.price).toBeCloseTo(o, 2);
          expect(bars[bars.length - 1]!.price).toBeCloseTo(c, 2);
          expect(Math.max(...bars.map((b) => b.price))).toBeCloseTo(h, 2);
          expect(Math.min(...bars.map((b) => b.price))).toBeCloseTo(l, 2);
          expect(bars.reduce((acc, b) => acc + b.volume, 0)).toBe(vol);
        }
      ),
      { numRuns: 30 }
    );
  });
});

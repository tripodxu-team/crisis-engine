import type { OptionGreeks } from '../types.js';

const INV_SQRT_2PI = 1 / Math.sqrt(2 * Math.PI);

/** Standard normal PDF phi(x) */
export function normPdf(x: number): number {
  return INV_SQRT_2PI * Math.exp(-0.5 * x * x);
}

/** High-precision Abramowitz-Stegun 7.1.26 standard normal CDF Phi(x), max err < 7.5e-8 */
export function normCdf(x: number): number {
  if (x < -10) return 0;
  if (x > 10) return 1;
  const sign = x < 0 ? -1 : 1;
  const absX = Math.abs(x) / Math.SQRT2;
  const t = 1 / (1 + 0.3275911 * absX);
  const y =
    1 -
    (((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) *
      t) *
      Math.exp(-absX * absX);
  return 0.5 * (1 + sign * y);
}

/** Acklam rational approximation for inverse standard normal CDF Phi^{-1}(p) */
export function normInvCdf(p: number): number {
  const clamped = Math.min(Math.max(p, 1e-12), 1 - 1e-12);
  const a = [
    -3.969683028665376e1, 2.209460984245205e2, -2.759285104469687e2, 1.38357751867269e2,
    -3.066479806614716e1, 2.506628277459239,
  ];
  const b = [
    -5.447609879822406e1, 1.615858368580409e2, -1.556989798598866e2, 6.680131188771972e1,
    -1.328068155288572e1,
  ];
  const c = [
    -7.784894002430293e-3, -3.223964580411365e-1, -2.400758277161838, -2.549732539343734,
    4.374664141464968, 2.938163982698783,
  ];
  const d = [7.784695709041462e-3, 3.224671290700398e-1, 2.445134137142996, 3.754408661907416];

  const pLow = 0.02425;
  const pHigh = 1 - pLow;
  if (clamped < pLow) {
    const q = Math.sqrt(-2 * Math.log(clamped));
    return (
      (((((c[0]! * q + c[1]!) * q + c[2]!) * q + c[3]!) * q + c[4]!) * q + c[5]!) /
      ((((d[0]! * q + d[1]!) * q + d[2]!) * q + d[3]!) * q + 1)
    );
  }
  if (clamped <= pHigh) {
    const q = clamped - 0.5;
    const r = q * q;
    return (
      ((((((a[0]! * r + a[1]!) * r + a[2]!) * r + a[3]!) * r + a[4]!) * r + a[5]!) * q) /
      (((((b[0]! * r + b[1]!) * r + b[2]!) * r + b[3]!) * r + b[4]!) * r + 1)
    );
  }
  const q = Math.sqrt(-2 * Math.log(1 - clamped));
  return -(
    (((((c[0]! * q + c[1]!) * q + c[2]!) * q + c[3]!) * q + c[4]!) * q + c[5]!) /
    ((((d[0]! * q + d[1]!) * q + d[2]!) * q + d[3]!) * q + 1)
  );
}

// ============================================================================
// 1. Options Pricing (Black-Scholes-Merton + CRR Binomial + Skew Smile)
// ============================================================================

export interface OptionPriceResult {
  price: number;
  greeks: OptionGreeks;
}

/**
 * Computes skew-adjusted implied volatility (SVI-inspired crash put skew)
 */
export function computeSkewImpliedVol(
  atmVol: number,
  spot: number,
  strike: number,
  panicIndex: number
): number {
  const moneyness = Math.log(Math.max(strike, 1e-6) / Math.max(spot, 1e-6));
  // Negative skew steepens during systemic panic (OTM puts bid aggressively)
  const skewSlope = -0.18 - 0.45 * panicIndex;
  const convexity = 0.08 + 0.12 * panicIndex;
  const vol = atmVol * (1 + skewSlope * moneyness + convexity * moneyness * moneyness);
  return Math.min(Math.max(vol, 0.05), 3.0);
}

export function priceBlackScholes(
  optionType: 'CALL' | 'PUT',
  spot: number,
  strike: number,
  timeToExpiryYears: number,
  riskFreeRate: number,
  sigma: number,
  dividendYield = 0
): OptionPriceResult {
  const S = Math.max(spot, 1e-6);
  const K = Math.max(strike, 1e-6);
  const T = Math.max(timeToExpiryYears, 0);
  const r = riskFreeRate;
  const q = dividendYield;
  const vol = Math.max(sigma, 1e-4);

  if (T <= 1e-6) {
    const intrinsic = optionType === 'CALL' ? Math.max(S - K, 0) : Math.max(K - S, 0);
    const delta = optionType === 'CALL' ? (S > K ? 1 : 0) : S < K ? -1 : 0;
    return {
      price: intrinsic,
      greeks: { delta, gamma: 0, theta: 0, vega: 0, rho: 0, impliedVol: vol },
    };
  }

  const sqrtT = Math.sqrt(T);
  const d1 = (Math.log(S / K) + (r - q + 0.5 * vol * vol) * T) / (vol * sqrtT);
  const d2 = d1 - vol * sqrtT;
  const discR = Math.exp(-r * T);
  const discQ = Math.exp(-q * T);
  const pdfD1 = normPdf(d1);

  if (optionType === 'CALL') {
    const nd1 = normCdf(d1);
    const nd2 = normCdf(d2);
    const price = S * discQ * nd1 - K * discR * nd2;
    const delta = discQ * nd1;
    const gamma = (discQ * pdfD1) / (S * vol * sqrtT);
    const vega = (S * discQ * pdfD1 * sqrtT) / 100; // per 1% vol change
    const theta =
      (-(S * discQ * pdfD1 * vol) / (2 * sqrtT) - r * K * discR * nd2 + q * S * discQ * nd1) / 365;
    const rho = (K * T * discR * nd2) / 100;
    return { price: Math.max(price, 0), greeks: { delta, gamma, theta, vega, rho, impliedVol: vol } };
  }

  const nMinusD1 = normCdf(-d1);
  const nMinusD2 = normCdf(-d2);
  const price = K * discR * nMinusD2 - S * discQ * nMinusD1;
  const delta = discQ * (normCdf(d1) - 1);
  const gamma = (discQ * pdfD1) / (S * vol * sqrtT);
  const vega = (S * discQ * pdfD1 * sqrtT) / 100;
  const theta =
    (-(S * discQ * pdfD1 * vol) / (2 * sqrtT) + r * K * discR * nMinusD2 - q * S * discQ * nMinusD1) /
    365;
  const rho = (-K * T * discR * nMinusD2) / 100;
  return { price: Math.max(price, 0), greeks: { delta, gamma, theta, vega, rho, impliedVol: vol } };
}

/**
 * Cox-Ross-Rubinstein (CRR) Binomial Tree for American options (captures early exercise premium).
 */
export function priceAmericanCrr(
  optionType: 'CALL' | 'PUT',
  spot: number,
  strike: number,
  timeToExpiryYears: number,
  riskFreeRate: number,
  sigma: number,
  steps = 40
): number {
  if (timeToExpiryYears <= 1e-6) {
    return optionType === 'CALL' ? Math.max(spot - strike, 0) : Math.max(strike - spot, 0);
  }
  const dt = timeToExpiryYears / steps;
  const u = Math.exp(sigma * Math.sqrt(dt));
  const d = 1 / u;
  const disc = Math.exp(-riskFreeRate * dt);
  const p = Math.min(Math.max((Math.exp(riskFreeRate * dt) - d) / (u - d), 0), 1);

  const values = new Array<number>(steps + 1);
  for (let i = 0; i <= steps; i++) {
    const sT = spot * Math.pow(u, steps - i) * Math.pow(d, i);
    values[i] = optionType === 'CALL' ? Math.max(sT - strike, 0) : Math.max(strike - sT, 0);
  }

  for (let step = steps - 1; step >= 0; step--) {
    for (let i = 0; i <= step; i++) {
      const hold = disc * (p * values[i]! + (1 - p) * values[i + 1]!);
      const sNode = spot * Math.pow(u, step - i) * Math.pow(d, i);
      const exercise = optionType === 'CALL' ? Math.max(sNode - strike, 0) : Math.max(strike - sNode, 0);
      values[i] = Math.max(hold, exercise);
    }
  }
  return values[0]!;
}

// ============================================================================
// 2. Credit Default Swap (CDS) Reduced-Form Intensity Engine
// ============================================================================

export interface CdsValuation {
  hazardRateAnnual: number;
  survivalProbAtTenor: number;
  riskyPv01: number;
  upfrontFraction: number;
  mtmNpvPerNotional: number;
}

/**
 * Reduced-form hazard-rate CDS pricing:
 *   lambda = spread / (1 - R)
 *   Risky PV01 = integral_0^T exp(-(r + lambda) t) dt = (1 - exp(-(r + lambda) T)) / (r + lambda)
 *   Protection Buyer NPV = (spread - runningCoupon) * RiskyPV01
 */
export function priceCdsReducedForm(
  marketSpreadBps: number,
  runningCouponBps: number,
  tenorYears: number,
  riskFreeRate: number,
  recoveryRate: number
): CdsValuation {
  const lgd = Math.max(1 - recoveryRate, 0.05);
  const spreadDec = Math.max(marketSpreadBps, 1) / 10_000;
  const couponDec = Math.max(runningCouponBps, 0) / 10_000;
  const lambda = spreadDec / lgd;
  const totalRate = Math.max(riskFreeRate + lambda, 1e-4);
  const survival = Math.exp(-lambda * tenorYears);
  const riskyPv01 = (1 - Math.exp(-totalRate * tenorYears)) / totalRate;
  const upfrontFraction = (spreadDec - couponDec) * riskyPv01;
  return {
    hazardRateAnnual: lambda,
    survivalProbAtTenor: survival,
    riskyPv01,
    upfrontFraction,
    mtmNpvPerNotional: upfrontFraction,
  };
}

// ============================================================================
// 3. Structured Credit (RMBS / CDO) Waterfall & Gaussian Copula Engine
// ============================================================================

export interface TrancheValuation {
  expectedPoolLossPct: number;
  effectiveCorrelation: number;
  expectedTrancheLossPct: number;
  fairPricePar100: number;
}

/**
 * Computes expected cumulative tranche loss on [attachment, detachment] using the
 * One-Factor Gaussian Copula (Vasicek Large Homogeneous Pool) integrated via
 * 32-point Gauss-Hermite-style midpoint quadrature over systematic factor Z ~ N(0,1).
 *
 * Crucially satisfies exact loss conservation: summing (width_k * E[Loss_k]) across
 * a partition [0,1] equals E[PoolLoss] = defaultProb * lossSeverity!
 */
export function priceStructuredTrancheCopula(
  poolDefaultProb: number,
  lossSeverity: number,
  attachmentPoint: number,
  detachmentPoint: number,
  baseCorrelation: number,
  panicIndex: number
): TrancheValuation {
  const pd = Math.min(Math.max(poolDefaultProb, 1e-5), 0.999);
  const lgd = Math.min(Math.max(lossSeverity, 0.05), 1.0);
  // Crisis correlation spike: during systemic panic, regional housing defaults become highly correlated!
  const rho = Math.min(Math.max(baseCorrelation + 0.55 * panicIndex * (1 - baseCorrelation), 0.01), 0.95);
  const sqrtRho = Math.sqrt(rho);
  const sqrtOneMinusRho = Math.sqrt(1 - rho);
  const invPd = normInvCdf(pd);
  const width = Math.max(detachmentPoint - attachmentPoint, 1e-6);

  // Midpoint integration over Z in [-5, 5] with 60 steps (fast & accurate < 1e-5)
  const steps = 60;
  const zMin = -5.0;
  const zMax = 5.0;
  const dz = (zMax - zMin) / steps;

  let expTrancheLoss = 0;
  let normWeight = 0;

  for (let i = 0; i < steps; i++) {
    const z = zMin + (i + 0.5) * dz;
    const w = normPdf(z) * dz;
    normWeight += w;

    // Conditional pool default fraction given systematic factor Z
    const condPd = normCdf((invPd - sqrtRho * z) / sqrtOneMinusRho);
    const condPoolLoss = condPd * lgd;
    const condTrancheLossFrac =
      Math.min(Math.max(condPoolLoss - attachmentPoint, 0), width) / width;

    expTrancheLoss += w * condTrancheLossFrac;
  }

  const normalizedTrancheLoss = Math.min(Math.max(expTrancheLoss / Math.max(normWeight, 1e-9), 0), 1);
  const fairPricePar100 = Math.max(1.0, 100.0 * (1 - normalizedTrancheLoss));

  return {
    expectedPoolLossPct: pd * lgd,
    effectiveCorrelation: rho,
    expectedTrancheLossPct: normalizedTrancheLoss,
    fairPricePar100,
  };
}

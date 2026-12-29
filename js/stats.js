/* Exact client-side biostatistics engine for The Fragility & Headline Reality Lab.
 *
 * Implements:
 *   - Log-factorial / log-gamma exact two-sided Fisher's exact test (never overflows,
 *     even for N > 2,000), using the standard hypergeometric probability-ordering
 *     definition matching scipy.stats.fisher_exact(..., alternative='two-sided').
 *   - Walsh (2014) Fragility Index (adapted safely for unequal allocation: lower-rate
 *     arm non-event -> event), plus higher-rate arm sensitivity (event -> non-event)
 *     and min-arm FI, with exact p-value before/after crossing alpha.
 *   - Fragility Quotient (FQ = FI / N).
 *   - Pearson chi-square (uncorrected and Yates-corrected) exact p-values (df = 1).
 *   - Relative Risk (Wald log 95% CI), Odds Ratio (Woolf log 95% CI).
 *   - Absolute Risk Difference (Newcombe-Wilson Method 10 hybrid score 95% CI,
 *     plus Wald 95% CI for reference).
 *   - Number Needed to Treat / Harm (Altman 1998 inverse Newcombe-Wilson 95% CI).
 *   - Headline Deconstructor (baseline risk + headline RRR -> absolute risk, ARR, NNT).
 *
 * Exposed as globalThis.FragilityStats (browser <script>, file://, and VM safe)
 * and CommonJS module.exports when running under Node.js require/createRequire.
 */
(function (root) {
  "use strict";

  const Z_95 = 1.959963984540054; // scipy.stats.norm.ppf(0.975)
  const FISHER_REL_TOL = 1e-12;

  // ---------------------------------------------------------------------------
  // 1. Log-gamma & memoized log-factorials (overflow-free for arbitrarily large N)
  // ---------------------------------------------------------------------------

  // Lanczos coefficients (g = 7, n = 9) — ~1e-15 relative precision for x > 0
  const LANCZOS_G = 7;
  const LANCZOS_P = [
    0.99999999999980993,
    676.5203681218851,
    -1259.1392167224028,
    771.32342877765313,
    -176.61502916214059,
    12.507343278686905,
    -0.13857109526572012,
    9.9843695780195716e-6,
    1.5056327351493116e-7,
  ];

  function lgamma(z) {
    if (z <= 0) {
      return NaN;
    }
    if (z < 0.5) {
      return Math.log(Math.PI / Math.sin(Math.PI * z)) - lgamma(1 - z);
    }
    let x = LANCZOS_P[0];
    const zm1 = z - 1;
    for (let i = 1; i < LANCZOS_P.length; i += 1) {
      x += LANCZOS_P[i] / (zm1 + i);
    }
    const t = zm1 + LANCZOS_G + 0.5;
    return 0.5 * Math.log(2 * Math.PI) + (zm1 + 0.5) * Math.log(t) - t + Math.log(x);
  }

  let logFactTable = new Float64Array(4097);
  logFactTable[0] = 0;
  let logFactComputedUpTo = 0;

  function ensureLogFact(n) {
    if (n <= logFactComputedUpTo) {
      return;
    }
    if (n >= logFactTable.length) {
      let nextLen = logFactTable.length;
      while (nextLen <= n) {
        nextLen *= 2;
      }
      const grown = new Float64Array(nextLen);
      grown.set(logFactTable.subarray(0, logFactComputedUpTo + 1));
      logFactTable = grown;
    }
    let acc = logFactTable[logFactComputedUpTo];
    for (let i = logFactComputedUpTo + 1; i <= n; i += 1) {
      acc += Math.log(i);
      logFactTable[i] = acc;
    }
    logFactComputedUpTo = n;
  }

  function logFactorial(n) {
    if (n <= 1) {
      return 0;
    }
    if (n <= 65536) {
      ensureLogFact(n);
      return logFactTable[n];
    }
    return lgamma(n + 1);
  }

  // Complementary error function (Numerical Recipes Chebyshev approximation, <1.2e-7;
  // refined with asymptotic continued fraction for x > 3.5 so extreme chi-square tails
  // remain accurate across many orders of magnitude).
  function erfc(x) {
    if (x < 0) {
      return 2 - erfc(-x);
    }
    if (x === 0) {
      return 1;
    }
    // Lentz continued fraction for erfc(x) = exp(-x^2)/(sqrt(pi)*(x + 1/2 / (x + 2/2 / ...)))
    if (x >= 3.5) {
      let a;
      const b = x;
      const x2 = x * x;
      let f = x;
      let C = f;
      let D = 0;
      for (let n = 1; n <= 100; n += 1) {
        a = n * 0.5;
        D = b + a * D;
        if (D === 0) D = 1e-30;
        C = b + a / C;
        if (C === 0) C = 1e-30;
        D = 1 / D;
        const delta = C * D;
        f *= delta;
        if (Math.abs(delta - 1) < 1e-15) {
          break;
        }
      }
      return Math.exp(-x2) / (Math.sqrt(Math.PI) * f);
    }
    // For x < 3.5, compute erf via Maclaurin series to machine precision
    const x2 = x * x;
    let term = x;
    let sum = x;
    for (let n = 1; n < 120; n += 1) {
      term *= -x2 / n;
      const contrib = term / (2 * n + 1);
      sum += contrib;
      if (Math.abs(contrib) <= Math.abs(sum) * 1e-16) {
        break;
      }
    }
    const erfVal = (2 / Math.sqrt(Math.PI)) * sum;
    return Math.max(0, 1 - erfVal);
  }

  function chi2Df1PValue(chi2Stat) {
    if (!Number.isFinite(chi2Stat) || chi2Stat < 0) {
      return NaN;
    }
    if (chi2Stat === 0) {
      return 1;
    }
    return erfc(Math.sqrt(chi2Stat / 2));
  }

  // Inverse standard normal CDF (Peter J. Acklam rational approximation, |err| < 1.15e-9)
  function normPPF(p) {
    if (p <= 0 || p >= 1) {
      return p === 0 ? -Infinity : p === 1 ? Infinity : NaN;
    }
    if (Math.abs(p - 0.975) < 1e-15) {
      return Z_95;
    }
    const a = [
      -3.969683028665376e1,
      2.209460984245205e2,
      -2.759285104469687e2,
      1.38357751867269e2,
      -3.066479806614716e1,
      2.506628277459239,
    ];
    const b = [
      -5.447609879822406e1,
      1.615858368580409e2,
      -1.556989798598866e2,
      6.680131188771972e1,
      -1.328068155288572e1,
    ];
    const c = [
      -7.784894002430293e-3,
      -3.223964580411365e-1,
      -2.400758277161838,
      -2.549732539343734,
      4.374664141464968,
      2.938163982698783,
    ];
    const d = [
      7.784695709041462e-3,
      3.224671290700398e-1,
      2.445134137142996,
      3.754408661907416,
    ];
    const plow = 0.02425;
    const phigh = 1 - plow;
    let q;
    let r;
    if (p < plow) {
      q = Math.sqrt(-2 * Math.log(p));
      return (
        (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) /
        ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1)
      );
    }
    if (p > phigh) {
      q = Math.sqrt(-2 * Math.log(1 - p));
      return -(
        (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) /
        ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1)
      );
    }
    q = p - 0.5;
    r = q * q;
    return (
      ((((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q) /
      (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1)
    );
  }

  // ---------------------------------------------------------------------------
  // 2. Exact Two-Sided Fisher's Exact Test (Hypergeometric Probability Ordering)
  // ---------------------------------------------------------------------------

  /**
   * Computes two-sided Fisher's exact test p-value from arm counts:
   *   table = [[a, n1 - a], [c, n2 - c]]
   * Sums hypergeometric probabilities P(X = x) <= P(X = a) * (1 + 1e-12)
   * matching scipy.stats.fisher_exact(..., alternative='two-sided').
   */
  function fisherTwoSided(a, n1, c, n2) {
    a = Math.trunc(a);
    n1 = Math.trunc(n1);
    c = Math.trunc(c);
    n2 = Math.trunc(n2);
    if (n1 <= 0 || n2 <= 0 || a < 0 || a > n1 || c < 0 || c > n2) {
      return NaN;
    }

    const b = n1 - a;
    const d = n2 - c;
    const r1 = n1;
    const r2 = n2;
    const c1 = a + c;
    const c2 = b + d;
    const n = n1 + n2;

    if (c1 === 0 || c2 === 0) {
      return 1.0;
    }

    // Precompute factorials once up to N
    ensureLogFact(Math.min(n, 65536));
    const logConst =
      logFactorial(r1) + logFactorial(r2) + logFactorial(c1) + logFactorial(c2) - logFactorial(n);

    function logHyperProb(x) {
      return (
        logConst -
        logFactorial(x) -
        logFactorial(r1 - x) -
        logFactorial(c1 - x) -
        logFactorial(r2 - c1 + x)
      );
    }

    const xMin = Math.max(0, c1 - r2);
    const xMax = Math.min(r1, c1);
    const logPObs = logHyperProb(a);
    const cutoff = logPObs + FISHER_REL_TOL; // exp(1e-12) ~= 1 + 1e-12

    // Sum in log-space relative to logPObs? Actually summing exp(logP) directly works
    // cleanly because IEEE-754 doubles cover down to ~1e-308, and we only include
    // terms <= pObs (avoiding underflow inflation). Using Kahan summation guarantees
    // ultra-tight agreement with SciPy even when N > 2,000.
    let sum = 0;
    let comp = 0;
    let countIncl = 0;
    for (let x = xMin; x <= xMax; x += 1) {
      const lp = logHyperProb(x);
      if (lp <= cutoff) {
        const y = Math.exp(lp) - comp;
        const t = sum + y;
        comp = t - sum - y;
        sum = t;
        countIncl += 1;
      }
    }
    if (countIncl === 0) {
      return Math.min(1, Math.exp(logPObs));
    }
    return sum > 1 ? 1 : sum;
  }

  // ---------------------------------------------------------------------------
  // 3. Pearson Chi-Square (Uncorrected & Yates-Corrected)
  // ---------------------------------------------------------------------------

  function chi2Tests(a, n1, c, n2) {
    const b = n1 - a;
    const d = n2 - c;
    const n = n1 + n2;
    const r1 = n1;
    const r2 = n2;
    const c1 = a + c;
    const c2 = b + d;
    const denom = r1 * r2 * c1 * c2;
    if (denom <= 0) {
      return {
        chi2_stat_uncorrected: 0,
        chi2_p_uncorrected: 1,
        chi2_stat_yates: 0,
        chi2_p_yates: 1,
      };
    }
    const diff = Math.abs(a * d - b * c);
    const statUncorr = (n * diff * diff) / denom;
    const yatesAdj = Math.max(0, diff - 0.5 * n);
    const statYates = (n * yatesAdj * yatesAdj) / denom;
    return {
      chi2_stat_uncorrected: statUncorr,
      chi2_p_uncorrected: chi2Df1PValue(statUncorr),
      chi2_stat_yates: statYates,
      chi2_p_yates: chi2Df1PValue(statYates),
    };
  }

  // ---------------------------------------------------------------------------
  // 4. Confidence Intervals: Wilson Score, Newcombe-Wilson Method 10, Wald, Woolf
  // ---------------------------------------------------------------------------

  function wilsonScoreCI(x, n, z = Z_95) {
    const p = x / n;
    const z2 = z * z;
    const denom = 1 + z2 / n;
    const center = (p + z2 / (2 * n)) / denom;
    const half = (z * Math.sqrt((p * (1 - p)) / n + z2 / (4 * n * n))) / denom;
    return [Math.max(0, center - half), Math.min(1, center + half)];
  }

  function newcombeWilsonArdCI(a, n1, c, n2, z = Z_95) {
    const p1 = a / n1;
    const p2 = c / n2;
    const diff = p1 - p2;
    const [l1, u1] = wilsonScoreCI(a, n1, z);
    const [l2, u2] = wilsonScoreCI(c, n2, z);
    const ciLow = diff - Math.sqrt((p1 - l1) * (p1 - l1) + (u2 - p2) * (u2 - p2));
    const ciHigh = diff + Math.sqrt((u1 - p1) * (u1 - p1) + (p2 - l2) * (p2 - l2));
    return [ciLow, ciHigh];
  }

  // ---------------------------------------------------------------------------
  // 5. Fragility Index (Walsh 2014 + Higher-Rate Arm Sensitivity)
  // ---------------------------------------------------------------------------

  function computeFragilityIndex(a, n1, c, n2, alpha = 0.05) {
    a = Math.trunc(a);
    n1 = Math.trunc(n1);
    c = Math.trunc(c);
    n2 = Math.trunc(n2);
    const pInit = fisherTwoSided(a, n1, c, n2);
    const p1 = a / n1;
    const p2 = c / n2;

    if (pInit >= alpha) {
      return {
        alpha_threshold: alpha,
        fisher_p_initial: pInit,
        fi_walsh: 0,
        fi_arm_flipped: `None (already >= ${Number(alpha.toPrecision(3))})`,
        fi_direction: "none",
        lower_arm: p1 <= p2 ? "intervention" : "control",
        higher_arm: p1 <= p2 ? "control" : "intervention",
        fisher_p_at_fi_minus_1: null,
        fisher_p_after_fi: pInit,
        fi_walsh_table_after: [
          [a, n1 - a],
          [c, n2 - c],
        ],
        fi_higher_rate_remove_event: 0,
        fi_higher_rate_arm_flipped: `None (already >= ${Number(alpha.toPrecision(3))})`,
        fisher_p_at_higher_minus_1: null,
        fisher_p_after_higher_fi: pInit,
        fi_higher_rate_table_after: [
          [a, n1 - a],
          [c, n2 - c],
        ],
        fi_min_either_arm: 0,
        fi_min_arm_source: `None (already >= ${Number(alpha.toPrecision(3))})`,
        fi_walsh_matches_min_arm: true,
      };
    }

    const lowerArm = p1 < p2 ? "intervention" : "control";
    const higherArm = p1 < p2 ? "control" : "intervention";

    // Direction 1: lower-rate arm, non-event -> event
    let aa = a;
    let cc = c;
    let pPrev = pInit;
    let pCurr = pInit;
    let stepsLower = 0;
    while (true) {
      if (lowerArm === "intervention") {
        if (n1 - aa <= 0) break;
        aa += 1;
      } else {
        if (n2 - cc <= 0) break;
        cc += 1;
      }
      stepsLower += 1;
      pCurr = fisherTwoSided(aa, n1, cc, n2);
      if (pCurr >= alpha) break;
      pPrev = pCurr;
    }

    const fiWalshExhausted = pCurr < alpha;

    // Direction 2: higher-rate arm, event -> non-event
    let aa2 = a;
    let cc2 = c;
    let pPrev2 = pInit;
    let pCurr2 = pInit;
    let stepsHigher = 0;
    while (true) {
      if (higherArm === "intervention") {
        if (aa2 <= 0) break;
        aa2 -= 1;
      } else {
        if (cc2 <= 0) break;
        cc2 -= 1;
      }
      stepsHigher += 1;
      pCurr2 = fisherTwoSided(aa2, n1, cc2, n2);
      if (pCurr2 >= alpha) break;
      pPrev2 = pCurr2;
    }

    const fiHigherExhausted = pCurr2 < alpha;

    let fiMin;
    let minSource;
    if (fiWalshExhausted && !fiHigherExhausted) {
      fiMin = stepsHigher;
      minSource = `higher_rate_remove_event (${higherArm})`;
    } else if (stepsLower < stepsHigher) {
      fiMin = stepsLower;
      minSource = `lower_rate_add_event (${lowerArm})`;
    } else if (stepsHigher < stepsLower) {
      fiMin = stepsHigher;
      minSource = `higher_rate_remove_event (${higherArm})`;
    } else {
      fiMin = stepsLower;
      minSource = "tie (both arms equal)";
    }

    return {
      alpha_threshold: alpha,
      fisher_p_initial: pInit,
      fi_walsh: stepsLower,
      fi_walsh_exhausted: fiWalshExhausted,
      fi_arm_flipped: `${lowerArm} (non-event -> event)`,
      fi_direction: "lower_rate_add_event",
      lower_arm: lowerArm,
      higher_arm: higherArm,
      fisher_p_at_fi_minus_1: pPrev,
      fisher_p_after_fi: pCurr,
      fi_walsh_table_after: [
        [aa, n1 - aa],
        [cc, n2 - cc],
      ],
      fi_higher_rate_remove_event: stepsHigher,
      fi_higher_rate_exhausted: fiHigherExhausted,
      fi_higher_rate_arm_flipped: `${higherArm} (event -> non-event)`,
      fisher_p_at_higher_minus_1: pPrev2,
      fisher_p_after_higher_fi: pCurr2,
      fi_higher_rate_table_after: [
        [aa2, n1 - aa2],
        [cc2, n2 - cc2],
      ],
      fi_min_either_arm: fiMin,
      fi_min_arm_source: minSource,
      fi_walsh_matches_min_arm: stepsLower === fiMin,
    };
  }

  // ---------------------------------------------------------------------------
  // 6. Rounding & Formatting Helpers
  // ---------------------------------------------------------------------------

  // Round to d decimal places (matches Python round() closely on standard decimals)
  function roundDec(val, d = 1) {
    if (!Number.isFinite(val)) return val;
    const f = Math.pow(10, d);
    return Math.round((val + Number.EPSILON * Math.sign(val || 1)) * f) / f;
  }

  function formatPDisplay(p) {
    if (!Number.isFinite(p)) return "—";
    if (p < 0.0001) return "<0.0001";
    if (p < 0.001) return p.toFixed(5);
    return p.toFixed(4);
  }

  function formatPSci(p) {
    if (!Number.isFinite(p)) return "—";
    if (p < 0.0001) return p.toExponential(2);
    if (p < 0.001) return p.toFixed(5);
    return p.toFixed(4);
  }

  // ---------------------------------------------------------------------------
  // 7. Full 2x2 Trial Statistics Computation
  // ---------------------------------------------------------------------------

  function computeTrialStats(a, n1, c, n2, options = {}) {
    a = Math.trunc(a);
    n1 = Math.trunc(n1);
    c = Math.trunc(c);
    n2 = Math.trunc(n2);
    const direction = options.direction || "unfavorable";
    const alpha = options.alpha != null ? Number(options.alpha) : 0.05;
    const z = options.z != null ? Number(options.z) : Z_95;

    if (
      !Number.isFinite(n1) ||
      !Number.isFinite(n2) ||
      n1 <= 0 ||
      n2 <= 0 ||
      a < 0 ||
      a > n1 ||
      c < 0 ||
      c > n2
    ) {
      throw new Error("Invalid 2x2 counts: ensure 0 <= events <= arm total and totals > 0.");
    }

    const b = n1 - a;
    const d = n2 - c;
    const totalN = n1 + n2;
    const intRate = a / n1;
    const ctrlRate = c / n2;

    const fisherP = fisherTwoSided(a, n1, c, n2);
    const chi2 = chi2Tests(a, n1, c, n2);
    const fi = computeFragilityIndex(a, n1, c, n2, alpha);
    const fq = fi.fi_walsh / totalN;
    const fqPct = roundDec(fq * 100, 2);

    // Zero-cell handling (only relevant for user-entered edge cases in open calculator)
    const zeroCellCorrection = a === 0 || b === 0 || c === 0 || d === 0;
    const aAdj = zeroCellCorrection ? a + 0.5 : a;
    const bAdj = zeroCellCorrection ? b + 0.5 : b;
    const cAdj = zeroCellCorrection ? c + 0.5 : c;
    const dAdj = zeroCellCorrection ? d + 0.5 : d;
    const n1Adj = aAdj + bAdj;
    const n2Adj = cAdj + dAdj;

    // RR (Wald log 95% CI)
    const rr = zeroCellCorrection ? (aAdj / n1Adj) / (cAdj / n2Adj) : intRate / ctrlRate;
    const seLnRR = Math.sqrt(1 / aAdj - 1 / n1Adj + 1 / cAdj - 1 / n2Adj);
    const rrCiLow = Math.exp(Math.log(rr) - z * seLnRR);
    const rrCiHigh = Math.exp(Math.log(rr) + z * seLnRR);

    // OR (Woolf log 95% CI)
    const orVal = (aAdj * dAdj) / (bAdj * cAdj);
    const seLnOR = Math.sqrt(1 / aAdj + 1 / bAdj + 1 / cAdj + 1 / dAdj);
    const orCiLow = Math.exp(Math.log(orVal) - z * seLnOR);
    const orCiHigh = Math.exp(Math.log(orVal) + z * seLnOR);

    // ARD (int - ctrl) with Newcombe-Wilson Method 10 95% CI & Wald ref CI
    const ard = intRate - ctrlRate;
    const ardPct = ard * 100;
    const absArd = Math.abs(ard);
    const absDiffPct = absArd * 100;
    const [ardCiLow, ardCiHigh] = newcombeWilsonArdCI(a, n1, c, n2, z);
    const seArdWald = Math.sqrt(
      (intRate * (1 - intRate)) / n1 + (ctrlRate * (1 - ctrlRate)) / n2
    );
    const ardWaldCiLow = ard - z * seArdWald;
    const ardWaldCiHigh = ard + z * seArdWald;

    // Direction-aware relative metric
    let relativeLabel;
    let relativeShort;
    let relativePct;
    let relativeCiLow;
    let relativeCiHigh;
    let relativeDirection = "intervention_vs_control";
    let nntLabel;
    let pctVsTftRR = null;
    let pctVsTftRRCiLow = null;
    let pctVsTftRRCiHigh = null;
    let pctVsTftOrUnadjusted = null;
    let isHarm = false;

    if (direction === "unfavorable" && intRate < ctrlRate) {
      relativeLabel = "Relative Risk Reduction (RRR)";
      relativeShort = "RRR";
      relativePct = (1 - rr) * 100;
      relativeCiLow = (1 - rrCiHigh) * 100;
      relativeCiHigh = (1 - rrCiLow) * 100;
      nntLabel = "NNT (to prevent 1 event)";
    } else if (direction === "favorable" && intRate > ctrlRate) {
      relativeLabel = "Relative Benefit Increase (RBI)";
      relativeShort = "RBI";
      relativePct = (rr - 1) * 100;
      relativeCiLow = (rrCiLow - 1) * 100;
      relativeCiHigh = (rrCiHigh - 1) * 100;
      nntLabel = "NNT (for 1 additional favorable event)";
    } else if (direction === "favorable" && intRate < ctrlRate) {
      relativeLabel = options.invertedLabel || "Control vs Intervention Relative Increase";
      relativeShort = options.invertedShort || "Ctrl vs Int";
      pctVsTftRR = ctrlRate / Math.max(intRate, 1e-12);
      pctVsTftRRCiLow = 1 / rrCiHigh;
      pctVsTftRRCiHigh = 1 / rrCiLow;
      pctVsTftOrUnadjusted = 1 / orVal;
      relativePct = (pctVsTftRR - 1) * 100;
      relativeCiLow = (pctVsTftRRCiLow - 1) * 100;
      relativeCiHigh = (pctVsTftRRCiHigh - 1) * 100;
      relativeDirection = "control_vs_intervention";
      nntLabel = options.invertedNntLabel || "NNT (control vs intervention for 1 additional event)";
    } else if (direction === "unfavorable" && intRate > ctrlRate) {
      relativeLabel = "Relative Risk Increase (RRI)";
      relativeShort = "RRI";
      relativePct = (rr - 1) * 100;
      relativeCiLow = (rrCiLow - 1) * 100;
      relativeCiHigh = (rrCiHigh - 1) * 100;
      nntLabel = "NNH (1 additional unfavorable event)";
      isHarm = true;
    } else {
      relativeLabel = "No Difference";
      relativeShort = "Null";
      relativePct = 0;
      relativeCiLow = 0;
      relativeCiHigh = 0;
      nntLabel = "NNT (undefined — zero difference)";
    }

    // NNT & Altman (1998) inverse Newcombe-Wilson 95% CI
    let nntExact = null;
    let nnt = null;
    let nntCeil = null;
    let nntCiCrossesNull = true;
    let nntCiLow = null;
    let nntCiHigh = null;
    let nntCiDisplay = "∞ (no difference)";

    if (absArd > 0) {
      nntExact = 1 / absArd;
      nnt = roundDec(nntExact, 1);
      nntCeil = Math.ceil(nntExact);

      const effCiLo = ard < 0 ? -ardCiHigh : ardCiLow;
      const effCiHi = ard < 0 ? -ardCiLow : ardCiHigh;

      if (effCiLo > 0) {
        nntCiCrossesNull = false;
        nntCiLow = roundDec(1 / effCiHi, 1);
        nntCiHigh = roundDec(1 / effCiLo, 1);
        nntCiDisplay = `${nnt.toFixed(1)} (95% CI ${nntCiLow.toFixed(1)} to ${nntCiHigh.toFixed(1)})`;
      } else {
        nntCiCrossesNull = true;
        nntCiLow = roundDec(1 / effCiHi, 1);
        nntCiHigh = null;
        if (effCiLo < 0) {
          const nnthBound = roundDec(1 / Math.abs(effCiLo), 1);
          nntCiDisplay = `${nnt.toFixed(1)} (NNTB ${nntCiLow.toFixed(1)} to ∞ to NNTH ${nnthBound.toFixed(1)})`;
        } else {
          nntCiDisplay = `${nnt.toFixed(1)} (NNTB ${nntCiLow.toFixed(1)} to ∞)`;
        }
      }
    }

    return {
      int_events: a,
      int_non_events: b,
      int_n: n1,
      ctrl_events: c,
      ctrl_non_events: d,
      ctrl_n: n2,
      total_n: totalN,
      total_events: a + c,
      int_rate: intRate,
      int_rate_pct: roundDec(intRate * 100, 2),
      ctrl_rate: ctrlRate,
      ctrl_rate_pct: roundDec(ctrlRate * 100, 2),
      fisher_p_initial: fisherP,
      fisher_p_initial_display: formatPDisplay(fisherP),
      chi2_stat_uncorrected: chi2.chi2_stat_uncorrected,
      chi2_p_uncorrected: chi2.chi2_p_uncorrected,
      chi2_p_uncorrected_display: formatPDisplay(chi2.chi2_p_uncorrected),
      chi2_stat_yates: chi2.chi2_stat_yates,
      chi2_p_yates: chi2.chi2_p_yates,
      significant_fisher: fisherP < alpha,
      alpha,
      fi_walsh: fi.fi_walsh,
      fi_walsh_exhausted: Boolean(fi.fi_walsh_exhausted),
      fi_arm_flipped: fi.fi_arm_flipped,
      fi_direction: fi.fi_direction,
      lower_arm: fi.lower_arm,
      higher_arm: fi.higher_arm,
      fisher_p_at_fi_minus_1: fi.fisher_p_at_fi_minus_1,
      fisher_p_after_fi: fi.fisher_p_after_fi,
      fi_walsh_table_after: fi.fi_walsh_table_after,
      fi_higher_rate_remove_event: fi.fi_higher_rate_remove_event,
      fi_higher_rate_exhausted: Boolean(fi.fi_higher_rate_exhausted),
      fi_higher_rate_arm_flipped: fi.fi_higher_rate_arm_flipped,
      fisher_p_at_higher_minus_1: fi.fisher_p_at_higher_minus_1,
      fisher_p_after_higher_fi: fi.fisher_p_after_higher_fi,
      fi_min_either_arm: fi.fi_min_either_arm,
      fi_min_arm_source: fi.fi_min_arm_source,
      fi_walsh_matches_min_arm: fi.fi_walsh_matches_min_arm,
      fq,
      fq_pct: fqPct,
      fq_interpretation: `${fqPct.toFixed(2)} patients per 100`,
      zero_cell_correction: zeroCellCorrection,
      rr,
      rr_ci_low: rrCiLow,
      rr_ci_high: rrCiHigh,
      or_val: orVal,
      or_ci_low: orCiLow,
      or_ci_high: orCiHigh,
      pct_vs_tft_or_unadjusted: pctVsTftOrUnadjusted,
      pct_vs_tft_rr: pctVsTftRR,
      pct_vs_tft_rr_ci_low: pctVsTftRRCiLow,
      pct_vs_tft_rr_ci_high: pctVsTftRRCiHigh,
      ard,
      ard_pct: ardPct,
      abs_diff_pct: absDiffPct,
      ard_ci_low: ardCiLow,
      ard_ci_high: ardCiHigh,
      ard_ci_pct_low: ardCiLow * 100,
      ard_ci_pct_high: ardCiHigh * 100,
      ard_wald_ci_low: ardWaldCiLow,
      ard_wald_ci_high: ardWaldCiHigh,
      relative_headline_label: relativeLabel,
      relative_headline_short: relativeShort,
      relative_headline_pct: relativePct,
      relative_headline_ci_low: relativeCiLow,
      relative_headline_ci_high: relativeCiHigh,
      relative_comparison_direction: relativeDirection,
      is_harm: isHarm,
      nnt_exact: nntExact,
      nnt,
      nnt_ceil: nntCeil,
      nnt_label: nntLabel,
      nnt_ci_crosses_null: nntCiCrossesNull,
      nnt_ci_low: nntCiLow,
      nnt_ci_high: nntCiHigh,
      nnt_ci_display: nntCiDisplay,
      per_100_int: roundDec(intRate * 100, 1),
      per_100_ctrl: roundDec(ctrlRate * 100, 1),
      per_100_diff: roundDec(absArd * 100, 1),
    };
  }

  // ---------------------------------------------------------------------------
  // 8. Headline Deconstructor (Baseline Risk % + Headline RRR %)
  // ---------------------------------------------------------------------------

  function deconstructHeadline(baselineRiskPct, rrrPct) {
    const base = Math.max(0.01, Math.min(99.9, Number(baselineRiskPct)));
    const rrr = Math.max(0, Math.min(99.9, Number(rrrPct)));
    const newRiskPct = base * (1 - rrr / 100);
    const arrPct = base - newRiskPct;
    const nntExact = arrPct > 0 ? 100 / arrPct : Infinity;
    const gridSize = base < 2 || arrPct < 1 ? 1000 : 100;
    const scaleFactor = gridSize / 100;
    return {
      baseline_risk_pct: base,
      rrr_pct: rrr,
      new_risk_pct: newRiskPct,
      arr_pct: arrPct,
      nnt_exact: nntExact,
      nnt: Number.isFinite(nntExact) ? roundDec(nntExact, 1) : null,
      nnt_ceil: Number.isFinite(nntExact) ? Math.ceil(nntExact) : null,
      grid_size: gridSize,
      baseline_count: base * scaleFactor,
      new_count: newRiskPct * scaleFactor,
      prevented_count: arrPct * scaleFactor,
      unaffected_count: gridSize - base * scaleFactor,
    };
  }

  const api = {
    Z_95,
    lgamma,
    logFactorial,
    erfc,
    normPPF,
    chi2Df1PValue,
    chi2Tests,
    fisherTwoSided,
    wilsonScoreCI,
    newcombeWilsonArdCI,
    computeFragilityIndex,
    computeTrialStats,
    deconstructHeadline,
    formatPDisplay,
    formatPSci,
    roundDec,
  };

  root.FragilityStats = api;
  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }
})(typeof globalThis !== "undefined" ? globalThis : this);

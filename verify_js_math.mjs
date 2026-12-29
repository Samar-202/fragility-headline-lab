/**
 * Automated Mathematical Verification Suite for js/stats.js
 *
 * Compares client-side JavaScript outputs against Python/SciPy ground truth
 * stored in data/audited_trials_master.json across all 11 audited RCTs.
 *
 * Usage:
 *   node verify_js_math.mjs
 */

import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const TOL = 1e-6;

function loadStatsModule() {
  const code = fs.readFileSync(path.join(__dirname, "js", "stats.js"), "utf8");
  const context = { Math, Float64Array, Number, Boolean, Error, console };
  context.globalThis = context;
  vm.createContext(context);
  vm.runInContext(code, context, { filename: "js/stats.js" });
  return context.FragilityStats;
}

function approxEqual(actual, expected, tol = TOL) {
  if (expected === null || expected === undefined) {
    return actual === null || actual === undefined;
  }
  return Math.abs(actual - expected) <= tol;
}

const stats = loadStatsModule();
const master = JSON.parse(
  fs.readFileSync(path.join(__dirname, "data", "audited_trials_master.json"), "utf8")
);

let totalChecks = 0;
let passedChecks = 0;
const failures = [];

function check(trialName, field, actual, expected, tol = TOL) {
  totalChecks += 1;
  const ok = approxEqual(actual, expected, tol);
  if (ok) {
    passedChecks += 1;
  } else {
    failures.push({
      trialName,
      field,
      actual,
      expected,
      diff:
        typeof actual === "number" && typeof expected === "number"
          ? Math.abs(actual - expected)
          : "type/value mismatch",
    });
  }
}

console.log(`Verifying js/stats.js against ${master.trials.length} audited trials (tol = ${TOL})...\n`);

for (const trial of master.trials) {
  const name = trial.first_author_year;
  const expected = trial.stats;
  const actual = stats.computeTrialStats(
    trial.int_events,
    trial.int_n,
    trial.ctrl_events,
    trial.ctrl_n,
    { direction: trial.outcome_direction, alpha: 0.05 }
  );

  check(name, "fisher_p_initial", actual.fisher_p_initial, expected.fisher_p_initial);
  check(name, "chi2_p_uncorrected", actual.chi2_p_uncorrected, expected.chi2_p_uncorrected);
  check(name, "chi2_p_yates", actual.chi2_p_yates, expected.chi2_p_yates);
  check(name, "fi_walsh", actual.fi_walsh, expected.fi_walsh, 0);
  check(name, "fisher_p_after_fi", actual.fisher_p_after_fi, expected.fisher_p_after_fi);
  check(
    name,
    "fisher_p_at_fi_minus_1",
    actual.fisher_p_at_fi_minus_1,
    expected.fisher_p_at_fi_minus_1
  );
  check(
    name,
    "fi_higher_rate_remove_event",
    actual.fi_higher_rate_remove_event,
    expected.fi_higher_rate_remove_event,
    0
  );
  check(name, "fq_pct", actual.fq_pct, expected.fq_pct);
  check(name, "rr", actual.rr, expected.rr);
  check(name, "rr_ci_low", actual.rr_ci_low, expected.rr_ci_low);
  check(name, "rr_ci_high", actual.rr_ci_high, expected.rr_ci_high);
  check(name, "or_val", actual.or_val, expected.or_val);
  check(name, "or_ci_low", actual.or_ci_low, expected.or_ci_low);
  check(name, "or_ci_high", actual.or_ci_high, expected.or_ci_high);
  check(name, "ard_pct", actual.ard_pct, expected.ard_pct);
  check(name, "ard_ci_pct_low", actual.ard_ci_pct_low, expected.ard_ci_pct_low);
  check(name, "ard_ci_pct_high", actual.ard_ci_pct_high, expected.ard_ci_pct_high);
  check(name, "nnt_exact", actual.nnt_exact, expected.nnt_exact);
  check(name, "nnt", actual.nnt, expected.nnt);

  // Interim alpha sensitivity check for Zhang et al. (O'Brien-Fleming alpha = 0.048)
  if (expected.interim_alpha_sensitivity) {
    const sens = expected.interim_alpha_sensitivity;
    const jsSens = stats.computeFragilityIndex(
      trial.int_events,
      trial.int_n,
      trial.ctrl_events,
      trial.ctrl_n,
      sens.alpha_threshold
    );
    check(name, "interim_0_048.fi_walsh", jsSens.fi_walsh, sens.fi_walsh, 0);
    check(
      name,
      "interim_0_048.fisher_p_at_fi_minus_1",
      jsSens.fisher_p_at_fi_minus_1,
      sens.fisher_p_at_fi_minus_1
    );
    check(
      name,
      "interim_0_048.fisher_p_after_fi",
      jsSens.fisher_p_after_fi,
      sens.fisher_p_after_fi
    );
  }

  console.log(
    `[OK] ${name.padEnd(28)} N=${String(actual.total_n).padStart(4)}  p=${actual.fisher_p_initial.toExponential(4)}  FI=${String(actual.fi_walsh).padStart(3)}  FQ=${actual.fq_pct.toFixed(2)}%  ARD=${actual.ard_pct.toFixed(2)}%  NNT=${actual.nnt.toFixed(1)}`
  );
}

console.log(`\nChecks passed: ${passedChecks}/${totalChecks}`);
if (failures.length > 0) {
  console.error("\nFAILURES:");
  for (const f of failures) {
    console.error(`  ${f.trialName} :: ${f.field} -> JS=${f.actual} vs PY=${f.expected} (diff=${f.diff})`);
  }
  process.exit(1);
}
console.log("ALL 11 TRIAL ASSERTIONS PASSED 100% WITHIN 1e-6.");

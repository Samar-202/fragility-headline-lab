"""
Step 3: Data Merging, Exact Statistical Computation, and Audit Summary
for the Fragility Lab consecutive PubMed RCT audit (2026).

Inputs (expected in the same directory as this script):
  - fragility_lab_batch01_extraction.json
  - fragility_lab_batch02_extraction.json
  - fragility_batch3_extraction.json

Outputs:
  - data/audited_trials_master.json
  - data/audited_trials_summary.csv

All statistical quantities are computed directly from the raw 2x2 counts
(int_events, int_n, ctrl_events, ctrl_n) using SciPy and standard exact or
asymptotic biostatistical estimators.
"""

from __future__ import annotations

import csv
import json
import math
import re
from pathlib import Path
from typing import Any

import numpy as np
from scipy.stats import chi2_contingency, fisher_exact, norm


# ---------------------------------------------------------------------------
# 1. LOCKED INCLUSION, EXCLUSION, AND VERIFIED PUBMED MAPPING
# ---------------------------------------------------------------------------

SCRIPT_DIR = Path(__file__).resolve().parent
DATA_DIR = SCRIPT_DIR / "data"

BATCH_FILES = [
    ("batch01", "fragility_lab_batch01_extraction.json", "flat"),
    ("batch02", "fragility_lab_batch02_extraction.json", "flat"),
    ("batch03", "fragility_batch3_extraction.json", "nested"),
]

EXCLUDED_LOCKED: dict[str, dict[str, Any]] = {
    "10.1001/jamanetworkopen.2026.27917": {
        "first_author_year": "Gu et al., 2026",
        "pubmed_rank": 128,
        "pmid": "42579279",
        "exclusion_reason": (
            "Pilot RCT without power calculation; raw 2x2 counts not reported."
        ),
    },
    "10.1001/jamanetworkopen.2026.35794": {
        "first_author_year": "Kamihara et al., 2026",
        "pubmed_rank": 84,
        "pmid": "42842248",
        "exclusion_reason": (
            "Primary statistical test models ordinal change from baseline "
            "(-1, 0, +1) with baseline imbalance (52% vs 38%), not a "
            "post-visit binary 2x2 proportion."
        ),
    },
}

INCLUDED_LOCKED: dict[str, dict[str, Any]] = {
    "Kehle-Forbes et al., 2026": {"pubmed_rank": 4, "pmid": "43226991"},
    "Yang et al., 2026": {"pubmed_rank": 47, "pmid": "43014822"},
    "Moeini et al., 2026": {"pubmed_rank": 50, "pmid": "43002399"},
    "Han et al., 2026": {"pubmed_rank": 53, "pmid": "42982504"},
    "Wang et al., 2026": {"pubmed_rank": 97, "pmid": "42714908"},
    "Li et al., 2026": {"pubmed_rank": 98, "pmid": "42709831"},
    "Knutson Sinaise et al., 2026": {"pubmed_rank": 129, "pmid": "42566217"},
    "Rubinstein et al., 2026": {"pubmed_rank": 130, "pmid": "42562413"},
    "Moter et al., 2026": {"pubmed_rank": 147, "pmid": "42418201"},
    "Sun et al., 2026": {"pubmed_rank": 167, "pmid": "42313386"},
    "Zhang et al., 2026": {"pubmed_rank": 200, "pmid": "42128454"},
}

ALPHA_PRIMARY = 0.05
ZHANG_INTERIM_ALPHA = 0.048
Z_95 = float(norm.ppf(0.975))


# ---------------------------------------------------------------------------
# 2. SCHEMA NORMALIZATION HELPERS
# ---------------------------------------------------------------------------

def parse_journal(raw_journal: str | None) -> tuple[str | None, str | None]:
    """Split e.g. 'BMJ (2026;395:e101087)' into ('BMJ', '2026;395:e101087')."""
    if not raw_journal:
        return None, None
    match = re.match(r"^(.*?)\s*\(([^)]+)\)\s*$", raw_journal.strip())
    if match:
        return match.group(1).strip(), match.group(2).strip()
    return raw_journal.strip(), None


def normalize_effect_measures(raw: Any) -> list[str]:
    """Normalize reported_effect_measures (list or dict) to a flat list of strings."""
    if raw is None:
        return []
    if isinstance(raw, list):
        return [str(x) for x in raw]
    if isinstance(raw, dict):
        return [f"{k}: {v}" for k, v in raw.items()]
    return [str(raw)]


def normalize_flat_record(
    rec: dict[str, Any], batch_id: str, source_file: str
) -> dict[str, Any]:
    """Normalize batch01 / batch02 flat extraction record into uniform schema."""
    journal_clean, journal_citation = parse_journal(rec.get("journal"))
    total_ltfu = rec.get("total_ltfu")
    total_ltfu_min = rec.get("total_ltfu_min", total_ltfu)
    total_ltfu_max = rec.get("total_ltfu_max", total_ltfu)

    return {
        "source_batch": batch_id,
        "source_file": source_file,
        "pubmed_rank": None,
        "pmid": None,
        "pmcid": rec.get("pmcid"),
        "pubmed_url": None,
        "doi": rec.get("doi"),
        "journal": journal_clean,
        "journal_raw": rec.get("journal"),
        "journal_citation": journal_citation,
        "pub_date": rec.get("pub_date"),
        "pub_date_source": None,
        "first_author_year": rec.get("first_author_year"),
        "short_title": rec.get("short_title"),
        "clinical_domain": rec.get("clinical_domain"),
        "original_extraction_decision": rec.get("decision"),
        "original_extraction_note": rec.get("exclusion_reason"),
        "decision": None,
        "exclusion_reason": None,
        "is_co_primary": rec.get("is_co_primary"),
        "analysis_set": rec.get("analysis_set"),
        "allocation_ratio": rec.get("allocation_ratio"),
        "special_method_note": rec.get("special_method_note"),
        "primary_outcome_name": rec.get("primary_outcome_name"),
        "outcome_direction": rec.get("outcome_direction"),
        "intervention_name": rec.get("intervention_name"),
        "int_events": rec.get("int_events"),
        "int_n": rec.get("int_n"),
        "control_name": rec.get("control_name"),
        "ctrl_events": rec.get("ctrl_events"),
        "ctrl_n": rec.get("ctrl_n"),
        "baseline_int_events": rec.get("baseline_int_events"),
        "baseline_ctrl_events": rec.get("baseline_ctrl_events"),
        "counts_source_location": rec.get("counts_source_location"),
        "reported_p_value": rec.get("reported_p_value"),
        "reported_effect_measures": normalize_effect_measures(
            rec.get("reported_effect_measures")
        ),
        "reported_effect_measures_raw": rec.get("reported_effect_measures"),
        "authors_statistical_test": rec.get("authors_statistical_test"),
        "reported_stats_source_location": rec.get("reported_stats_source_location"),
        "int_randomized": rec.get("int_randomized"),
        "ctrl_randomized": rec.get("ctrl_randomized"),
        "int_ltfu": rec.get("int_ltfu"),
        "ctrl_ltfu": rec.get("ctrl_ltfu"),
        "total_ltfu": total_ltfu,
        "total_ltfu_min": total_ltfu_min,
        "total_ltfu_max": total_ltfu_max,
        "ltfu_definition_used": rec.get("ltfu_definition_used"),
        "missing_data_handling": rec.get("missing_data_handling"),
        "ltfu_source_location": rec.get("ltfu_source_location"),
        "other_attrition_not_affecting_primary": None,
        "clinical_ltfu_counted_as_nonsuccess": None,
        "abstract_reports_relative": rec.get("abstract_reports_relative"),
        "abstract_relative_quote": rec.get("abstract_relative_quote"),
        "abstract_reports_absolute_diff": rec.get("abstract_reports_absolute_diff"),
        "abstract_absolute_quote": rec.get("abstract_absolute_quote"),
        "abstract_reports_raw_pcts": rec.get("abstract_reports_raw_pcts"),
        "abstract_reports_nnt": rec.get("abstract_reports_nnt"),
        "abstract_framing_category": rec.get("abstract_framing_category"),
        "abstract_coder_note": None,
        "plain_language_summary": rec.get("plain_language_summary"),
        "needs_human_check": list(rec.get("needs_human_check") or []),
    }


def normalize_nested_record(
    rec: dict[str, Any], batch_id: str, source_file: str
) -> dict[str, Any]:
    """Normalize batch03 nested extraction record into the exact same uniform schema."""
    ident = rec.get("identification") or {}
    design = rec.get("design_outcome") or {}
    t2x2 = rec.get("table_2x2") or {}
    rstats = rec.get("reported_statistics") or {}
    attr = rec.get("attrition") or {}
    af = rec.get("abstract_framing") or {}

    journal_clean, journal_citation = parse_journal(ident.get("journal"))
    total_ltfu = attr.get("total_ltfu")

    return {
        "source_batch": batch_id,
        "source_file": source_file,
        "pubmed_rank": None,
        "pmid": None,
        "pmcid": ident.get("pmcid"),
        "pubmed_url": None,
        "doi": ident.get("doi"),
        "journal": journal_clean,
        "journal_raw": ident.get("journal"),
        "journal_citation": journal_citation,
        "pub_date": ident.get("pub_date"),
        "pub_date_source": ident.get("pub_date_source"),
        "first_author_year": ident.get("first_author_year"),
        "short_title": ident.get("short_title"),
        "clinical_domain": ident.get("clinical_domain"),
        "original_extraction_decision": rec.get("eligibility_decision"),
        "original_extraction_note": rec.get("eligibility_note"),
        "decision": None,
        "exclusion_reason": None,
        "is_co_primary": design.get("is_co_primary"),
        "analysis_set": design.get("analysis_set"),
        "allocation_ratio": design.get("allocation_ratio"),
        "special_method_note": design.get("special_method_note"),
        "primary_outcome_name": design.get("primary_outcome_name"),
        "outcome_direction": design.get("outcome_direction"),
        "intervention_name": t2x2.get("intervention_name"),
        "int_events": t2x2.get("int_events"),
        "int_n": t2x2.get("int_n"),
        "control_name": t2x2.get("control_name"),
        "ctrl_events": t2x2.get("ctrl_events"),
        "ctrl_n": t2x2.get("ctrl_n"),
        "baseline_int_events": None,
        "baseline_ctrl_events": None,
        "counts_source_location": t2x2.get("counts_source_location"),
        "reported_p_value": rstats.get("reported_p_value"),
        "reported_effect_measures": normalize_effect_measures(
            rstats.get("reported_effect_measures")
        ),
        "reported_effect_measures_raw": rstats.get("reported_effect_measures"),
        "authors_statistical_test": rstats.get("authors_statistical_test"),
        "reported_stats_source_location": None,
        "int_randomized": attr.get("int_randomized"),
        "ctrl_randomized": attr.get("ctrl_randomized"),
        "int_ltfu": attr.get("int_ltfu"),
        "ctrl_ltfu": attr.get("ctrl_ltfu"),
        "total_ltfu": total_ltfu,
        "total_ltfu_min": total_ltfu,
        "total_ltfu_max": total_ltfu,
        "ltfu_definition_used": attr.get("ltfu_derivation"),
        "missing_data_handling": attr.get("missing_data_handling"),
        "ltfu_source_location": attr.get("ltfu_source_location"),
        "other_attrition_not_affecting_primary": attr.get(
            "other_attrition_not_affecting_primary"
        ),
        "clinical_ltfu_counted_as_nonsuccess": attr.get(
            "clinical_ltfu_counted_as_nonsuccess"
        ),
        "abstract_reports_relative": af.get("abstract_reports_relative"),
        "abstract_relative_quote": af.get("relative_quote"),
        "abstract_reports_absolute_diff": af.get("abstract_reports_absolute_diff"),
        "abstract_absolute_quote": af.get("absolute_quote"),
        "abstract_reports_raw_pcts": af.get("abstract_reports_raw_pcts"),
        "abstract_reports_nnt": af.get("abstract_reports_nnt"),
        "abstract_framing_category": af.get("abstract_framing_category"),
        "abstract_coder_note": af.get("coder_note"),
        "plain_language_summary": rec.get("plain_language_summary"),
        "needs_human_check": list(rec.get("needs_human_check") or []),
    }


def load_and_merge() -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    """Load all 3 raw extraction files, normalize schema, apply locked inclusion rules."""
    raw_records: list[dict[str, Any]] = []
    for batch_id, filename, layout in BATCH_FILES:
        path = SCRIPT_DIR / filename
        with path.open("r", encoding="utf-8") as fh:
            data = json.load(fh)
        if not isinstance(data, list):
            raise ValueError(f"Expected list in {filename}, got {type(data)}")
        for rec in data:
            if layout == "flat":
                norm_rec = normalize_flat_record(rec, batch_id, filename)
            elif layout == "nested":
                norm_rec = normalize_nested_record(rec, batch_id, filename)
            else:
                raise ValueError(f"Unknown layout: {layout}")
            raw_records.append(norm_rec)

    included: list[dict[str, Any]] = []
    excluded: list[dict[str, Any]] = []
    seen_included_authors: set[str] = set()
    seen_excluded_dois: set[str] = set()

    for rec in raw_records:
        doi = rec["doi"]
        author = rec["first_author_year"]

        if doi in EXCLUDED_LOCKED:
            meta = EXCLUDED_LOCKED[doi]
            if author != meta["first_author_year"]:
                raise ValueError(
                    f"DOI {doi} author mismatch: {author!r} vs {meta['first_author_year']!r}"
                )
            rec["decision"] = "EXCLUDE_FT"
            rec["pubmed_rank"] = meta["pubmed_rank"]
            rec["pmid"] = meta["pmid"]
            rec["pubmed_url"] = f"https://pubmed.ncbi.nlm.nih.gov/{meta['pmid']}/"
            rec["exclusion_reason"] = meta["exclusion_reason"]
            excluded.append(rec)
            seen_excluded_dois.add(doi)
        elif author in INCLUDED_LOCKED:
            meta = INCLUDED_LOCKED[author]
            rec["decision"] = "INCLUDE"
            rec["pubmed_rank"] = meta["pubmed_rank"]
            rec["pmid"] = meta["pmid"]
            rec["pubmed_url"] = f"https://pubmed.ncbi.nlm.nih.gov/{meta['pmid']}/"
            rec["exclusion_reason"] = None
            included.append(rec)
            seen_included_authors.add(author)
        else:
            raise ValueError(f"Unmapped record found: {author!r} (DOI={doi!r})")

    if seen_excluded_dois != set(EXCLUDED_LOCKED.keys()):
        missing = set(EXCLUDED_LOCKED.keys()) - seen_excluded_dois
        raise ValueError(f"Missing expected excluded DOIs: {missing}")
    if seen_included_authors != set(INCLUDED_LOCKED.keys()):
        missing = set(INCLUDED_LOCKED.keys()) - seen_included_authors
        raise ValueError(f"Missing expected included trials: {missing}")
    if len(included) != 11 or len(excluded) != 2:
        raise ValueError(
            f"Unexpected counts: included={len(included)}, excluded={len(excluded)}"
        )

    included.sort(key=lambda r: r["pubmed_rank"])
    excluded.sort(key=lambda r: r["pubmed_rank"])
    return included, excluded


# ---------------------------------------------------------------------------
# 3. EXACT STATISTICAL FUNCTIONS
# ---------------------------------------------------------------------------

def wilson_score_ci(x: int, n: int, z: float = Z_95) -> tuple[float, float]:
    """Wilson score 95% confidence interval for a single binomial proportion."""
    p = x / n
    z2 = z * z
    denom = 1.0 + z2 / n
    center = (p + z2 / (2.0 * n)) / denom
    half = (z * math.sqrt((p * (1.0 - p) / n) + (z2 / (4.0 * n * n)))) / denom
    return center - half, center + half


def newcombe_wilson_ard_ci(
    a: int, n1: int, c: int, n2: int, z: float = Z_95
) -> tuple[float, float]:
    """Newcombe (1998) Method 10 hybrid Wilson score CI for p1 - p2."""
    p1 = a / n1
    p2 = c / n2
    diff = p1 - p2
    l1, u1 = wilson_score_ci(a, n1, z)
    l2, u2 = wilson_score_ci(c, n2, z)
    ci_low = diff - math.sqrt((p1 - l1) ** 2 + (u2 - p2) ** 2)
    ci_high = diff + math.sqrt((u1 - p1) ** 2 + (p2 - l2) ** 2)
    return ci_low, ci_high


def fisher_two_sided(a: int, n1: int, c: int, n2: int) -> float:
    """Two-sided Fisher's exact test p-value from arm counts."""
    table = [[a, n1 - a], [c, n2 - c]]
    return float(fisher_exact(table, alternative="two-sided").pvalue)


def compute_fragility_index(
    a: int, n1: int, c: int, n2: int, alpha: float = ALPHA_PRIMARY
) -> dict[str, Any]:
    """
    Compute Fragility Index via:
      1. Primary (Walsh et al., 2014 adapted safely for unequal allocation):
         If initial two-sided Fisher p >= alpha -> FI = 0.
         Else pick the arm with the LOWER event rate and flip 1 non-event -> event
         at a time (holding arm sizes fixed) until two-sided Fisher p >= alpha.
      2. Sensitivity (fi_min_either_arm):
         Also test flipping 1 event -> non-event in the HIGHER event rate arm
         until two-sided Fisher p >= alpha, and return the minimum of the two.
    """
    p_init = fisher_two_sided(a, n1, c, n2)
    p1 = a / n1
    p2 = c / n2

    if p_init >= alpha:
        return {
            "alpha_threshold": alpha,
            "fisher_p_initial": p_init,
            "fi_walsh": 0,
            "fi_arm_flipped": "None (already >= {:.3g})".format(alpha),
            "fi_direction": "none",
            "fisher_p_at_fi_minus_1": None,
            "fisher_p_after_fi": p_init,
            "fi_walsh_table_after": [[a, n1 - a], [c, n2 - c]],
            "fi_higher_rate_remove_event": 0,
            "fi_higher_rate_arm_flipped": "None (already >= {:.3g})".format(alpha),
            "fisher_p_at_higher_minus_1": None,
            "fisher_p_after_higher_fi": p_init,
            "fi_min_either_arm": 0,
            "fi_min_arm_source": "None (already >= {:.3g})".format(alpha),
            "fi_walsh_matches_min_arm": True,
        }

    if p1 == p2:
        raise ValueError("Equal rates cannot yield Fisher p < alpha.")

    # Direction 1 (Primary Walsh adapted): lower-rate arm, non-event -> event
    if p1 < p2:
        lower_arm = "intervention"
        higher_arm = "control"
    else:
        lower_arm = "control"
        higher_arm = "intervention"

    aa, cc = a, c
    p_prev = p_init
    steps_lower = 0
    while True:
        if lower_arm == "intervention":
            if n1 - aa <= 0:
                break
            aa += 1
        else:
            if n2 - cc <= 0:
                break
            cc += 1
        steps_lower += 1
        p_curr = fisher_two_sided(aa, n1, cc, n2)
        if p_curr >= alpha:
            break
        p_prev = p_curr

    if fisher_two_sided(aa, n1, cc, n2) < alpha:
        raise RuntimeError("Lower-rate arm exhausted before crossing alpha.")
    p_lower_minus_1 = p_prev
    p_lower_after = fisher_two_sided(aa, n1, cc, n2)
    table_lower_after = [[aa, n1 - aa], [cc, n2 - cc]]

    # Sanity check: prove exact boundary crossing
    assert p_lower_minus_1 < alpha <= p_lower_after

    # Direction 2 (Sensitivity): higher-rate arm, event -> non-event
    aa2, cc2 = a, c
    p_prev2 = p_init
    steps_higher = 0
    while True:
        if higher_arm == "intervention":
            if aa2 <= 0:
                break
            aa2 -= 1
        else:
            if cc2 <= 0:
                break
            cc2 -= 1
        steps_higher += 1
        p_curr2 = fisher_two_sided(aa2, n1, cc2, n2)
        if p_curr2 >= alpha:
            break
        p_prev2 = p_curr2

    if fisher_two_sided(aa2, n1, cc2, n2) < alpha:
        raise RuntimeError("Higher-rate arm exhausted before crossing alpha.")
    p_higher_minus_1 = p_prev2
    p_higher_after = fisher_two_sided(aa2, n1, cc2, n2)

    assert p_higher_minus_1 < alpha <= p_higher_after

    if steps_lower <= steps_higher:
        fi_min = steps_lower
        min_source = (
            f"lower_rate_add_event ({lower_arm})"
            if steps_lower < steps_higher
            else "tie (both arms equal)"
        )
    else:
        fi_min = steps_higher
        min_source = f"higher_rate_remove_event ({higher_arm})"

    return {
        "alpha_threshold": alpha,
        "fisher_p_initial": p_init,
        "fi_walsh": steps_lower,
        "fi_arm_flipped": f"{lower_arm} (non-event -> event)",
        "fi_direction": "lower_rate_add_event",
        "fisher_p_at_fi_minus_1": p_lower_minus_1,
        "fisher_p_after_fi": p_lower_after,
        "fi_walsh_table_after": table_lower_after,
        "fi_higher_rate_remove_event": steps_higher,
        "fi_higher_rate_arm_flipped": f"{higher_arm} (event -> non-event)",
        "fisher_p_at_higher_minus_1": p_higher_minus_1,
        "fisher_p_after_higher_fi": p_higher_after,
        "fi_higher_rate_table_after": [[aa2, n1 - aa2], [cc2, n2 - cc2]],
        "fi_min_either_arm": fi_min,
        "fi_min_arm_source": min_source,
        "fi_walsh_matches_min_arm": steps_lower == fi_min,
    }


def format_p_display(p: float) -> str:
    """Concise human-readable p-value display."""
    if p < 0.0001:
        return "<0.0001"
    if p < 0.001:
        return f"{p:.5f}"
    if p < 0.01:
        return f"{p:.4f}"
    return f"{p:.4f}"


def compute_trial_stats(rec: dict[str, Any]) -> dict[str, Any]:
    """Compute all exact biostatistical metrics for a single included trial."""
    a = int(rec["int_events"])
    n1 = int(rec["int_n"])
    c = int(rec["ctrl_events"])
    n2 = int(rec["ctrl_n"])
    b = n1 - a
    d = n2 - c
    total_n = n1 + n2

    # Sanity check randomized vs analyzed denominators and LTFU sums
    int_rand = rec.get("int_randomized")
    ctrl_rand = rec.get("ctrl_randomized")
    total_rand = (
        int_rand + ctrl_rand if (int_rand is not None and ctrl_rand is not None) else None
    )
    if rec.get("int_ltfu") is not None and rec.get("ctrl_ltfu") is not None:
        assert rec["int_ltfu"] + rec["ctrl_ltfu"] == rec["total_ltfu"], (
            f"LTFU mismatch in {rec['first_author_year']}"
        )

    # 1. Crude rates & unadjusted tests
    int_rate = a / n1
    ctrl_rate = c / n2
    table = [[a, b], [c, d]]

    fisher_p_initial = float(fisher_exact(table, alternative="two-sided").pvalue)
    chi2_res_uncorr = chi2_contingency(table, correction=False)
    chi2_res_yates = chi2_contingency(table, correction=True)

    # 2. Fragility Index (primary alpha = 0.05)
    fi_res = compute_fragility_index(a, n1, c, n2, alpha=ALPHA_PRIMARY)
    fi_walsh = fi_res["fi_walsh"]
    fi_min = fi_res["fi_min_either_arm"]

    # Zhang et al. O'Brien-Fleming interim alpha sensitivity (0.048)
    interim_alpha_sensitivity = None
    if rec["first_author_year"] == "Zhang et al., 2026":
        interim_fi = compute_fragility_index(a, n1, c, n2, alpha=ZHANG_INTERIM_ALPHA)
        interim_fq = interim_fi["fi_walsh"] / total_n
        interim_alpha_sensitivity = {
            "alpha_threshold": ZHANG_INTERIM_ALPHA,
            "reason": "O'Brien-Fleming interim analysis stopping boundary (95.2% CI, P < 0.048)",
            "fi_walsh": interim_fi["fi_walsh"],
            "fi_arm_flipped": interim_fi["fi_arm_flipped"],
            "fisher_p_at_fi_minus_1": interim_fi["fisher_p_at_fi_minus_1"],
            "fisher_p_after_fi": interim_fi["fisher_p_after_fi"],
            "fi_higher_rate_remove_event": interim_fi["fi_higher_rate_remove_event"],
            "fi_min_either_arm": interim_fi["fi_min_either_arm"],
            "fi_walsh_matches_min_arm": interim_fi["fi_walsh_matches_min_arm"],
            "fq": interim_fq,
            "fq_pct": round(interim_fq * 100.0, 2),
        }

    # 3. Fragility Quotient
    fq = fi_walsh / total_n
    fq_pct = round(fq * 100.0, 2)
    fq_min_arm = fi_min / total_n
    fq_min_arm_pct = round(fq_min_arm * 100.0, 2)

    # 4. LTFU vs. FI vulnerability
    total_ltfu = int(rec["total_ltfu"])
    total_ltfu_min = int(rec["total_ltfu_min"])
    total_ltfu_max = int(rec["total_ltfu_max"])

    ltfu_ge_fi = total_ltfu >= fi_walsh
    ltfu_gt_fi = total_ltfu > fi_walsh
    ltfu_exceeds_fi = ltfu_ge_fi  # explicit alias: True when total_ltfu >= fi
    ltfu_max_ge_fi = total_ltfu_max >= fi_walsh
    ltfu_max_gt_fi = total_ltfu_max > fi_walsh
    ltfu_min_arm_ge_fi = total_ltfu >= fi_min
    ltfu_min_arm_gt_fi = total_ltfu > fi_min

    # Ratio & difference helpers
    ltfu_minus_fi = total_ltfu - fi_walsh
    ltfu_pct_of_randomized = (
        round((total_ltfu / total_rand) * 100.0, 2) if total_rand else None
    )
    ltfu_max_pct_of_randomized = (
        round((total_ltfu_max / total_rand) * 100.0, 2) if total_rand else None
    )

    # 5. Effect measures & clinical translation (from raw 2x2 counts)
    # RR with 95% Wald log CI
    rr = int_rate / ctrl_rate
    se_ln_rr = math.sqrt((1.0 / a) - (1.0 / n1) + (1.0 / c) - (1.0 / n2))
    rr_ci_low = math.exp(math.log(rr) - Z_95 * se_ln_rr)
    rr_ci_high = math.exp(math.log(rr) + Z_95 * se_ln_rr)

    # OR with 95% Woolf log CI
    or_val = (a * d) / (b * c)
    se_ln_or = math.sqrt((1.0 / a) + (1.0 / b) + (1.0 / c) + (1.0 / d))
    or_ci_low = math.exp(math.log(or_val) - Z_95 * se_ln_or)
    or_ci_high = math.exp(math.log(or_val) + Z_95 * se_ln_or)

    # ARD (int_rate - ctrl_rate) with 95% Newcombe-Wilson CI (primary) & Wald CI (ref)
    ard = int_rate - ctrl_rate
    abs_diff_pct = abs(ard) * 100.0
    ard_ci_low, ard_ci_high = newcombe_wilson_ard_ci(a, n1, c, n2, Z_95)
    se_ard_wald = math.sqrt(
        (int_rate * (1.0 - int_rate) / n1) + (ctrl_rate * (1.0 - ctrl_rate) / n2)
    )
    ard_wald_ci_low = ard - Z_95 * se_ard_wald
    ard_wald_ci_high = ard + Z_95 * se_ard_wald

    # Direction-aware relative metric
    direction = rec["outcome_direction"]
    pct_vs_tft_relative_increase = None
    pct_vs_tft_rr = None
    pct_vs_tft_rr_ci_low = None
    pct_vs_tft_rr_ci_high = None

    if direction == "unfavorable" and int_rate < ctrl_rate:
        relative_headline_label = "Relative Risk Reduction (RRR)"
        relative_headline_short = "RRR"
        relative_headline_pct = (1.0 - rr) * 100.0
        relative_headline_ci_low = (1.0 - rr_ci_high) * 100.0
        relative_headline_ci_high = (1.0 - rr_ci_low) * 100.0
        relative_comparison_direction = "intervention_vs_control"
        nnt_label = "NNT (to prevent 1 event)"
    elif direction == "favorable" and int_rate > ctrl_rate:
        relative_headline_label = "Relative Benefit Increase (RBI)"
        relative_headline_short = "RBI"
        relative_headline_pct = (rr - 1.0) * 100.0
        relative_headline_ci_low = (rr_ci_low - 1.0) * 100.0
        relative_headline_ci_high = (rr_ci_high - 1.0) * 100.0
        relative_comparison_direction = "intervention_vs_control"
        nnt_label = "NNT (for 1 additional favorable event)"
    elif direction == "favorable" and int_rate < ctrl_rate:
        # Comparative effectiveness where control (PCT) outperformed intervention (TFT)
        relative_headline_label = "PCT vs TFT Relative Increase"
        relative_headline_short = "PCT vs TFT"
        pct_vs_tft_rr = ctrl_rate / int_rate
        pct_vs_tft_rr_ci_low = 1.0 / rr_ci_high
        pct_vs_tft_rr_ci_high = 1.0 / rr_ci_low
        pct_vs_tft_relative_increase = (pct_vs_tft_rr - 1.0) * 100.0
        relative_headline_pct = pct_vs_tft_relative_increase
        relative_headline_ci_low = (pct_vs_tft_rr_ci_low - 1.0) * 100.0
        relative_headline_ci_high = (pct_vs_tft_rr_ci_high - 1.0) * 100.0
        relative_comparison_direction = "control_vs_intervention"
        nnt_label = "NNT (PCT vs TFT for 1 additional completion)"
    else:
        relative_headline_label = "Relative Risk Increase (RRI)"
        relative_headline_short = "RRI"
        relative_headline_pct = (rr - 1.0) * 100.0
        relative_headline_ci_low = (rr_ci_low - 1.0) * 100.0
        relative_headline_ci_high = (rr_ci_high - 1.0) * 100.0
        relative_comparison_direction = "intervention_vs_control"
        nnt_label = "NNH (1 additional unfavorable event)"

    # NNT & 95% CI from Newcombe-Wilson ARD 95% CI (Altman 1998 convention)
    abs_ard = abs(ard)
    nnt_exact = 1.0 / abs_ard
    nnt = round(nnt_exact, 1)
    nnt_ceil = math.ceil(nnt_exact)

    if ard < 0:
        eff_ci_lo = -ard_ci_high
        eff_ci_hi = -ard_ci_low
    else:
        eff_ci_lo = ard_ci_low
        eff_ci_hi = ard_ci_high

    if eff_ci_lo > 0:
        nnt_ci_crosses_null = False
        nnt_ci_low = round(1.0 / eff_ci_hi, 1)
        nnt_ci_high = round(1.0 / eff_ci_lo, 1)
        nnt_ci_display = f"{nnt:.1f} (95% CI {nnt_ci_low:.1f} to {nnt_ci_high:.1f})"
    else:
        nnt_ci_crosses_null = True
        nnt_ci_low = round(1.0 / eff_ci_hi, 1)
        nnt_ci_high = None
        if eff_ci_lo < 0:
            nnth_bound = round(1.0 / abs(eff_ci_lo), 1)
            nnt_ci_display = (
                f"{nnt:.1f} (NNTB {nnt_ci_low:.1f} to inf to NNTH {nnth_bound:.1f})"
            )
        else:
            nnt_ci_display = f"{nnt:.1f} (NNTB {nnt_ci_low:.1f} to inf)"

    # Per-100 icon array values
    per_100_int = round(int_rate * 100.0, 1)
    per_100_ctrl = round(ctrl_rate * 100.0, 1)
    per_100_diff = round(abs_ard * 100.0, 1)

    # Also store inverted OR (PCT vs TFT) for Kehle-Forbes verification
    pct_vs_tft_or = (1.0 / or_val) if relative_comparison_direction == "control_vs_intervention" else None

    return {
        "int_non_events": b,
        "ctrl_non_events": d,
        "total_n": total_n,
        "total_events": a + c,
        "total_randomized": total_rand,
        "int_rate": int_rate,
        "int_rate_pct": round(int_rate * 100.0, 2),
        "ctrl_rate": ctrl_rate,
        "ctrl_rate_pct": round(ctrl_rate * 100.0, 2),
        "fisher_p_initial": fisher_p_initial,
        "fisher_p_initial_display": format_p_display(fisher_p_initial),
        "chi2_stat_uncorrected": float(chi2_res_uncorr.statistic),
        "chi2_p_uncorrected": float(chi2_res_uncorr.pvalue),
        "chi2_p_uncorrected_display": format_p_display(float(chi2_res_uncorr.pvalue)),
        "chi2_stat_yates": float(chi2_res_yates.statistic),
        "chi2_p_yates": float(chi2_res_yates.pvalue),
        "significant_fisher_0_05": fisher_p_initial < ALPHA_PRIMARY,
        "fi_walsh": fi_walsh,
        "fi_arm_flipped": fi_res["fi_arm_flipped"],
        "fi_direction": fi_res["fi_direction"],
        "fisher_p_at_fi_minus_1": fi_res["fisher_p_at_fi_minus_1"],
        "fisher_p_after_fi": fi_res["fisher_p_after_fi"],
        "fi_walsh_table_after": fi_res["fi_walsh_table_after"],
        "fi_higher_rate_remove_event": fi_res["fi_higher_rate_remove_event"],
        "fi_higher_rate_arm_flipped": fi_res["fi_higher_rate_arm_flipped"],
        "fisher_p_at_higher_minus_1": fi_res["fisher_p_at_higher_minus_1"],
        "fisher_p_after_higher_fi": fi_res["fisher_p_after_higher_fi"],
        "fi_min_either_arm": fi_min,
        "fi_min_arm_source": fi_res["fi_min_arm_source"],
        "fi_walsh_matches_min_arm": fi_res["fi_walsh_matches_min_arm"],
        "interim_alpha_sensitivity": interim_alpha_sensitivity,
        "fq": fq,
        "fq_pct": fq_pct,
        "fq_interpretation": f"{fq_pct:.2f} patients per 100",
        "fq_min_arm": fq_min_arm,
        "fq_min_arm_pct": fq_min_arm_pct,
        "total_ltfu": total_ltfu,
        "total_ltfu_min": total_ltfu_min,
        "total_ltfu_max": total_ltfu_max,
        "ltfu_has_range": total_ltfu_min != total_ltfu_max,
        "ltfu_pct_of_randomized": ltfu_pct_of_randomized,
        "ltfu_max_pct_of_randomized": ltfu_max_pct_of_randomized,
        "ltfu_minus_fi": ltfu_minus_fi,
        "ltfu_exceeds_fi": ltfu_exceeds_fi,
        "ltfu_ge_fi": ltfu_ge_fi,
        "ltfu_gt_fi": ltfu_gt_fi,
        "ltfu_max_ge_fi": ltfu_max_ge_fi,
        "ltfu_max_gt_fi": ltfu_max_gt_fi,
        "ltfu_min_arm_ge_fi": ltfu_min_arm_ge_fi,
        "ltfu_min_arm_gt_fi": ltfu_min_arm_gt_fi,
        "rr": rr,
        "rr_ci_low": rr_ci_low,
        "rr_ci_high": rr_ci_high,
        "rr_ci_method": "Wald log 95% CI",
        "or_val": or_val,
        "or_ci_low": or_ci_low,
        "or_ci_high": or_ci_high,
        "or_ci_method": "Woolf log 95% CI",
        "pct_vs_tft_or_unadjusted": pct_vs_tft_or,
        "pct_vs_tft_rr": pct_vs_tft_rr,
        "pct_vs_tft_rr_ci_low": pct_vs_tft_rr_ci_low,
        "pct_vs_tft_rr_ci_high": pct_vs_tft_rr_ci_high,
        "pct_vs_tft_relative_increase": pct_vs_tft_relative_increase,
        "ard": ard,
        "ard_pct": ard * 100.0,
        "abs_diff_pct": abs_diff_pct,
        "ard_ci_low": ard_ci_low,
        "ard_ci_high": ard_ci_high,
        "ard_ci_pct_low": ard_ci_low * 100.0,
        "ard_ci_pct_high": ard_ci_high * 100.0,
        "ard_ci_method": "Newcombe-Wilson (Method 10, hybrid score, uncorrected)",
        "ard_wald_ci_low": ard_wald_ci_low,
        "ard_wald_ci_high": ard_wald_ci_high,
        "relative_headline_label": relative_headline_label,
        "relative_headline_short": relative_headline_short,
        "relative_headline_pct": relative_headline_pct,
        "relative_headline_ci_low": relative_headline_ci_low,
        "relative_headline_ci_high": relative_headline_ci_high,
        "relative_comparison_direction": relative_comparison_direction,
        "nnt_exact": nnt_exact,
        "nnt": nnt,
        "nnt_ceil": nnt_ceil,
        "nnt_label": nnt_label,
        "nnt_ci_crosses_null": nnt_ci_crosses_null,
        "nnt_ci_low": nnt_ci_low,
        "nnt_ci_high": nnt_ci_high,
        "nnt_ci_display": nnt_ci_display,
        "nnt_ci_method": "Inverse Newcombe-Wilson ARD 95% CI (Altman 1998 convention)",
        "per_100_int": per_100_int,
        "per_100_ctrl": per_100_ctrl,
        "per_100_diff": per_100_diff,
    }


# ---------------------------------------------------------------------------
# 4. DISCREPANCIES & AGGREGATE SUMMARY
# ---------------------------------------------------------------------------

def build_discrepancy_flags(trials: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Build structured discrepancy & methodological gem records tied to computed stats."""
    by_author = {t["first_author_year"]: t for t in trials}

    rub = by_author["Rubinstein et al., 2026"]["stats"]
    knu = by_author["Knutson Sinaise et al., 2026"]["stats"]
    li = by_author["Li et al., 2026"]["stats"]
    zha = by_author["Zhang et al., 2026"]["stats"]
    han = by_author["Han et al., 2026"]["stats"]
    sun = by_author["Sun et al., 2026"]["stats"]
    wan = by_author["Wang et al., 2026"]["stats"]
    keh = by_author["Kehle-Forbes et al., 2026"]["stats"]
    moe = by_author["Moeini et al., 2026"]["stats"]
    mot = by_author["Moter et al., 2026"]["stats"]
    yan = by_author["Yang et al., 2026"]["stats"]
    zha_int = zha["interim_alpha_sensitivity"]

    return [
        {
            "pubmed_rank": 130,
            "first_author_year": "Rubinstein et al., 2026",
            "severity": "high",
            "category": "Abstract vs body mismatch & FI=0",
            "summary": (
                f"Abstract prints P=0.04 and RD 95% CI 1.1% to 14.1%, while Results/Table 3 "
                f"print P=0.05 and RD 95% CI 0.1% to 14.1%. Recomputed from raw counts "
                f"(208/255 vs 201/270): uncorrected chi-square p={rub['chi2_p_uncorrected']:.4f}, "
                f"Yates chi-square p={rub['chi2_p_yates']:.4f}, two-sided Fisher "
                f"p={rub['fisher_p_initial']:.4f} (so FI=0 at alpha=0.05!), and Newcombe-Wilson "
                f"RD CI {rub['ard_ci_pct_low']:.4f}% to {rub['ard_ci_pct_high']:.2f}% "
                f"(Wald CI {rub['ard_wald_ci_low']*100:.2f}% to {rub['ard_wald_ci_high']*100:.2f}%), "
                f"yielding NNT={rub['nnt_ci_display']}. "
                f"30 post-randomization deviations excluded; secondary Table 3/4 denominator mismatches."
            ),
        },
        {
            "pubmed_rank": 129,
            "first_author_year": "Knutson Sinaise et al., 2026",
            "severity": "high",
            "category": "Reported effect size arithmetic mismatch",
            "summary": (
                f"Both Abstract and Table 2 print RR = 2.00 (95% CI 1.34-2.97), whereas "
                f"raw counts (49/69 vs 27/69) yield RR = {knu['rr']:.2f} "
                f"(95% Wald CI {knu['rr_ci_low']:.2f}-{knu['rr_ci_high']:.2f}). "
                f"Figure 1 vs text also disagrees on control completion (51 vs 61). "
                f"Additionally, trial-level attrition ceiling is 28 (vs 2 missing primary outcome)."
            ),
        },
        {
            "pubmed_rank": 98,
            "first_author_year": "Li et al., 2026",
            "severity": "high",
            "category": "P-value discrepancy, severe differential LTFU & timeframe change",
            "summary": (
                f"Table 3 prints P=0.005 vs Abstract/Results P=0.006 "
                f"(recomputed chi-square p={li['chi2_p_uncorrected']:.4f}, "
                f"Fisher p={li['fisher_p_initial']:.4f}). Extreme differential attrition: "
                f"{li['total_ltfu']}/{li['total_randomized']} ({li['ltfu_pct_of_randomized']:.1f}%) "
                f"lost at 6 months (98 int vs 123 ctrl), imputed as failure — "
                f"{li['total_ltfu'] / li['fi_walsh']:.1f}x its FI ({li['fi_walsh']}). "
                f"Primary timeframe changed from 12 months (NS, p=0.20) to 6 months."
            ),
        },
        {
            "pubmed_rank": 200,
            "first_author_year": "Zhang et al., 2026",
            "severity": "medium",
            "category": "O'Brien-Fleming interim alpha & denominator typo",
            "summary": (
                f"Interim analysis uses O'Brien-Fleming boundary P<0.048 (95.2% CI). "
                f"Walsh FI is {zha['fi_walsh']} at alpha=0.05 and {zha_int['fi_walsh']} at "
                f"alpha=0.048 (Fisher p crosses from {zha_int['fisher_p_at_fi_minus_1']:.5f} "
                f"to {zha_int['fisher_p_after_fi']:.5f}); min-arm FI at 0.048 is "
                f"{zha_int['fi_min_either_arm']}. LTFU ({zha['total_ltfu']}) far exceeds FI. "
                f"Table 2 header prints placebo n=849 vs primary denominator n=846. "
                f"NNT (19) appears in body only, not Abstract."
            ),
        },
        {
            "pubmed_rank": 53,
            "first_author_year": "Han et al., 2026",
            "severity": "medium",
            "category": "Unexplained wide RR CI & unmasked subjective composite",
            "summary": (
                f"Table 2 reports RR 0.39 (95% CI 0.25 to 0.60), wider than standard unadjusted "
                f"Wald log CI from 45/200 vs 115/200 ({han['rr_ci_low']:.2f} to {han['rr_ci_high']:.2f}); "
                f"RR CI method is unstated. Our Newcombe-Wilson ARD CI "
                f"({han['ard_ci_pct_low']:.1f} to {han['ard_ci_pct_high']:.1f} pp) matches the "
                f"reported -35.0 (-43.5 to -25.7) exactly. Assessors unmasked; enrolment stopped "
                f"early at 2 of 4 centres."
            ),
        },
        {
            "pubmed_rank": 97,
            "first_author_year": "Wang et al., 2026",
            "severity": "medium",
            "category": "3:1 unequal allocation, LTFU range & sponsor analysis",
            "summary": (
                f"3:1 randomization (457 vs 148): Walsh lower-rate FI (control non-event->event) = "
                f"{wan['fi_walsh']} (p after={wan['fisher_p_after_fi']:.5f}); higher-rate arm "
                f"(intervention event->non-event) = {wan['fi_higher_rate_remove_event']} "
                f"(p after={wan['fisher_p_after_higher_fi']:.5f}); "
                f"fi_walsh_matches_min_arm = {wan['fi_walsh_matches_min_arm']}. "
                f"LTFU ranges {wan['total_ltfu_min']} (floor) to {wan['total_ltfu_max']} "
                f"(all discontinuations), while FI={wan['fi_walsh']}: "
                f"floor ({wan['total_ltfu_min']}) "
                f"{'>' if wan['total_ltfu_min'] > wan['fi_walsh'] else ('==' if wan['total_ltfu_min'] == wan['fi_walsh'] else '<')} "
                f"FI ({wan['fi_walsh']}) and ceiling ({wan['total_ltfu_max']}) is "
                f"{wan['total_ltfu_max']/wan['fi_walsh']:.1f}x FI. "
                f"Figure 1 arithmetic off by 1 (457-35=422 vs 423). "
                f"Sponsor designed trial and analyzed data."
            ),
        },
        {
            "pubmed_rank": 167,
            "first_author_year": "Sun et al., 2026",
            "severity": "medium",
            "category": "Adjusted vs crude RD, hidden NNT & secondary OR in abstract",
            "summary": (
                f"Stratified CMH reports RD 9.2% vs crude {sun['ard_pct']:.2f}% "
                f"(21/147 vs 8/149). NNT (10.9) is reported in Table 2/Results but omitted from "
                f"Abstract. Abstract also cites common OR 2.65 for ordinal secondary outcome "
                f"while binary primary is 'Absolute only'. LTFU ({sun['total_ltfu']}/{sun['total_randomized']}, "
                f"{sun['ltfu_pct_of_randomized']:.1f}%) is {sun['total_ltfu']/sun['fi_walsh']:.1f}x FI ({sun['fi_walsh']})."
            ),
        },
        {
            "pubmed_rank": 4,
            "first_author_year": "Kehle-Forbes et al., 2026",
            "severity": "medium",
            "category": "Inverted direction (control > int), co-primary nuance & sparse abstract",
            "summary": (
                f"Comparative effectiveness trial where control (PCT, {keh['ctrl_rate_pct']:.1f}%) "
                f"outperformed intervention (TFT, {keh['int_rate_pct']:.1f}%) on the treatment-completion "
                f"co-primary; clinical co-primary (CAPS-5) was NOT significant. Reported OR (2.30) is "
                f"PCT vs TFT (unadjusted PCT vs TFT OR={keh['pct_vs_tft_or_unadjusted']:.2f}). "
                f"Abstract reports proportions + p-value only (no RR, OR, ARD, or NNT). "
                f"Minor Fig 1 vs Table 1 count discrepancies."
            ),
        },
        {
            "pubmed_rank": 50,
            "first_author_year": "Moeini et al., 2026",
            "severity": "low",
            "category": "Post-commencement model change & adjusted OR in abstract",
            "summary": (
                f"Primary model changed to covariate-adjusted logistic regression after 5 patients "
                f"completed follow-up. Abstract headlines adjusted OR 3.01 (Relative only), whereas "
                f"unadjusted OR ({moe['or_val']:.2f}), RR ({moe['rr']:.2f}), and ARD "
                f"({moe['ard_pct']:.1f} pp) appear in body only. FI={moe['fi_walsh']} vs LTFU=1."
            ),
        },
        {
            "pubmed_rank": 147,
            "first_author_year": "Moter et al., 2026",
            "severity": "low",
            "category": "One-sided alpha, per-protocol & surrogate outcome",
            "summary": (
                f"Prespecified one-sided alpha=0.05 (two-sided Fisher p={mot['fisher_p_initial']:.2e} "
                f"remains overwhelmingly significant). Per-protocol complete-case excluding 6 patients "
                f"(LTFU=6 vs FI={mot['fi_walsh']}). Culture-positive surrogate endpoint; clinical "
                f"infections not measured."
            ),
        },
        {
            "pubmed_rank": 47,
            "first_author_year": "Yang et al., 2026",
            "severity": "low",
            "category": "Mixed adjusted/unadjusted abstract pairing & column reversal",
            "summary": (
                f"Abstract pairs an adjusted OR (0.52) with an unadjusted ARD (-14.4%; "
                f"recomputed {yan['ard_pct']:.2f}%, Newcombe-Wilson CI "
                f"{yan['ard_ci_pct_low']:.2f}% to {yan['ard_ci_pct_high']:.2f}%). "
                f"Functionally mITT (24 randomized without surgery/consent excluded). "
                f"Table 2 places CONTROL column first (reversal hazard)."
            ),
        },
        {
            "pubmed_rank": None,
            "first_author_year": "All 11 included trials",
            "severity": "high",
            "category": "Cohort-wide absence of NNT in abstracts",
            "summary": (
                "0 of 11 (0.0%) included trials report Number Needed to Treat (NNT) in the "
                "Abstract (only Zhang et al. and Sun et al. report NNT in the full text)."
            ),
        },
    ]


def summarize_quantiles(values: list[float]) -> dict[str, float]:
    """Compute min, Q1, median, Q3, IQR, max using linear interpolation (NumPy default)."""
    arr = np.asarray(values, dtype=float)
    q1, med, q3 = np.percentile(arr, [25, 50, 75])
    return {
        "n": int(len(arr)),
        "min": float(np.min(arr)),
        "q1": float(q1),
        "median": float(med),
        "q3": float(q3),
        "iqr": float(q3 - q1),
        "max": float(np.max(arr)),
        "mean": float(np.mean(arr)),
    }


def compute_audit_summary(
    included: list[dict[str, Any]], excluded: list[dict[str, Any]]
) -> dict[str, Any]:
    """Compute aggregate meta-science metrics across the 11 included trials."""
    n_inc = len(included)
    fi_vals = [t["stats"]["fi_walsh"] for t in included]
    fi_min_vals = [t["stats"]["fi_min_either_arm"] for t in included]
    fi_pos_vals = [v for v in fi_vals if v > 0]
    fq_pct_vals = [t["stats"]["fq_pct"] for t in included]
    fq_exact_pct_vals = [t["stats"]["fq"] * 100.0 for t in included]
    n_vals = [t["stats"]["total_n"] for t in included]

    ltfu_ge_fi_count = sum(1 for t in included if t["stats"]["ltfu_ge_fi"])
    ltfu_gt_fi_count = sum(1 for t in included if t["stats"]["ltfu_gt_fi"])
    ltfu_max_ge_fi_count = sum(1 for t in included if t["stats"]["ltfu_max_ge_fi"])
    ltfu_max_gt_fi_count = sum(1 for t in included if t["stats"]["ltfu_max_gt_fi"])

    sig_trials = [t for t in included if t["stats"]["significant_fisher_0_05"]]
    ltfu_ge_fi_sig = sum(1 for t in sig_trials if t["stats"]["ltfu_ge_fi"])
    ltfu_gt_fi_sig = sum(1 for t in sig_trials if t["stats"]["ltfu_gt_fi"])

    min_arm_mismatches = [
        {
            "pubmed_rank": t["pubmed_rank"],
            "first_author_year": t["first_author_year"],
            "allocation_ratio": t["allocation_ratio"],
            "fi_walsh": t["stats"]["fi_walsh"],
            "fi_higher_rate_remove_event": t["stats"]["fi_higher_rate_remove_event"],
            "fi_min_either_arm": t["stats"]["fi_min_either_arm"],
            "fi_min_arm_source": t["stats"]["fi_min_arm_source"],
        }
        for t in included
        if not t["stats"]["fi_walsh_matches_min_arm"]
    ]

    framing_counts: dict[str, int] = {}
    journal_counts: dict[str, int] = {}
    for t in included:
        fc = t["abstract_framing_category"]
        framing_counts[fc] = framing_counts.get(fc, 0) + 1
        jc = t["journal"]
        journal_counts[jc] = journal_counts.get(jc, 0) + 1

    framing_breakdown = {
        k: {"count": v, "pct": round(100.0 * v / n_inc, 1)}
        for k, v in sorted(framing_counts.items(), key=lambda kv: (-kv[1], kv[0]))
    }
    journal_breakdown = {
        k: {"count": v, "pct": round(100.0 * v / n_inc, 1)}
        for k, v in sorted(journal_counts.items(), key=lambda kv: (-kv[1], kv[0]))
    }

    abs_rel_count = sum(1 for t in included if t["abstract_reports_relative"] == "Yes")
    abs_ard_count = sum(
        1 for t in included if t["abstract_reports_absolute_diff"] == "Yes"
    )
    abs_pct_count = sum(1 for t in included if t["abstract_reports_raw_pcts"] == "Yes")
    abs_nnt_count = sum(1 for t in included if t["abstract_reports_nnt"] == "Yes")

    return {
        "total_records_merged": len(included) + len(excluded),
        "n_included": n_inc,
        "n_excluded_full_text": len(excluded),
        "n_fisher_significant_0_05": len(sig_trials),
        "n_fisher_non_significant_0_05": n_inc - len(sig_trials),
        "total_analyzed_patients": int(sum(n_vals)),
        "sample_size_stats": summarize_quantiles(n_vals),
        "fi_walsh_sorted": sorted(fi_vals),
        "fi_walsh_stats_all_11": summarize_quantiles(fi_vals),
        "fi_walsh_stats_fisher_sig_10": summarize_quantiles(fi_pos_vals),
        "fi_min_arm_sorted": sorted(fi_min_vals),
        "fi_min_arm_stats_all_11": summarize_quantiles(fi_min_vals),
        "fq_pct_stats_all_11": summarize_quantiles(fq_exact_pct_vals),
        "fq_pct_rounded_sorted": sorted(fq_pct_vals),
        "fi_walsh_vs_min_arm_mismatches": min_arm_mismatches,
        "ltfu_vulnerability": {
            "definition_primary": "floor total_ltfu compared against fi_walsh",
            "ltfu_ge_fi_all_11": {
                "count": ltfu_ge_fi_count,
                "denom": n_inc,
                "pct": round(100.0 * ltfu_ge_fi_count / n_inc, 1),
                "trials": [
                    t["first_author_year"] for t in included if t["stats"]["ltfu_ge_fi"]
                ],
            },
            "ltfu_gt_fi_all_11": {
                "count": ltfu_gt_fi_count,
                "denom": n_inc,
                "pct": round(100.0 * ltfu_gt_fi_count / n_inc, 1),
                "trials": [
                    t["first_author_year"] for t in included if t["stats"]["ltfu_gt_fi"]
                ],
            },
            "ltfu_ge_fi_among_fi_gt_0": {
                "count": ltfu_ge_fi_sig,
                "denom": len(sig_trials),
                "pct": round(100.0 * ltfu_ge_fi_sig / len(sig_trials), 1),
                "trials": [
                    t["first_author_year"]
                    for t in sig_trials
                    if t["stats"]["ltfu_ge_fi"]
                ],
            },
            "ltfu_gt_fi_among_fi_gt_0": {
                "count": ltfu_gt_fi_sig,
                "denom": len(sig_trials),
                "pct": round(100.0 * ltfu_gt_fi_sig / len(sig_trials), 1),
                "trials": [
                    t["first_author_year"]
                    for t in sig_trials
                    if t["stats"]["ltfu_gt_fi"]
                ],
            },
            "ltfu_ceiling_max_ge_fi_all_11": {
                "count": ltfu_max_ge_fi_count,
                "denom": n_inc,
                "pct": round(100.0 * ltfu_max_ge_fi_count / n_inc, 1),
                "trials": [
                    t["first_author_year"]
                    for t in included
                    if t["stats"]["ltfu_max_ge_fi"]
                ],
            },
            "ltfu_ceiling_max_gt_fi_all_11": {
                "count": ltfu_max_gt_fi_count,
                "denom": n_inc,
                "pct": round(100.0 * ltfu_max_gt_fi_count / n_inc, 1),
                "trials": [
                    t["first_author_year"]
                    for t in included
                    if t["stats"]["ltfu_max_gt_fi"]
                ],
            },
        },
        "abstract_framing_breakdown": framing_breakdown,
        "abstract_reporting_elements": {
            "reports_relative": {
                "count": abs_rel_count,
                "pct": round(100.0 * abs_rel_count / n_inc, 1),
            },
            "reports_absolute_diff": {
                "count": abs_ard_count,
                "pct": round(100.0 * abs_ard_count / n_inc, 1),
            },
            "reports_raw_pcts": {
                "count": abs_pct_count,
                "pct": round(100.0 * abs_pct_count / n_inc, 1),
            },
            "reports_nnt": {
                "count": abs_nnt_count,
                "pct": round(100.0 * abs_nnt_count / n_inc, 1),
            },
        },
        "journal_breakdown": journal_breakdown,
    }


# ---------------------------------------------------------------------------
# 5. CSV EXPORT
# ---------------------------------------------------------------------------

def write_summary_csv(included: list[dict[str, Any]], out_path: Path) -> None:
    """Write a clean flat CSV of all 11 trials for independent verification."""
    fieldnames = [
        "pubmed_rank",
        "pmid",
        "pubmed_url",
        "doi",
        "first_author_year",
        "journal",
        "journal_citation",
        "pub_date",
        "clinical_domain",
        "short_title",
        "allocation_ratio",
        "analysis_set",
        "is_co_primary",
        "outcome_direction",
        "primary_outcome_name",
        "intervention_name",
        "control_name",
        "int_events",
        "int_n",
        "int_rate_pct",
        "ctrl_events",
        "ctrl_n",
        "ctrl_rate_pct",
        "total_n",
        "total_randomized",
        "reported_p_value",
        "fisher_p_initial",
        "chi2_p_uncorrected",
        "chi2_p_yates",
        "fi_walsh",
        "fi_arm_flipped",
        "fisher_p_at_fi_minus_1",
        "fisher_p_after_fi",
        "fi_higher_rate_remove_event",
        "fi_higher_rate_arm_flipped",
        "fisher_p_after_higher_fi",
        "fi_min_either_arm",
        "fi_min_arm_source",
        "fi_walsh_matches_min_arm",
        "zhang_interim_alpha_0_048_fi_walsh",
        "zhang_interim_alpha_0_048_fi_min_arm",
        "fq",
        "fq_pct",
        "total_ltfu",
        "total_ltfu_min",
        "total_ltfu_max",
        "ltfu_pct_of_randomized",
        "ltfu_ge_fi",
        "ltfu_gt_fi",
        "ltfu_max_ge_fi",
        "ltfu_max_gt_fi",
        "missing_data_handling",
        "rr",
        "rr_ci_low",
        "rr_ci_high",
        "or_val",
        "or_ci_low",
        "or_ci_high",
        "ard_pct",
        "abs_diff_pct",
        "ard_ci_pct_low",
        "ard_ci_pct_high",
        "ard_wald_ci_pct_low",
        "ard_wald_ci_pct_high",
        "relative_headline_label",
        "relative_headline_pct",
        "relative_headline_ci_low",
        "relative_headline_ci_high",
        "pct_vs_tft_relative_increase",
        "nnt",
        "nnt_ceil",
        "nnt_label",
        "nnt_ci_display",
        "per_100_int",
        "per_100_ctrl",
        "per_100_diff",
        "abstract_reports_relative",
        "abstract_reports_absolute_diff",
        "abstract_reports_raw_pcts",
        "abstract_reports_nnt",
        "abstract_framing_category",
    ]

    with out_path.open("w", encoding="utf-8", newline="") as fh:
        writer = csv.DictWriter(fh, fieldnames=fieldnames)
        writer.writeheader()
        for t in included:
            s = t["stats"]
            interim = s["interim_alpha_sensitivity"]
            row = {
                "pubmed_rank": t["pubmed_rank"],
                "pmid": t["pmid"],
                "pubmed_url": t["pubmed_url"],
                "doi": t["doi"],
                "first_author_year": t["first_author_year"],
                "journal": t["journal"],
                "journal_citation": t["journal_citation"] or "",
                "pub_date": t["pub_date"],
                "clinical_domain": t["clinical_domain"],
                "short_title": t["short_title"],
                "allocation_ratio": t["allocation_ratio"],
                "analysis_set": t["analysis_set"],
                "is_co_primary": t["is_co_primary"],
                "outcome_direction": t["outcome_direction"],
                "primary_outcome_name": t["primary_outcome_name"],
                "intervention_name": t["intervention_name"],
                "control_name": t["control_name"],
                "int_events": t["int_events"],
                "int_n": t["int_n"],
                "int_rate_pct": f"{s['int_rate_pct']:.2f}",
                "ctrl_events": t["ctrl_events"],
                "ctrl_n": t["ctrl_n"],
                "ctrl_rate_pct": f"{s['ctrl_rate_pct']:.2f}",
                "total_n": s["total_n"],
                "total_randomized": s["total_randomized"] if s["total_randomized"] is not None else "",
                "reported_p_value": t["reported_p_value"],
                "fisher_p_initial": f"{s['fisher_p_initial']:.6g}",
                "chi2_p_uncorrected": f"{s['chi2_p_uncorrected']:.6g}",
                "chi2_p_yates": f"{s['chi2_p_yates']:.6g}",
                "fi_walsh": s["fi_walsh"],
                "fi_arm_flipped": s["fi_arm_flipped"],
                "fisher_p_at_fi_minus_1": (
                    f"{s['fisher_p_at_fi_minus_1']:.6g}"
                    if s["fisher_p_at_fi_minus_1"] is not None
                    else ""
                ),
                "fisher_p_after_fi": f"{s['fisher_p_after_fi']:.6g}",
                "fi_higher_rate_remove_event": s["fi_higher_rate_remove_event"],
                "fi_higher_rate_arm_flipped": s["fi_higher_rate_arm_flipped"],
                "fisher_p_after_higher_fi": f"{s['fisher_p_after_higher_fi']:.6g}",
                "fi_min_either_arm": s["fi_min_either_arm"],
                "fi_min_arm_source": s["fi_min_arm_source"],
                "fi_walsh_matches_min_arm": s["fi_walsh_matches_min_arm"],
                "zhang_interim_alpha_0_048_fi_walsh": interim["fi_walsh"] if interim else "",
                "zhang_interim_alpha_0_048_fi_min_arm": interim["fi_min_either_arm"] if interim else "",
                "fq": f"{s['fq']:.6f}",
                "fq_pct": f"{s['fq_pct']:.2f}",
                "total_ltfu": s["total_ltfu"],
                "total_ltfu_min": s["total_ltfu_min"],
                "total_ltfu_max": s["total_ltfu_max"],
                "ltfu_pct_of_randomized": (
                    f"{s['ltfu_pct_of_randomized']:.2f}"
                    if s["ltfu_pct_of_randomized"] is not None
                    else ""
                ),
                "ltfu_ge_fi": s["ltfu_ge_fi"],
                "ltfu_gt_fi": s["ltfu_gt_fi"],
                "ltfu_max_ge_fi": s["ltfu_max_ge_fi"],
                "ltfu_max_gt_fi": s["ltfu_max_gt_fi"],
                "missing_data_handling": t["missing_data_handling"],
                "rr": f"{s['rr']:.4f}",
                "rr_ci_low": f"{s['rr_ci_low']:.4f}",
                "rr_ci_high": f"{s['rr_ci_high']:.4f}",
                "or_val": f"{s['or_val']:.4f}",
                "or_ci_low": f"{s['or_ci_low']:.4f}",
                "or_ci_high": f"{s['or_ci_high']:.4f}",
                "ard_pct": f"{s['ard_pct']:.2f}",
                "abs_diff_pct": f"{s['abs_diff_pct']:.2f}",
                "ard_ci_pct_low": f"{s['ard_ci_pct_low']:.2f}",
                "ard_ci_pct_high": f"{s['ard_ci_pct_high']:.2f}",
                "ard_wald_ci_pct_low": f"{s['ard_wald_ci_low']*100:.2f}",
                "ard_wald_ci_pct_high": f"{s['ard_wald_ci_high']*100:.2f}",
                "relative_headline_label": s["relative_headline_label"],
                "relative_headline_pct": f"{s['relative_headline_pct']:.1f}",
                "relative_headline_ci_low": f"{s['relative_headline_ci_low']:.1f}",
                "relative_headline_ci_high": f"{s['relative_headline_ci_high']:.1f}",
                "pct_vs_tft_relative_increase": (
                    f"{s['pct_vs_tft_relative_increase']:.1f}"
                    if s["pct_vs_tft_relative_increase"] is not None
                    else ""
                ),
                "nnt": f"{s['nnt']:.1f}",
                "nnt_ceil": s["nnt_ceil"],
                "nnt_label": s["nnt_label"],
                "nnt_ci_display": s["nnt_ci_display"],
                "per_100_int": f"{s['per_100_int']:.1f}",
                "per_100_ctrl": f"{s['per_100_ctrl']:.1f}",
                "per_100_diff": f"{s['per_100_diff']:.1f}",
                "abstract_reports_relative": t["abstract_reports_relative"],
                "abstract_reports_absolute_diff": t["abstract_reports_absolute_diff"],
                "abstract_reports_raw_pcts": t["abstract_reports_raw_pcts"],
                "abstract_reports_nnt": t["abstract_reports_nnt"],
                "abstract_framing_category": t["abstract_framing_category"],
            }
            writer.writerow(row)


# ---------------------------------------------------------------------------
# 6. CONSOLE REPORTING
# ---------------------------------------------------------------------------

def print_report(master: dict[str, Any]) -> None:
    """Print complete master table, FI verification, summary stats, and discrepancies."""
    included = master["trials"]
    excluded = master["excluded_full_text"]
    agg = master["audit_summary"]

    print("=" * 120)
    print("FRAGILITY LAB — STEP 3 AUDIT RESULTS (11 CONSECUTIVE INCLUDED RCTS, 2 EXCLUDED FULL-TEXT)")
    print("=" * 120)

    print("\n--- EXCLUDED FULL-TEXT (2) ---")
    for ex in excluded:
        print(
            f"  Rank #{ex['pubmed_rank']} | PMID {ex['pmid']} | {ex['first_author_year']} "
            f"| DOI {ex['doi']} | Reason: {ex['exclusion_reason']}"
        )

    print("\n--- MASTER RESULTS TABLE (SORTED BY PUBMED RANK ASCENDING) ---")
    header = (
        f"{'Rank':>4} | {'Author (Journal)':<36} | {'N':>4} | {'Events (Int vs Ctrl)':<26} | "
        f"{'Fisher p':>8} | {'FI(W)':>5} | {'FI(M)':>5} | {'FQ%':>5} | {'LTFU':<7} | "
        f"{'L>=FI':>5} | {'Headline Rel %':<20} | {'ARD (%)':>7} | {'NNT':>5} | {'Abstract Framing'}"
    )
    print(header)
    print("-" * len(header))

    for t in included:
        s = t["stats"]
        auth_j = f"{t['first_author_year']} ({t['journal']})"
        ev = f"{t['int_events']}/{t['int_n']} ({s['int_rate']*100:.1f}%) vs {t['ctrl_events']}/{t['ctrl_n']} ({s['ctrl_rate']*100:.1f}%)"
        ltfu_str = (
            f"{s['total_ltfu_min']}-{s['total_ltfu_max']}"
            if s["ltfu_has_range"]
            else f"{s['total_ltfu']}"
        )
        rel_str = f"{s['relative_headline_short']} {s['relative_headline_pct']:.1f}%"
        ard_str = f"{s['ard_pct']:+.1f}%"
        print(
            f"{t['pubmed_rank']:>4} | {auth_j:<36} | {s['total_n']:>4} | {ev:<26} | "
            f"{s['fisher_p_initial_display']:>8} | {s['fi_walsh']:>5} | {s['fi_min_either_arm']:>5} | "
            f"{s['fq_pct']:>5.2f} | {ltfu_str:<7} | {str(s['ltfu_ge_fi']):>5} | "
            f"{rel_str:<20} | {ard_str:>7} | {s['nnt']:>5.1f} | {t['abstract_framing_category']}"
        )

    print("\n--- EXACT BOUNDARY VERIFICATION FOR FRAGILITY INDEX (ALPHA = 0.05) ---")
    for t in included:
        s = t["stats"]
        p_m1 = (
            f"{s['fisher_p_at_fi_minus_1']:.6f}"
            if s["fisher_p_at_fi_minus_1"] is not None
            else "N/A"
        )
        match_flag = "MATCH" if s["fi_walsh_matches_min_arm"] else "DIFFERS!"
        print(
            f"  Rank #{t['pubmed_rank']:>3} {t['first_author_year']:<29} | "
            f"chi2(uncorr)={s['chi2_p_uncorrected']:.5f}, Fisher={s['fisher_p_initial']:.5f} | "
            f"FI_Walsh={s['fi_walsh']:>3} [{s['fi_arm_flipped']}] "
            f"(p@FI-1={p_m1} -> p@FI={s['fisher_p_after_fi']:.6f}) | "
            f"FI_Higher={s['fi_higher_rate_remove_event']:>3} "
            f"(p@FI={s['fisher_p_after_higher_fi']:.6f}) | "
            f"FI_Min={s['fi_min_either_arm']:>3} -> {match_flag}"
        )
        if s["interim_alpha_sensitivity"]:
            ia = s["interim_alpha_sensitivity"]
            print(
                f"      -> INTERIM ALPHA SENSITIVITY (alpha={ia['alpha_threshold']}): "
                f"FI_Walsh={ia['fi_walsh']} (p@FI-1={ia['fisher_p_at_fi_minus_1']:.6f} -> "
                f"p@FI={ia['fisher_p_after_fi']:.6f}), "
                f"FI_Higher={ia['fi_higher_rate_remove_event']}, "
                f"FI_Min={ia['fi_min_either_arm']}, FQ={ia['fq_pct']:.2f}%"
            )

    print("\n--- EFFECT SIZE & NNT VERIFICATION (COMPUTED FROM RAW 2x2 COUNTS) ---")
    for t in included:
        s = t["stats"]
        print(
            f"  Rank #{t['pubmed_rank']:>3} {t['first_author_year']:<29} | "
            f"RR={s['rr']:.3f} ({s['rr_ci_low']:.3f}-{s['rr_ci_high']:.3f}) | "
            f"OR={s['or_val']:.3f} ({s['or_ci_low']:.3f}-{s['or_ci_high']:.3f}) | "
            f"ARD={s['ard_pct']:+.2f}% [NW {s['ard_ci_pct_low']:+.2f} to {s['ard_ci_pct_high']:+.2f}; "
            f"Wald {s['ard_wald_ci_low']*100:+.2f} to {s['ard_wald_ci_high']*100:+.2f}] | "
            f"NNT={s['nnt_ci_display']} (ceil={s['nnt_ceil']}) | "
            f"Per100: {s['per_100_int']:.1f} vs {s['per_100_ctrl']:.1f} (diff {s['per_100_diff']:.1f})"
        )

    print("\n--- FI (WALSH) vs FI (MIN-EITHER-ARM) CHECK ---")
    if not agg["fi_walsh_vs_min_arm_mismatches"]:
        print("  ALL 11 trials: fi_walsh == fi_min_either_arm.")
    else:
        for mm in agg["fi_walsh_vs_min_arm_mismatches"]:
            print(
                f"  MISMATCH: Rank #{mm['pubmed_rank']} {mm['first_author_year']} "
                f"(alloc {mm['allocation_ratio']}): FI_Walsh={mm['fi_walsh']}, "
                f"FI_Higher={mm['fi_higher_rate_remove_event']}, "
                f"FI_Min={mm['fi_min_either_arm']} [{mm['fi_min_arm_source']}]"
            )

    print("\n--- AGGREGATE AUDIT SUMMARY STATISTICS ---")
    fi_s = agg["fi_walsh_stats_all_11"]
    fi_sig = agg["fi_walsh_stats_fisher_sig_10"]
    fi_m = agg["fi_min_arm_stats_all_11"]
    fq_s = agg["fq_pct_stats_all_11"]
    lv = agg["ltfu_vulnerability"]
    ae = agg["abstract_reporting_elements"]

    print(f"  Merged records: {agg['total_records_merged']} ({agg['n_included']} included, {agg['n_excluded_full_text']} excluded FT)")
    print(f"  Total analyzed patients across 11 trials: {agg['total_analyzed_patients']:,}")
    print(f"  Fisher p < 0.05: {agg['n_fisher_significant_0_05']}/11; Fisher p >= 0.05: {agg['n_fisher_non_significant_0_05']}/11")
    print(f"  FI (Walsh, all 11): sorted={agg['fi_walsh_sorted']}")
    print(f"    Median={fi_s['median']:.1f}, IQR={fi_s['iqr']:.1f} (Q1={fi_s['q1']:.1f}, Q3={fi_s['q3']:.1f}), Min-Max={int(fi_s['min'])}-{int(fi_s['max'])}")
    print(f"  FI (Walsh, 10 with p<0.05): Median={fi_sig['median']:.1f}, IQR={fi_sig['iqr']:.1f} (Q1={fi_sig['q1']:.1f}, Q3={fi_sig['q3']:.1f}), Min-Max={int(fi_sig['min'])}-{int(fi_sig['max'])}")
    print(f"  FI (Min-Arm, all 11): sorted={agg['fi_min_arm_sorted']}")
    print(f"    Median={fi_m['median']:.1f}, IQR={fi_m['iqr']:.1f} (Q1={fi_m['q1']:.1f}, Q3={fi_m['q3']:.1f}), Min-Max={int(fi_m['min'])}-{int(fi_m['max'])}")
    print(f"  FQ (%, all 11, unrounded exact): Median={fq_s['median']:.2f}%, IQR={fq_s['iqr']:.2f}% (Q1={fq_s['q1']:.2f}%, Q3={fq_s['q3']:.2f}%), Min-Max={fq_s['min']:.2f}%-{fq_s['max']:.2f}%")
    print(f"  LTFU (floor) >= FI: {lv['ltfu_ge_fi_all_11']['count']}/{lv['ltfu_ge_fi_all_11']['denom']} ({lv['ltfu_ge_fi_all_11']['pct']:.1f}%) — {lv['ltfu_ge_fi_all_11']['trials']}")
    print(f"  LTFU (floor) >  FI: {lv['ltfu_gt_fi_all_11']['count']}/{lv['ltfu_gt_fi_all_11']['denom']} ({lv['ltfu_gt_fi_all_11']['pct']:.1f}%) — {lv['ltfu_gt_fi_all_11']['trials']}")
    print(f"  LTFU (floor) >= FI among 10 with FI>0: {lv['ltfu_ge_fi_among_fi_gt_0']['count']}/{lv['ltfu_ge_fi_among_fi_gt_0']['denom']} ({lv['ltfu_ge_fi_among_fi_gt_0']['pct']:.1f}%) — {lv['ltfu_ge_fi_among_fi_gt_0']['trials']}")
    print(f"  LTFU (floor) >  FI among 10 with FI>0: {lv['ltfu_gt_fi_among_fi_gt_0']['count']}/{lv['ltfu_gt_fi_among_fi_gt_0']['denom']} ({lv['ltfu_gt_fi_among_fi_gt_0']['pct']:.1f}%) — {lv['ltfu_gt_fi_among_fi_gt_0']['trials']}")
    print(f"  LTFU (ceiling max) >= FI: {lv['ltfu_ceiling_max_ge_fi_all_11']['count']}/{lv['ltfu_ceiling_max_ge_fi_all_11']['denom']} ({lv['ltfu_ceiling_max_ge_fi_all_11']['pct']:.1f}%) — {lv['ltfu_ceiling_max_ge_fi_all_11']['trials']}")
    print(f"  LTFU (ceiling max) >  FI: {lv['ltfu_ceiling_max_gt_fi_all_11']['count']}/{lv['ltfu_ceiling_max_gt_fi_all_11']['denom']} ({lv['ltfu_ceiling_max_gt_fi_all_11']['pct']:.1f}%) — {lv['ltfu_ceiling_max_gt_fi_all_11']['trials']}")
    print("  Abstract framing categories:")
    for cat, info in agg["abstract_framing_breakdown"].items():
        print(f"    - {cat}: {info['count']}/11 ({info['pct']:.1f}%)")
    print("  Abstract reporting elements:")
    for k, info in ae.items():
        print(f"    - {k}: {info['count']}/11 ({info['pct']:.1f}%)")
    print("  Journals:")
    for j, info in agg["journal_breakdown"].items():
        print(f"    - {j}: {info['count']}/11 ({info['pct']:.1f}%)")

    print("\n--- KEY REPORTING DISCREPANCIES & METHODOLOGICAL GEMS ---")
    for d in master["discrepancies"]:
        rk = f"Rank #{d['pubmed_rank']}" if d["pubmed_rank"] is not None else "Cohort"
        print(f"  * [{d['severity'].upper()}] {rk} — {d['first_author_year']} ({d['category']}): {d['summary']}")


def main() -> None:
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    included, excluded = load_and_merge()

    for rec in included:
        rec["stats"] = compute_trial_stats(rec)

    discrepancies = build_discrepancy_flags(included)
    audit_summary = compute_audit_summary(included, excluded)

    master = {
        "metadata": {
            "audit_name": "Fragility Lab — Consecutive PubMed RCT Audit (2026)",
            "pipeline_step": "Step 3: Data Merging, Exact Statistical Computation, and Audit Summary",
            "alpha_primary": ALPHA_PRIMARY,
            "fi_primary_method": (
                "Walsh et al. (2014) adapted safely for unequal allocation: "
                "if initial two-sided Fisher exact p >= alpha, FI = 0; else flip "
                "non-event -> event one patient at a time in the lower-event-rate "
                "arm (holding arm totals fixed) until two-sided Fisher p >= alpha."
            ),
            "fi_sensitivity_method": (
                "Minimum of lower-rate arm (non-event -> event) and higher-rate arm "
                "(event -> non-event) flips needed to reach two-sided Fisher p >= alpha."
            ),
            "ci_methods": {
                "rr": "Wald log 95% CI",
                "or": "Woolf log 95% CI",
                "ard_primary": "Newcombe-Wilson Method 10 hybrid score 95% CI (uncorrected)",
                "ard_reference": "Wald 95% CI",
                "nnt": "Inverse Newcombe-Wilson ARD 95% CI (Altman 1998 convention)",
            },
            "source_files": [f for _, f, _ in BATCH_FILES],
        },
        "audit_summary": audit_summary,
        "discrepancies": discrepancies,
        "trials": included,
        "excluded_full_text": excluded,
    }

    master_json_path = DATA_DIR / "audited_trials_master.json"
    summary_csv_path = DATA_DIR / "audited_trials_summary.csv"

    with master_json_path.open("w", encoding="utf-8") as fh:
        json.dump(master, fh, indent=2, ensure_ascii=False)

    write_summary_csv(included, summary_csv_path)
    print_report(master)
    print(f"\nSaved: {master_json_path}")
    print(f"Saved: {summary_csv_path}")


if __name__ == "__main__":
    main()

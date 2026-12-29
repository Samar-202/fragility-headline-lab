/* ==========================================================================
   The Fragility & Headline Reality Lab — Interactive Application Logic
   Vanilla ES6, Zero-Build, Offline/file:// Compatible
   ========================================================================== */
(function () {
  "use strict";

  const DATA = window.AUDIT_DATA;
  const STATS = window.FragilityStats;

  if (!DATA || !STATS) {
    console.error("Missing AUDIT_DATA or FragilityStats scripts.");
    return;
  }

  const TRIALS = DATA.trials.slice();
  const DISCREPANCIES = DATA.discrepancies || [];

  // Map discrepancies by author key
  const DISC_BY_TRIAL = new Map();
  for (const d of DISCREPANCIES) {
    if (d.pubmed_rank == null) continue;
    const key = d.first_author_year;
    if (!DISC_BY_TRIAL.has(key)) DISC_BY_TRIAL.set(key, []);
    DISC_BY_TRIAL.get(key).push(d);
  }

  // Exact severity priority for subtle table indicators
  const SEV_RANK = { high: 3, medium: 2, low: 1 };

  // Featured 5 Quick-Story Narratives
  const STORY_CHIPS = [
    {
      author: "Moeini et al., 2026",
      label: "1-Patient Tipping Point: Moeini (FI = 1)",
    },
    {
      author: "Rubinstein et al., 2026",
      label: "Edge of Significance: Rubinstein (FI = 0, BMJ)",
    },
    {
      author: "Li et al., 2026",
      label: "Attrition Shock: Li (221 LTFU vs FI = 8)",
    },
    {
      author: "Sun et al., 2026",
      label: "166% vs 8.9 pts: Sun (Framing Gap)",
    },
    {
      author: "Yang et al., 2026",
      label: "Rock-Solid Benchmark: Yang (FI = 101, BMJ)",
    },
  ];

  // Framing color & badge metadata
  const FRAMING_META = {
    "Relative only": {
      color: "#C44536",
      badgeClass: "badge-relative",
      calloutClass: "",
      short: "Relative only",
    },
    "Both relative & absolute": {
      color: "#1D3E5E",
      badgeClass: "badge-both",
      calloutClass: "is-both",
      short: "Both rel & abs",
    },
    "Absolute only": {
      color: "#246A63",
      badgeClass: "badge-absolute",
      calloutClass: "is-absolute",
      short: "Absolute only",
    },
    "Proportions + p-value only": {
      color: "#C98A2B",
      badgeClass: "badge-proportions",
      calloutClass: "is-proportions",
      short: "Proportions only",
    },
  };

  // App state
  const state = {
    xMode: "fi", // 'fi' | 'fq'
    yMode: "ard", // 'ard' | 'ratio'
    filterJournal: "all",
    filterFlag: "all",
    sortKey: "fi_walsh",
    sortDir: "asc",
    selectedAuthor: "Moeini et al., 2026",
    armMode: "lower", // 'lower' | 'higher'
    flips: 0,
    ltfuMode: "floor", // 'floor' | 'ceiling'
    transView: "both", // 'both' | 'headline' | 'reality'
    autoTimer: null,
    calcFlips: 0,
  };

  // ---------------------------------------------------------------------------
  // Helpers
  // ---------------------------------------------------------------------------

  function esc(str) {
    return String(str == null ? "" : str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function getTrial(author) {
    return TRIALS.find((t) => t.first_author_year === author) || TRIALS[0];
  }

  function shortLastName(authorYear) {
    return authorYear.replace(/ et al\., 2026$/, "").replace(/, 2026$/, "");
  }

  function shortArmName(name, maxLen = 30) {
    if (!name) return "";
    const cleaned = name.replace(/\s*\([^)]*\)\s*/g, " ").replace(/\s+/g, " ").trim();
    if (cleaned.length <= maxLen) return cleaned;
    return cleaned.slice(0, maxLen - 1).trimEnd() + "…";
  }

  function highestDisc(author) {
    const list = DISC_BY_TRIAL.get(author) || [];
    if (!list.length) return null;
    return list.slice().sort((a, b) => (SEV_RANK[b.severity] || 0) - (SEV_RANK[a.severity] || 0))[0];
  }

  function formatRelShort(trial) {
    const s = trial.stats;
    if (trial.first_author_year === "Kehle-Forbes et al., 2026") {
      return `PCT +${s.pct_vs_tft_relative_increase.toFixed(1)}%`;
    }
    if (s.relative_headline_short === "RRR") {
      return `RRR ${s.relative_headline_pct.toFixed(1)}%`;
    }
    if (s.relative_headline_short === "RBI") {
      return `RBI +${s.relative_headline_pct.toFixed(1)}%`;
    }
    return `${s.relative_headline_short} ${s.relative_headline_pct.toFixed(1)}%`;
  }

  function formatRatio(ltfu, fi) {
    if (fi === 0) return "∞ (FI=0)";
    const r = ltfu / fi;
    if (r >= 10) return `${r.toFixed(1)}× FI`;
    return `${r.toFixed(2)}× FI`;
  }

  function getLtfuRatioPlotVal(trial) {
    const s = trial.stats;
    if (s.fi_walsh === 0) return 55; // Top shelf visual cap for infinity (FI=0, LTFU=30)
    return s.total_ltfu / s.fi_walsh;
  }

  function median(nums) {
    const sorted = nums.slice().sort((a, b) => a - b);
    const mid = Math.floor(sorted.length / 2);
    return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
  }

  function stopAutoFlip() {
    if (state.autoTimer !== null) {
      window.clearInterval(state.autoTimer);
      state.autoTimer = null;
    }
    const autoBtn = document.getElementById("btn-flip-auto");
    if (autoBtn) {
      autoBtn.textContent = "Auto-Flip to Break Significance";
      autoBtn.classList.remove("btn-accent");
      autoBtn.classList.add("btn-primary");
    }
  }

  // ---------------------------------------------------------------------------
  // Hero Dynamic Stat Strips
  // ---------------------------------------------------------------------------

  function renderHeroStats() {
    const sum = DATA.audit_summary;
    const nInc = sum.n_included;
    const totalPts = sum.total_analyzed_patients.toLocaleString("en-US");
    const fiMed = sum.fi_walsh_stats_all_11.median;
    const fiMin = sum.fi_walsh_stats_all_11.min;
    const fiMax = sum.fi_walsh_stats_all_11.max;
    const fqMed = sum.fq_pct_stats_all_11.median;
    const ltfuGe = sum.ltfu_vulnerability.ltfu_ge_fi_all_11;
    const repNnt = sum.abstract_reporting_elements.reports_nnt;
    const relOnly = sum.abstract_framing_breakdown["Relative only"];

    const subtitleEl = document.getElementById("hero-subtitle");
    if (subtitleEl) {
      subtitleEl.textContent =
        `An interactive audit of ${nInc} consecutive statistically significant clinical trials (${totalPts} patients) screened from 200 recent PubMed records—testing how easily statistical significance breaks, how missing follow-up compares, and how relative headlines translate into real people.`;
    }

    const strip = document.getElementById("hero-stat-strip");
    strip.innerHTML = `
      <div class="stat-cell">
        <span class="stat-kicker">Fragility Benchmark</span>
        <span class="stat-value">Median FI = ${fiMed}</span>
        <span class="stat-detail">Range ${fiMin}–${fiMax}; Median FQ = ${fqMed.toFixed(2)}%</span>
      </div>
      <div class="stat-cell">
        <span class="stat-kicker">Attrition Risk</span>
        <span class="stat-value is-terracotta">${ltfuGe.count} of ${ltfuGe.denom} (${ltfuGe.pct.toFixed(1)}%)</span>
        <span class="stat-detail">Missing follow-up (LTFU) &ge; Fragility Index</span>
      </div>
      <div class="stat-cell">
        <span class="stat-kicker">Clinical Translation Gap</span>
        <span class="stat-value is-navy">${repNnt.count} of ${nInc} (${Math.round(repNnt.pct)}%)</span>
        <span class="stat-detail">Abstracts reported Number Needed to Treat (NNT)</span>
      </div>
      <div class="stat-cell">
        <span class="stat-kicker">Abstract Framing</span>
        <span class="stat-value is-terracotta">${relOnly.count} of ${nInc} (${relOnly.pct.toFixed(1)}%)</span>
        <span class="stat-detail">Framed effect size in relative terms only</span>
      </div>
    `;
  }

  // ---------------------------------------------------------------------------
  // Station 1: Interactive SVG Landscape Chart
  // ---------------------------------------------------------------------------

  const LABEL_OFFSETS = {
    fi_ard: {
      Rubinstein: { dx: 12, dy: 4, anchor: "start" },
      Moeini: { dx: 12, dy: -6, anchor: "start" },
      Wang: { dx: 11, dy: -9, anchor: "start" },
      Sun: { dx: 11, dy: 12, anchor: "start" },
      Li: { dx: 12, dy: -7, anchor: "start" },
      Zhang: { dx: 12, dy: 12, anchor: "start" },
      "Knutson Sinaise": { dx: 12, dy: -4, anchor: "start" },
      Moter: { dx: -11, dy: -9, anchor: "end" },
      "Kehle-Forbes": { dx: 12, dy: 4, anchor: "start" },
      Han: { dx: 12, dy: 4, anchor: "start" },
      Yang: { dx: -12, dy: -6, anchor: "end" },
    },
    fi_ratio: {
      Rubinstein: { dx: 14, dy: 4, anchor: "start" },
      Li: { dx: 12, dy: -2, anchor: "start" },
      Sun: { dx: -12, dy: -4, anchor: "end" },
      Zhang: { dx: 13, dy: 4, anchor: "start" },
      Wang: { dx: 11, dy: -8, anchor: "start" },
      Moeini: { dx: 12, dy: -8, anchor: "start" },
      Moter: { dx: 11, dy: -8, anchor: "start" },
      Yang: { dx: -13, dy: -7, anchor: "end" },
      "Knutson Sinaise": { dx: 11, dy: -8, anchor: "start" },
      "Kehle-Forbes": { dx: 0, dy: -12, anchor: "middle" },
      Han: { dx: 0, dy: -13, anchor: "middle" },
    },
    fq_ard: {
      Rubinstein: { dx: 12, dy: -5, anchor: "start" },
      Zhang: { dx: 12, dy: 13, anchor: "start" },
      Wang: { dx: -4, dy: -12, anchor: "start" },
      Moeini: { dx: 12, dy: -5, anchor: "start" },
      Sun: { dx: 12, dy: 13, anchor: "start" },
      Li: { dx: 12, dy: 3, anchor: "start" },
      Yang: { dx: -11, dy: 14, anchor: "end" },
      "Kehle-Forbes": { dx: 12, dy: -5, anchor: "start" },
      "Knutson Sinaise": { dx: -12, dy: -5, anchor: "end" },
      Han: { dx: -12, dy: 4, anchor: "end" },
      Moter: { dx: -12, dy: -5, anchor: "end" },
    },
    fq_ratio: {
      Rubinstein: { dx: 12, dy: 4, anchor: "start" },
      Li: { dx: 12, dy: 3, anchor: "start" },
      Sun: { dx: -10, dy: -8, anchor: "end" },
      Zhang: { dx: 12, dy: 4, anchor: "start" },
      Wang: { dx: -10, dy: -8, anchor: "end" },
      Moeini: { dx: 12, dy: 13, anchor: "start" },
      Moter: { dx: -11, dy: -8, anchor: "end" },
      Yang: { dx: -10, dy: -10, anchor: "end" },
      "Knutson Sinaise": { dx: 12, dy: -5, anchor: "start" },
      "Kehle-Forbes": { dx: 12, dy: 13, anchor: "start" },
      Han: { dx: -10, dy: -10, anchor: "end" },
    },
  };

  function renderLandscapeChart() {
    const svg = document.getElementById("landscape-svg");
    const tooltip = document.getElementById("chart-tooltip");
    if (!svg) return;

    const W = 920;
    const H = 430;
    const pad = { top: 34, right: 44, bottom: 60, left: 82 };
    const innerW = W - pad.left - pad.right;
    const innerH = H - pad.top - pad.bottom;

    // Pseudo-log transforms with slight inner left/bottom inset so FI=0 & ratio=0 never crowd axis strokes
    const xMode = state.xMode;
    const yMode = state.yMode;
    const xInset = 20;
    const xTransform = xMode === "fi"
      ? (v) => Math.log1p(v / 3.5)
      : (v) => Math.log1p(v / 1.4);
    const xMaxT = xMode === "fi" ? xTransform(112) : xTransform(16.2);
    const xScale = (v) => pad.left + xInset + (xTransform(v) / xMaxT) * (innerW - xInset);

    const xTicks = xMode === "fi"
      ? [0, 1, 3, 8, 10, 18, 23, 50, 101]
      : [0, 0.5, 1, 1.4, 5, 7.3, 12.5, 14.5];

    const yBottomInset = yMode === "ratio" ? 12 : 0;
    const yTransform = yMode === "ard"
      ? (v) => v
      : (v) => Math.log1p(v * 2.2);
    const yMaxVal = yMode === "ard" ? 52 : 68;
    const yMaxT = yTransform(yMaxVal);
    const yScale = (v) => pad.top + innerH - yBottomInset - (yTransform(v) / yMaxT) * (innerH - yBottomInset);

    const yTicks = yMode === "ard"
      ? [0, 10, 20, 30, 40, 50]
      : [0, 0.25, 1, 5, 16, 28];

    const parts = [];

    // Defs for crisp arrow / pattern
    parts.push(`
      <defs>
        <pattern id="risk-hatch" width="8" height="8" patternTransform="rotate(45)" patternUnits="userSpaceOnUse">
          <line x1="0" y1="0" x2="0" y2="8" stroke="#C44536" stroke-opacity="0.09" stroke-width="2" />
        </pattern>
      </defs>
    `);

    // Background plot area
    parts.push(`<rect x="${pad.left}" y="${pad.top}" width="${innerW}" height="${innerH}" fill="#FCFBF8" stroke="#E4E2DC" />`);

    // Shaded attrition >= fragility zone when Y = LTFU/FI
    if (yMode === "ratio") {
      const yOne = yScale(1);
      parts.push(`<rect x="${pad.left}" y="${pad.top}" width="${innerW}" height="${Math.max(0, yOne - pad.top)}" fill="url(#risk-hatch)" />`);
      parts.push(`<rect x="${pad.left}" y="${pad.top}" width="${innerW}" height="${Math.max(0, yOne - pad.top)}" fill="#C44536" fill-opacity="0.035" />`);
      parts.push(`<line x1="${pad.left}" y1="${yOne.toFixed(1)}" x2="${pad.left + innerW}" y2="${yOne.toFixed(1)}" stroke="#C44536" stroke-width="1.5" stroke-dasharray="6,4" />`);
      parts.push(`<text x="${pad.left + innerW - 8}" y="${(yOne - 8).toFixed(1)}" text-anchor="end" font-family="JetBrains Mono, monospace" font-size="10" font-weight="600" fill="#9E3124">Attrition &ge; Fragility Zone (LTFU &ge; 1.0&times; FI)</text>`);
      parts.push(`<text x="${pad.left + innerW - 8}" y="${(yOne + 14).toFixed(1)}" text-anchor="end" font-family="JetBrains Mono, monospace" font-size="9.5" fill="#246A63">Safer Margin (LTFU &lt; FI)</text>`);
      // Top shelf separator for FI = 0 infinity point
      const yInf = yScale(55);
      parts.push(`<line x1="${pad.left}" y1="${(yInf + 14).toFixed(1)}" x2="${pad.left + innerW}" y2="${(yInf + 14).toFixed(1)}" stroke="#E4E2DC" stroke-dasharray="3,3" />`);
    }

    // Horizontal gridlines + Y ticks
    for (const tv of yTicks) {
      const yy = yScale(tv);
      parts.push(`<line x1="${pad.left}" y1="${yy.toFixed(1)}" x2="${pad.left + innerW}" y2="${yy.toFixed(1)}" stroke="#EAE7DF" stroke-width="1" />`);
      const label = yMode === "ard" ? `${tv}%` : (tv === 0 ? "0×" : `${tv}×`);
      parts.push(`<text x="${pad.left - 10}" y="${(yy + 3.5).toFixed(1)}" text-anchor="end" font-family="JetBrains Mono, monospace" font-size="10.5" fill="#686F7A">${label}</text>`);
    }

    if (yMode === "ratio") {
      const yInf = yScale(55);
      parts.push(`<text x="${pad.left - 10}" y="${(yInf + 3.5).toFixed(1)}" text-anchor="end" font-family="JetBrains Mono, monospace" font-size="10.5" font-weight="700" fill="#9E3124">∞ (FI=0)</text>`);
    }

    // Vertical gridlines + X ticks
    for (let i = 0; i < xTicks.length; i += 1) {
      const tv = xTicks[i];
      const xx = xScale(tv);
      parts.push(`<line x1="${xx.toFixed(1)}" y1="${pad.top}" x2="${xx.toFixed(1)}" y2="${pad.top + innerH}" stroke="#EFECE5" stroke-width="1" />`);
      const stagger = xMode === "fi" && (tv === 10 || tv === 23) ? 28 : 16;
      const lbl = xMode === "fi" ? String(tv) : (tv === 0 ? "0%" : `${tv}%`);
      if (stagger > 16) {
        parts.push(`<line x1="${xx.toFixed(1)}" y1="${pad.top + innerH}" x2="${xx.toFixed(1)}" y2="${pad.top + innerH + 17}" stroke="#C8C4B9" stroke-width="1" />`);
      } else {
        parts.push(`<line x1="${xx.toFixed(1)}" y1="${pad.top + innerH}" x2="${xx.toFixed(1)}" y2="${pad.top + innerH + 5}" stroke="#A9A49A" stroke-width="1" />`);
      }
      parts.push(`<text x="${xx.toFixed(1)}" y="${pad.top + innerH + stagger}" text-anchor="middle" font-family="JetBrains Mono, monospace" font-size="10" fill="#686F7A">${lbl}</text>`);
    }

    // Axes lines
    parts.push(`<line x1="${pad.left}" y1="${pad.top}" x2="${pad.left}" y2="${pad.top + innerH}" stroke="#8C877C" stroke-width="1.2" />`);
    parts.push(`<line x1="${pad.left}" y1="${pad.top + innerH}" x2="${pad.left + innerW}" y2="${pad.top + innerH}" stroke="#8C877C" stroke-width="1.2" />`);

    // Axis titles
    const xTitle = xMode === "fi"
      ? "Fragility Index — Patient Flips to Lose p < 0.05  (pseudo-log scale)"
      : "Fragility Quotient (FQ = FI / N, %)  (pseudo-log scale)";
    const yTitle = yMode === "ard"
      ? "Absolute Risk Difference |ARD| (percentage points)"
      : "Missing Follow-up Ratio (LTFU ÷ FI, pseudo-log)";

    parts.push(`<text x="${pad.left + innerW / 2}" y="${H - 12}" text-anchor="middle" font-family="IBM Plex Sans, sans-serif" font-size="11.5" font-weight="600" fill="#3B4048">${xTitle}</text>`);
    parts.push(`<text x="19" y="${pad.top + innerH / 2}" text-anchor="middle" transform="rotate(-90 19 ${pad.top + innerH / 2})" font-family="IBM Plex Sans, sans-serif" font-size="11.5" font-weight="600" fill="#3B4048">${yTitle}</text>`);

    // Trial points
    const viewKey = `${xMode}_${yMode}`;
    const offsets = LABEL_OFFSETS[viewKey] || {};

    for (const trial of TRIALS) {
      const s = trial.stats;
      const key = shortLastName(trial.first_author_year);
      const xVal = xMode === "fi" ? s.fi_walsh : s.fq_pct;
      const yVal = yMode === "ard" ? s.abs_diff_pct : getLtfuRatioPlotVal(trial);
      const cx = xScale(xVal);
      const cy = yScale(yVal);
      const meta = FRAMING_META[trial.abstract_framing_category] || FRAMING_META["Relative only"];
      const r = Math.max(6.2, Math.min(12.2, 4.4 + Math.sqrt(s.total_n) * 0.165));
      const isRisk = s.ltfu_ge_fi;
      const isSelected = trial.first_author_year === state.selectedAuthor;
      const off = offsets[key] || { dx: 11, dy: 4, anchor: "start" };
      const labelText = yMode === "ratio" && s.fi_walsh === 0 ? `${key} (∞, ${s.total_ltfu} LTFU)` : key;

      parts.push(`
        <g class="chart-dot-group" tabindex="0" role="button" aria-label="Inspect ${esc(trial.first_author_year)} in the Interactive Flip Lab" data-author="${esc(trial.first_author_year)}">
          ${isRisk ? `<circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="${(r + 4.5).toFixed(1)}" fill="none" stroke="#C44536" stroke-width="1.6" stroke-dasharray="3.5,2.5" />` : ""}
          <circle class="dot-focus-ring" cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="${(r + 7).toFixed(1)}" fill="none" stroke="#1D3E5E" stroke-width="2" opacity="${isSelected ? "0.7" : "0"}" />
          <circle class="chart-dot-main" cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="${r.toFixed(1)}" fill="${meta.color}" fill-opacity="0.9" stroke="#FFFFFF" stroke-width="1.6" />
          <text class="chart-label" x="${(cx + off.dx).toFixed(1)}" y="${(cy + off.dy).toFixed(1)}" text-anchor="${off.anchor}">${esc(labelText)}</text>
        </g>
      `);
    }

    // Small sample-size reference note inside plot corner
    parts.push(`<text x="${pad.left + 8}" y="${pad.top + innerH - 8}" font-family="JetBrains Mono, monospace" font-size="9.2" fill="#757B86">Bubble area scales with trial N (range 100–2,012)</text>`);

    svg.innerHTML = parts.join("");

    // Bind hover, focus, and click handlers
    const wrap = svg.parentElement;
    const dotGroups = svg.querySelectorAll(".chart-dot-group");
    dotGroups.forEach((g) => {
      const author = g.getAttribute("data-author");
      const trial = getTrial(author);

      const showTip = (clientX, clientY) => {
        const s = trial.stats;
        tooltip.innerHTML = `
          <div class="tt-title">${esc(trial.first_author_year)}</div>
          <div class="tt-sub">${esc(trial.journal)} &bull; N = ${s.total_n.toLocaleString("en-US")}</div>
          <div class="tt-grid">
            <div><span>Fisher p</span>${esc(s.fisher_p_initial_display)}</div>
            <div><span>Fragility Index</span>${s.fi_walsh} (FQ ${s.fq_pct.toFixed(2)}%)</div>
            <div><span>LTFU</span>${s.total_ltfu}${s.ltfu_has_range ? `–${s.total_ltfu_max}` : ""} (${formatRatio(s.total_ltfu, s.fi_walsh)})</div>
            <div><span>|ARD| / NNT</span>${s.abs_diff_pct.toFixed(1)} pts / ${s.nnt.toFixed(1)}</div>
          </div>
          <div class="tt-foot">Framing: ${esc(trial.abstract_framing_category)} &bull; Click to inspect &darr;</div>
        `;
        const rect = wrap.getBoundingClientRect();
        let lx = clientX - rect.left + 16;
        let ly = clientY - rect.top - 16;
        if (lx + 275 > rect.width) lx = clientX - rect.left - 282;
        if (lx < 6) lx = 6;
        if (ly < 6) ly = 6;
        if (ly + 150 > rect.height) ly = rect.height - 156;
        tooltip.style.transform = `translate(${lx}px, ${ly}px)`;
        tooltip.classList.add("visible");
        tooltip.setAttribute("aria-hidden", "false");
      };

      const hideTip = () => {
        tooltip.classList.remove("visible");
        tooltip.setAttribute("aria-hidden", "true");
      };

      g.addEventListener("pointermove", (e) => showTip(e.clientX, e.clientY));
      g.addEventListener("pointerleave", hideTip);
      g.addEventListener("focus", () => {
        const r = g.getBoundingClientRect();
        showTip(r.left + r.width / 2, r.top + r.height / 2);
      });
      g.addEventListener("blur", hideTip);
      g.addEventListener("click", () => selectTrial(author, true));
      g.addEventListener("keydown", (e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          selectTrial(author, true);
        }
      });
    });
  }

  // ---------------------------------------------------------------------------
  // Station 1: Sortable & Filterable Audit Table
  // ---------------------------------------------------------------------------

  function getFilteredSortedTrials() {
    let rows = TRIALS.slice();
    if (state.filterJournal !== "all") {
      rows = rows.filter((t) => t.journal === state.filterJournal);
    }
    if (state.filterFlag === "ltfu") {
      rows = rows.filter((t) => t.stats.ltfu_ge_fi);
    } else if (state.filterFlag === "relative") {
      rows = rows.filter((t) => t.abstract_framing_category === "Relative only");
    } else if (state.filterFlag === "discrepancy") {
      rows = rows.filter((t) => {
        const d = highestDisc(t.first_author_year);
        return d && (d.severity === "high" || d.severity === "medium");
      });
    }

    const k = state.sortKey;
    const dir = state.sortDir === "asc" ? 1 : -1;
    rows.sort((a, b) => {
      if (k === "first_author_year") {
        return a.first_author_year.localeCompare(b.first_author_year) * dir;
      }
      const va = a.stats[k];
      const vb = b.stats[k];
      if (va === vb) return a.stats.total_n - b.stats.total_n;
      return (va < vb ? -1 : 1) * dir;
    });
    return rows;
  }

  function renderAuditTable() {
    const tbody = document.getElementById("audit-table-body");
    const emptyEl = document.getElementById("table-empty");
    const countEl = document.getElementById("table-count");
    const rows = getFilteredSortedTrials();

    countEl.textContent = `Showing ${rows.length} of ${TRIALS.length} trials`;
    if (rows.length === 0) {
      tbody.innerHTML = "";
      emptyEl.hidden = false;
      return;
    }
    emptyEl.hidden = true;

    tbody.innerHTML = rows
      .map((t) => {
        const s = t.stats;
        const meta = FRAMING_META[t.abstract_framing_category] || FRAMING_META["Relative only"];
        const disc = highestDisc(t.first_author_year);
        const discBadge = disc
          ? `<span class="disc-dot disc-${disc.severity}" title="${esc(`${disc.severity.toUpperCase()} verification note: ${disc.category}`)}"></span>`
          : "";
        const ltfuDisplay = s.ltfu_has_range ? `${s.total_ltfu}–${s.total_ltfu_max}` : String(s.total_ltfu);
        const ltfuBadge = s.ltfu_ge_fi
          ? `<span class="badge badge-warn" style="margin-top:3px;">LTFU &ge; FI</span>`
          : `<span class="badge badge-ok" style="margin-top:3px;">&lt; FI</span>`;
        const absSign = s.ard_pct >= 0 ? "+" : "−";
        const isSel = t.first_author_year === state.selectedAuthor;

        return `
          <tr class="${isSel ? "is-selected" : ""}">
            <td>
              <div class="trial-name">
                <span>${esc(t.first_author_year)}</span>
                ${discBadge}
              </div>
              <div class="trial-meta">
                <span>${esc(t.journal)}</span>
                <span>&bull;</span>
                <a href="${esc(t.pubmed_url)}" target="_blank" rel="noopener noreferrer">PubMed &#8599;</a>
              </div>
            </td>
            <td class="num mono">${s.total_n.toLocaleString("en-US")}</td>
            <td class="num mono">${esc(s.fisher_p_initial_display)}</td>
            <td class="num mono"><strong>${s.fi_walsh}</strong></td>
            <td class="num mono">${s.fq_pct.toFixed(2)}%</td>
            <td class="num">
              <div class="mono">${ltfuDisplay}</div>
              ${ltfuBadge}
            </td>
            <td>
              <div class="rel-abs-cell">
                <div class="rel-line">${esc(formatRelShort(t))}</div>
                <div class="abs-line">ARD ${absSign}${s.abs_diff_pct.toFixed(1)} pts</div>
              </div>
            </td>
            <td class="num mono">${s.nnt.toFixed(1)}</td>
            <td><span class="badge ${meta.badgeClass}">${esc(meta.short)}</span></td>
            <td>
              <button type="button" class="btn btn-secondary btn-xs btn-inspect" data-author="${esc(t.first_author_year)}">
                Inspect in Lab
              </button>
            </td>
          </tr>
        `;
      })
      .join("");

    tbody.querySelectorAll(".btn-inspect").forEach((btn) => {
      btn.addEventListener("click", () => selectTrial(btn.getAttribute("data-author"), true));
    });

    // Update sort button indicators
    document.querySelectorAll(".sort-btn").forEach((btn) => {
      const active = btn.getAttribute("data-sort") === state.sortKey;
      btn.classList.toggle("active", active);
      const arrow = btn.querySelector(".sort-arrow");
      if (arrow) {
        arrow.innerHTML = active ? (state.sortDir === "asc" ? "&#8593;" : "&#8595;") : "&#8597;";
      }
    });
  }

  // ---------------------------------------------------------------------------
  // Station 2: Trial Selectors, Context Banner & Provenance
  // ---------------------------------------------------------------------------

  function renderStorySelectors() {
    const chipsEl = document.getElementById("story-chips");
    chipsEl.innerHTML = STORY_CHIPS.map(
      (chip) => `
        <button type="button" class="story-chip ${chip.author === state.selectedAuthor ? "active" : ""}" data-story="${esc(chip.author)}">
          ${esc(chip.label)}
        </button>
      `
    ).join("");

    chipsEl.querySelectorAll(".story-chip").forEach((btn) => {
      btn.addEventListener("click", () => selectTrial(btn.getAttribute("data-story"), false));
    });

    const selectEl = document.getElementById("trial-select");
    if (!selectEl.options.length) {
      selectEl.innerHTML = TRIALS.slice()
        .sort((a, b) => a.stats.fi_walsh - b.stats.fi_walsh || a.pubmed_rank - b.pubmed_rank)
        .map(
          (t) =>
            `<option value="${esc(t.first_author_year)}">${esc(t.first_author_year)} — FI=${t.stats.fi_walsh}, ${esc(t.journal)}</option>`
        )
        .join("");
      selectEl.addEventListener("change", () => selectTrial(selectEl.value, false));
    }
    selectEl.value = state.selectedAuthor;
  }

  function buildMethodTags(trial) {
    const tags = [];
    if (trial.allocation_ratio && trial.allocation_ratio !== "1:1") {
      tags.push({ text: `${trial.allocation_ratio} Allocation`, cls: "badge-proportions" });
    }
    if (trial.is_co_primary === "Yes") {
      tags.push({ text: "Co-primary adherence endpoint", cls: "badge-proportions" });
    }
    if (trial.first_author_year === "Zhang et al., 2026") {
      tags.push({ text: "O'Brien-Fleming α = 0.048", cls: "badge-proportions" });
    }
    if (trial.first_author_year === "Moter et al., 2026") {
      tags.push({ text: "Per-protocol • One-sided α", cls: "badge-neutral" });
      tags.push({ text: "Surrogate culture outcome", cls: "badge-neutral" });
    }
    if (trial.first_author_year === "Kehle-Forbes et al., 2026") {
      tags.push({ text: "Comparative effectiveness (PCT > TFT)", cls: "badge-both" });
    }
    if (trial.analysis_set && /modified|mITT|FAS|full-analysis/i.test(trial.analysis_set)) {
      if (trial.first_author_year !== "Moter et al., 2026") {
        tags.push({ text: "Functionally mITT / FAS", cls: "badge-neutral" });
      }
    }
    if (trial.stats.fi_walsh === 0) {
      tags.push({ text: "FI = 0 (Fisher p = 0.0580)", cls: "badge-warn" });
    } else if (trial.stats.ltfu_ge_fi) {
      tags.push({ text: "LTFU ≥ FI", cls: "badge-warn" });
    } else {
      tags.push({ text: "LTFU < FI", cls: "badge-ok" });
    }
    const disc = highestDisc(trial.first_author_year);
    if (disc && disc.severity === "high") {
      tags.push({ text: `Audit flag: ${disc.category}`, cls: "badge-warn" });
    }
    return tags;
  }

  function renderContextBanner(trial) {
    const banner = document.getElementById("trial-context-banner");
    const tags = buildMethodTags(trial);
    const citation = trial.journal_citation ? ` ${trial.journal_citation}` : "";
    const doiUrl = trial.doi ? `https://doi.org/${trial.doi}` : null;
    const isRisk = trial.stats.ltfu_ge_fi;
    banner.style.borderLeftColor = isRisk ? "var(--terracotta)" : "var(--teal)";

    banner.innerHTML = `
      <div>
        <div class="context-meta-row">
          <span><strong>${esc(trial.journal)}${esc(citation)}</strong></span>
          <span>&bull;</span>
          <span>${esc(trial.pub_date)}</span>
          <span>&bull;</span>
          <span>${esc(trial.clinical_domain)}</span>
          <span>&bull;</span>
          <span>PubMed Rank #${trial.pubmed_rank}</span>
        </div>
        <h3>${esc(trial.first_author_year)} &mdash; ${esc(trial.short_title)}</h3>
        <p class="context-plain">${esc(trial.plain_language_summary)}</p>
        <div class="context-tags">
          ${tags.map((tag) => `<span class="badge ${tag.cls}">${esc(tag.text)}</span>`).join("")}
        </div>
      </div>
      <div class="context-links">
        <a class="ext-link" href="${esc(trial.pubmed_url)}" target="_blank" rel="noopener noreferrer">PubMed &#8599;</a>
        ${doiUrl ? `<a class="ext-link" href="${esc(doiUrl)}" target="_blank" rel="noopener noreferrer">DOI &#8599;</a>` : ""}
      </div>
    `;
  }

  function renderProvenanceAccordion(trial) {
    const label = document.getElementById("provenance-summary-label");
    const body = document.getElementById("provenance-body");
    const discs = DISC_BY_TRIAL.get(trial.first_author_year) || [];

    label.textContent = `Audit Provenance & Verification Notes — ${trial.first_author_year}${discs.length ? ` (${discs.length} note${discs.length > 1 ? "s" : ""})` : ""}`;

    const reportedList = (trial.reported_effect_measures || [])
      .map((m) => `<li>${esc(m)}</li>`)
      .join("");
    const checksList = (trial.needs_human_check || [])
      .map((c) => `<li>${esc(c)}</li>`)
      .join("");

    const discHtml = discs.length
      ? discs
          .map(
            (d) => `
              <div class="disc-card sev-${esc(d.severity)}">
                <div class="disc-card-head">
                  <span class="badge ${d.severity === "high" ? "badge-warn" : d.severity === "medium" ? "badge-proportions" : "badge-both"}">${esc(d.severity.toUpperCase())}</span>
                  <span>${esc(d.category)}</span>
                </div>
                <p>${esc(d.summary)}</p>
              </div>
            `
          )
          .join("")
      : `<p>No reporting discrepancies recorded for this trial.</p>`;

    body.innerHTML = `
      <div class="prov-block">
        <h4>Raw 2&times;2 Counts &amp; Source</h4>
        <p>${esc(trial.counts_source_location || "—")}</p>
        <p style="margin-top:6px;"><strong>Primary outcome:</strong> ${esc(trial.primary_outcome_name)}</p>
      </div>
      <div class="prov-block">
        <h4>Attrition / LTFU Provenance</h4>
        <p>${esc(trial.ltfu_definition_used || "—")}</p>
        <p style="margin-top:6px;"><strong>Source:</strong> ${esc(trial.ltfu_source_location || "—")}</p>
        <p style="margin-top:6px;"><strong>Missing-data handling:</strong> ${esc(trial.missing_data_handling || "—")}</p>
        ${trial.other_attrition_not_affecting_primary ? `<p style="margin-top:6px;"><strong>Other attrition:</strong> ${esc(trial.other_attrition_not_affecting_primary)}</p>` : ""}
      </div>
      <div class="prov-block">
        <h4>Authors&rsquo; Original Test &amp; Reported Estimates</h4>
        <p><strong>Test:</strong> ${esc(trial.authors_statistical_test || "—")}</p>
        <p style="margin-top:4px;"><strong>Reported p:</strong> <span class="mono">${esc(trial.reported_p_value || "—")}</span></p>
        <ul>${reportedList}</ul>
      </div>
      <div class="prov-block">
        <h4>Design Notes &amp; Additional Checks</h4>
        <p>${esc(trial.special_method_note || "—")}</p>
        ${checksList ? `<ul style="margin-top:6px;">${checksList}</ul>` : ""}
      </div>
      <div class="prov-block prov-full">
        <h4>Verified Reporting Discrepancies &amp; Context (Objective Audit Log)</h4>
        ${discHtml}
      </div>
    `;
  }

  // ---------------------------------------------------------------------------
  // Station 2 Left Panel: Live Click-to-Flip Fragility Simulator
  // ---------------------------------------------------------------------------

  function getActiveFlipInfo(trial) {
    const s = trial.stats;
    const isHigher = state.armMode === "higher";
    const intRate = trial.int_events / trial.int_n;
    const ctrlRate = trial.ctrl_events / trial.ctrl_n;

    // For Rubinstein (FI=0), lower arm is still control (74.4%) so users can test how p climbs
    const lowerArm = intRate < ctrlRate ? "intervention" : "control";
    const higherArm = intRate < ctrlRate ? "control" : "intervention";

    const targetArm = isHigher ? higherArm : lowerArm;
    const deltaSign = isHigher ? -1 : 1; // higher removes event (-1); lower adds event (+1)

    const origEvents = targetArm === "intervention" ? trial.int_events : trial.ctrl_events;
    const armN = targetArm === "intervention" ? trial.int_n : trial.ctrl_n;
    const maxFlips = isHigher ? origEvents : armN - origEvents;

    const clampedFlips = Math.max(0, Math.min(state.flips, maxFlips));
    const curIntEv = trial.int_events + (targetArm === "intervention" ? deltaSign * clampedFlips : 0);
    const curCtrlEv = trial.ctrl_events + (targetArm === "control" ? deltaSign * clampedFlips : 0);
    const fiTarget = isHigher ? s.fi_higher_rate_remove_event : s.fi_walsh;

    return {
      isHigher,
      lowerArm,
      higherArm,
      targetArm,
      deltaSign,
      origEvents,
      armN,
      maxFlips,
      flips: clampedFlips,
      curIntEv,
      curCtrlEv,
      fiTarget,
    };
  }

  function pToMeterPct(p) {
    // Log scale from 1e-12 (0%) to 1.0 (100%). p=0.05 sits around 78.3%.
    const clamped = Math.max(1e-12, Math.min(1, p));
    const logMin = -12;
    const logMax = 0;
    const pct = ((Math.log10(clamped) - logMin) / (logMax - logMin)) * 100;
    return Math.max(0, Math.min(100, pct));
  }

  function renderSimulator(trial) {
    const s = trial.stats;
    const info = getActiveFlipInfo(trial);
    state.flips = info.flips;

    // Live exact stats after flips
    const liveFisherP = STATS.fisherTwoSided(info.curIntEv, trial.int_n, info.curCtrlEv, trial.ctrl_n);
    const liveChi2 = STATS.chi2Tests(info.curIntEv, trial.int_n, info.curCtrlEv, trial.ctrl_n);
    const intRate = (info.curIntEv / trial.int_n) * 100;
    const ctrlRate = (info.curCtrlEv / trial.ctrl_n) * 100;
    const curIntNon = trial.int_n - info.curIntEv;
    const curCtrlNon = trial.ctrl_n - info.curCtrlEv;
    const isSig05 = liveFisherP < 0.05;

    // Subtitle
    const simSub = document.getElementById("sim-subtitle");
    simSub.textContent = info.isHigher
      ? `Flipping events → non-events in the higher-event-rate arm (${info.targetArm}) while holding totals fixed.`
      : `Flipping non-events → events in the lower-event-rate arm (${info.targetArm}) while holding totals fixed (Walsh method).`;

    // Arm mode toggle button states
    document.getElementById("btn-arm-lower").classList.toggle("active", !info.isHigher);
    document.getElementById("btn-arm-higher").classList.toggle("active", info.isHigher);

    // 2x2 table
    const intDelta = info.curIntEv - trial.int_events;
    const ctrlDelta = info.curCtrlEv - trial.ctrl_events;
    const deltaHtml = (d) =>
      d === 0
        ? ""
        : `<span class="delta-pill ${d < 0 ? "neg" : ""}">${d > 0 ? `+${d}` : d}</span>`;

    document.getElementById("sim-table-body").innerHTML = `
      <tr class="${info.targetArm === "intervention" ? "is-active-arm" : ""}">
        <td>
          ${esc(shortArmName(trial.intervention_name, 34))}
          <span class="arm-role">Intervention ${info.targetArm === "intervention" ? "• flipping this arm" : ""}</span>
        </td>
        <td>${info.curIntEv}${deltaHtml(intDelta)}</td>
        <td>${curIntNon}${deltaHtml(-intDelta)}</td>
        <td>${trial.int_n}</td>
        <td>${intRate.toFixed(1)}%</td>
      </tr>
      <tr class="${info.targetArm === "control" ? "is-active-arm" : ""}">
        <td>
          ${esc(shortArmName(trial.control_name, 34))}
          <span class="arm-role">Control ${info.targetArm === "control" ? "• flipping this arm" : ""}</span>
        </td>
        <td>${info.curCtrlEv}${deltaHtml(ctrlDelta)}</td>
        <td>${curCtrlNon}${deltaHtml(-ctrlDelta)}</td>
        <td>${trial.ctrl_n}</td>
        <td>${ctrlRate.toFixed(1)}%</td>
      </tr>
    `;

    // Flip counter & buttons
    const counter = document.getElementById("flip-counter");
    counter.innerHTML = `Flips: <strong>${info.flips}</strong> / FI ${info.fiTarget}`;

    document.getElementById("btn-flip-plus").disabled = info.flips >= info.maxFlips;
    document.getElementById("btn-flip-minus").disabled = info.flips <= 0;
    document.getElementById("btn-flip-reset").disabled = info.flips === 0;
    const autoBtn = document.getElementById("btn-flip-auto");
    if (state.autoTimer === null) {
      autoBtn.disabled = info.fiTarget === 0 || info.flips >= info.fiTarget || !isSig05;
      autoBtn.textContent = info.fiTarget === 0
        ? "Already p ≥ 0.05 (FI = 0)"
        : info.flips >= info.fiTarget
        ? "Significance Broken"
        : "Auto-Flip to Break Significance";
    }

    // Arm note (especially illuminating for Wang's 3:1 asymmetry & Rubinstein FI=0)
    const armNoteEl = document.getElementById("arm-note");
    if (s.fi_walsh === 0) {
      armNoteEl.innerHTML = `<strong>Already at FI = 0:</strong> From raw counts (${trial.int_events}/${trial.int_n} vs ${trial.ctrl_events}/${trial.ctrl_n}), exact two-sided Fisher <em>p</em> = <span class="mono">${s.fisher_p_initial.toFixed(4)}</span> is already &ge; 0.05 before flipping any patient. Use <strong>+1 Flip</strong> to watch it move further above 0.05.`;
    } else if (s.fi_walsh !== s.fi_higher_rate_remove_event) {
      armNoteEl.innerHTML = `<strong>Arm asymmetry detected (${esc(trial.allocation_ratio)} allocation):</strong> Flipping the lower-rate arm (<strong>${info.lowerArm}</strong>, non-event &rarr; event) takes <strong>${s.fi_walsh} flips</strong>; flipping the higher-rate arm (<strong>${info.higherArm}</strong>, event &rarr; non-event) takes <strong>${s.fi_higher_rate_remove_event} flips</strong>.`;
    } else {
      armNoteEl.innerHTML = `<strong>Both arms symmetric:</strong> ${s.fi_walsh} flip${s.fi_walsh === 1 ? "" : "s"} in the lower-rate arm (${info.lowerArm}) or ${s.fi_higher_rate_remove_event} flip${s.fi_higher_rate_remove_event === 1 ? "" : "s"} in the higher-rate arm (${info.higherArm}) pushes exact Fisher <em>p</em> &ge; 0.05.`;
    }

    // Visual patient chips (interactive for arm N <= 300)
    const chipWrap = document.getElementById("chip-field-wrap");
    const isUnfav = trial.outcome_direction === "unfavorable";
    const curArmEv = info.targetArm === "intervention" ? info.curIntEv : info.curCtrlEv;
    const origArmEv = info.origEvents;

    if (info.armN <= 300) {
      const chips = [];
      for (let i = 0; i < info.armN; i += 1) {
        let isEvent;
        let isFlipped = false;
        let isClickable = false;

        if (!info.isHigher) {
          // non-event -> event: indices [0, origArmEv) original events, [origArmEv, origArmEv + flips) flipped to event
          if (i < origArmEv) {
            isEvent = true;
          } else if (i < origArmEv + info.flips) {
            isEvent = true;
            isFlipped = true;
            isClickable = true; // click to undo
          } else {
            isEvent = false;
            isClickable = true; // click to flip
          }
        } else {
          // event -> non-event: indices [origArmEv - flips, origArmEv) flipped to non-event
          if (i < origArmEv - info.flips) {
            isEvent = true;
            isClickable = true;
          } else if (i < origArmEv) {
            isEvent = false;
            isFlipped = true;
            isClickable = true;
          } else {
            isEvent = false;
          }
        }

        const cls = [
          "patient-chip",
          isEvent ? "is-event" : "",
          isUnfav ? "is-unfav" : "",
          isFlipped ? "is-flipped" : "",
          isClickable ? "is-clickable" : "",
        ].filter(Boolean).join(" ");

        chips.push(
          `<button type="button" class="${cls}" ${isClickable ? "" : "disabled"} data-chip-action="${isFlipped ? "undo" : "flip"}" aria-label="${isFlipped ? "Undo flipped patient" : "Flip patient outcome"}"></button>`
        );
      }

      chipWrap.innerHTML = `
        <div class="chip-field-head">
          <span><strong>Active arm: ${info.targetArm}</strong> (n = ${info.armN})</span>
          <span class="mono" style="color:var(--ink-soft);">Click any ${info.isHigher ? "event" : "non-event"} square to flip it</span>
        </div>
        <div class="chip-grid">${chips.join("")}</div>
        <div class="chip-legend">
          <span><i class="chip-dot" style="background:${isUnfav ? "var(--terracotta)" : "var(--navy)"};"></i>Original event (${info.isHigher ? origArmEv - info.flips : origArmEv})</span>
          <span><i class="chip-dot" style="background:#ddd9ce; border:1px solid rgba(24,26,31,0.18);"></i>Non-event (${info.armN - curArmEv})</span>
          <span><i class="chip-dot" style="background:var(--ochre);"></i>Flipped (${info.flips})</span>
        </div>
      `;

      chipWrap.querySelectorAll(".patient-chip.is-clickable").forEach((chip) => {
        chip.addEventListener("click", () => {
          const act = chip.getAttribute("data-chip-action");
          if (act === "flip") stepFlips(1);
          else stepFlips(-1);
        });
      });
    } else {
      const origStayEvPct = ((info.isHigher ? origArmEv - info.flips : origArmEv) / info.armN) * 100;
      const flipPct = (info.flips / info.armN) * 100;
      const evColor = isUnfav ? "var(--terracotta)" : "var(--navy)";
      chipWrap.innerHTML = `
        <div class="chip-field-head">
          <span><strong>Large arm: ${info.targetArm}</strong> (n = ${info.armN.toLocaleString("en-US")})</span>
          <span class="mono" style="color:var(--ink-soft);">Proportional view &bull; Use +1 Flip / Auto-Flip</span>
        </div>
        <div class="large-arm-bar">
          <div class="large-arm-seg" style="width:${origStayEvPct.toFixed(2)}%; background:${evColor};"></div>
          <div class="large-arm-seg" style="width:${flipPct.toFixed(2)}%; background:var(--ochre);"></div>
        </div>
        <div class="chip-legend">
          <span><i class="chip-dot" style="background:${evColor};"></i>Original event (${info.isHigher ? origArmEv - info.flips : origArmEv})</span>
          <span><i class="chip-dot" style="background:var(--ochre);"></i>Flipped (${info.flips}, ${(flipPct).toFixed(2)}%)</span>
          <span><i class="chip-dot" style="background:#e1ded6; border:1px solid var(--border-strong);"></i>Non-event (${info.armN - curArmEv})</span>
        </div>
      `;
    }

    // Live Statistical Threshold Meter (Fisher p on log10 scale)
    const meterEl = document.getElementById("threshold-meter");
    const needlePct = pToMeterPct(liveFisherP);
    const alpha05Pct = pToMeterPct(0.05);
    const isZhang = trial.first_author_year === "Zhang et al., 2026";
    const alpha048Pct = pToMeterPct(0.048);

    const statusBadge = isSig05
      ? `<span class="badge badge-ok">Statistically Significant (p &lt; 0.05)</span>`
      : `<span class="badge badge-warn">Significance Lost (p &ge; 0.05)</span>`;

    let zhangNoteHtml = "";
    if (isZhang) {
      const lost048 = liveFisherP >= 0.048;
      zhangNoteHtml = `
        <div class="interim-note">
          <strong>O&rsquo;Brien-Fleming Interim Boundary (&alpha; = 0.048):</strong>
          At &alpha; = 0.048, Zhang et al. breaks after <strong>7 flips</strong> (<em>p</em> = 0.04329 &rarr; 0.04905), before losing &alpha; = 0.05 at <strong>8 flips</strong> (0.04905 &rarr; 0.05544).
          Current state vs &alpha; = 0.048: <strong>${lost048 ? "Boundary crossed (p ≥ 0.048)" : "Still below 0.048"}</strong>.
        </div>
      `;
    }

    meterEl.innerHTML = `
      <div class="meter-head">
        <div>
          <span style="font-size:0.74rem; color:var(--ink-soft); display:block;">Exact two-sided Fisher&rsquo;s p-value</span>
          <span class="p-readout">p = ${STATS.formatPSci(liveFisherP)}</span>
        </div>
        ${statusBadge}
      </div>
      <div class="meter-track-wrap">
        <div class="meter-track">
          <div class="meter-fill ${isSig05 ? "" : "is-lost"}" style="width:${needlePct.toFixed(2)}%;"></div>
          <div class="meter-marker is-dashed" style="left:${alpha05Pct.toFixed(2)}%;" data-label="p = 0.05"></div>
          ${isZhang ? `<div class="meter-marker is-interim" style="left:${alpha048Pct.toFixed(2)}%;" data-label="α = 0.048"></div>` : ""}
          <div class="meter-needle" style="left:${needlePct.toFixed(2)}%;"></div>
        </div>
        <div class="meter-ticks">
          <span class="meter-tick" style="left:0%;">1e-12</span>
          <span class="meter-tick" style="left:${pToMeterPct(1e-8).toFixed(1)}%;">1e-8</span>
          <span class="meter-tick" style="left:${pToMeterPct(1e-4).toFixed(1)}%;">1e-4</span>
          <span class="meter-tick" style="left:${pToMeterPct(0.01).toFixed(1)}%;">0.01</span>
          <span class="meter-tick" style="left:100%; transform:translateX(-100%);">1.0</span>
        </div>
      </div>
      ${zhangNoteHtml}
      <div class="meter-secondary">
        <span>Chi-sq (uncorrected): ${STATS.formatPDisplay(liveChi2.chi2_p_uncorrected)}</span>
        <span>Yates chi-sq: ${STATS.formatPDisplay(liveChi2.chi2_p_yates)}</span>
        <span>FQ: ${((info.fiTarget / s.total_n) * 100).toFixed(2)}%</span>
      </div>
    `;

    // Attrition Vulnerability Bar (LTFU vs FI)
    const ltfuBox = document.getElementById("ltfu-box");
    const activeLtfu = s.ltfu_has_range && state.ltfuMode === "ceiling" ? s.total_ltfu_max : s.total_ltfu;
    const maxBar = Math.max(s.fi_walsh, activeLtfu, 1);
    const fiPct = (s.fi_walsh / maxBar) * 100;
    const ltfuPct = (activeLtfu / maxBar) * 100;
    const ltfuRisk = activeLtfu >= s.fi_walsh;

    const rangeToggleHtml = s.ltfu_has_range
      ? `
        <div class="seg-group" role="group" aria-label="LTFU estimate mode">
          <button type="button" class="seg-btn ${state.ltfuMode === "floor" ? "active" : ""}" data-ltfu-mode="floor">Primary Floor (${s.total_ltfu})</button>
          <button type="button" class="seg-btn ${state.ltfuMode === "ceiling" ? "active" : ""}" data-ltfu-mode="ceiling">Total Ceiling (${s.total_ltfu_max})</button>
        </div>
      `
      : `<span class="badge ${ltfuRisk ? "badge-warn" : "badge-ok"}">${formatRatio(activeLtfu, s.fi_walsh)}</span>`;

    let verdictText;
    if (s.fi_walsh === 0) {
      verdictText = `<strong>${activeLtfu} patients excluded</strong> post-randomization while exact Fisher&rsquo;s test is already non-significant (FI = 0).`;
    } else if (activeLtfu > s.fi_walsh) {
      verdictText = `Missing or excluded outcomes (<strong>${activeLtfu}</strong>) are <strong>${(activeLtfu / s.fi_walsh).toFixed(1)}&times;</strong> the number of flips needed to erase statistical significance (<strong>${s.fi_walsh}</strong>).`;
    } else if (activeLtfu === s.fi_walsh) {
      verdictText = `Missing/excluded count (<strong>${activeLtfu}</strong>) exactly equals the Fragility Index (<strong>${s.fi_walsh}</strong>).`;
    } else {
      verdictText = `Missing/excluded count (<strong>${activeLtfu}</strong>) is smaller than the Fragility Index (<strong>${s.fi_walsh}</strong>), leaving a margin of <strong>${s.fi_walsh - activeLtfu}</strong> flips.`;
    }

    ltfuBox.innerHTML = `
      <div class="ltfu-head">
        <span style="font-size:0.8rem; font-weight:600;">Attrition vs. Fragility (<span class="term" tabindex="0" data-tip="If patients lost to follow-up or excluded equal or outnumber FI, different unobserved outcomes could change p < 0.05.">LTFU vs. FI</span>)</span>
        ${rangeToggleHtml}
      </div>
      <div class="ltfu-bar-row">
        <span class="ltfu-bar-label">Flips to break (FI)</span>
        <div class="ltfu-track"><div class="ltfu-fill is-fi" style="width:${fiPct.toFixed(1)}%;"></div></div>
        <span class="ltfu-bar-val">${s.fi_walsh}</span>
      </div>
      <div class="ltfu-bar-row" style="margin-bottom:0;">
        <span class="ltfu-bar-label">LTFU / Excluded</span>
        <div class="ltfu-track"><div class="ltfu-fill ${ltfuRisk ? "is-ltfu-risk" : "is-ltfu-safe"}" style="width:${ltfuPct.toFixed(1)}%;"></div></div>
        <span class="ltfu-bar-val" style="color:${ltfuRisk ? "var(--terracotta)" : "var(--teal)"};">${activeLtfu}</span>
      </div>
      <div class="ltfu-verdict">
        ${verdictText}
        <div style="margin-top:4px; font-size:0.72rem; color:var(--ink-soft);">Handling: ${esc(trial.missing_data_handling)}</div>
      </div>
    `;

    ltfuBox.querySelectorAll("[data-ltfu-mode]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.ltfuMode = btn.getAttribute("data-ltfu-mode");
        renderSimulator(trial);
      });
    });
  }

  function stepFlips(delta) {
    const trial = getTrial(state.selectedAuthor);
    const info = getActiveFlipInfo(trial);
    const next = Math.max(0, Math.min(info.maxFlips, state.flips + delta));
    if (next === state.flips) return;
    state.flips = next;
    renderSimulator(trial);
  }

  function startAutoFlip() {
    if (state.autoTimer !== null) {
      stopAutoFlip();
      return;
    }
    const trial = getTrial(state.selectedAuthor);
    const info = getActiveFlipInfo(trial);
    if (info.fiTarget === 0 || state.flips >= info.fiTarget) return;

    const remaining = info.fiTarget - state.flips;
    const batch = remaining > 40 ? 4 : remaining > 16 ? 2 : 1;
    const delay = remaining > 40 ? 48 : remaining > 16 ? 70 : remaining > 6 ? 130 : 250;

    const autoBtn = document.getElementById("btn-flip-auto");
    autoBtn.textContent = "Pause Auto-Flip";
    autoBtn.classList.remove("btn-primary");
    autoBtn.classList.add("btn-accent");

    state.autoTimer = window.setInterval(() => {
      const t = getTrial(state.selectedAuthor);
      const cur = getActiveFlipInfo(t);
      if (state.flips >= cur.fiTarget) {
        stopAutoFlip();
        renderSimulator(t);
        return;
      }
      state.flips = Math.min(cur.fiTarget, state.flips + batch);
      renderSimulator(t);
      if (state.flips >= cur.fiTarget) {
        stopAutoFlip();
        renderSimulator(t);
      }
    }, delay);
  }

  // ---------------------------------------------------------------------------
  // Reusable 100-Person & 1,000-Person Crisp SVG Icon Grids
  // ---------------------------------------------------------------------------

  // Clean editorial head-and-shoulders glyph inside a 20x24 box
  const PERSON_PATH = "M10 2.2a3.1 3.1 0 1 1 0 6.2 3.1 3.1 0 0 1 0-6.2zM4.6 18.8v-4.2c0-2.6 2.1-4.7 4.7-4.7h1.4c2.6 0 4.7 2.1 4.7 4.7v4.2a1.1 1.1 0 0 1-1.1 1.1h-1.1v2.1a.9.9 0 0 1-.9.9h-4.6a.9.9 0 0 1-.9-.9v-2.1H5.7a1.1 1.1 0 0 1-1.1-1.1z";

  function buildPersonGridSvg(idPrefix, segments) {
    // segments: array of { count: number, color: string, stroke?: string, dash?: boolean }
    // Renders 10x10 (100 people) with exact fractional horizontal clipPath for tenths!
    const cols = 10;
    const cellW = 24;
    const cellH = 26;
    const vbW = cols * cellW;
    const vbH = 10 * cellH;

    // Build per-slot fill instructions (each slot is 0..1)
    const slots = new Array(100).fill(null).map(() => []);
    let cursor = 0;

    for (const seg of segments) {
      let rem = Math.max(0, seg.count);
      while (rem > 1e-6 && cursor < 100) {
        const idx = Math.floor(cursor + 1e-9);
        if (idx >= 100) break;
        const usedInSlot = cursor - idx;
        const space = 1 - usedInSlot;
        const take = Math.min(rem, space);
        slots[idx].push({
          start: usedInSlot,
          end: usedInSlot + take,
          color: seg.color,
          stroke: seg.stroke || null,
          dash: Boolean(seg.dash),
        });
        cursor += take;
        rem -= take;
      }
    }

    const defs = [];
    const shapes = [];

    for (let i = 0; i < 100; i += 1) {
      const col = i % cols;
      const row = Math.floor(i / cols);
      const tx = col * cellW + 2;
      const ty = row * cellH + 1;
      const parts = slots[i];

      if (parts.length === 0) {
        shapes.push(`<path d="${PERSON_PATH}" transform="translate(${tx},${ty})" fill="#DCDAD1" />`);
      } else if (parts.length === 1 && parts[0].start <= 1e-4 && parts[0].end >= 0.9999) {
        const p = parts[0];
        const st = p.stroke ? ` stroke="${p.stroke}" stroke-width="1.2"${p.dash ? ` stroke-dasharray="2.4,1.6"` : ""}` : "";
        shapes.push(`<path d="${PERSON_PATH}" transform="translate(${tx},${ty})" fill="${p.color}"${st} />`);
      } else {
        // Fractional person slot — draw neutral base then clipped segments
        shapes.push(`<path d="${PERSON_PATH}" transform="translate(${tx},${ty})" fill="#DCDAD1" />`);
        parts.forEach((p, pi) => {
          const cid = `${idPrefix}-c-${i}-${pi}`;
          const cx = (p.start * 20).toFixed(2);
          const cw = ((p.end - p.start) * 20).toFixed(2);
          defs.push(`<clipPath id="${cid}"><rect x="${cx}" y="0" width="${cw}" height="24" /></clipPath>`);
          const st = p.stroke ? ` stroke="${p.stroke}" stroke-width="1.2"${p.dash ? ` stroke-dasharray="2.4,1.6"` : ""}` : "";
          shapes.push(`<g transform="translate(${tx},${ty})" clip-path="url(#${cid})"><path d="${PERSON_PATH}" fill="${p.color}"${st} /></g>`);
        });
      }
    }

    return `<svg class="person-svg" viewBox="0 0 ${vbW} ${vbH}" aria-hidden="true">${defs.length ? `<defs>${defs.join("")}</defs>` : ""}${shapes.join("")}</svg>`;
  }

  function build1000DotGridSvg(segments) {
    // 40 x 25 = 1,000 crisp circle dots for small baseline risks (<2% or ARD <1%)
    const cols = 40;
    const rows = 25;
    const step = 7;
    const r = 2.4;
    const vbW = cols * step + 2;
    const vbH = rows * step + 2;

    const fills = new Array(1000).fill("#DCDAD1");
    let idx = 0;
    for (const seg of segments) {
      const n = Math.round(seg.count);
      for (let k = 0; k < n && idx < 1000; k += 1) {
        fills[idx] = seg.color;
        idx += 1;
      }
    }
    const circles = [];
    for (let i = 0; i < 1000; i += 1) {
      const cx = (i % cols) * step + 4.5;
      const cy = Math.floor(i / cols) * step + 4.5;
      circles.push(`<circle cx="${cx}" cy="${cy}" r="${r}" fill="${fills[i]}" />`);
    }
    return `<svg class="person-svg" viewBox="0 0 ${vbW} ${vbH}" aria-hidden="true">${circles.join("")}</svg>`;
  }

  // ---------------------------------------------------------------------------
  // Station 2 Right Panel: Headline vs. 100-Person Reality Translator
  // ---------------------------------------------------------------------------

  function renderTranslator(trial) {
    const s = trial.stats;
    const body = document.getElementById("translator-body");
    const panel = document.getElementById("translator-panel");
    const meta = FRAMING_META[trial.abstract_framing_category] || FRAMING_META["Relative only"];

    panel.classList.remove("view-spotlight-headline", "view-spotlight-reality");
    if (state.transView === "headline") panel.classList.add("view-spotlight-headline");
    if (state.transView === "reality") panel.classList.add("view-spotlight-reality");

    // Headline framing big number + label + verbatim quote + objective nuance note
    const isKehle = trial.first_author_year === "Kehle-Forbes et al., 2026";
    let bigNum;
    let bigLabel;
    let extraFlag = "";

    if (isKehle) {
      bigNum = `+${s.pct_vs_tft_relative_increase.toFixed(1)}%`;
      bigLabel = "Relative completion increase (PCT vs TFT; raw RR = 1.54, unadjusted OR = 2.26)";
      extraFlag = "Comparative-effectiveness nuance: present-centered therapy (control, 57.4%) outperformed trauma-focused therapy (intervention, 37.3%) on therapy completion. The clinical PTSD symptom co-primary (CAPS-5) was NOT significant.";
    } else if (s.relative_headline_short === "RRR") {
      bigNum = `${s.relative_headline_pct.toFixed(1)}% RRR`;
      bigLabel = `Relative Risk Reduction (raw RR = ${s.rr.toFixed(2)}, 95% CI ${s.rr_ci_low.toFixed(2)}–${s.rr_ci_high.toFixed(2)})`;
    } else {
      bigNum = `+${s.relative_headline_pct.toFixed(1)}% RBI`;
      bigLabel = `Relative Benefit Increase (raw RR = ${s.rr.toFixed(2)}, 95% CI ${s.rr_ci_low.toFixed(2)}–${s.rr_ci_high.toFixed(2)})`;
    }

    if (trial.first_author_year === "Knutson Sinaise et al., 2026") {
      extraFlag = "Printed vs. raw note: Abstract and Table 2 print RR = 2.00 (1.34–2.97), whereas raw 2×2 counts (49/69 vs 27/69) yield RR = 1.81 (1.30–2.53).";
    } else if (trial.first_author_year === "Moeini et al., 2026") {
      extraFlag = "Abstract highlights covariate-adjusted OR = 3.01 (1.20–7.58); odds ratios amplify apparent size when outcomes are common (49% vs 27%). Unadjusted OR = 2.54, RR = 1.78.";
    } else if (trial.first_author_year === "Sun et al., 2026") {
      extraFlag = "Abstract reports stratified CMH RD = 9.2% (crude = 8.9%) and an ordinal secondary common OR = 2.65, while omitting NNT = 10.9 (body only).";
    } else if (trial.first_author_year === "Yang et al., 2026") {
      extraFlag = "Abstract pairs an adjusted OR (0.52) with an unadjusted absolute risk difference (−14.4%; recomputed −14.37%).";
    } else if (trial.first_author_year === "Rubinstein et al., 2026") {
      extraFlag = "Abstract prints P = 0.04 and RD lower CI 1.1%; Results/Table 3 print P = 0.05 and RD lower CI 0.1%. Raw counts match Results (0.01%–14.11%, Fisher p = 0.0580).";
    } else if (trial.first_author_year === "Han et al., 2026") {
      extraFlag = "Abstract uses absolute difference only (−35.0 pp). Our recomputed Newcombe-Wilson CI (−43.5 to −25.7 pp) matches the paper exactly.";
    }

    const quoteParts = [];
    if (trial.abstract_relative_quote) quoteParts.push(`“${esc(trial.abstract_relative_quote)}”`);
    if (trial.abstract_absolute_quote) quoteParts.push(`“${esc(trial.abstract_absolute_quote)}”`);
    const quoteText = quoteParts.length
      ? `Abstract quote: ${quoteParts.join("  •  ")}`
      : `Abstract reported raw percentages and p-value only (no RR, OR, ARD, or NNT).`;

    // Two 100-person SVG icon grids
    let leftTitle;
    let rightTitle;
    let leftArm;
    let rightArm;
    let leftRate;
    let rightRate;
    let leftSegs;
    let rightSegs;
    let legendHtml;

    if (trial.outcome_direction === "unfavorable") {
      leftTitle = "Control (per 100)";
      rightTitle = "Intervention (per 100)";
      leftArm = shortArmName(trial.control_name, 30);
      rightArm = shortArmName(trial.intervention_name, 30);
      leftRate = s.per_100_ctrl;
      rightRate = s.per_100_int;
      const diff = Math.max(0, leftRate - rightRate);
      leftSegs = [{ count: leftRate, color: "#C44536" }];
      rightSegs = [
        { count: rightRate, color: "#C44536" },
        { count: diff, color: "#EAF4F2", stroke: "#246A63", dash: true },
      ];
      legendHtml = `
        <span class="grid-legend-item"><i class="legend-person-swatch" style="background:#C44536;"></i>Event occurred</span>
        <span class="grid-legend-item"><i class="legend-person-swatch" style="background:#EAF4F2; border:1.5px dashed #246A63;"></i>Prevented (${s.per_100_diff.toFixed(1)} fewer / 100)</span>
        <span class="grid-legend-item"><i class="legend-person-swatch" style="background:#DCDAD1;"></i>No event</span>
      `;
    } else if (isKehle) {
      // Comparative effectiveness: PCT (control) > TFT (intervention)
      leftTitle = "TFT — Intervention (per 100)";
      rightTitle = "PCT — Control (per 100)";
      leftArm = "Trauma-focused therapy";
      rightArm = "Present-centered therapy";
      leftRate = s.per_100_int;
      rightRate = s.per_100_ctrl;
      const diff = Math.max(0, rightRate - leftRate);
      leftSegs = [{ count: leftRate, color: "#1D3E5E" }];
      rightSegs = [
        { count: leftRate, color: "#1D3E5E" },
        { count: diff, color: "#C98A2B" },
      ];
      legendHtml = `
        <span class="grid-legend-item"><i class="legend-person-swatch" style="background:#1D3E5E;"></i>Baseline completions (TFT rate)</span>
        <span class="grid-legend-item"><i class="legend-person-swatch" style="background:#C98A2B;"></i>Extra completions with PCT (+${s.per_100_diff.toFixed(1)} / 100)</span>
        <span class="grid-legend-item"><i class="legend-person-swatch" style="background:#DCDAD1;"></i>Did not complete</span>
      `;
    } else {
      leftTitle = "Control (per 100)";
      rightTitle = "Intervention (per 100)";
      leftArm = shortArmName(trial.control_name, 30);
      rightArm = shortArmName(trial.intervention_name, 30);
      leftRate = s.per_100_ctrl;
      rightRate = s.per_100_int;
      const diff = Math.max(0, rightRate - leftRate);
      leftSegs = [{ count: leftRate, color: "#1D3E5E" }];
      rightSegs = [
        { count: leftRate, color: "#1D3E5E" },
        { count: diff, color: "#C98A2B" },
      ];
      legendHtml = `
        <span class="grid-legend-item"><i class="legend-person-swatch" style="background:#1D3E5E;"></i>Baseline favorable event</span>
        <span class="grid-legend-item"><i class="legend-person-swatch" style="background:#C98A2B;"></i>Additional benefit (+${s.per_100_diff.toFixed(1)} / 100)</span>
        <span class="grid-legend-item"><i class="legend-person-swatch" style="background:#DCDAD1;"></i>No event</span>
      `;
    }

    const leftSvg = buildPersonGridSvg("lab-l", leftSegs);
    const rightSvg = buildPersonGridSvg("lab-r", rightSegs);

    // Plain-English NNT sentence
    const shortOutcome = shortArmName(trial.primary_outcome_name, 62).toLowerCase();
    let nntSentence;
    if (isKehle) {
      nntSentence = `Roughly <strong>${s.nnt.toFixed(1)} people</strong> (≈ ${s.nnt_ceil}) need to receive <strong>present-centered therapy</strong> rather than trauma-focused therapy for <strong>1 additional person</strong> to complete treatment.`;
    } else if (trial.outcome_direction === "unfavorable") {
      nntSentence = `Roughly <strong>${s.nnt.toFixed(1)} people</strong> (≈ ${s.nnt_ceil}) need to receive <strong>${esc(shortArmName(trial.intervention_name, 42))}</strong> rather than ${esc(shortArmName(trial.control_name, 36))} to <strong>prevent 1</strong> case of ${esc(shortOutcome)}.`;
    } else {
      nntSentence = `Roughly <strong>${s.nnt.toFixed(1)} people</strong> (≈ ${s.nnt_ceil}) need to receive <strong>${esc(shortArmName(trial.intervention_name, 42))}</strong> rather than ${esc(shortArmName(trial.control_name, 36))} for <strong>1 additional person</strong> to experience ${esc(shortOutcome)}.`;
    }

    const ardSign = s.ard_pct >= 0 ? "+" : "−";
    const yesNo = (val) =>
      val === "Yes"
        ? `<span class="chk-yes">✓ Yes</span>`
        : `<span class="chk-no">✕ No</span>`;

    body.innerHTML = `
      <div class="headline-callout ${meta.calloutClass}">
        <div class="headline-top-row">
          <span class="panel-eyebrow" style="margin:0;">Headline / Relative Framing</span>
          <span class="badge ${meta.badgeClass}">Abstract: ${esc(trial.abstract_framing_category)}</span>
        </div>
        <div class="headline-big-num">${esc(bigNum)}</div>
        <div class="headline-big-label">${esc(bigLabel)}</div>
        <div class="headline-quote">${quoteText}</div>
        ${extraFlag ? `<div class="headline-flag">${esc(extraFlag)}</div>` : ""}
      </div>

      <div class="reality-section">
        <div class="reality-header">
          <span class="reality-title">What that looks like per 100 people</span>
          <span class="reality-sub mono">Net gap: ${s.per_100_diff.toFixed(1)} / 100</span>
        </div>
        <div class="icon-grids-pair">
          <div class="icon-grid-box">
            <div class="grid-box-label">${esc(leftTitle)}</div>
            <div class="grid-box-arm" title="${esc(leftArm)}">${esc(leftArm)}</div>
            <div class="grid-box-rate">${leftRate.toFixed(1)} <span>/ 100</span></div>
            ${leftSvg}
          </div>
          <div class="icon-grid-box is-focus">
            <div class="grid-box-label">${esc(rightTitle)}</div>
            <div class="grid-box-arm" title="${esc(rightArm)}">${esc(rightArm)}</div>
            <div class="grid-box-rate">${rightRate.toFixed(1)} <span>/ 100</span></div>
            ${rightSvg}
          </div>
        </div>
        <div class="grid-legend">${legendHtml}</div>
      </div>

      <div class="translator-metrics">
        <div class="t-metric">
          <div class="t-metric-label">Absolute Difference (<span class="term" tabindex="0" data-tip="Absolute Risk Difference (ARD): direct subtraction between the intervention rate and control rate, shown with Newcombe-Wilson 95% confidence interval.">ARD</span>)</div>
          <div class="t-metric-val">${ardSign}${s.abs_diff_pct.toFixed(1)} pts</div>
          <div class="t-metric-ci">95% CI: ${s.ard_ci_pct_low.toFixed(1)}% to ${s.ard_ci_pct_high.toFixed(1)}%</div>
        </div>
        <div class="t-metric">
          <div class="t-metric-label">Number Needed to Treat (<span class="term" tabindex="0" data-tip="NNT = 100 ÷ |ARD%|. 95% CI uses Altman (1998) inversion of the Newcombe-Wilson ARD confidence interval.">NNT</span>)</div>
          <div class="t-metric-val">${s.nnt.toFixed(1)}</div>
          <div class="t-metric-ci">95% CI: ${s.nnt_ci_low.toFixed(1)} to ${s.nnt_ci_high.toFixed(1)}</div>
        </div>
      </div>

      <div class="nnt-sentence">${nntSentence}</div>

      <div class="abstract-checklist">
        <span class="checklist-label">Reported in Abstract?</span>
        <div class="checklist-items">
          <span>Raw %: ${yesNo(trial.abstract_reports_raw_pcts)}</span>
          <span>Relative: ${yesNo(trial.abstract_reports_relative)}</span>
          <span>ARD: ${yesNo(trial.abstract_reports_absolute_diff)}</span>
          <span>NNT: ${yesNo(trial.abstract_reports_nnt)}</span>
        </div>
      </div>
    `;
  }

  function selectTrial(author, scrollToLab) {
    stopAutoFlip();
    state.selectedAuthor = author;
    state.flips = 0;
    state.armMode = "lower";
    state.ltfuMode = "floor";

    const trial = getTrial(author);
    renderStorySelectors();
    renderContextBanner(trial);
    renderSimulator(trial);
    renderTranslator(trial);
    renderProvenanceAccordion(trial);
    renderLandscapeChart();
    renderAuditTable();

    if (scrollToLab) {
      const labEl = document.getElementById("lab");
      if (labEl) labEl.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  }

  // ---------------------------------------------------------------------------
  // Station 3 Tab A: Open 2x2 Study Fragility & NNT Calculator
  // ---------------------------------------------------------------------------

  function readCalcInputs() {
    const a = Number(document.getElementById("c-int-ev").value);
    const n1 = Number(document.getElementById("c-int-n").value);
    const c = Number(document.getElementById("c-ctrl-ev").value);
    const n2 = Number(document.getElementById("c-ctrl-n").value);
    const dir = document.getElementById("c-dir").value;
    const ltfuRaw = document.getElementById("c-ltfu").value.trim();
    const ltfu = ltfuRaw === "" ? null : Number(ltfuRaw);
    const alpha = Number(document.getElementById("c-alpha").value);
    return { a, n1, c, n2, dir, ltfu, alpha };
  }

  function renderCalculator() {
    const errEl = document.getElementById("calc-error");
    const outEl = document.getElementById("calc-output");
    const { a, n1, c, n2, dir, ltfu, alpha } = readCalcInputs();

    const errs = [];
    if (!Number.isInteger(a) || !Number.isInteger(n1) || !Number.isInteger(c) || !Number.isInteger(n2)) {
      errs.push("Event counts and group totals must be whole numbers.");
    } else if (n1 < 1 || n2 < 1) {
      errs.push("Group totals must be at least 1.");
    } else if (a < 0 || a > n1 || c < 0 || c > n2) {
      errs.push("Events must be between 0 and the group total.");
    } else if (n1 + n2 > 50000) {
      errs.push("Please keep total sample size at 50,000 or below for instant exact testing.");
    }
    if (!Number.isFinite(alpha) || alpha <= 0 || alpha >= 0.5) {
      errs.push("Significance cutoff (α) must be between 0.001 and 0.499.");
    }
    if (ltfu !== null && (!Number.isInteger(ltfu) || ltfu < 0)) {
      errs.push("Optional LTFU must be a non-negative whole number.");
    }

    if (errs.length) {
      errEl.textContent = errs[0];
      errEl.classList.add("visible");
      return;
    }
    errEl.classList.remove("visible");

    // Apply live interactive calculator flips in the lower-rate arm
    const baseStats = STATS.computeTrialStats(a, n1, c, n2, { direction: dir, alpha });
    const lowerArm = baseStats.lower_arm;
    const maxFlips = lowerArm === "intervention" ? n1 - a : n2 - c;
    state.calcFlips = Math.max(0, Math.min(state.calcFlips, maxFlips));

    const fa = a + (lowerArm === "intervention" ? state.calcFlips : 0);
    const fc = c + (lowerArm === "control" ? state.calcFlips : 0);
    const liveStats = STATS.computeTrialStats(fa, n1, fc, n2, { direction: dir, alpha });

    const isSig = liveStats.significant_fisher;
    const ltfuHtml = ltfu !== null
      ? baseStats.fi_walsh === 0
        ? `<span class="badge badge-warn">Already ≥ α (FI=0; ${ltfu} LTFU)</span>`
        : ltfu >= baseStats.fi_walsh
        ? `<span class="badge badge-warn">LTFU (${ltfu}) &ge; FI (${baseStats.fi_walsh})</span>`
        : `<span class="badge badge-ok">LTFU (${ltfu}) &lt; FI (${baseStats.fi_walsh})</span>`
      : `<span class="badge badge-neutral">Enter LTFU to compare</span>`;

    const isUnfav = dir === "unfavorable";
    const ctrlPct = liveStats.ctrl_rate_pct;
    const intPct = liveStats.int_rate_pct;
    const diff = Math.abs(intPct - ctrlPct);
    let leftSegs;
    let rightSegs;
    let legHtml;
    if (isUnfav) {
      if (intPct <= ctrlPct) {
        leftSegs = [{ count: ctrlPct, color: "#C44536" }];
        rightSegs = [{ count: intPct, color: "#C44536" }, { count: diff, color: "#EAF4F2", stroke: "#246A63", dash: true }];
        legHtml = `<span class="grid-legend-item"><i class="legend-person-swatch" style="background:#C44536;"></i>Event</span><span class="grid-legend-item"><i class="legend-person-swatch" style="background:#EAF4F2; border:1.5px dashed #246A63;"></i>Prevented (${diff.toFixed(1)}/100)</span>`;
      } else {
        leftSegs = [{ count: ctrlPct, color: "#C44536" }];
        rightSegs = [{ count: ctrlPct, color: "#C44536" }, { count: diff, color: "#C98A2B" }];
        legHtml = `<span class="grid-legend-item"><i class="legend-person-swatch" style="background:#C44536;"></i>Baseline event</span><span class="grid-legend-item"><i class="legend-person-swatch" style="background:#C98A2B;"></i>Extra harm (+${diff.toFixed(1)}/100)</span>`;
      }
    } else {
      if (intPct >= ctrlPct) {
        leftSegs = [{ count: ctrlPct, color: "#1D3E5E" }];
        rightSegs = [{ count: ctrlPct, color: "#1D3E5E" }, { count: diff, color: "#C98A2B" }];
        legHtml = `<span class="grid-legend-item"><i class="legend-person-swatch" style="background:#1D3E5E;"></i>Baseline benefit</span><span class="grid-legend-item"><i class="legend-person-swatch" style="background:#C98A2B;"></i>Extra benefit (+${diff.toFixed(1)}/100)</span>`;
      } else {
        leftSegs = [{ count: intPct, color: "#1D3E5E" }, { count: diff, color: "#C98A2B" }];
        rightSegs = [{ count: intPct, color: "#1D3E5E" }];
        legHtml = `<span class="grid-legend-item"><i class="legend-person-swatch" style="background:#1D3E5E;"></i>Intervention rate</span><span class="grid-legend-item"><i class="legend-person-swatch" style="background:#C98A2B;"></i>Higher in control (+${diff.toFixed(1)}/100)</span>`;
      }
    }

    const relText = `${liveStats.relative_headline_short} ${liveStats.relative_headline_pct >= 0 ? "" : ""}${liveStats.relative_headline_pct.toFixed(1)}%`;
    const zeroNote = liveStats.zero_cell_correction
      ? `<div class="headline-flag" style="margin-bottom:10px;">Zero cell detected: RR and OR use a +0.5 continuity correction for display; Fisher's exact test, FI, and Newcombe-Wilson ARD remain exact.</div>`
      : "";

    outEl.innerHTML = `
      ${zeroNote}
      <div class="calc-flip-bar">
        <span>Lower-rate arm (<strong>${lowerArm}</strong>): <strong>${fa}/${n1}</strong> vs <strong>${fc}/${n2}</strong> &bull; Flips: <strong>${state.calcFlips}</strong></span>
        <div style="display:flex; gap:6px; align-items:center;">
          <button type="button" class="btn btn-accent btn-xs" id="calc-flip-plus" ${state.calcFlips >= maxFlips ? "disabled" : ""}>+1 Flip</button>
          <button type="button" class="btn btn-secondary btn-xs" id="calc-flip-minus" ${state.calcFlips <= 0 ? "disabled" : ""}>&minus;1 Undo</button>
          <button type="button" class="btn btn-secondary btn-xs" id="calc-flip-reset" ${state.calcFlips === 0 ? "disabled" : ""}>Reset</button>
        </div>
      </div>

      <div class="calc-results-grid">
        <div class="c-stat">
          <div class="c-stat-label">Exact Fisher p</div>
          <div class="c-stat-val ${isSig ? "is-sig" : "is-ns"}">${STATS.formatPDisplay(liveStats.fisher_p_initial)}</div>
          <div class="c-stat-sub">${isSig ? `< α (${alpha})` : `≥ α (${alpha})`}</div>
        </div>
        <div class="c-stat">
          <div class="c-stat-label">Walsh FI (remaining)</div>
          <div class="c-stat-val">${liveStats.fi_walsh}</div>
          <div class="c-stat-sub">Baseline FI: ${baseStats.fi_walsh} • FQ ${baseStats.fq_pct.toFixed(2)}%</div>
        </div>
        <div class="c-stat">
          <div class="c-stat-label">Relative (${esc(liveStats.relative_headline_short)})</div>
          <div class="c-stat-val">${esc(relText.replace(/^[^\d-]+/, ""))}</div>
          <div class="c-stat-sub">RR ${liveStats.rr.toFixed(2)} (${liveStats.rr_ci_low.toFixed(2)}–${liveStats.rr_ci_high.toFixed(2)})</div>
        </div>
        <div class="c-stat">
          <div class="c-stat-label">ARD (Newcombe-Wilson)</div>
          <div class="c-stat-val">${liveStats.ard_pct >= 0 ? "+" : "−"}${liveStats.abs_diff_pct.toFixed(1)} pts</div>
          <div class="c-stat-sub">${liveStats.ard_ci_pct_low.toFixed(1)}% to ${liveStats.ard_ci_pct_high.toFixed(1)}%</div>
        </div>
        <div class="c-stat">
          <div class="c-stat-label">NNT / NNH (Altman CI)</div>
          <div class="c-stat-val">${liveStats.nnt !== null ? liveStats.nnt.toFixed(1) : "∞"}</div>
          <div class="c-stat-sub">${esc(liveStats.nnt_ci_display)}</div>
        </div>
        <div class="c-stat">
          <div class="c-stat-label">Attrition Check</div>
          <div style="margin-top:6px;">${ltfuHtml}</div>
          <div class="c-stat-sub" style="margin-top:4px;">OR ${liveStats.or_val.toFixed(2)} (${liveStats.or_ci_low.toFixed(2)}–${liveStats.or_ci_high.toFixed(2)})</div>
        </div>
      </div>

      <div class="icon-grids-pair">
        <div class="icon-grid-box">
          <div class="grid-box-label">Control (per 100)</div>
          <div class="grid-box-rate">${ctrlPct.toFixed(1)} <span>/ 100 (${fc}/${n2})</span></div>
          ${buildPersonGridSvg("calc-c", leftSegs)}
        </div>
        <div class="icon-grid-box is-focus">
          <div class="grid-box-label">Intervention (per 100)</div>
          <div class="grid-box-rate">${intPct.toFixed(1)} <span>/ 100 (${fa}/${n1})</span></div>
          ${buildPersonGridSvg("calc-i", rightSegs)}
        </div>
      </div>
      <div class="grid-legend">${legHtml}</div>
    `;

    document.getElementById("calc-flip-plus").addEventListener("click", () => {
      state.calcFlips += 1;
      renderCalculator();
    });
    document.getElementById("calc-flip-minus").addEventListener("click", () => {
      state.calcFlips = Math.max(0, state.calcFlips - 1);
      renderCalculator();
    });
    document.getElementById("calc-flip-reset").addEventListener("click", () => {
      state.calcFlips = 0;
      renderCalculator();
    });
  }

  // ---------------------------------------------------------------------------
  // Station 3 Tab B: Headline Deconstructor
  // ---------------------------------------------------------------------------

  function renderDeconstructor() {
    const baseVal = Number(document.getElementById("d-base-num").value);
    const rrrVal = Number(document.getElementById("d-rrr-num").value);
    const d = STATS.deconstructHeadline(baseVal, rrrVal);
    const outEl = document.getElementById("decon-output");

    const perLabel = d.grid_size === 1000 ? "1,000" : "100";
    const ctrlGrid = d.grid_size === 1000
      ? build1000DotGridSvg([{ count: d.baseline_count, color: "#C44536" }])
      : buildPersonGridSvg("dec-c", [{ count: d.baseline_count, color: "#C44536" }]);
    const intGrid = d.grid_size === 1000
      ? build1000DotGridSvg([
          { count: d.new_count, color: "#C44536" },
          { count: d.prevented_count, color: "#246A63" },
        ])
      : buildPersonGridSvg("dec-i", [
          { count: d.new_count, color: "#C44536" },
          { count: d.prevented_count, color: "#246A63" },
        ]);

    const fmtCount = (v) => (d.grid_size === 1000 ? (v < 10 ? v.toFixed(1) : Math.round(v).toString()) : v.toFixed(1));

    outEl.innerHTML = `
      <div class="decon-summary">
        A headline claiming a <strong>&ldquo;${d.rrr_pct.toFixed(0)}% risk reduction&rdquo;</strong> starting from a <strong>${d.baseline_risk_pct.toFixed(1)}%</strong> baseline risk drops events from
        <strong>${fmtCount(d.baseline_count)} in ${perLabel}</strong> to <strong>${fmtCount(d.new_count)} in ${perLabel}</strong>
        &mdash; an absolute drop of <strong>${d.arr_pct.toFixed(2)} percentage points</strong> (<strong>NNT = ${d.nnt !== null ? d.nnt.toFixed(1) : "∞"}</strong>).
      </div>

      <div class="calc-results-grid" style="margin-bottom:12px;">
        <div class="c-stat">
          <div class="c-stat-label">Absolute Reduction (ARR)</div>
          <div class="c-stat-val is-sig">${d.arr_pct.toFixed(2)} pts</div>
          <div class="c-stat-sub">${d.baseline_risk_pct.toFixed(1)}% &rarr; ${d.new_risk_pct.toFixed(2)}%</div>
        </div>
        <div class="c-stat">
          <div class="c-stat-label">Number Needed to Treat</div>
          <div class="c-stat-val">${d.nnt !== null ? d.nnt.toFixed(1) : "∞"}</div>
          <div class="c-stat-sub">${d.nnt_ceil !== null ? `~${d.nnt_ceil} people to prevent 1` : "Zero reduction"}</div>
        </div>
        <div class="c-stat">
          <div class="c-stat-label">People Unchanged</div>
          <div class="c-stat-val">${(100 - d.arr_pct).toFixed(1)}%</div>
          <div class="c-stat-sub">Same outcome either way</div>
        </div>
      </div>

      <div class="icon-grids-pair">
        <div class="icon-grid-box">
          <div class="grid-box-label">Without intervention (per ${perLabel})</div>
          <div class="grid-box-rate">${fmtCount(d.baseline_count)} <span>/ ${perLabel} (${d.baseline_risk_pct.toFixed(1)}%)</span></div>
          ${ctrlGrid}
        </div>
        <div class="icon-grid-box is-focus">
          <div class="grid-box-label">With ${d.rrr_pct.toFixed(0)}% RRR (per ${perLabel})</div>
          <div class="grid-box-rate">${fmtCount(d.new_count)} <span>/ ${perLabel} (${d.new_risk_pct.toFixed(2)}%)</span></div>
          ${intGrid}
        </div>
      </div>
      <div class="grid-legend">
        <span class="grid-legend-item"><i class="legend-person-swatch" style="background:#C44536;"></i>Event still occurs</span>
        <span class="grid-legend-item"><i class="legend-person-swatch" style="background:#246A63;"></i>Prevented (${fmtCount(d.prevented_count)} / ${perLabel})</span>
        <span class="grid-legend-item"><i class="legend-person-swatch" style="background:#DCDAD1;"></i>No event regardless</span>
      </div>
      ${d.grid_size === 1000 ? `<div class="dot-1k-note">Expanded automatically to 1,000 dots (40&times;25) because baseline risk &lt; 2% or ARR &lt; 1%.</div>` : ""}
    `;
  }

  // ---------------------------------------------------------------------------
  // Event Wiring & Scroll Spy
  // ---------------------------------------------------------------------------

  function initEvents() {
    // Chart axis toggles
    document.querySelectorAll("[data-x-mode]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.xMode = btn.getAttribute("data-x-mode");
        document.querySelectorAll("[data-x-mode]").forEach((b) => b.classList.toggle("active", b === btn));
        renderLandscapeChart();
      });
    });
    document.querySelectorAll("[data-y-mode]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.yMode = btn.getAttribute("data-y-mode");
        document.querySelectorAll("[data-y-mode]").forEach((b) => b.classList.toggle("active", b === btn));
        renderLandscapeChart();
      });
    });

    // Table filters
    document.querySelectorAll("[data-filter-journal]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.filterJournal = btn.getAttribute("data-filter-journal");
        document.querySelectorAll("[data-filter-journal]").forEach((b) => b.classList.toggle("active", b === btn));
        renderAuditTable();
      });
    });
    document.querySelectorAll("[data-filter-flag]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.filterFlag = btn.getAttribute("data-filter-flag");
        document.querySelectorAll("[data-filter-flag]").forEach((b) => b.classList.toggle("active", b === btn));
        renderAuditTable();
      });
    });

    // Table sorting
    document.querySelectorAll(".sort-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        const key = btn.getAttribute("data-sort");
        if (state.sortKey === key) {
          state.sortDir = state.sortDir === "asc" ? "desc" : "asc";
        } else {
          state.sortKey = key;
          state.sortDir = key === "first_author_year" || key === "fi_walsh" || key === "fisher_p_initial" ? "asc" : "desc";
        }
        renderAuditTable();
      });
    });

    // Lab arm mode toggle
    document.querySelectorAll("[data-arm-mode]").forEach((btn) => {
      btn.addEventListener("click", () => {
        stopAutoFlip();
        state.armMode = btn.getAttribute("data-arm-mode");
        state.flips = 0;
        renderSimulator(getTrial(state.selectedAuthor));
      });
    });

    // Lab flip controls
    document.getElementById("btn-flip-plus").addEventListener("click", () => {
      stopAutoFlip();
      stepFlips(1);
    });
    document.getElementById("btn-flip-minus").addEventListener("click", () => {
      stopAutoFlip();
      stepFlips(-1);
    });
    document.getElementById("btn-flip-reset").addEventListener("click", () => {
      stopAutoFlip();
      state.flips = 0;
      renderSimulator(getTrial(state.selectedAuthor));
    });
    document.getElementById("btn-flip-auto").addEventListener("click", startAutoFlip);

    // Translator view segmented toggle
    document.querySelectorAll("[data-trans-view]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.transView = btn.getAttribute("data-trans-view");
        document.querySelectorAll("[data-trans-view]").forEach((b) => b.classList.toggle("active", b === btn));
        renderTranslator(getTrial(state.selectedAuthor));
      });
    });

    // Station 3 Tabs
    document.querySelectorAll(".tab-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        const target = btn.getAttribute("data-tab");
        document.querySelectorAll(".tab-btn").forEach((b) => {
          const active = b === btn;
          b.classList.toggle("active", active);
          b.setAttribute("aria-selected", active ? "true" : "false");
        });
        document.getElementById("panel-2x2").classList.toggle("active", target === "2x2");
        document.getElementById("panel-decon").classList.toggle("active", target === "decon");
      });
    });

    // Station 3 Tab A inputs & presets
    ["c-int-ev", "c-int-n", "c-ctrl-ev", "c-ctrl-n", "c-dir", "c-ltfu", "c-alpha"].forEach((id) => {
      document.getElementById(id).addEventListener("input", () => {
        state.calcFlips = 0;
        renderCalculator();
      });
    });

    document.getElementById("preset-fragile").addEventListener("click", () => {
      state.calcFlips = 0;
      document.getElementById("c-int-ev").value = 18;
      document.getElementById("c-int-n").value = 120;
      document.getElementById("c-ctrl-ev").value = 32;
      document.getElementById("c-ctrl-n").value = 120;
      document.getElementById("c-dir").value = "unfavorable";
      document.getElementById("c-ltfu").value = 14;
      document.getElementById("c-alpha").value = 0.05;
      renderCalculator();
    });

    document.getElementById("preset-robust").addEventListener("click", () => {
      state.calcFlips = 0;
      document.getElementById("c-int-ev").value = 42;
      document.getElementById("c-int-n").value = 300;
      document.getElementById("c-ctrl-ev").value = 96;
      document.getElementById("c-ctrl-n").value = 300;
      document.getElementById("c-dir").value = "unfavorable";
      document.getElementById("c-ltfu").value = 8;
      document.getElementById("c-alpha").value = 0.05;
      renderCalculator();
    });

    // Station 3 Tab B sliders & presets
    const baseRange = document.getElementById("d-base-range");
    const baseNum = document.getElementById("d-base-num");
    const rrrRange = document.getElementById("d-rrr-range");
    const rrrNum = document.getElementById("d-rrr-num");

    baseRange.addEventListener("input", () => { baseNum.value = baseRange.value; renderDeconstructor(); });
    baseNum.addEventListener("input", () => {
      const v = Math.max(0.1, Math.min(99, Number(baseNum.value) || 0.1));
      baseRange.value = Math.min(80, Math.max(0.2, v));
      renderDeconstructor();
    });
    rrrRange.addEventListener("input", () => { rrrNum.value = rrrRange.value; renderDeconstructor(); });
    rrrNum.addEventListener("input", () => {
      const v = Math.max(0, Math.min(99, Number(rrrNum.value) || 0));
      rrrRange.value = Math.min(95, Math.max(1, v));
      renderDeconstructor();
    });

    document.getElementById("decon-preset-low").addEventListener("click", () => {
      baseRange.value = 2; baseNum.value = 2;
      rrrRange.value = 50; rrrNum.value = 50;
      renderDeconstructor();
    });
    document.getElementById("decon-preset-high").addEventListener("click", () => {
      baseRange.value = 40; baseNum.value = 40;
      rrrRange.value = 50; rrrNum.value = 50;
      renderDeconstructor();
    });

    // Copy PubMed query button
    document.getElementById("btn-copy-query").addEventListener("click", () => {
      const q = document.getElementById("pubmed-query").textContent.trim();
      const btn = document.getElementById("btn-copy-query");
      const done = () => {
        btn.textContent = "Copied";
        window.setTimeout(() => { btn.textContent = "Copy"; }, 1600);
      };
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(q).then(done).catch(() => {});
      } else {
        const ta = document.createElement("textarea");
        ta.value = q;
        document.body.appendChild(ta);
        ta.select();
        try { document.execCommand("copy"); done(); } catch (_) {}
        document.body.removeChild(ta);
      }
    });

    // Scroll spy for sticky nav links
    const navLinks = Array.from(document.querySelectorAll(".nav-link"));
    const sectionIds = ["overview", "lab", "calculator", "methods"];
    if ("IntersectionObserver" in window) {
      const observer = new IntersectionObserver(
        (entries) => {
          entries.forEach((entry) => {
            if (entry.isIntersecting) {
              const id = entry.target.id;
              navLinks.forEach((l) => l.classList.toggle("active", l.getAttribute("data-nav") === id));
            }
          });
        },
        { rootMargin: "-30% 0px -55% 0px", threshold: 0.01 }
      );
      sectionIds.forEach((id) => {
        const el = document.getElementById(id);
        if (el) observer.observe(el);
      });
    }
  }

  // ---------------------------------------------------------------------------
  // Boot
  // ---------------------------------------------------------------------------

  function init() {
    renderHeroStats();
    renderLandscapeChart();
    renderAuditTable();
    selectTrial(state.selectedAuthor, false);
    renderCalculator();
    renderDeconstructor();
    initEvents();
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();

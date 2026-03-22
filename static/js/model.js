
function _mg(v, fb = 0) {
  return v == null || Number.isNaN(v) ? fb : v;
}
function _obj(v, fb = {}) {
  return (v && typeof v === 'object') ? v : fb;
}
function _arr(v, fb = []) {
  return Array.isArray(v) ? v : fb;
}


// ═══════════════════════════════════════
// MODEL ENGINE — 7-Factor Probability
// ═══════════════════════════════════════

function logistic(x) { return 1 / (1 + Math.exp(-x)); }

function ewma(arr) {
  const w = [.05, .10, .15, .25, .45];
  return Array.isArray(arr) && arr.length ? arr.reduce((s, v, i) => s + v * (w[i] || 0), 0) : 0;
}

function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }

function computeModelProb(g) {
  g = (g && typeof g === 'object') ? g : {
    netRating: { home: 0, away: 0 },
    recency: { home: [0,0,0,0,0], away: [0,0,0,0,0] },
    injuries: [],
    homeFlag: 0,
    rest: { home: 1, away: 1 },
    refPaceFast: 0,
    pmPriceMove: 0,
    pmYesPrice: 0.5,
    hoursToClose: 12,
  };
  g = (g && typeof g === 'object') ? g : {
    netRating: { home: 0, away: 0 },
    recency: { home: [0,0,0,0,0], away: [0,0,0,0,0] },
    injuries: [],
    homeFlag: 0,
    rest: { home: 1, away: 1 },
    refPaceFast: 0,
    pmPriceMove: 0,
    pmYesPrice: 0.5,
    hoursToClose: 12,
  };
  const F = {};

  // F1 — Net Rating
  const _net = _obj(g?.netRating, { home: 0, away: 0 });
  const netDiff = _mg(_net.home, 0) - _mg(_net.away, 0);
  F.netRating = {
    raw: netDiff,
    prob: logistic(netDiff * .18),
    w: MW.netRating,
    label: 'Net Rating \u0394',
    color: 'var(--green)',
    rawStr: (netDiff > 0 ? '+' : '') + netDiff.toFixed(1) + ' pts/100',
    desc: 'Season ORTG\u2212DRTG (real data when BDL key present)'
  };

  // F2 — Recency EWMA
  const _rec = _obj(g?.recency, { home: [0,0,0,0,0], away: [0,0,0,0,0] });
  const hr = ewma(_arr(_rec.home, [0,0,0,0,0]));
  const ar = ewma(_arr(_rec.away, [0,0,0,0,0]));
  const recDiff = hr - ar;
  F.recency = {
    raw: recDiff,
    prob: logistic(recDiff * .15),
    w: MW.recency,
    label: 'Recency (5g EWMA)',
    color: 'var(--blue)',
    rawStr: (recDiff > 0 ? '+' : '') + recDiff.toFixed(1) + ' net rtg',
    desc: 'Exponential weighted last-5-game form'
  };

  // F3 — Injury (EPM-adjusted)
  let injAdj = 0;
  (g.injuries || []).forEach(inj => {
    const mult = inj.status === 'OUT' ? 1.0 : .4;
    const dir = inj.team === g.away ? 1 : -1;
    injAdj += dir * inj.epm * .012 * mult;
  });
  F.injury = {
    raw: injAdj,
    prob: clamp(.5 + injAdj, .05, .95),
    w: MW.injury,
    label: 'Injury Adjustment',
    color: 'var(--red)',
    rawStr: (g.injuries || []).length
      ? (g.injuries || []).map(i => sanitize(i.name) + ' ' + i.status).join(', ')
      : 'Healthy',
    desc: 'EPM-weighted player absence impact'
  };

  // F4 — Referee
  const refAdj = (g.refPaceFast || 0) * .015 + (g.refFoulHigh || 0) * .01;
  F.referee = {
    raw: g.refPaceFast || 0,
    prob: clamp(.5 - refAdj * .3, .4, .6),
    w: MW.referee,
    label: 'Referee Tendencies',
    color: 'var(--cyan)',
    rawStr: g.refPaceFast ? 'Fast crew' : 'Normal crew',
    desc: 'Crew pace/foul tendency; fast pace increases variance'
  };

  // F5 — Home Court ← FIXED: 2.5% (was 3.5%)
  const homeAdj = (_mg(g?.homeFlag, 0)) * .025;
  F.home = {
    raw: homeAdj,
    prob: clamp(.5 + homeAdj, .3, .7),
    w: MW.home,
    label: 'Home Court',
    color: 'var(--amber)',
    rawStr: g?.homeFlag === 1 ? 'Home +2.5%' : 'Away/Neutral',
    desc: 'Post-COVID home court premium (~2.5%)'
  };

  // F6 — Rest / B2B
  const _rest = _obj(g?.rest, { home: 1, away: 1 });
  const restDiff = Math.min(_mg(_rest.home, 1), 2) - Math.min(_mg(_rest.away, 1), 2);
  F.rest = {
    raw: restDiff,
    prob: clamp(.5 + restDiff * .022, .35, .65),
    w: MW.rest,
    label: 'Rest / B2B',
    color: 'var(--purple)',
    rawStr: 'Home ' + _mg(_rest.home, 1) + 'd \u00B7 Away ' + _mg(_rest.away, 1) + 'd',
    desc: 'Rest-day delta; back-to-back = \u22122.2% per day'
  };

  // F7 — Market Timing
  const timingAdj = (g.pmPriceMove || 0) * .4;
  const hrs = g.hoursToClose || 4;
  F.timing = {
    raw: g.pmPriceMove || 0,
    prob: clamp(.5 + timingAdj, .35, .65),
    w: MW.timing,
    label: 'Market Timing',
    color: '#9B6DFF',
    rawStr: (g.pmPriceMove >= 0 ? '+' : '') +
            Math.round((g.pmPriceMove || 0) * 100) +
            '\u00A2 \u00B7 ' + (hrs < 1 ? 'Live' : hrs < 3 ? 'Closing' : 'Open'),
    desc: 'Recent PM price drift signal'
  };

  // Weighted sum
  let raw = 0;
  Object.values(F).forEach(f => { raw += f.prob * f.w; });
  const finalProb = clamp(raw, .08, .92);

  // Confidence = factor agreement
  const probs = Object.values(F).map(f => f.prob);
  const mean = probs.length ? (probs.length ? probs.reduce((a, b) => a + b, 0) / probs.length : 0) : 0.5;
  const variance = (probs.length ? probs.reduce((s, p) => s + (p - mean) ** 2, 0) / probs.length : 0);
  const confidence = Math.round(clamp(1 - variance * 8, 0, 1) * 100);

  return { finalProb, F, confidence };
}

// ── Build live markets from API + gameData ──
function buildLiveMarkets() {
  const derived = gameData.map(g => {
    const { finalProb, F, confidence } = computeModelProb(g);
    return {
      question: g.label + ' to win',
      gameId: g.id,
      closes: g.time,
      yesPrice: g.pmYesPrice,
      volume: g.pmVolume,
      liquidity: g.pmVolume > 50000 ? 'High' : g.pmVolume > 20000 ? 'Medium' : 'Low',
      modelProb: finalProb,
      confidence,
      F,
      hoursToClose: g.hoursToClose,
      spread: g.spread || null,
      _live: false
    };
  });

  // Merge live API data
  if (liveMarkets.length) {
    liveMarkets.forEach(lm => {
      const idx = derived.findIndex(d => {
        const q = (lm.question || '').toLowerCase();
        const dq = d.question.toLowerCase();
        return dq.split(' ').slice(0, 2).some(w => q.includes(w) && w.length > 3);
      });
      if (idx >= 0) {
        derived[idx].yesPrice = lm.yesPrice || derived[idx].yesPrice;
        derived[idx].spread = lm.spread || derived[idx].spread;
        derived[idx].volume = lm.volume || derived[idx].volume;
        derived[idx]._live = true;
      }
    });
  }
  return derived;
}

// ── Kelly helpers ──
function americanToImpl(ml) {
  ml = parseFloat(ml);
  if (isNaN(ml)) return null;
  return ml > 0 ? 100 / (ml + 100) : Math.abs(ml) / (Math.abs(ml) + 100);
}

console.log('\u2705 model.js loaded (7-factor engine, HCA=2.5%)');

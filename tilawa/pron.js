/* Noor's pronunciation check over Tilawa's evidence (harakat, madd, letters, shadda). Tilawa's own checker only
   compares words, but its v2 model hears every short vowel (a i u), long vowel (A I U = madd), consonant, and
   gemination (gem head). This aligns what was heard with the expected phonemes (ref-v3) of the verses recited and
   reports a difference only where the model's frame probabilities clearly back it. */
(function () {
  const TOK = '|ءبتثجحخدذرزسشصضطظعغفقكلمنهويںaiuAIU~', ID = {};
  for (let i = 0; i < TOK.length; i++) ID[TOK[i]] = i + 1;   // 0 is the CTC blank
  const NAS = 'منں', SV = 'aiu', LV = 'AIU', isV = c => SV.includes(c) || LV.includes(c);
  const qual = c => 'aiu'['aiuAIU'.indexOf(c) % 3];
  // Letters learners mix up (makharij). Any other consonant change is a different word: Tilawa's checker covers that.
  const PAIRS = [['ح', 'ه', 'consonant_h_ha'], ['ع', 'ء', 'consonant_ain_hamza'], ['ص', 'س', 'consonant_sad_sin'], ['ض', 'د', 'consonant_dad_dal'],
    ['ض', 'ظ', 'consonant_dad_dal'], ['ط', 'ت', 'consonant_ta_ta'], ['ق', 'ك', 'consonant_qaf_kaf'], ['ذ', 'ز', 'consonant_dhal_zay'],
    ['ث', 'س', 'consonant_tha_sin'], ['ظ', 'ز', 'consonant_dhal_zay'], ['ح', 'خ', 'consonant_h_ha'], ['غ', 'خ', 'consonant_qaf_kaf']];
  const PAIR = {}; PAIRS.forEach(([x, y, c]) => { PAIR[x + y] = PAIR[y + x] = c; });
  const PART = {}; PAIRS.forEach(([x, y]) => { (PART[x] = PART[x] || []).push(y); (PART[y] = PART[y] || []).push(x); });

  const CFG = {
    margin: 0.3,       // a vowel change counts when P(heard) - P(expected) at the token's frames reaches this
    expMax: 0.35,      // and the expected vowel's best probability there stays below this
    cMargin: 0.1,      // the same for a letter mixed up with its look-alike (decoded as the other letter)
    cExpMax: 0.5,
    gemMax: 0.12,      // a shadda is missing when P(geminated) never reaches this over the letter
    delMax: 0.1,       // a letter nothing was heard for is missing when its best probability between its neighbours stays below this
    delVMax: 0.1,      // the same for a haraka or madd
    softMin: 0.3,      // a vowel heard as expected still counts as wrong when another vowel reaches this probability
    softRatio: 0.6,    // and at least this share of the expected one's
    // Tajweed: an obligatory madd held too short, measured in the reader's own short vowels (the median short vowel
    // inside words). Correct recitation (5 reciters): natural madds 0.5-2.5, muttasil (madd + hamza + its haraka) 9-26,
    // lazim (madd + the doubled letter) 30-56. Cut down to a plain reader's length: muttasil 2.7-7, lazim 3.5-4.
    muttasilMin: 6,     // Sudais, the fastest tested, holds them at 6.7-7.4
    lazimMin: 12,
    // A letter heard as expected still counts as its look-alike (ع said as ء…) when the model was unsure of it
    // (correct recitation: ~0.99, the look-alike absent; a hamza said for ʿayn: ʿayn 0.69, hamza 0.11)
    cSoftMin: 0.08,    // the look-alike reaches this
    cSoftRatio: 0.12,  // and this share of the expected letter's probability
    cSoftExpMax: 0.85, // and the expected letter's best stays below this
  };

  // Frame tables from the evidence chunks: top-k posteriors (40 ms), the 20 ms gem head, and the 20 ms timing head's
  // best token per frame (it labels every frame, so a held sound shows as a run).
  function frames(evid) {
    const post = new Map(), gem = new Map(), tim = new Map();
    for (const e of evid) {
      const P = e.posteriors;
      if (P) for (let r = 0; r < P.nFrames; r++) {
        const m = {}; for (let j = 0; j < P.k; j++) m[P.ids[r * P.k + j]] = P.probs[r * P.k + j];
        post.set(P.startFrame + r, m);
      }
      const A = e.heads && e.heads.aux;
      if (A && A.gem) for (let r = 0; r < A.nFrames; r++) gem.set(A.startFrame + r, A.gem[r]);
      const V = e.heads && e.heads.vocab;
      if (A && A.timing && V) for (let r = 0; r < A.nFrames; r++) {
        let b = -Infinity, bi = 0; for (let j = 0; j < V; j++) { const p = A.timing[r * V + j]; if (p > b) { b = p; bi = j; } }
        tim.set(A.startFrame + r, bi);
      }
    }
    return { post, gem, tim };
  }
  const pAt = (F, f, c) => { const m = F.post.get(f); return m ? (m[ID[c]] || 0) : 0; };
  function peak(F, a, b, c) { let x = 0; for (let f = a; f <= b; f++) x = Math.max(x, pAt(F, f, c)); return x; }

  // Expected tokens of surah s, verses from..to, each with its word, shadda, ghunna and madd type. ref: [{s, a, p, gem, gh, md}] (ref-v3 aux).
  function expected(ref, s, from, to) {
    const X = [];
    for (const a of ref) {
      if (a.s !== s || a.a < from || a.a > to) continue;
      let w = 1, k = 0, words = a.p.split('|');
      for (let i = 0; i < a.p.length; i++) {
        const c = a.p[i];
        if (c === '|') { w++; k = 0; continue; }
        X.push({ c, ayah: a.a, word: w, k, wl: words[w - 1].length, last: w === words.length, gem: a.gem[i] === '1', gh: a.gh ? +a.gh[i] : 0, md: a.md ? +a.md[i] : 0 });
        k++;
      }
    }
    return X;
  }

  function subCost(e, h) {
    if (e === h) return 0;
    const ve = isV(e), vh = isV(h);
    if (ve && vh) return qual(e) === qual(h) ? 0.45 : 0.7;
    if (!ve && !vh) return PAIR[e + h] ? 0.6 : 1;
    return 1.6;
  }
  const gapCost = c => isV(c) ? 0.6 : 1;

  // Semi-global alignment (a match scores +1, edits cost), free at the ends, in windows so a long session stays
  // linear: align a window, keep the part up to the last match in its first 3/4, continue from there.
  function align(X, H) {
    const out = []; let xi = 0, hi = 0;
    while (xi < X.length && hi < H.length) {
      const xn = Math.min(X.length - xi, 900), hn = Math.min(H.length - hi, 1100), W = hn + 1;
      const D = new Float32Array((xn + 1) * W), T = new Uint8Array((xn + 1) * W);
      for (let i = 1; i <= xn; i++) { D[i * W] = xi === 0 ? 0 : D[(i - 1) * W] - gapCost(X[xi + i - 1].c); T[i * W] = 1; }
      for (let j = 1; j <= hn; j++) { D[j] = 0; T[j] = 2; }   // heard before the passage (isti'adha, a run-up): free
      for (let i = 1; i <= xn; i++) {
        const e = X[xi + i - 1].c;
        for (let j = 1; j <= hn; j++) {
          const h = H[hi + j - 1].p, c = subCost(e, h);
          let b = D[(i - 1) * W + j - 1] + (c === 0 ? 1 : -c), t = 0;
          const u = D[(i - 1) * W + j] - gapCost(e); if (u > b) { b = u; t = 1; }
          const l = D[i * W + j - 1] - gapCost(h); if (l > b) { b = l; t = 2; }
          D[i * W + j] = b; T[i * W + j] = t;
        }
      }
      const lastWin = xi + xn >= X.length || hi + hn >= H.length;
      let bi = xn, bj = 0, best = -Infinity;
      for (let j = 0; j <= hn; j++) if (D[xn * W + j] > best) { best = D[xn * W + j]; bj = j; }
      if (lastWin) for (let i = 0; i <= xn; i++) if (D[i * W + hn] > best) { best = D[i * W + hn]; bi = i; bj = hn; }
      const path = []; let i = bi, j = bj;
      while (i > 0 || j > 0) {
        const t = i === 0 ? 2 : j === 0 ? 1 : T[i * W + j];
        if (t === 0) { path.push([xi + i - 1, hi + j - 1]); i--; j--; }
        else if (t === 1) { path.push([xi + i - 1, -1]); i--; }
        else { path.push([-1, hi + j - 1]); j--; }
      }
      path.reverse();
      if (lastWin) { out.push(...path); break; }
      const lim = xi + Math.floor(xn * 0.75); let cut = -1;
      for (let k = 0; k < path.length; k++) if (path[k][0] >= 0 && path[k][1] >= 0 && path[k][0] < lim) cut = k;
      if (cut < 0) break;
      out.push(...path.slice(0, cut + 1));
      xi = path[cut][0] + 1; hi = path[cut][1] + 1;
    }
    return out;
  }

  /* Obligatory madds held too short (tajweed mode): muttasil (a madd before a hamza in the same word, 4-5 counts) and
     lazim (a madd before a doubled letter, 6 counts). The timing head places the held part loosely (in أُو۟لَـٰٓئِكَ it
     labels the hold as the kasra after the hamza), so the whole stretch is measured: from the madd's onset to the onset
     of the letter after the hamza's haraka (muttasil) or to the haraka after the doubled letter (lazim). Munfasil and
     aarid are left alone: reading them short is allowed. Returns Map(x -> [errorClass, score]). */
  function madds(X, H, A, F, C) {
    const out = new Map(); if (!F.tim.size) return out;
    const run = new Map();   // x -> [first, last] 20 ms frame of its timing run nearest its spike
    for (const [x, h] of A) {
      if (x < 0 || h < 0 || X[x].c !== H[h].p) continue;
      const id = ID[X[x].c], mid = H[h].start + H[h].end + 1; let f0 = null;
      for (let d = 0; d <= 10 && f0 == null; d++) { if (F.tim.get(mid - d) === id) f0 = mid - d; else if (F.tim.get(mid + d) === id) f0 = mid + d; }
      if (f0 == null) continue;
      let a = f0, b = f0; while (F.tim.get(a - 1) === id) a--; while (F.tim.get(b + 1) === id) b++;
      run.set(x, [a, b]);
    }
    const sv = [];
    run.forEach(([a, b], x) => { const t = X[x]; if (SV.includes(t.c) && t.k > 0 && t.k < t.wl - 1) sv.push(b - a + 1); });
    if (sv.length < 6) return out;   // too little heard to know the reader's pace
    sv.sort((p, q) => p - q); const base = sv[sv.length >> 1];
    const on = x => run.has(x) ? run.get(x)[0] : null, off = x => run.has(x) ? run.get(x)[1] : null;
    run.forEach(([a], x) => {
      const t = X[x], same = d => X[x + d] && X[x + d].ayah === t.ayah && X[x + d].word === t.word;
      if (!LV.includes(t.c) || !same(2)) return;
      let b = null, min = 0, c = '';
      if (t.md === 3 && X[x + 1].c === 'ء') { b = same(3) ? on(x + 3) : t.last ? null : off(x + 2); min = C.muttasilMin; c = 'tajweed_madd_muttasil'; }
      else if (t.md === 4 && X[x + 1].gem) { b = on(x + 2); min = C.lazimMin; c = 'tajweed_madd_lazim'; }
      if (b == null || b <= a) return;
      const rel = (b - a) / base;
      if (rel < min) out.set(x, [c, 1 - rel / min]);
    });
    return out;
  }

  /* evid: session.evidence(); ref: see expected(); skip: Set of "ayah:word" Tilawa already flagged as a wrong or missed
     word. cfg.tajweed: also the noon and meem rules (ikhfa, iqlab, idgham, ghunnah). The model has no ghunnah,
     qalqalah or tafkheem output, but the reference spells the rules out (ikhfa as ں, iqlab as م, idgham as the next letter
     doubled with a held ghunnah), so a noon said clearly where the rule hides or merges it shows in what was heard.
     Also the obligatory madds held too short (see madds()).
     Returns [{errorClass, ayah, word, k (token in the word), expected, observed, score}] in reading order. */
  function check(evid, ref, s, from, to, skip, cfg) {
    const C = Object.assign({}, CFG, cfg || {}), F = frames(evid);
    const H = evid.flatMap(e => e.phonemes).filter(p => p.p !== '|');
    const X = expected(ref, s, from, to);
    if (!H.length || !X.length) return [];
    const A = align(X, H);
    // Word coverage: a word counts as recited when most of its tokens matched
    const hit = {}, tot = {};
    A.forEach(([x, h]) => { if (x < 0) return; const k = X[x].ayah + ':' + X[x].word; tot[k] = (tot[k] || 0) + 1; if (h >= 0 && X[x].c === H[h].p) hit[k] = (hit[k] || 0) + 1; });
    const said = k => (hit[k] || 0) >= Math.max(2, 0.6 * tot[k]);
    const issues = [], seen = new Set();
    const add = (t, c, o, score) => {
      const key = t.ayah + ':' + t.word; if (skip && skip.has(key) || !said(key)) return;
      if (seen.has(key + c)) return; seen.add(key + c);
      issues.push({ errorClass: c, ayah: t.ayah, word: t.word, k: t.k, expected: t.c, observed: o, score: +score.toFixed(2) });
    };
    const T = !!C.tajweed, M = T && madds(X, H, A, F, C), nextC = x => { for (let y = x + 1; y < X.length; y++) if (!isV(X[y].c)) return X[y].c; return ''; };
    const nasalRule = (t, x) => t.c === 'ں' ? 'tajweed_ikhfa' : t.c === 'م' && t.gh === 2 && nextC(x) === 'ب' && !t.gem ? 'tajweed_iqlab' : '';
    for (let n = 0; n < A.length; n++) {
      const [x, h] = A[n];
      if (x < 0) {   // heard but not expected: in tajweed mode, a noon said before a letter the rule merges it into (idgham)
        let q = n + 1; while (q < A.length && A[q][0] < 0) q++;
        const nx = q < A.length ? X[A[q][0]] : null, pv = q < A.length && A[q][0] > 0 ? X[A[q][0] - 1] : null;
        if (T && H[h].p === 'ن' && nx && pv && nx.k === 0 && nx.gem && 'لر'.includes(nx.c) && pv.word !== nx.word && pv.ayah === nx.ayah) {
          const hp = H[h]; add(pv, 'tajweed_idgham', 'ن', peak(F, hp.start - 1, hp.end + 1, 'ن'));
        }
        continue;
      }
      const t = X[x], final = t.k === t.wl - 1, nearEnd = t.k >= t.wl - 2;
      if (final && isV(t.c)) continue;   // case endings: waqf drops them, tanween turns into a madd
      if (t.last && nearEnd) continue;    // the verse's last word is read in its pausal form
      if (t.word === 1 && t.k < 2 && X[x - t.k].c === 'ء' && t.ayah > from) continue;   // hamzat al-wasl joined to the verse before
      if (t.word === 1 && t.k === 0) continue;   // a verse's first sound, straight after a breath or a join, is the least clear
      if (h < 0) {   // nothing heard for it: a letter, haraka or madd left out, if the model barely saw it between its neighbours
        let p = n - 1, q = n + 1;
        while (p >= 0 && A[p][1] < 0) p--;
        while (q < A.length && A[q][1] < 0) q++;
        if (p < 0 || q >= A.length || t.c === 'ں') continue;   // the ikhfa nasal is often faint even when read right
        const pe = peak(F, H[A[p][1]].end, H[A[q][1]].start, t.c);
        if (pe > (isV(t.c) ? C.delVMax : C.delMax)) continue;
        add(t, SV.includes(t.c) ? 'short_vowel' : LV.includes(t.c) ? 'madd_natural' : 'missing_letter', '', 1 - pe);
        continue;
      }
      const hp = H[h], a = hp.start - 1, b = hp.end + 1;
      /* Idgham: the noon (or tanween) at the end of the word before is merged into this letter. A noon said clearly
         there is often too short for the model to name, but it shows as noon probability in the gap before the letter.
         Only into ل and ر (without ghunnah): into ي و م ن the ghunnah stays and sounds like a noon to the model
         (every reciter was flagged at وَٰحِدَةٍ وَخَلَقَ, 4:1). */
      if (T && t.k === 0 && t.gem && 'لر'.includes(t.c) && x > 0 && X[x - 1].ayah === t.ayah && X[x - 1].word !== t.word) {
        let p = n - 1; while (p >= 0 && A[p][1] < 0) p--;
        if (p >= 0) { const g = peak(F, H[A[p][1]].end + 1, hp.start - 1, 'ن');
          if (g >= C.cSoftMin) { add(X[x - 1], 'tajweed_idgham', 'ن', g); } }
      }
      if (hp.p !== t.c) {
        const ph = peak(F, a, b, hp.p), pe = peak(F, a, b, t.c);
        const ve = isV(t.c), vh = isV(hp.p);
        if (ve && vh ? ph - pe < C.margin || pe > C.expMax : ph - pe < C.cMargin || pe > C.cExpMax) continue;
        // A short vowel heard long is left alone: silah, waqf and recitation styles lengthen vowels legitimately. So are
        // the nasal letters, whose sound tajweed itself changes (ikhfa, iqlab: م ن ں).
        if (ve && vh) { if (qual(t.c) !== qual(hp.p)) add(t, 'short_vowel', hp.p, ph - pe); else if (LV.includes(t.c)) add(t, 'madd_natural', hp.p, ph - pe); }
        else if (!ve && !vh && NAS.includes(t.c) && NAS.includes(hp.p)) { const r = T && hp.p === 'ن' && nasalRule(t, x); if (r) add(t, r, hp.p, ph - pe); }
        else if (!ve && !vh) add(t, PAIR[t.c + hp.p] || 'wrong_letter', hp.p, ph - pe);
        continue;
      }
      /* Same token, but a strong second guess. The model learned from correct recitation, so on a phone mic or a less
         practised voice it leans toward the vowel the verse has: a damma said for a fatha can come out as "fatha 0.52,
         damma 0.39". A different vowel (or, for a madd, its short form) that close is reported. */
      if (isV(t.c)) {
        const pe = peak(F, a, b, t.c);
        let best = 0, o = '';
        for (const q of 'aiu') if (q !== qual(t.c)) { const p = Math.max(peak(F, a, b, q), peak(F, a, b, q.toUpperCase())); if (p > best) { best = p; o = q; } }
        if (best >= C.softMin && best >= C.softRatio * pe) { add(t, 'short_vowel', o, best); continue; }
        if (LV.includes(t.c)) { const p = peak(F, a, b, qual(t.c)); if (p >= C.softMin && p >= C.softRatio * pe) { add(t, 'madd_natural', qual(t.c), p); continue; } }
      }
      /* The same for the look-alike letters: a learner's ʿayn said as a hamza mostly still decodes as ʿayn (the model
         leans toward the verse), with the hamza close behind. */
      if (!isV(t.c) && PART[t.c]) {
        const pe = peak(F, a, b, t.c); let best = 0, o = '';
        for (const q of PART[t.c]) { const p = peak(F, a, b, q); if (p > best) { best = p; o = q; } }
        if (best >= C.cSoftMin && best >= C.cSoftRatio * pe && pe <= C.cSoftExpMax) { add(t, PAIR[t.c + o], o, best); continue; }
      }
      if (M && M.has(x)) { add(t, M.get(x)[0], qual(t.c), M.get(x)[1]); continue; }
      if (T && !isV(t.c)) {
        const r = nasalRule(t, x);
        if (r) { const pe = peak(F, a, b, t.c), p = peak(F, a, b, 'ن'); if (p >= C.cSoftMin && p >= C.cSoftRatio * pe && pe <= C.cSoftExpMax) { add(t, r, 'ن', p); continue; } }
      }
      // Same token: the shadda. (A madd cut short is heard as the short vowel, so it is a substitution above; the
      // timing head's spans don't measure vowel length reliably, so durations are not judged.)
      // a word's first letter only when joined (ٱلرَّحْمَـٰنِ after a word); not و ي merged from a noon before them: that
      // idgham keeps the ghunnah and the gem head doesn't hear it as doubled (every reciter flagged at 4:1 وَخَلَقَ)
      if (t.gem && !isV(t.c) && (t.k > 0 || t.word > 1) && !(t.k === 0 && t.gh === 2 && 'وي'.includes(t.c))) {
        let g = 0; for (let f = hp.start * 2 - 4; f <= hp.end * 2 + 5; f++) g = Math.max(g, F.gem.get(f) || 0);
        if (F.gem.size && g < C.gemMax) add(t, T && t.gh === 2 ? ('نم'.includes(t.c) ? 'tajweed_ghunnah' : 'tajweed_idgham') : 'missing_shadda', t.c, g);
      }
    }
    issues.sort((p, q) => p.ayah - q.ayah || p.word - q.word);
    return issues;
  }
  window.NoorPron = { check, CFG };
})();

// ==UserScript==
// @name         FC27 Transferliste – Preis- & Profit-Tool
// @namespace    fc27-preis-tool
// @version      2.75.0
// @description  SBC-Solver, Trading-Finder, Snipe-Tastenkürzel und Preis-/Profit-Anzeige. Zeigt für deine Transferliste Startpreis, Sofortkauf, Verkaufspreis, Netto-Profit (nach 5 % EA-Steuer) und Futbin-Marktpreise.
// @match        https://www.ea.com/*ultimate-team/web-app*
// @match        https://ea.com/*ultimate-team/web-app*
// @match        https://*.ea.com/*ultimate-team/web-app*
// @grant        GM_xmlhttpRequest
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_addStyle
// @grant        unsafeWindow
// @connect      futbin.com
// @connect      www.futbin.com
// @connect      ntfy.sh
// @connect      api.github.com
// @run-at       document-idle
// @homepageURL  https://github.com/windowsfenster226/fc27-tool
// @updateURL    https://raw.githubusercontent.com/windowsfenster226/fc27-tool/main/fc27-preis-tool.user.js
// @downloadURL  https://raw.githubusercontent.com/windowsfenster226/fc27-tool/main/fc27-preis-tool.user.js
// ==/UserScript==

(function () {
  'use strict';

  const W = unsafeWindow;
  const TOOL_VERSION = (typeof GM_info !== 'undefined' && GM_info.script && GM_info.script.version) || '?';

// ==========================================================================
// SBC-Solver-Kern (reine Logik, keine EA-/DOM-Zugriffe)
// Anforderungen dekodieren · Teambewertung · Chemie (FC27) · heuristische Suche
// Datenformat der Anforderungen (elgReq) laut dokumentierter FC27-Web-App-Aufzeichnung
// aus dem MIT-lizenzierten Projekt "fut-squad-lab" (B. S. Knudsen) – Code hier ist eigenständig.
// ==========================================================================
const SBC = (function () {
  'use strict';

  // --- EA-Schlüssel (Fallback, falls window.SBCEligibilityKey fehlt) ---
  const KEY_FALLBACK = {
    0: 'TEAM_STAR_RATING', 2: 'PLAYER_COUNT', 3: 'PLAYER_QUALITY', 4: 'SAME_NATION_COUNT',
    5: 'SAME_LEAGUE_COUNT', 6: 'SAME_CLUB_COUNT', 7: 'NATION_COUNT', 8: 'LEAGUE_COUNT',
    9: 'CLUB_COUNT', 10: 'NATION_ID', 11: 'LEAGUE_ID', 12: 'CLUB_ID', 13: 'SCOPE',
    15: 'LEGEND_COUNT', 16: 'NUM_TROPHY_REQUIRED', 17: 'PLAYER_LEVEL', 18: 'PLAYER_RARITY',
    19: 'TEAM_RATING_1_TO_100', 21: 'PLAYER_COUNT_COMBINED', 25: 'PLAYER_RARITY_GROUP',
    26: 'PLAYER_MIN_OVR', 27: 'PLAYER_EXACT_OVR', 28: 'PLAYER_MAX_OVR',
    30: 'FIRST_OWNER_PLAYERS_COUNT', 33: 'PLAYER_TRADABILITY', 35: 'CHEMISTRY_POINTS',
    36: 'ALL_PLAYERS_CHEMISTRY_POINTS',
  };
  const SCOPE = { 0: 'MIN', 1: 'MAX', 2: 'EXACT', 3: 'RANGE' };

  // Spielerbezogene Filter (zusammen mit PLAYER_COUNT: "mind. X Spieler mit …")
  const MATCH = {
    NATION_ID: { field: 'nationId', label: 'aus Nation' },
    LEAGUE_ID: { field: 'leagueId', label: 'aus Liga' },
    CLUB_ID: { field: 'clubId', label: 'aus Verein' },
    PLAYER_LEVEL: { field: 'level', label: 'Qualität' },
    PLAYER_RARITY: { field: 'rarity', label: 'Seltenheit' },
    PLAYER_MIN_OVR: { field: 'minOvr', label: 'Rating mind.' },
    PLAYER_EXACT_OVR: { field: 'exactOvr', label: 'Rating genau' },
    PLAYER_MAX_OVR: { field: 'maxOvr', label: 'Rating max.' },
    PLAYER_TRADABILITY: { field: 'tradability', label: 'Handelbarkeit' },
    PLAYER_RARITY_GROUP: { field: 'rarityGroup', label: 'Kartengruppe' },
  };
  const LEVEL_NAME = { 1: 'Bronze', 2: 'Silber', 3: 'Gold' };

  // Formationen: Slot-Positionen in Payload-Reihenfolge (nur verifizierte Codes;
  // bevorzugt werden die Positionen direkt aus EAs Squad gelesen)
  const FORMATIONS = {
    f343: ['GK', 'LB', 'CB', 'CB', 'RB', 'CM', 'CM', 'CM', 'LW', 'ST', 'RW'],
    f442: ['GK', 'LB', 'CB', 'CB', 'RB', 'LM', 'CM', 'CM', 'RM', 'ST', 'ST'],
    f4141: ['GK', 'LB', 'CB', 'CB', 'RB', 'CDM', 'LM', 'CM', 'CM', 'RM', 'ST'],
    f451: ['GK', 'LB', 'CB', 'CB', 'RB', 'LM', 'CM', 'CM', 'CM', 'RM', 'ST'],
    f532: ['GK', 'LB', 'CB', 'CB', 'CB', 'RB', 'CM', 'CM', 'CM', 'ST', 'ST'],
    f5212: ['GK', 'LB', 'CB', 'CB', 'CB', 'RB', 'CDM', 'CDM', 'CAM', 'ST', 'ST'],
    f3142: ['GK', 'CB', 'CB', 'CB', 'CDM', 'LM', 'CM', 'CM', 'RM', 'ST', 'ST'],
  };

  // EA-Positions-IDs -> allgemeine Position
  const POS_BY_ID = ['GK', 'CB', 'RWB', 'RB', 'CB', 'CB', 'CB', 'LB', 'LWB', 'CDM', 'CDM', 'CDM', 'RM',
    'CM', 'CM', 'CM', 'LM', 'CAM', 'CAM', 'CAM', 'CF', 'CF', 'CF', 'RW', 'ST', 'ST', 'ST', 'LW'];
  const POS_ALIAS = { RCB: 'CB', LCB: 'CB', SW: 'CB', RDM: 'CDM', LDM: 'CDM', RCM: 'CM', LCM: 'CM',
    RAM: 'CAM', LAM: 'CAM', RF: 'CF', LF: 'CF', RS: 'ST', LS: 'ST' };
  function normPos(p) {
    if (p == null) return null;
    if (typeof p === 'number') return POS_BY_ID[p] || null;
    const s = String(p).toUpperCase().trim();
    if (/^\d+$/.test(s)) return POS_BY_ID[+s] || null;
    return POS_ALIAS[s] || s;
  }

  const ICON_LEAGUE = 2118;
  const ICON_RARITY = 12;
  const HERO_RARITIES = new Set([72]);
  const levelOf = (rating) => (rating >= 75 ? 3 : rating >= 65 ? 2 : 1);

  // ---------- Anforderungen dekodieren ----------
  function keyName(key, liveEnum) {
    if (liveEnum && typeof liveEnum[key] === 'string') return liveEnum[key];
    return KEY_FALLBACK[key] || `KEY_${key}`;
  }

  // EA benutzt für dieselbe Anforderung teils andere Namen – auf einen Namen vereinheitlichen
  const ALIAS = {
    PLAYER_OVERALL_RATING_MIN: 'PLAYER_MIN_OVR', PLAYER_OVERALL_RATING_MAX: 'PLAYER_MAX_OVR',
    PLAYER_OVERALL_RATING_EXACT: 'PLAYER_EXACT_OVR', PLAYER_OVR_MIN: 'PLAYER_MIN_OVR', PLAYER_OVR_MAX: 'PLAYER_MAX_OVR',
    TEAM_RATING: 'TEAM_RATING_1_TO_100', TEAM_CHEMISTRY: 'CHEMISTRY_POINTS',
  };
  const KNOWN_NAMES = new Set([...Object.values(KEY_FALLBACK), ...Object.keys(MATCH)]);
  function canonical(e, liveEnum) {
    let n = typeof e.type === 'string' && e.type ? e.type : keyName(e.eligibilityKey, liveEnum);
    if (ALIAS[n]) n = ALIAS[n];
    if (!KNOWN_NAMES.has(n) && KEY_FALLBACK[e.eligibilityKey]) n = KEY_FALLBACK[e.eligibilityKey];
    return n;
  }

  function decodeRequirements(elgReq, liveEnum) {
    const slots = new Map();
    for (const e of elgReq || []) {
      if (!e || typeof e !== 'object') continue;
      const slot = e.eligibilitySlot ?? 0;
      const name = canonical(e, liveEnum);
      if (!slots.has(slot)) slots.set(slot, []);
      slots.get(slot).push({ name, value: e.eligibilityValue, count: e.count, label: e.label });
    }
    const constraints = [];
    const unsupported = [];
    for (const [slot, entries] of [...slots.entries()].sort((a, b) => a[0] - b[0])) {
      const scopeEntry = entries.find((x) => x.name === 'SCOPE');
      const scope = scopeEntry ? SCOPE[scopeEntry.value] || 'MIN' : 'MIN';
      const rest = entries.filter((x) => x.name !== 'SCOPE');
      const count = rest.find((x) => x.name === 'PLAYER_COUNT' || x.name === 'PLAYER_COUNT_COMBINED');
      const matches = rest.filter((x) => MATCH[x.name]);
      const scalars = rest.filter((x) => x !== count && !MATCH[x.name]);
      if (count || matches.length) {
        if (!matches.length) {
          const c = { id: slot, kind: 'SQUAD_SIZE', value: count.value, scope };
          // weitere, unbekannte Angaben im selben Block -> nicht raten, sondern markieren
          if (scalars.length) { c.unsupported = true; c.extra = scalars.map((x) => `${x.name}=${x.value}`).join(', '); unsupported.push(c); }
          constraints.push(c);
          continue;
        }
        const m = MATCH[matches[0].name];
        const n = count ? (count.value > 0 ? count.value : count.count) : 11;
        const values = matches.map((x) => x.value);
        const c = { id: slot, kind: 'COUNT', field: m.field, fieldName: matches[0].name, values, n, scope };
        if (m.field === 'rarityGroup') { c.unsupported = true; unsupported.push(c); }
        constraints.push(c);
        continue;
      }
      for (const s of scalars) {
        const c = { id: slot, kind: s.name, value: s.value, scope, label: s.label };
        const known = ['TEAM_RATING_1_TO_100', 'CHEMISTRY_POINTS', 'ALL_PLAYERS_CHEMISTRY_POINTS',
          'PLAYER_QUALITY', 'SAME_NATION_COUNT', 'SAME_LEAGUE_COUNT', 'SAME_CLUB_COUNT',
          'NATION_COUNT', 'LEAGUE_COUNT', 'CLUB_COUNT', 'LEGEND_COUNT', 'FIRST_OWNER_PLAYERS_COUNT'];
        if (!known.includes(s.name)) { c.unsupported = true; unsupported.push(c); }
        constraints.push(c);
      }
    }
    return { constraints, unsupported };
  }

  const scopeWord = (scope) => (scope === 'MAX' ? 'max.' : scope === 'EXACT' ? 'genau' : 'mind.');

  function describe(c, names = {}) {
    const nm = (field, v) => (names[field] && names[field][v]) || `#${v}`;
    switch (c.kind) {
      case 'SQUAD_SIZE': return c.extra ? `${scopeWord(c.scope)} ${c.value} Spieler – ${c.extra}` : `Spieler im Team: ${scopeWord(c.scope)} ${c.value}`;
      case 'TEAM_RATING_1_TO_100': return `Teambewertung: ${scopeWord(c.scope)} ${c.value}`;
      case 'CHEMISTRY_POINTS': return `Chemie gesamt: ${scopeWord(c.scope)} ${c.value}`;
      case 'ALL_PLAYERS_CHEMISTRY_POINTS': return `Chemie pro Spieler: ${scopeWord(c.scope)} ${c.value}`;
      case 'PLAYER_QUALITY': return `Spielerqualität: ${c.scope === 'MAX' ? 'max.' : c.scope === 'EXACT' ? 'genau' : 'mind.'} ${LEVEL_NAME[c.value] || c.value}`;
      case 'SAME_NATION_COUNT': return `Spieler derselben Nation: ${scopeWord(c.scope)} ${c.value}`;
      case 'SAME_LEAGUE_COUNT': return `Spieler derselben Liga: ${scopeWord(c.scope)} ${c.value}`;
      case 'SAME_CLUB_COUNT': return `Spieler desselben Vereins: ${scopeWord(c.scope)} ${c.value}`;
      case 'NATION_COUNT': return `Nationen: ${scopeWord(c.scope)} ${c.value}`;
      case 'LEAGUE_COUNT': return `Ligen: ${scopeWord(c.scope)} ${c.value}`;
      case 'CLUB_COUNT': return `Vereine: ${scopeWord(c.scope)} ${c.value}`;
      case 'LEGEND_COUNT': return `Icons: ${scopeWord(c.scope)} ${c.value}`;
      case 'FIRST_OWNER_PLAYERS_COUNT': return `Spieler aus erster Hand: ${scopeWord(c.scope)} ${c.value}`;
      case 'COUNT': {
        const v = c.values.map((x) => {
          if (c.field === 'level') return LEVEL_NAME[x] || x;
          if (c.field === 'rarity') return x === 1 ? 'Selten' : x === 0 ? 'Gewöhnlich' : `Seltenheit ${x}`;
          if (c.field === 'tradability') return x === 1 ? 'nicht handelbar' : 'handelbar';
          if (c.field === 'minOvr' || c.field === 'exactOvr' || c.field === 'maxOvr') return x;
          return nm(c.field, x);
        }).join(' / ');
        const what = MATCH[c.fieldName] ? MATCH[c.fieldName].label : c.fieldName;
        return `${scopeWord(c.scope)} ${c.n} Spieler – ${what}: ${v}`;
      }
      default: return `${c.kind}: ${scopeWord(c.scope)} ${c.value}`;
    }
  }

  // ---------- Teambewertung (EA-Formel) ----------
  function teamRatingRaw(ratings) {
    const r = ratings.slice(0, 11);
    while (r.length < 11) r.push(0);
    const sum = r.reduce((a, b) => a + b, 0);
    const mean = sum / 11;
    const total = r.reduce((a, x) => a + (x <= mean ? x : 2 * x - mean), 0);
    return Math.round((total / 11) * 100) / 100;
  }
  function teamRating(ratings) {
    const raw = teamRatingRaw(ratings);
    const base = Math.floor(raw);
    return raw - base >= 0.96 - 1e-9 ? base + 1 : base;
  }

  // ---------- Chemie (FC27-Regeln) ----------
  const CLUB_T = [[7, 3], [4, 2], [2, 1]];
  const LEAGUE_T = [[8, 3], [5, 2], [3, 1]];
  const NATION_T = [[8, 3], [5, 2], [2, 1]];
  const pts = (n, table) => { for (const [need, p] of table) if (n >= need) return p; return 0; };
  const isIcon = (p) => p.rarity === ICON_RARITY || p.leagueId === ICON_LEAGUE;
  const isHero = (p) => HERO_RARITIES.has(p.rarity);

  // players: Array (Länge = Slots) von Spielerobjekten oder null; positions: Slot-Positionen (oder null = unbekannt)
  function chemistry(players, positions) {
    const inPos = players.map((p, i) => {
      if (!p) return false;
      const slot = positions && positions[i];
      if (!slot) return true;
      return (p.positions || []).includes(slot);
    });
    const club = new Map(), league = new Map(), nation = new Map();
    const add = (m, k, n = 1) => { if (k == null) return; m.set(k, (m.get(k) || 0) + n); };
    const leaguesPresent = new Set();
    players.forEach((p, i) => {
      if (!p || !inPos[i]) return;
      if (isIcon(p)) { add(nation, p.nationId, 1); return; }
      if (isHero(p)) { add(league, p.leagueId, 1); add(nation, p.nationId, 1); leaguesPresent.add(p.leagueId); return; }
      add(club, p.clubId); add(league, p.leagueId); add(nation, p.nationId);
      leaguesPresent.add(p.leagueId);
    });
    const iconCount = players.filter((p, i) => p && inPos[i] && isIcon(p)).length;
    if (iconCount) for (const l of leaguesPresent) add(league, l, iconCount);
    const per = players.map((p, i) => {
      if (!p || !inPos[i]) return 0;
      if (isIcon(p) || isHero(p)) return 3;
      return Math.min(3, pts(club.get(p.clubId) || 0, CLUB_T) + pts(league.get(p.leagueId) || 0, LEAGUE_T) +
        pts(nation.get(p.nationId) || 0, NATION_T));
    });
    return { per, total: per.reduce((a, b) => a + b, 0), inPos };
  }

  // ---------- Bewertung einer Aufstellung ----------
  function cmpScope(val, target, scope) {
    // gibt Fehlbetrag (0 = erfüllt) zurück
    if (scope === 'MAX') return Math.max(0, val - target);
    if (scope === 'EXACT') return Math.abs(val - target);
    return Math.max(0, target - val);
  }

  function matchesValue(p, field, values) {
    switch (field) {
      case 'nationId': return values.includes(p.nationId);
      case 'leagueId': return values.includes(p.leagueId);
      case 'clubId': return values.includes(p.clubId);
      case 'level': return values.includes(levelOf(p.rating));
      case 'rarity': return values.some((v) => (v === 1 ? p.rarity >= 1 : v === 0 ? p.rarity === 0 : p.rarity === v));
      case 'minOvr': return values.some((v) => p.rating >= v);
      case 'exactOvr': return values.includes(p.rating);
      case 'maxOvr': return values.some((v) => p.rating <= v);
      case 'tradability': return values.some((v) => (v === 1 ? p.untradeable : !p.untradeable));
      default: return true;
    }
  }

  function groupSizes(players, key) {
    const m = new Map();
    for (const p of players) if (p && p[key] != null) m.set(p[key], (m.get(p[key]) || 0) + 1);
    return m;
  }

  function evaluate(players, positions, constraints) {
    const present = players.filter(Boolean);
    const ratings = players.map((p) => (p ? p.rating : 0));
    const rRaw = teamRatingRaw(ratings);
    const rating = teamRating(ratings);
    const chem = chemistry(players, positions);
    const results = [];
    let penalty = 0;
    for (const c of constraints) {
      if (c.unsupported) { results.push({ c, ok: null, miss: 0 }); continue; }
      let miss = 0, val = null;
      switch (c.kind) {
        case 'SQUAD_SIZE': val = present.length; miss = cmpScope(val, c.value, c.scope); break;
        case 'TEAM_RATING_1_TO_100': val = rating;
          miss = c.scope === 'MAX' ? Math.max(0, rating - c.value) : Math.max(0, c.value - rRaw);
          if (c.scope !== 'MAX' && rating >= c.value) miss = 0;
          break;
        case 'CHEMISTRY_POINTS': val = chem.total; miss = cmpScope(val, c.value, c.scope); break;
        case 'ALL_PLAYERS_CHEMISTRY_POINTS':
          miss = chem.per.reduce((a, x, i) => a + (players[i] ? Math.max(0, c.value - x) : 0), 0);
          val = Math.min(...chem.per.filter((x, i) => players[i]));
          break;
        case 'PLAYER_QUALITY': {
          const lv = present.map((p) => levelOf(p.rating));
          miss = lv.reduce((a, l) => a + cmpScope(l, c.value, c.scope), 0);
          val = c.scope === 'MAX' ? Math.max(...lv) : Math.min(...lv);
          break;
        }
        case 'SAME_NATION_COUNT': case 'SAME_LEAGUE_COUNT': case 'SAME_CLUB_COUNT': {
          const key = c.kind === 'SAME_NATION_COUNT' ? 'nationId' : c.kind === 'SAME_LEAGUE_COUNT' ? 'leagueId' : 'clubId';
          const sizes = [...groupSizes(present, key).values()];
          val = sizes.length ? Math.max(...sizes) : 0;
          miss = c.scope === 'MAX' ? sizes.reduce((a, s) => a + Math.max(0, s - c.value), 0) : cmpScope(val, c.value, c.scope);
          break;
        }
        case 'NATION_COUNT': case 'LEAGUE_COUNT': case 'CLUB_COUNT': {
          const key = c.kind === 'NATION_COUNT' ? 'nationId' : c.kind === 'LEAGUE_COUNT' ? 'leagueId' : 'clubId';
          val = groupSizes(present, key).size; miss = cmpScope(val, c.value, c.scope); break;
        }
        case 'LEGEND_COUNT': val = present.filter(isIcon).length; miss = cmpScope(val, c.value, c.scope); break;
        case 'FIRST_OWNER_PLAYERS_COUNT': val = present.filter((p) => p.owners === 1).length; miss = cmpScope(val, c.value, c.scope); break;
        case 'COUNT': {
          val = present.filter((p) => matchesValue(p, c.field, c.values)).length;
          miss = cmpScope(val, c.n, c.scope); break;
        }
        default: break;
      }
      penalty += miss;
      results.push({ c, ok: miss === 0, miss, val });
    }
    // gleicher Spieler (assetId) darf nicht doppelt vorkommen
    const seen = new Set();
    let dup = 0;
    for (const p of present) { if (seen.has(p.assetId)) dup++; seen.add(p.assetId); }
    penalty += dup * 5;
    return { rating, ratingRaw: rRaw, chem, results, penalty, feasible: penalty === 0 };
  }

  // ---------- Suche ----------
  function solve(pool, slots, constraints, opts = {}) {
    const timeMs = opts.timeMs ?? 3000;
    const now = typeof performance !== 'undefined' ? () => performance.now() : () => Date.now();
    const t0 = now();
    const n = slots.length;
    const positions = slots.map((s) => s.position || null);
    const fixed = slots.map((s) => s.fixed || null);
    const open = slots.map((s, i) => i).filter((i) => !fixed[i] && !slots[i].blocked);
    const candAll = pool.filter((p) => !fixed.some((f) => f && f.assetId === p.assetId));
    if (candAll.length < open.length) return { error: `Zu wenige passende Spieler im Verein (${candAll.length}).` };

    // „Max. X Vereine/Ligen/Nationen“: pro Neustart nur Spieler aus X gewählten Gruppen nehmen –
    // zufällige Einzeltausche finden so eine Aufstellung sonst kaum
    const GKEY = { CLUB_COUNT: 'clubId', LEAGUE_COUNT: 'leagueId', NATION_COUNT: 'nationId' };
    const groupCons = constraints.filter((c) => !c.unsupported && GKEY[c.kind] && c.scope === 'MAX' && c.value > 0);
    function pickGroups() {
      let pl = candAll;
      for (const g of groupCons) {
        const key = GKEY[g.kind];
        const counts = new Map();
        pl.forEach((p) => counts.set(p[key], (counts.get(p[key]) || 0) + 1));
        const chosen = new Set(fixed.filter(Boolean).map((p) => p[key]));
        // Pflicht-Gruppen aus „mind. X Spieler aus Verein/Liga/Nation …“
        for (const c of constraints) {
          if (c.kind !== 'COUNT' || c.field !== key || c.scope === 'MAX') continue;
          if ([...chosen].some((v) => c.values.includes(v))) continue;
          const opts = c.values.filter((v) => counts.get(v));
          if (opts.length) chosen.add(opts[rnd(opts.length)]);
        }
        const rest = [...counts.entries()].filter(([k]) => !chosen.has(k)).sort((a, b) => b[1] - a[1]);
        while (chosen.size < g.value && rest.length) {
          const idx = Math.min(rest.length - 1, Math.floor(Math.pow(Math.random(), 2) * Math.min(rest.length, 14)));
          chosen.add(rest.splice(idx, 1)[0][0]);
        }
        const sub = pl.filter((p) => chosen.has(p[key]));
        if (sub.length >= open.length) pl = sub;
      }
      return pl;
    }
    let cand = candAll, byRating, cheapest;
    function usePool(pl) {
      cand = pl;
      byRating = [...cand].sort((a, b) => a.rating - b.rating || a.cost - b.cost);
      cheapest = [...cand].sort((a, b) => a.cost - b.cost);
    }
    usePool(candAll);
    const hasChem = constraints.some((c) => !c.unsupported && (c.kind === 'CHEMISTRY_POINTS' || c.kind === 'ALL_PLAYERS_CHEMISTRY_POINTS'));
    const W = 1e6;
    const score = (arr) => {
      const ev = evaluate(arr, positions, constraints);
      let cost = 0;
      for (const i of open) if (arr[i]) cost += arr[i].cost;
      return { s: cost + ev.penalty * W, cost, ev };
    };
    const rnd = (k) => Math.floor(Math.random() * k);
    const fitsPos = (p, i) => !positions[i] || (p.positions || []).includes(positions[i]);

    function initial() {
      const arr = fixed.slice();
      const used = new Set(fixed.filter(Boolean).map((p) => p.assetId));
      for (const i of open) {
        let pick = null;
        const src = cheapest.slice(0, Math.min(cheapest.length, 400));
        const pref = hasChem ? src.filter((p) => fitsPos(p, i)) : src;
        const list = pref.length ? pref : src;
        for (let t = 0; t < 40 && !pick; t++) {
          const p = list[rnd(Math.min(list.length, 60))];
          if (p && !used.has(p.assetId)) pick = p;
        }
        if (!pick) pick = cand.find((p) => !used.has(p.assetId));
        arr[i] = pick; used.add(pick.assetId);
      }
      return arr;
    }

    // Kandidaten, die eine verletzte Bedingung verbessern könnten
    function targeted(ev, i) {
      const bad = ev.results.filter((r) => r.ok === false);
      if (!bad.length || Math.random() < 0.35) return cand[rnd(cand.length)];
      const r = bad[rnd(bad.length)].c;
      if (r.kind === 'TEAM_RATING_1_TO_100') {
        const lo = byRating.findIndex((p) => p.rating >= r.value - 3);
        const from = lo < 0 ? byRating.length - 30 : lo;
        return byRating[Math.max(0, from + rnd(Math.max(1, Math.min(60, byRating.length - from))))];
      }
      if (r.kind === 'COUNT') {
        const m = cand.filter((p) => matchesValue(p, r.field, r.values));
        if (m.length && r.scope !== 'MAX') return m[rnd(m.length)];
      }
      if (r.kind === 'CHEMISTRY_POINTS' || r.kind === 'ALL_PLAYERS_CHEMISTRY_POINTS' || r.kind.startsWith('SAME_')) {
        // Spieler, die Nation/Liga/Verein mit bereits gesetzten teilen
        const other = ev.__arr.filter(Boolean);
        const ref = other[rnd(other.length)];
        const keys = ['clubId', 'leagueId', 'nationId'];
        const k = keys[rnd(3)];
        const m = cand.filter((p) => p[k] === ref[k] && fitsPos(p, i));
        if (m.length) return m[rnd(m.length)];
      }
      if (r.kind === 'PLAYER_QUALITY') {
        const m = cand.filter((p) => cmpScope(levelOf(p.rating), r.value, r.scope) === 0);
        if (m.length) return m[rnd(Math.min(m.length, 200))];
      }
      if (hasChem) { const m = cand.filter((p) => fitsPos(p, i)); if (m.length) return m[rnd(m.length)]; }
      return cand[rnd(cand.length)];
    }

    // Erklärung, wenn „max. X Gruppen“ mit den vorhandenen Spielern kaum machbar ist
    function groupHint() {
      // zu wenige Spieler für eine „mind. X Spieler aus/mit …“-Bedingung?
      for (const c of constraints) {
        if (c.unsupported || c.kind !== 'COUNT' || c.scope === 'MAX') continue;
        const have = candAll.filter((p) => matchesValue(p, c.field, c.values)).length + fixed.filter((p) => p && matchesValue(p, c.field, c.values)).length;
        if (have < c.n) return `„${describe(c)}“: Du hast nur ${have} passende${have === 1 ? 'n' : ''} Spieler verfügbar (aktive Mannschaft, Leihspieler und Neue Items zählen nicht). Tipp: „Konzept-Spieler“ einschalten oder einen passenden Spieler günstig kaufen.`;
      }
      for (const g of groupCons) {
        const key = GKEY[g.kind];
        const counts = new Map(); candAll.forEach((p) => counts.set(p[key], (counts.get(p[key]) || 0) + 1));
        const top = [...counts.values()].sort((a, b) => b - a).slice(0, g.value);
        const sum = top.reduce((a, b) => a + b, 0);
        const word = g.kind === 'CLUB_COUNT' ? 'Vereine' : g.kind === 'LEAGUE_COUNT' ? 'Ligen' : 'Nationen';
        if (sum < open.length + 4) return `Max. ${g.value} ${word}: Deine ${g.value} größten ${word} haben zusammen nur ${sum} verfügbare Spieler – für ${open.length} Plätze (mit passenden Positionen und Chemie) reicht das kaum. Tipp: „Konzept-Spieler“ einschalten oder günstige Spieler aus einem Verein kaufen.`;
      }
      return '';
    }
    let best = null, bestAny = null;
    let iters = 0, restarts = 0;
    // Ohne gültige Lösung bis zum Zeitlimit: automatisch bis zum 2,5-fachen weitersuchen
    const limit = () => (best ? timeMs : timeMs * 2.5);
    while (now() - t0 < limit()) {
      restarts++;
      // Neustart: abwechselnd frisch oder vom bisher besten Stand (leicht verändert) aus
      let cur;
      if (groupCons.length) usePool(restarts % 4 === 0 ? candAll : pickGroups());
      if (bestAny && restarts % 2 === 0) {
        cur = bestAny.players.slice();
        for (let k = 0; k < 3; k++) {
          const i = open[rnd(open.length)];
          const p = cand[rnd(cand.length)];
          if (!cur.some((q) => q && q.assetId === p.assetId)) cur[i] = p;
        }
      } else cur = initial();
      let cs = score(cur); cs.ev.__arr = cur;
      let temp = 1;
      const restartBudget = Math.max(400, timeMs / 6);
      const rt0 = now();
      while (now() - rt0 < restartBudget && now() - t0 < limit()) {
        iters++;
        const next = cur.slice();
        const mv = Math.random();
        if (mv < 0.2 && open.length > 1) {
          const a = open[rnd(open.length)], b = open[rnd(open.length)];
          [next[a], next[b]] = [next[b], next[a]];
        } else {
          const i = open[rnd(open.length)];
          const p = targeted(cs.ev, i);
          if (!p || next.some((q) => q && q.assetId === p.assetId)) continue;
          next[i] = p;
        }
        const ns = score(next); ns.ev.__arr = next;
        const d = ns.s - cs.s;
        const dp = ns.ev.penalty - cs.ev.penalty;
        // Kosten-Verschlechterung gelegentlich erlauben; kleine Regel-Verschlechterung selten erlauben,
        // damit die Suche aus Sackgassen herausfindet (v. a. bei Chemie)
        const accept = d <= 0 || (dp <= 0 && Math.random() < Math.exp(-d / (temp * 500))) || (dp > 0 && dp <= 2 && Math.random() < 0.03 * temp);
        if (accept) { cur = next; cs = ns; }
        if (!bestAny || cs.ev.penalty < bestAny.pen || (cs.ev.penalty === bestAny.pen && cs.cost < bestAny.cost)) bestAny = { players: cur.slice(), pen: cs.ev.penalty, cost: cs.cost };
        temp *= 0.9995;
        if (cs.ev.feasible && (!best || cs.cost < best.cost)) best = { players: cur.slice(), cost: cs.cost, ev: cs.ev };
      }
      if (!best && restarts > (groupCons.length ? 400 : 50)) break;
    }
    if (!best) {
      // bestes Nicht-Ergebnis zurückgeben (zur Anzeige, was fehlt) – die Aufstellung, die am wenigsten verletzt
      usePool(candAll);
      const cur = bestAny ? bestAny.players.slice() : initial();
      const cs = score(cur);
      return { players: cur, cost: cs.cost, ev: cs.ev, feasible: false, iters, restarts, positions, hint: groupHint() };
    }
    return { ...best, feasible: true, iters, restarts, positions };
  }

  // ---------- Günstigste Rating-Kombination für eine Teambewertung ----------
  // prices: { rating: preis } ; fixed: bereits vorhandene Ratings (z. B. eigene Spieler)
  function cheapestCombo(prices, target, n = 11, fixed = []) {
    const rs = Object.keys(prices).map(Number).filter((r) => prices[r] > 0).sort((a, b) => a - b);
    const need = n - fixed.length;
    if (!rs.length || need <= 0) return null;
    const minP = Math.min(...rs.map((r) => prices[r]));
    let best = null;
    const pick = [];
    (function rec(start, cost) {
      if (best && cost + (need - pick.length) * minP >= best.cost) return;
      if (pick.length === need) {
        if (teamRating([...fixed, ...pick]) >= target) best = { ratings: [...pick].sort((a, b) => b - a), cost };
        return;
      }
      for (let i = start; i < rs.length; i++) { pick.push(rs[i]); rec(i, cost + prices[rs[i]]); pick.pop(); }
    })(0, 0);
    return best;
  }

  return { cheapestCombo, KEY_FALLBACK, FORMATIONS, normPos, decodeRequirements, describe, teamRating, teamRatingRaw,
    chemistry, evaluate, solve, levelOf, isIcon, isHero };
})();

  console.log('[FC27-Tool] Skript geladen – Version', GM_info && GM_info.script && GM_info.script.version);

  // ------------------------------------------------------------------
  // Grundeinstellungen
  // ------------------------------------------------------------------
  const CONFIG = {
    year: 27,              // Spieljahr in den URLs der Preisseiten
    taxRate: 0.05,         // EA-Steuer auf Verkäufe
    cacheMinutes: 15,      // wie lange ein Preis zwischengespeichert wird
    requestDelayMs: 800,   // Pause zwischen Anfragen an Futbin
    debug: false,          // true = Details in der Browser-Konsole (F12)
    overpriceTolerance: 0.10, // ab so viel über Marktpreis kommt die Warnung "verkauft evtl. nicht"
    historyMax: 5000,      // so viele Verkäufe werden höchstens gespeichert
    bidDelayMin: 1500,     // Pause zwischen zwei Geboten (ms) – zufällig zwischen Min und Max
    bidDelayMax: 3500,
    maxBidsPerRun: 20,     // höchstens so viele Gebote pro Klick auf "Alle bieten"
    minSecondsLeft: 5,     // Auktionen, die in weniger Sekunden enden, werden übersprungen
  };

  const SETTINGS_KEY = 'fcpt_settings';
  const DEFAULTS = {
    platform: 'ps',        // 'ps' = Konsole, 'pc' = PC
    mainSource: 'futbin',  // Quelle für die Spalte "Marktpreis"
    sources: { futbin: true, ea: true },
  };
  // Einstellungen doppelt sichern: Tampermonkey-Speicher + Browser-Speicher der Web App.
  // Auf dem iPhone gehen Tampermonkey-Schreibvorgänge manchmal verloren, wenn Safari den Tab schließt/neu lädt.
  const BK_KEY = 'fcpt_settings_bk';
  let stored = GM_getValue(SETTINGS_KEY, {}) || {};
  try {
    const bk = JSON.parse(W.localStorage.getItem(BK_KEY) || 'null');
    if (bk && typeof bk === 'object' && (bk._t || 0) > (stored._t || 0)) stored = bk;
  } catch (e) { /* */ }
  const settings = Object.assign({}, DEFAULTS, stored);
  settings.mainSource = 'futbin';
  if (settings.sources.ea === undefined) settings.sources.ea = true;
  settings.sources = Object.assign({}, DEFAULTS.sources, stored.sources || {});
  const saveSettings = () => {
    settings._t = Date.now();
    try { GM_setValue(SETTINGS_KEY, settings); } catch (e) { /* */ }
    try { W.localStorage.setItem(BK_KEY, JSON.stringify(settings)); } catch (e) { /* */ }
  };
  // Tagesstatistik (Suchen, Käufe, ausgegeben) für die Übersicht – 100 Tage
  if (!settings.dayLog || typeof settings.dayLog !== 'object') settings.dayLog = {};
  const dayKey = (t = Date.now()) => { const d = new Date(t); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
  function dayLog(k, v = 1) {
    const key = dayKey();
    const e = settings.dayLog[key] || (settings.dayLog[key] = { s: 0, b: 0, sp: 0 });
    e[k] = (e[k] || 0) + v;
    const ks = Object.keys(settings.dayLog).sort();
    while (ks.length > 100) delete settings.dayLog[ks.shift()];
    clearTimeout(dayLog.t); dayLog.t = setTimeout(saveSettings, 1500);
  }
  // beim Verlassen/Wechseln der App sicherheitshalber nochmal speichern
  try {
    W.addEventListener('pagehide', saveSettings);
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') saveSettings(); });
  } catch (e) { /* */ }

  const log = (...a) => CONFIG.debug && console.log('[FC27-Tool]', ...a);
  if (settings.inline === undefined) settings.inline = true;
  if (settings.minBargain === undefined) settings.minBargain = 500;
  if (settings.maxBid === undefined) settings.maxBid = 2000;
  if (settings.autoRefresh === undefined) settings.autoRefresh = true;
  if (settings.sort === undefined) settings.sort = 'status';
  if (settings.ampel === undefined) settings.ampel = true;
  if (settings.showBought === undefined) settings.showBought = true;
  if (settings.hotkeys === undefined) settings.hotkeys = true;
  if (settings.bumpMinBin === undefined) settings.bumpMinBin = true;
  if (settings.bumpField === undefined) settings.bumpField = 'minBin';     // 'minBin' = Min.-Sofortkauf hoch/runter, 'maxBid' = Max.-Gebot hochzählen
  if (settings.bumpStart === undefined) settings.bumpStart = 1000000;
  if (settings.bumpMinMax === undefined) settings.bumpMinMax = 1000;
  if (settings.touchBar === undefined) settings.touchBar = 'auto';   // Snipe-Knöpfe auf dem Bildschirm: auto (Handy/Tablet) | on | off
  settings.keys = Object.assign({ search: '1', buy: '2', confirm: '3', back: '4', up: '5', down: '6', snipe: '7' }, settings.keys || {});
  if (settings.stepField === undefined) settings.stepField = 2;   // 0 Min.-Gebot, 1 Max.-Gebot, 2 Min.-Sofortkauf, 3 Max.-Sofortkauf
  if (settings.autoBack === undefined) settings.autoBack = true;

  // ------------------------------------------------------------------
  // Hilfsfunktionen
  // ------------------------------------------------------------------
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const fmt = (n) => (n == null ? '–' : Number(n).toLocaleString('de-DE'));
  const signed = (n) => (n == null ? '–' : (n > 0 ? '+' : '') + fmt(n));
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const toNum = (v) => {
    if (v == null) return null;
    if (typeof v === 'number') return v > 0 ? v : null;
    const n = parseInt(String(v).replace(/[^\d]/g, ''), 10);
    return Number.isFinite(n) && n > 0 ? n : null;
  };
  const afterTax = (n) => Math.floor(n * (1 - CONFIG.taxRate));
  // Mindest-Verkaufspreis ohne Verlust (nach Steuer), auf gültige EA-Preisstufe aufgerundet
  const breakEven = (b) => {
    const v = Math.ceil(b / (1 - CONFIG.taxRate));
    const st = v < 1000 ? 50 : v < 10000 ? 100 : v < 50000 ? 250 : v < 100000 ? 500 : 1000;
    return Math.ceil(v / st) * st;
  };
  const fmtTime = (sec) => {
    if (sec == null || sec < 0) return '–';
    const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
    return h ? `${h} Std ${m} Min` : `${m}:${String(s).padStart(2, '0')}`;
  };

  let futbinBlockedUntil = 0;
  const BLOCK_MSG = 'Futbin bremst gerade (zu viele Abrufe). Bitte 5–10 Min. warten.';
  const CHECK_MSG = 'Futbin hat die Anfrage abgelehnt (Sicherheitsprüfung). Öffne futbin.com einmal in diesem Browser – am iPhone in Safari –, bestätige ggf. die Prüfung und versuch es dann erneut.';
  const isFutbinBlock = (e) => !!e && (e.message === BLOCK_MSG || e.message === CHECK_MSG);
  const futbinBlocked = () => Date.now() < futbinBlockedUntil;
  function gmGet(url, type = 'json') {
    if (/futbin\.com/.test(url) && futbinBlocked()) return Promise.reject(new Error(BLOCK_MSG));
    return new Promise((resolve, reject) => {
      GM_xmlhttpRequest({
        method: 'GET',
        url,
        timeout: 15000,
        headers: { Accept: type === 'json' ? 'application/json' : 'text/html' },
        onload: (r) => {
          if (r.status === 429 && /futbin\.com/.test(url)) {
            futbinBlockedUntil = Date.now() + 5 * 60000;   // echte Drosselung -> 5 Min. Pause
            return reject(new Error(BLOCK_MSG));
          }
          if (r.status === 403 && /futbin\.com/.test(url)) {
            futbinBlockedUntil = Date.now() + 60000;       // Sicherheitsprüfung -> nur kurz pausieren
            return reject(new Error(CHECK_MSG));
          }
          if (r.status < 200 || r.status >= 300) return reject(new Error('HTTP ' + r.status));
          if (type !== 'json') return resolve(r.responseText);
          try { resolve(JSON.parse(r.responseText)); } catch { reject(new Error('Antwort ist kein JSON')); }
        },
        onerror: () => reject(new Error('Netzwerkfehler')),
        ontimeout: () => reject(new Error('Zeitüberschreitung')),
      });
    });
  }

  // ------------------------------------------------------------------
  // Cache
  // ------------------------------------------------------------------
  const CACHE_KEY = 'fcpt_cache';
  const cache = GM_getValue(CACHE_KEY, {});
  const ttl = () => CONFIG.cacheMinutes * 60000;
  for (const k of Object.keys(cache)) if (Date.now() - cache[k].t > ttl()) delete cache[k];
  const cacheGet = (k) => (cache[k] && Date.now() - cache[k].t <= ttl() ? cache[k].v : undefined);
  // EAs „Durchschnittspreis“ hinkt hinterher und liegt oft über dem echten Marktpreis.
  // Korrektur: bei normalen Karten höchstens günstigster Preis für dieses Rating (Futbin) + 15 %, sonst 15 % Abschlag.
  // Grobe Marktwerte für normale Karten ohne Futbin-/EA-Preis (Bronze/Silber liegen fast immer am unteren Rand)
  function estCardValue(rating, rarity) {
    const r = Number(rating) || 0, rare = (Number(rarity) || 0) >= 1;
    if (!r) return null;
    if (r < 65) return rare ? 200 : 150;          // Bronze
    if (r < 75) return rare ? 350 : 200;          // Silber
    if (r < 80) return rare ? 500 : 350;          // Gold 75–79
    if (r < 83) return 700 + (r - 80) * 200 + (rare ? 150 : 0);
    return null;
  }
  function eaAvgValue(avg, rating, rarity, special, minPrice) {
    avg = Number(avg) || 0;
    const r = Number(rating) || 0;
    let floor = null;
    try {
      const d = RATINGS.get(); floor = (d && d.prices && d.prices[r]) || null;
      // Rating-Preise fehlen noch -> einmal im Hintergrund von Futbin laden (für die nächste Anzeige)
      if (!d && !eaAvgValue.loading && Date.now() - (eaAvgValue.tried || 0) > 600000) { eaAvgValue.loading = true; eaAvgValue.tried = Date.now(); RATINGS.load().catch(() => {}).then(() => { eaAvgValue.loading = false; }); }
    } catch (e) { /* */ }
    if (!floor && !special && r && r < 83) floor = estCardValue(r, rarity);   // Bronze/Silber/niedriges Gold
    const mp = Number(minPrice) || 0;
    if (floor && mp) floor = Math.max(floor, mp);                             // nie unter EAs Mindestpreis
    if (!avg) return special ? null : floor;                                  // kein EA-Wert: Schätzung für normale Karten
    if (floor && !special && (rarity == null || rarity <= 1)) return Math.min(avg, Math.round(floor * 1.15));
    return Math.round(avg * 0.85);
  }
  let lastPriceFetch = Object.values(cache).reduce((m, c) => Math.max(m, c.t || 0), 0) || null;
  const cacheSet = (k, v) => { cache[k] = { t: Date.now(), v }; lastPriceFetch = Date.now(); GM_setValue(CACHE_KEY, cache); };
  const cacheClear = () => { for (const k of Object.keys(cache)) delete cache[k]; GM_setValue(CACHE_KEY, cache); };
  const agoText = (t) => {
    if (!t) return 'noch keine';
    const m = Math.floor((Date.now() - t) / 60000);
    return m < 1 ? 'gerade eben' : m === 1 ? 'vor 1 Min.' : m < 60 ? `vor ${m} Min.` : `vor ${Math.floor(m / 60)} Std.`;
  };

  // ------------------------------------------------------------------
  // Preisquellen – jede Quelle liefert eine Zahl (oder null)
  // Wenn eine Seite ihr Format ändert, muss nur der passende Block angepasst werden.
  // ------------------------------------------------------------------
  // Futbin hat keine offene Preis-Schnittstelle mehr. Das Skript liest deshalb die Futbin-Seiten
  // so, wie sie im Browser angezeigt werden: 1) Suche nach dem Namen -> Futbin-Spielerseite finden
  // (wird dauerhaft gemerkt), 2) Spielerseite -> niedrigster Preis für Konsole bzw. PC.
  // FUT.GG (Preise per Einmal-Schlüssel geschützt) und Futwiz (liefert für FC 27 keine Preise)
  // sind deshalb nicht mehr enthalten.
  const FB_KEY = 'fcpt_futbin_ids';
  const futbinIds = GM_getValue(FB_KEY, {});
  const futbinUrl = (rid) => (futbinIds[rid] ? `https://www.futbin.com${futbinIds[rid]}` : null);
  const isCfPage = (html) => /Just a moment|cf-challenge|challenge-platform\/h\/[a-z]\/orchestrate/i.test(html) && !/price-box/.test(html);

  async function futbinFind(p, query) {
    const html = await gmGet(`https://www.futbin.com/players?search=${encodeURIComponent(query)}`, 'text');
    if (isCfPage(html)) throw new Error('Futbin-Schutzseite – öffne futbin.com einmal in einem Tab, dann erneut versuchen');
    const doc = new DOMParser().parseFromString(html, 'text/html');
    for (const tr of doc.querySelectorAll('tbody tr')) {
      const img = tr.querySelector(`img[src*="/players/${p.resourceId}."], img[src*="/players/p${p.resourceId}."]`);
      const a = tr.querySelector('a[href*="/player/"]');
      if (img && a) return a.getAttribute('href');
    }
    return null;
  }

  const SOURCES = {
    ea: {
      label: 'EA-Ø',
      async price(p) {
        // EAs eigener Marktdurchschnitt aus den Daten, die die Web App ohnehin lädt
        const cap = typeof SBCUI !== 'undefined' ? SBCUI.CAP : null;
        if (!cap) return null;
        let raw = p.itemId != null ? cap.raw.get(p.itemId) : null;
        if (!raw || !raw.marketAverage) {
          for (const r of cap.raw.values()) { if (r.resourceId === p.resourceId && r.marketAverage) { raw = r; break; } }
        }
        if (!(raw && raw.marketAverage > 0)) return null;
        // EAs Durchschnitt hinkt hinterher (oft deutlich zu hoch) -> mit günstigstem Rating-Preis/EA-Mindestpreis korrigieren
        const rar = raw.rareflag ?? 0;
        return eaAvgValue(raw.marketAverage, raw.rating ?? p.rating, rar, rar > 1, raw.marketDataMinPrice) || null;
      },
    },
    futbin: {
      label: 'Futbin',
      async price(p) {
        let path = futbinIds[p.resourceId];
        if (!path) {
          path = await futbinFind(p, p.name);
          if (!path && p.fullName && p.fullName !== p.name) path = await futbinFind(p, p.fullName);
          if (!path) throw new Error('Karte bei Futbin nicht gefunden');
          futbinIds[p.resourceId] = path;
          GM_setValue(FB_KEY, futbinIds);
        }
        const html = await gmGet(`https://www.futbin.com${path}`, 'text');
        if (isCfPage(html)) throw new Error('Futbin-Schutzseite – öffne futbin.com einmal in einem Tab, dann erneut versuchen');
        const doc = new DOMParser().parseFromString(html, 'text/html');
        const plat = settings.platform === 'pc' ? 'pc' : 'ps';
        const el = doc.querySelector(`.price-box.platform-${plat}-only .lowest-price-1`) ||
          doc.querySelector(`.platform-${plat}-only .lowest-price-1`);
        return toNum(el && el.textContent);
      },
    },
  };

  // Gemeinsamer Preis-Abruf: Cache, keine doppelten Anfragen, Pause zwischen Anfragen je Seite
  const inflight = {};
  const queues = {};
  function enqueue(key, fn) {
    const run = (queues[key] || Promise.resolve()).then(() => fn());
    queues[key] = run.catch(() => {}).then(() => sleep(CONFIG.requestDelayMs + Math.random() * 400));
    return run;
  }
  function getPrice(key, p, queueKey) {
    const ck = `${key}:${settings.platform}:${p.resourceId}`;
    const cached = cacheGet(ck);
    if (cached !== undefined) return Promise.resolve(cached);
    if (inflight[ck]) return inflight[ck];
    const pr = enqueue(queueKey || key, () => SOURCES[key].price(p))
      .then((v) => { cacheSet(ck, v); return v; })
      .finally(() => { delete inflight[ck]; });
    inflight[ck] = pr;
    return pr;
  }
  const enabledSources = () => Object.keys(SOURCES).filter((k) => settings.sources[k]);

  // ------------------------------------------------------------------
  // Daten aus der EA Web App lesen
  // ------------------------------------------------------------------
  function loadTransferListOnce() {
    return new Promise((resolve, reject) => {
      const svc = W.services && W.services.Item;
      if (!svc || typeof svc.requestTransferItems !== 'function') {
        return reject(new Error('Web App noch nicht bereit. Bitte einloggen, kurz warten und erneut auf „Aktualisieren“ klicken.'));
      }
      const t = setTimeout(() => reject(Object.assign(new Error('EA antwortet nicht.'), { status: 'timeout' })), 15000);
      svc.requestTransferItems().observe(W, function (observer, res) {
        clearTimeout(t);
        if (observer && typeof observer.unobserve === 'function') observer.unobserve(W);
        if (!res || !res.success) {
          const st = res && (res.status || (res.error && res.error.code));
          const hint = st === 429 || st === 512 || st === 521 ? ' EA bremst gerade (zu viele Anfragen, z. B. nach vielen Suchen) – ein paar Minuten warten.'
            : st === 458 || st === 459 ? ' EA verlangt eine Bestätigung – in der Web App die Prüfung abschließen (ggf. Seite neu laden).'
              : st === 401 || st === 403 ? ' Sitzung abgelaufen – Web App neu laden und neu einloggen.'
                : ' Öffne einmal Transfers › Transferliste in der Web App und versuche es erneut.';
          return reject(Object.assign(new Error(`EA hat die Transferliste nicht geliefert${st ? ` (Code ${st})` : ''}.${hint}`), { status: st }));
        }
        resolve((res.response && res.response.items) || (res.data && res.data.items) || []);
      });
    });
  }
  // Ein Fehlschlag kommt oft nur kurz vor -> einmal nach 2 Sek. wiederholen (nicht bei Drosselung)
  async function loadTransferList() {
    try { return await loadTransferListOnce(); } catch (e) {
      if ([429, 458, 459, 512, 521, 401, 403].includes(e.status) || /bereit/.test(e.message)) throw e;
      await sleep(2000);
      return loadTransferListOnce();
    }
  }

  // EA liefert die Position als Zahl -> deutsche Kürzel wie in der Web App
  const POS = ['TW', 'LIB', 'RAV', 'RV', 'IV', 'IV', 'IV', 'LV', 'LAV', 'ZDM', 'ZDM', 'ZDM', 'RM', 'ZM', 'ZM', 'ZM', 'LM',
    'ZOM', 'ZOM', 'ZOM', 'RS', 'MS', 'LS', 'RF', 'ST', 'ST', 'ST', 'LF'];
  const posName = (v) => (typeof v === 'number' ? POS[v] || '' : v || '');

  // Selbst eingetragene Kaufpreise (für gezogene Karten oder wenn EA keinen kennt), je Item-ID
  const BOUGHT_KEY = 'fcpt_bought';
  const manualBought = GM_getValue(BOUGHT_KEY, {});
  const AUTO_KEY = 'fcpt_bought_auto';
  const autoBought = GM_getValue(AUTO_KEY, {});
  function recordBuy(itemId, price) {
    price = toNum(price);
    if (itemId == null || !price || autoBought[itemId]) return;
    autoBought[itemId] = price;
    const keys = Object.keys(autoBought);
    if (keys.length > 3000) keys.slice(0, keys.length - 3000).forEach((k) => delete autoBought[k]);
    GM_setValue(AUTO_KEY, autoBought);
    log('Kauf erfasst', itemId, price);
  }
  function setManualBought(itemId, price) {
    if (itemId == null) return;
    if (price) manualBought[itemId] = price; else delete manualBought[itemId];
    GM_setValue(BOUGHT_KEY, manualBought);
  }

  // Chemie-Style-ID -> Name (EAs Übersetzung, sonst englischer Standardname)
  const CHEM_STYLES = { 250: 'Basic', 251: 'Sniper', 252: 'Finisher', 253: 'Deadeye', 254: 'Marksman', 255: 'Hawk', 256: 'Artist', 257: 'Architect',
    258: 'Powerhouse', 259: 'Maestro', 260: 'Engine', 261: 'Sentinel', 262: 'Guardian', 263: 'Gladiator', 264: 'Backbone', 265: 'Anchor',
    266: 'Hunter', 267: 'Catalyst', 268: 'Shadow', 269: 'Wall', 270: 'Shield', 271: 'Cat', 272: 'Glove', 273: 'GK Basic' };
  function chemStyleName(id) {
    try {
      const L = W.services && W.services.Localization;
      if (L && typeof L.localize === 'function') {
        for (const k of [`playstyles.playstyle${id}`, `playstyle.name${id}`]) {
          const v = L.localize(k);
          // fehlende Übersetzungen liefert EA als „*schlüssel*“ zurück -> nicht verwenden
          if (v && v !== k && !/playstyle/i.test(v) && !/^\*/.test(v)) return v;
        }
      }
    } catch (e) { /* */ }
    return CHEM_STYLES[id] || CHEM_STYLES[Number(id) % 1000] || `Chemie-Style #${id}`;
  }
  function mapItem(it) {
    try {
      const a = typeof it.getAuctionData === 'function' ? it.getAuctionData() : it._auction || {};
      const sd = typeof it.getStaticData === 'function' ? it.getStaticData() : it._staticData || {};
      const isPlayer = typeof it.isPlayer === 'function' ? it.isPlayer() : it.type === 'player';
      // Chemie-Styles heißen bei EA alle nur „Chemistry Style“ – der eigentliche Style steckt in playStyle
      // EA FC27: playStyle ist 0, die Style-ID (z. B. 265 = Anchor) steht in subtype
      let ps = null;
      if (!isPlayer) {
        const rawName = String(sd.name || it.name || '');
        const isChemLike = /chem|style/i.test(rawName) || String(it.type || '').toLowerCase() === 'training';
        for (const c of [it.playStyle, it._playStyle, it.subtype, it._subtype]) {
          const n = Number(c);
          if (n && isChemLike && (CHEM_STYLES[n] || CHEM_STYLES[n % 1000])) { ps = n; break; }
        }
        if (ps == null && /chem/i.test(rawName) && isChemLike) ps = Number(it.subtype) || Number(it.playStyle) || null;
      }
      const csName = ps ? chemStyleName(ps) : null;
      const state = a.tradeState;
      const sold = typeof a.isSold === 'function' ? a.isSold() : state === 'closed';
      const expired = !sold && (typeof a.isExpired === 'function' ? a.isExpired() : state === 'expired');
      const active = !sold && !expired && state === 'active';
      const manual = it.id != null ? toNum(manualBought[it.id]) : null;
      const autoB = it.id != null ? toNum(autoBought[it.id]) : null;
      const bought = manual || autoB || toNum(it.lastSalePrice);
      const soldFor = sold ? toNum(a.currentBid) || toNum(a.buyNowPrice) : null;
      const buyNow = toNum(a.buyNowPrice);

      return {
        isPlayer,
        resourceId: csName ? `cs${ps}` : (it.resourceId || it.definitionId),
        playStyle: ps,
        isCons: !!csName,
        name: csName || sd.name || [sd.firstName, sd.lastName].filter(Boolean).join(' ') || `#${it.definitionId}`,
        rating: isPlayer ? it.rating : null,
        position: isPlayer ? posName(it.preferredPosition) : '',
        fullName: [sd.firstName, sd.lastName].filter(Boolean).join(' '),
        startPrice: toNum(a.startingBid),
        buyNow,
        currentBid: toNum(a.currentBid),
        expires: a.expires,
        sold, expired, active,
        bought,
        soldFor,
        profit: soldFor ? afterTax(soldFor) - (bought || 0) : null,
        potentialProfit: !sold && buyNow ? afterTax(buyNow) - (bought || 0) : null,
        itemId: it.id,
        defId: it.definitionId,
        marketAverage: toNum(it._marketAverage ?? it.marketAverage) || null,
        boughtManual: !!manual,
        boughtAuto: !manual && !!autoB,
        tradeId: a.tradeId,
        tradeOwner: typeof a.tradeOwner === 'boolean' ? a.tradeOwner : null,
        bidState: a.bidState,
      };
    } catch (e) {
      log('Item konnte nicht gelesen werden', e);
      return null;
    }
  }

  // ------------------------------------------------------------------
  // Profit-Historie: jeder erkannte Verkauf wird dauerhaft gespeichert
  // ------------------------------------------------------------------
  const HIST_KEY = 'fcpt_history';
  let history = GM_getValue(HIST_KEY, []);
  let onHistoryChange = () => {};
  const EXP_KEY = 'fcpt_expired';
  const expiredLog = GM_getValue(EXP_KEY, {});
  // Zählt, wie oft eine Karte schon abgelaufen ist (jede Auktion hat eine eigene tradeId)
  function noteExpired(p) {
    if (!p || !p.expired || p.itemId == null || !p.tradeId) return expiredCount(p && p.itemId);
    const e = expiredLog[p.itemId] || { trades: [] };
    if (!e.trades.includes(p.tradeId)) {
      e.trades = e.trades.concat(p.tradeId).slice(-12);
      expiredLog[p.itemId] = e;
      const ks = Object.keys(expiredLog);
      if (ks.length > 2000) ks.slice(0, ks.length - 2000).forEach((k) => delete expiredLog[k]);
      GM_setValue(EXP_KEY, expiredLog);
    }
    return e.trades.length;
  }
  const expiredCount = (id) => (id != null && expiredLog[id] ? expiredLog[id].trades.length : 0);
  // Preisvorschlag fürs (Neu-)Einstellen: Marktpreis; nach 2+ Mal abgelaufen 3 % darunter – nie unter "ohne Verlust"
  function listSuggest(p, market) {
    const n = expiredCount(p.itemId);
    let bin = roundPrice(market);
    if (n >= 2) {
      const v = market * 0.97;
      const st = v < 1000 ? 50 : v < 10000 ? 100 : v < 50000 ? 250 : v < 100000 ? 500 : 1000;
      bin = Math.max(Math.floor(v / st) * st, p.bought ? breakEven(p.bought) : 0, 200);
    }
    return { bin, n };
  }
  function expiredChip(p, market) {
    const n = expiredCount(p.itemId);
    if (n < 2 || p.sold) return '';
    const sug = market ? listSuggest(p, market).bin : null;
    return `<span class="fcpt-chip loss" title="Diese Karte ist schon ${n}× ohne Käufer abgelaufen">⏳ ${n}× abgelaufen${sug ? ` · Vorschlag <b>${fmt(sug)}</b>` : ''}</span>`;
  }

  function recordSale(p) {
    if (!p || !p.sold || !p.soldFor) return;
    if (p.itemId != null && expiredLog[p.itemId]) { delete expiredLog[p.itemId]; GM_setValue(EXP_KEY, expiredLog); }
    if (p.itemId != null && typeof SELLALERT !== 'undefined') SELLALERT.sold(p.itemId);
    if (p.itemId == null && p.tradeId == null) return;
    const k = `${p.itemId}:${p.tradeId}`;
    if (history.some((h) => h.k === k)) return;
    history.push({ k, t: Date.now(), name: p.name, rating: p.rating, bought: p.bought || 0, sold: p.soldFor, profit: p.profit });
    if (history.length > CONFIG.historyMax) history = history.slice(-CONFIG.historyMax);
    GM_setValue(HIST_KEY, history);
    onHistoryChange();
  }

  // ------------------------------------------------------------------
  // Warnung bei falschem Verkaufspreis (eigene Karten)
  // ------------------------------------------------------------------
  function listingWarn(p, market) {
    if (!market || !p.buyNow || p.sold || !(p.active || p.expired)) return '';
    if (p.buyNow < market) {
      return `<span class="fcpt-chip loss">⚠ Sofortkauf ${fmt(market - p.buyNow)} unter Marktpreis</span>`;
    }
    if (p.buyNow > market * (1 + CONFIG.overpriceTolerance)) {
      return `<span class="fcpt-chip warn">⚠ ${Math.round((p.buyNow / market - 1) * 100)} % über Marktpreis – verkauft evtl. nicht</span>`;
    }
    return '';
  }

  // ------------------------------------------------------------------
  // Oberfläche
  // ------------------------------------------------------------------
  GM_addStyle(`
    #fcpt-btn{position:fixed;right:24px;bottom:24px;z-index:100000;background:linear-gradient(135deg,#f9d85a,#e0a800);color:#1a1300;border:0;border-radius:999px;padding:11px 18px;font:700 14px system-ui,sans-serif;cursor:pointer;box-shadow:0 6px 18px rgba(0,0,0,.45),inset 0 1px 0 rgba(255,255,255,.4);transition:transform .12s}
    #fcpt-btn:hover{transform:translateY(-1px)}
    #fcpt-panel{--bg:#0b111c;--bg2:#121a28;--bg3:#1a2436;--line:#243149;--ink:#eef2f8;--ink2:#a7b3c6;--ink3:#7d8aa0;--gold:#f5c518;--pos:#22c55e;--neg:#ef4444;--warn:#f59e0b;--blue:#3b82f6;
      position:fixed;top:0;right:0;width:440px;max-width:100vw;height:100vh;z-index:99999;background:var(--bg);color:var(--ink);font:14px system-ui,-apple-system,Segoe UI,sans-serif;box-shadow:-10px 0 30px rgba(0,0,0,.55);display:none;flex-direction:column;border-left:1px solid var(--line)}
    #fcpt-panel.open{display:flex;animation:fcptIn .18s ease-out}
    @keyframes fcptIn{from{transform:translateX(24px);opacity:0}to{transform:none;opacity:1}}
    #fcpt-panel *{box-sizing:border-box}
    .fcpt-head{padding:14px 14px 10px;border-bottom:1px solid var(--line);display:flex;flex-direction:column;gap:10px;background:linear-gradient(180deg,#111a2a,var(--bg))}
    .fcpt-top{display:flex;align-items:center;gap:10px}
    .fcpt-brand{display:flex;align-items:center;gap:10px;flex:1;min-width:0}
    .fcpt-logo{width:34px;height:34px;border-radius:10px;display:grid;place-items:center;background:linear-gradient(135deg,#f9d85a,#e0a800);font-size:18px;flex:none}
    .fcpt-brand .t{font-weight:800;font-size:15px;letter-spacing:.2px}
    .fcpt-ver{display:inline-block;margin-left:6px;font-size:10.5px;font-weight:700;color:#1a1300;background:#f5c518;border-radius:999px;padding:1px 7px;vertical-align:middle}
    .fcpt-icons{display:flex;gap:6px}
    .fcpt-icons .ic{width:34px;height:34px;border-radius:10px;background:var(--bg3);border:1px solid var(--line);color:var(--ink);font:16px system-ui;cursor:pointer;display:grid;place-items:center}
    .fcpt-icons .ic:hover{border-color:var(--gold);color:var(--gold)}
    .fcpt-row{display:flex;gap:8px;align-items:center;flex-wrap:wrap}
    #fcpt-panel select{background:var(--bg3);color:var(--ink);border:1px solid var(--line);border-radius:8px;padding:6px 8px;font:inherit;font-size:13px;cursor:pointer}
    .fcpt-tabs{display:flex;gap:4px;background:var(--bg2);border:1px solid var(--line);border-radius:10px;padding:3px}
    .fcpt-tabs button{flex:1;background:transparent;color:var(--ink2);border:0;border-radius:8px;padding:7px 6px;font:600 13px system-ui,sans-serif;cursor:pointer}
    .fcpt-tabs button.on{background:var(--gold);color:#1a1300}
    .fcpt-sum{font-size:13px;color:var(--ink2)}
    .fcpt-toolbar{display:flex;align-items:center;justify-content:space-between;gap:8px}
    .fcpt-list{overflow:auto;padding:10px 12px 90px;display:flex;flex-direction:column;gap:8px;flex:1}
    .fcpt-settings{display:none;overflow:auto;padding:12px 14px 90px;flex:1;flex-direction:column;gap:12px}
    #fcpt-panel.v-settings .fcpt-settings{display:flex}
    .fcpt-trade{display:none;overflow:auto;padding:12px 14px 90px;flex:1;flex-direction:column;gap:12px}
    #fcpt-panel.v-trade .fcpt-trade{display:flex}
    #fcpt-panel.v-trade .fcpt-list,#fcpt-panel.v-trade .fcpt-sum,#fcpt-panel.v-trade .fcpt-toolbar{display:none}
    .fcpt-tabs button[data-tab="settings"]{flex:0 0 42px}
    .fcpt-bigbtn{width:100%;background:linear-gradient(135deg,#f9d85a,#e0a800);color:#1a1300;border:0;border-radius:10px;padding:10px 12px;font:700 14px system-ui,sans-serif;cursor:pointer}
    .fcpt-trade input[type=number]{width:96px;background:var(--bg3);color:var(--ink);border:1px solid var(--line);border-radius:8px;padding:6px 8px;font:inherit;text-align:right}
    .ttab{font-size:12px}.ttab td{vertical-align:top}.ttab td.n{white-space:nowrap}.ttab a{color:var(--ink);text-decoration:none}.ttab a:hover{color:var(--gold)}
    .tsig{font-size:11.5px;font-weight:700;white-space:nowrap;color:var(--ink2);background:#1f2a3c;border-radius:999px;padding:3px 9px}
    .tsig.good{color:#86efac;background:rgba(34,197,94,.15)}.tsig.hot{color:#fca5a5;background:rgba(239,68,68,.15)}.tsig.bad{color:#fcd34d;background:rgba(245,158,11,.15)}
    .tbar{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;margin-bottom:8px}
    .tchk{font-size:12px;color:var(--ink2);display:flex;gap:5px;align-items:center;cursor:pointer}
    .tlist{display:flex;flex-direction:column;gap:8px}
    .tcard{background:var(--bg2);border:1px solid var(--line);border-radius:12px;padding:10px 12px}
    .tc-top{display:flex;align-items:center;gap:10px}
    .tc-ovr{background:linear-gradient(160deg,#f6e08a,#c9a227);color:#241a00;font-weight:800;border-radius:6px;padding:3px 7px;font-size:13px;flex:none}
    .tc-name{flex:1;min-width:0;color:var(--ink);font-weight:700;font-size:15px;text-decoration:none;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
    .tc-name:hover{color:var(--gold)}
    .tc-profit{text-align:right;flex:none}.tc-profit b{display:block;color:var(--pos);font-size:18px;font-variant-numeric:tabular-nums}.tc-profit small{color:var(--ink3);font-size:11px}
    .tc-sig{display:flex;align-items:center;gap:8px;margin-top:6px;flex-wrap:wrap}
    .trel{font-size:11px;font-weight:700;border-radius:999px;padding:3px 8px;white-space:nowrap}
    .trel.good{background:rgba(34,197,94,.15);color:#86efac}.trel.mid{background:rgba(245,158,11,.15);color:#fcd34d}.trel.bad{background:rgba(239,68,68,.15);color:#fca5a5}
    .tc-trend{font-size:11.5px;color:var(--ink3)}.tc-trend.up{color:#86efac}.tc-trend.down{color:#fca5a5}
    .tspark{width:100%;height:46px;display:block;margin-top:8px}
    .tspark .pl{fill:none;stroke:#f5c518;stroke-width:2;vector-effect:non-scaling-stroke}
    .tspark .lb{stroke:#22c55e;stroke-width:1;stroke-dasharray:4 3;vector-effect:non-scaling-stroke}
    .tspark .ls{stroke:#ef4444;stroke-width:1;stroke-dasharray:4 3;vector-effect:non-scaling-stroke}
    .tspark .pt{fill:#f5c518}
    .tc-stats{display:grid;grid-template-columns:repeat(3,1fr);gap:6px;margin-top:8px}
    .tc-stats>div{background:var(--bg3);border-radius:8px;padding:5px 8px}
    .tc-stats span{display:block;font-size:10.5px;color:var(--ink3)}.tc-stats b{font-size:14px;font-variant-numeric:tabular-nums}
    .tc-stats .buy b{color:#86efac}.tc-stats .sell b{color:#fca5a5}
    .cv-bands{display:flex;flex-direction:column;gap:5px;margin:4px 0}
    .cv-band{display:grid;grid-template-columns:62px 1fr 78px 34px;align-items:center;gap:8px;font-size:12px;color:var(--ink2)}
    .cv-band b{text-align:right;color:var(--ink);font-variant-numeric:tabular-nums}.cv-band small{color:var(--ink3);text-align:right}
    .cv-bar{height:8px;background:var(--bg3);border-radius:4px;overflow:hidden}.cv-bar i{display:block;height:100%;background:#f5c518;border-radius:4px}
    #fcpt-panel.v-settings .fcpt-list,#fcpt-panel.v-settings .fcpt-sum,#fcpt-panel.v-settings .fcpt-toolbar,#fcpt-panel.v-hist .fcpt-toolbar{display:none}
    .fcpt-sgroup{background:var(--bg2);border:1px solid var(--line);border-radius:12px;padding:10px 12px;display:flex;flex-direction:column;gap:10px}
    .fcpt-sgroup h4{margin:0;font-size:12px;text-transform:uppercase;letter-spacing:.6px;color:var(--ink3)}
    .fcpt-set{display:flex;align-items:center;justify-content:space-between;gap:10px;font-size:13px;color:var(--ink)}
    .fcpt-set small{display:block;color:var(--ink3);font-size:11px}
    .fcpt-sw{appearance:none;-webkit-appearance:none;width:38px;height:22px;border-radius:999px;background:#334155;position:relative;cursor:pointer;flex:none;transition:background .15s;margin:0}
    .fcpt-sw::after{content:'';position:absolute;top:3px;left:3px;width:16px;height:16px;border-radius:50%;background:#fff;transition:left .15s}
    .fcpt-sw:checked{background:var(--pos)}.fcpt-sw:checked::after{left:19px}
    .fcpt-settings input[type=number]{width:96px;background:var(--bg3);color:var(--ink);border:1px solid var(--line);border-radius:8px;padding:6px 8px;font:inherit;text-align:right}
    .fcpt-card{position:relative;border:1px solid var(--line);border-left:4px solid #475569;border-radius:12px;padding:10px 12px;background:var(--bg2);transition:border-color .15s}
    .fcpt-card:hover{border-color:#34445f}
    .fcpt-card.sold{border-left-color:var(--pos)}.fcpt-card.expired{border-left-color:var(--warn)}.fcpt-card.active{border-left-color:var(--blue)}
    .c-top{display:flex;align-items:center;gap:10px}
    .c-badge{width:42px;height:48px;border-radius:8px;background:linear-gradient(160deg,#f6e08a,#c9a227);color:#241a00;display:flex;flex-direction:column;align-items:center;justify-content:center;flex:none;box-shadow:inset 0 1px 0 rgba(255,255,255,.5)}
    .c-badge b{font-size:17px;line-height:1}.c-badge small{font-size:10px;font-weight:700;opacity:.8}
    .c-main{flex:1;min-width:0}
    .c-name{font-weight:700;font-size:15px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
    .c-status{display:inline-block;margin-top:3px;font-size:11px;font-weight:600;border-radius:999px;padding:2px 8px;background:#1f2a3c;color:var(--ink2)}
    .c-status.sold{background:rgba(34,197,94,.15);color:#86efac}.c-status.expired{background:rgba(245,158,11,.15);color:#fcd34d}.c-status.active{background:rgba(59,130,246,.15);color:#93c5fd}
    .c-profit{text-align:right;flex:none}
    .c-profit .fcpt-profit{font-size:18px;font-weight:800;font-variant-numeric:tabular-nums}
    .c-profit .c-plabel{font-size:11px;color:var(--ink3)}
    .c-stats{display:grid;grid-template-columns:repeat(4,1fr);gap:6px;margin-top:10px}
    .c-stats>div{background:var(--bg3);border-radius:8px;padding:5px 7px}
    .c-stats span{display:block;font-size:10.5px;color:var(--ink3)}
    .c-stats b{font-size:13px;font-variant-numeric:tabular-nums}
    .fcpt-pos-v{color:var(--pos,#22c55e)}.fcpt-neg-v{color:var(--neg,#ef4444)}.fcpt-muted{color:var(--ink3,#8b98aa);font-weight:400}
    .fcpt-chips{display:flex;gap:6px;margin-top:8px;flex-wrap:wrap}
    .fcpt-chip{background:#1f2b3d;border-radius:999px;padding:3px 9px;font-size:12px;color:#c7d0dc}
    .fcpt-chip b{color:#fff}
    .fcpt-msg{padding:24px 16px;color:var(--ink2);text-align:center}
    #fcpt-keyhint{position:fixed;left:50%;bottom:18px;transform:translateX(-50%);z-index:99998;display:none;gap:10px;align-items:center;background:rgba(11,17,28,.92);border:1px solid #243149;border-radius:12px;padding:7px 12px;font:12px system-ui,sans-serif;color:#a7b3c6;box-shadow:0 6px 18px rgba(0,0,0,.4);backdrop-filter:blur(4px)}
    #fcpt-keyhint.show{display:flex}
    #fcpt-keyhint kbd{display:inline-block;min-width:20px;text-align:center;background:#1a2436;border:1px solid #3a4a66;border-bottom-width:2px;border-radius:5px;padding:1px 5px;margin-right:4px;color:#f5c518;font:700 12px system-ui,sans-serif}
    @media (pointer:coarse){#fcpt-keyhint{display:none !important}}
    .fcpt-inline{flex-basis:100%;width:100%;display:flex;flex-wrap:wrap;gap:6px;align-items:center;margin:6px 0 2px;font:12px system-ui,sans-serif;color:#c7d0dc}
    .fcpt-inline .fcpt-chip.main{background:#2a3a14;color:#e7f5c8}
    .fcpt-inline .fcpt-chip.profit{background:#10301f}
    .fcpt-inline .fcpt-chip.loss,.fcpt-card .fcpt-chip.loss{background:#3a1515;color:#fecaca}
    .fcpt-inline .fcpt-chip.warn,.fcpt-card .fcpt-chip.warn{background:#3a2a0e;color:#fde68a}
    .fcpt-chip.be{background:#1d2a44;color:#bfdbfe}
    .fcpt-chip.watch{background:#6d28d9;color:#fff;font-weight:700}
    .fcpt-watchhit{outline:3px solid #a855f7 !important;outline-offset:-3px;border-radius:6px}
    .tc-star{background:none;border:0;color:#f5c518;font-size:20px;cursor:pointer;padding:0 2px;line-height:1;flex:none}
    .tc-star:not(.on){color:#7d8aa0}.tc-star:hover{color:#f5c518}
    .wl-row{display:grid;grid-template-columns:1fr auto auto;gap:8px;align-items:center;background:var(--bg3);border-radius:8px;padding:6px 8px;border-left:3px solid transparent}
    .wl-row.hit{border-left-color:#a855f7;background:rgba(168,85,247,.12)}
    .pg-list{display:flex;flex-direction:column;gap:4px;margin-top:6px}
    .pg-item{display:flex;gap:6px;align-items:center;text-align:left;background:var(--bg3);color:var(--ink);border:1px solid var(--line);border-radius:8px;padding:7px 9px;font:13px system-ui,sans-serif;cursor:pointer}
    .pg-item small{color:var(--ink3)}.pg-item span{margin-left:auto;font-weight:700;font-variant-numeric:tabular-nums}
    .pg-res{margin-top:8px;border-radius:10px;padding:10px 12px;background:var(--bg3);border-left:4px solid var(--ink3)}
    .pg-res.up{border-left-color:var(--pos)}.pg-res.down{border-left-color:var(--neg)}.pg-res.flat{border-left-color:var(--warn)}
    .pg-h{display:flex;gap:6px;align-items:baseline;font-size:13px}.pg-h small{color:var(--ink3)}.pg-h span{margin-left:auto;font-variant-numeric:tabular-nums;color:var(--ink2)}
    .pg-v{font-size:19px;font-weight:800;margin:6px 0 2px}.pg-res.up .pg-v{color:var(--pos)}.pg-res.down .pg-v{color:var(--neg)}.pg-res.flat .pg-v{color:var(--warn)}
    .pg-c{font-size:11.5px;color:var(--ink2)}
    .pg-w{list-style:none;margin:8px 0;padding:0;font-size:12px;display:flex;flex-direction:column;gap:3px}.pg-w li.p{color:#86efac}.pg-w li.n{color:#fca5a5}.pg-w li{color:var(--ink2)}
    .pg-tip{font-size:12.5px;background:rgba(245,197,24,.08);border-radius:8px;padding:6px 8px;margin-bottom:6px}
    .fcpt-subtabs{display:flex;gap:4px;margin:0 0 8px;position:sticky;top:0;z-index:2;background:var(--bg);padding:2px 0}
    .fcpt-subtabs button{flex:1;background:var(--bg3);color:var(--ink2);border:1px solid var(--line);border-radius:999px;padding:6px 4px;font:600 12px system-ui,sans-serif;cursor:pointer}
    .fcpt-subtabs button.on{background:#f5c518;color:#111;border-color:#f5c518}
    .wl-name b{display:block;font-size:13px}.wl-name small{font-size:11px;color:var(--ink3)}
    .wl-t{font-size:11px;color:var(--ink3);display:flex;align-items:center;gap:4px}
    .wl-t input{width:84px !important}
    .wl-x{background:none;border:1px solid var(--line);color:var(--ink2);border-radius:6px;cursor:pointer;padding:2px 7px}
    .wl-x:hover{border-color:#ef4444;color:#fca5a5}
    .tim{display:flex;flex-direction:column;gap:2px;border-radius:12px;padding:9px 12px;border:1px solid var(--line);background:var(--bg2);font-size:12.5px;color:var(--ink2)}
    .tim b{font-size:13.5px;color:var(--ink)}.tim.buy{border-color:rgba(34,197,94,.5);background:rgba(34,197,94,.08)}
    .tim.sell{border-color:rgba(239,68,68,.5);background:rgba(239,68,68,.08)}.tim.warn{border-color:rgba(245,158,11,.6);background:rgba(245,158,11,.1)}
    .rp-list{display:grid;grid-template-columns:1fr;gap:4px}
    .rp-row{display:grid;grid-template-columns:34px 80px 1fr;gap:8px;align-items:center;background:var(--bg3);border-radius:8px;padding:5px 8px;font-size:13px}
    .rp-r{background:linear-gradient(160deg,#f6e08a,#c9a227);color:#241a00;font-weight:800;border-radius:6px;text-align:center;padding:1px 0}
    .rp-row b{text-align:right;font-variant-numeric:tabular-nums}.rp-row small{color:var(--ink3);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
    .combo{display:flex;flex-wrap:wrap;gap:6px;align-items:baseline;background:var(--bg3);border-radius:8px;padding:8px 10px;font-size:13px}
    .combo span{margin-left:auto;color:var(--ink2)}
    .sa-list{display:flex;flex-direction:column;gap:5px}
    .sa-row{display:grid;grid-template-columns:1fr auto;gap:8px;align-items:center;background:var(--bg3);border-radius:8px;padding:6px 9px}
    .sa-n b{display:block;font-size:13px}.sa-n small,.sa-p small,.sa-p span{display:block;font-size:11px;color:var(--ink3)}
    .sa-p{text-align:right}.sa-p b{font-size:13px;font-variant-numeric:tabular-nums}
    .ntfy-row{display:flex;gap:6px}.ntfy-row input{flex:1;min-width:0;background:var(--bg3);color:var(--ink);border:1px solid var(--line);border-radius:8px;padding:6px 8px;font:12px system-ui,sans-serif}
    .fcpt-smallbtn{background:var(--bg3);border:1px solid var(--line);color:var(--ink2);border-radius:8px;padding:6px 10px;font:12px system-ui,sans-serif;cursor:pointer}
    .fcpt-inline .fcpt-chip.deal{background:#15803d;color:#fff;font-weight:600}
    .fcpt-chip.live{background:#12301f;color:#bbf7d0}.fcpt-chip.live b{color:#4ade80}
    button.fcpt-chip.fcpt-livebtn{cursor:pointer;font:inherit;border:1px solid rgba(240,191,46,.55) !important;border-radius:6px !important;padding:1px 8px !important;color:#f0bf2e !important;background:rgba(240,191,46,.08) !important;pointer-events:auto}
    button.fcpt-chip.fcpt-livebtn:hover{background:rgba(240,191,46,.18) !important}
    .fcpt-has-inline > .fcpt-inline .fcpt-chip.live b{color:#4ade80 !important}
    .fcpt-bargain{outline:3px solid #22c55e !important;outline-offset:-3px;border-radius:6px}
    .fcpt-head input[type=number]{width:80px;background:#1c2636;color:#e8ecf2;border:1px solid #33425a;border-radius:6px;padding:4px 6px;font:inherit}
    .fcpt-tiles{display:grid;grid-template-columns:repeat(2,1fr);gap:8px}
    .fcpt-tile{background:#172131;border:1px solid #243044;border-radius:10px;padding:10px 12px}
    .fcpt-tile .l{color:#8b98aa;font-size:12px}.fcpt-tile .v{font-size:20px;font-weight:700}.fcpt-tile .s{color:#8b98aa;font-size:12px}
    .fcpt-hist{width:100%;border-collapse:collapse;font-size:13px}
    .fcpt-hist th{text-align:left;color:#8b98aa;font-weight:500;padding:6px 4px;border-bottom:1px solid #243044}
    .fcpt-hist td{padding:6px 4px;border-bottom:1px solid #1c2636}
    .fcpt-hist td.n{text-align:right;font-variant-numeric:tabular-nums}
    .fcpt-actions{display:flex;gap:8px}
    .fcpt-actions button{background:#1c2636;color:#e8ecf2;border:1px solid #33425a;border-radius:6px;padding:6px 10px;font:inherit;cursor:pointer}
    .fcpt-warn:empty{display:none}.fcpt-warn{margin-top:6px;display:flex}
    a.fcpt-chip{text-decoration:none !important;cursor:pointer}a.fcpt-chip:hover{outline:1px solid #f5c518}
    #fcpt-bidbar .st:empty{display:none}
    .fcpt-keys{display:grid;grid-template-columns:repeat(3,1fr);gap:6px;width:100%}
    .fcpt-keys label{flex-direction:column;align-items:flex-start !important;gap:2px !important}
    .fcpt-keys label{font-size:11px;color:var(--ink3);display:flex}
    .fcpt-keys input{width:100%;text-align:center;background:#1c2636;color:#f5c518;border:1px solid #33425a;border-radius:6px;padding:4px;font:600 13px system-ui,sans-serif;text-transform:uppercase}
    #fcpt-toast{position:fixed;left:50%;top:18px;transform:translateX(-50%);z-index:100001;background:#0f1622;color:#e8ecf2;border:1px solid #33425a;border-left:4px solid #f5c518;border-radius:8px;padding:8px 14px;font:600 13px system-ui,sans-serif;box-shadow:0 6px 18px rgba(0,0,0,.5);opacity:0;transition:opacity .15s;pointer-events:none}
    #fcpt-toast.show{opacity:1}#fcpt-toast.err{border-left-color:#ef4444}
    button.fcpt-edit{border:1px dashed #4b5d78;cursor:pointer;font:inherit;font-size:12px}
    button.fcpt-edit:hover{border-color:#f5c518}
    .fcpt-boughtinput{width:110px;background:#1c2636;color:#e8ecf2;border:1px solid #f5c518;border-radius:999px;padding:3px 10px;font:12px system-ui,sans-serif}
    .fcpt-sec{margin-top:4px;font-size:13px;font-weight:600;color:#c7d0dc}
    .fcpt-chart{background:#172131;border:1px solid #243044;border-radius:10px;padding:8px}
    .fcpt-chart svg{width:100%;height:auto;display:block}
    .fcpt-chart .cap{font-size:11px;color:#8b98aa;margin-bottom:4px;display:flex;justify-content:space-between}
    .fcpt-2col{display:grid;grid-template-columns:1fr 1fr;gap:8px}
    .fcpt-mini{background:#172131;border:1px solid #243044;border-radius:10px;padding:8px 10px;font-size:12px}
    .fcpt-mini .h{color:#8b98aa;margin-bottom:4px}
    .fcpt-mini .r{display:flex;justify-content:space-between;gap:6px;padding:2px 0}
    .fcpt-mini .r span:first-child{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}a.fcpt-chip:hover{outline:1px solid #f5c518}
    .fcpt-good{box-shadow:inset 5px 0 0 #22c55e !important}
    .fcpt-bad{box-shadow:inset 5px 0 0 #ef4444 !important}
    .fcpt-meh{box-shadow:inset 5px 0 0 #f59e0b !important}
    .fcpt-overview{display:grid;grid-template-columns:repeat(3,1fr);gap:6px}
    .fcpt-overview>div{background:var(--bg2);border:1px solid var(--line);border-radius:10px;padding:7px 9px}
    .fcpt-overview .l{color:#8b98aa;font-size:11px}.fcpt-overview .v{font-weight:700;font-size:15px}
    .fcpt-stand{font-size:12px;color:#8b98aa}
    #fcpt-listbtn{margin:8px 0;width:100%;background:#f5c518;color:#111;border:0;border-radius:6px;padding:9px 12px;font:600 14px system-ui,sans-serif;cursor:pointer}
    #fcpt-listbtn[disabled]{opacity:.5;cursor:default}
    .fcpt-listhint{font:12px system-ui,sans-serif;color:#9aa7b8;margin-bottom:6px}
    #fcpt-bidbar{position:fixed;right:160px;bottom:20px;z-index:100000;display:none;align-items:center;gap:8px;background:#0f1622;border:1px solid #33425a;border-radius:999px;padding:6px 8px 6px 14px;font:13px system-ui,sans-serif;color:#e8ecf2;box-shadow:0 4px 14px rgba(0,0,0,.45)}
    #fcpt-bidbar.show{display:flex}
    #fcpt-bidbar input{width:90px;background:#1c2636;color:#e8ecf2;border:1px solid #33425a;border-radius:6px;padding:5px 6px;font:inherit}
    #fcpt-bidbar button{background:#3b82f6;color:#fff;border:0;border-radius:999px;padding:7px 14px;font:600 13px system-ui,sans-serif;cursor:pointer}
    #fcpt-bidbar button.stop{background:#ef4444}
    #fcpt-bidbar .st{color:#9aa7b8;max-width:340px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
    .fcpt-inline .fcpt-chip.nb{background:#1e3a5f;color:#dbeafe}
    .fcpt-inline .fcpt-chip.nb.over{background:#1f2b3d;color:#8b98aa}
    .fcpt-inline .fcpt-chip.bidok{background:#1d4ed8;color:#fff;font-weight:600}
    .fcpt-inline .fcpt-chip.biderr{background:#7f1d1d;color:#fff}
    /* Kompakte Leiste unter der EA-Karte: eigene Zeile, deckend, nichts überlappt */
.fcpt-buybadge{position:absolute;top:-4px;left:50%;transform:translateX(-50%);z-index:3;display:flex;align-items:center;gap:4px;background:#111827;color:#fff;border:2px solid #22c55e;border-radius:8px;padding:1px 7px 1px 4px;font:700 13px/1.4 system-ui,-apple-system,'Segoe UI',sans-serif;white-space:nowrap;box-shadow:0 2px 6px rgba(0,0,0,.5);pointer-events:auto}
    .fcpt-buybadge .ck{display:inline-flex;align-items:center;justify-content:center;width:15px;height:15px;border-radius:50%;background:#22c55e;color:#fff;font-size:10px}
    .fcpt-buybadge.man{border-color:#f59e0b}.fcpt-buybadge.man .ck{background:#f59e0b}
    .fcpt-pct{font-weight:700;margin-left:2px}.fcpt-pct.pos{color:#4ade80}.fcpt-pct.neg{color:#f87171}
    .fcpt-has-inline{height:auto !important;max-height:none !important;flex-wrap:wrap !important;overflow:visible !important}
    .fcpt-has-inline > .fcpt-inline{position:static !important;grid-column:1 / -1 !important;order:99;flex:0 0 100% !important;clear:both;box-sizing:border-box;
      display:flex !important;flex-wrap:wrap;align-items:center;gap:3px 16px;width:100%;margin:6px 0 2px;padding:6px 10px;border-radius:8px;
      background:#0c1322 !important;border:1px solid #223049;font:600 12px/1.35 system-ui,-apple-system,'Segoe UI',sans-serif;color:#a9b4c6;z-index:2}
    .fcpt-has-inline > .fcpt-inline .fcpt-chip{background:transparent !important;border-radius:0;padding:0;margin:0;color:#a9b4c6;font-weight:600;white-space:nowrap;outline:0}
    .fcpt-has-inline > .fcpt-inline .fcpt-chip b{color:#eef2f8;font-weight:800}
    .fcpt-has-inline > .fcpt-inline .fcpt-chip.profit b{color:#4ade80}
    .fcpt-has-inline > .fcpt-inline .fcpt-chip.loss b,.fcpt-has-inline > .fcpt-inline .fcpt-chip.loss{color:#fca5a5}
    .fcpt-has-inline > .fcpt-inline .fcpt-chip.warn{color:#fcd34d}
    .fcpt-has-inline > .fcpt-inline .fcpt-chip.deal{color:#4ade80;font-weight:800}
    .fcpt-has-inline > .fcpt-inline .fcpt-chip.nb.over b{color:#8b98aa}
    .fcpt-has-inline > .fcpt-inline .fcpt-chip.bidok{color:#93c5fd}
    .fcpt-has-inline > .fcpt-inline .fcpt-chip.biderr{color:#fca5a5}
    .fcpt-has-inline.fcpt-bargain > .fcpt-inline{background:#0d2a1b !important;border-color:#16a34a}
    @media (max-width: 700px){
      #fcpt-panel{width:100vw;font-size:13px}
      #fcpt-btn{right:12px;bottom:88px;padding:9px 13px;font-size:13px}
      #fcpt-bidbar{left:8px;right:8px;bottom:140px;border-radius:14px;flex-wrap:wrap;font-size:12px;padding:6px 8px}
      #fcpt-bidbar input{width:72px}
      #fcpt-bidbar button{padding:6px 10px;font-size:12px}
      #fcpt-bidbar .st{max-width:100%}
      .c-stats{grid-template-columns:repeat(2,1fr)}
      .fcpt-overview{grid-template-columns:1fr 1fr 1fr}
      .fcpt-overview .v{font-size:13px}
      .fcpt-2col{grid-template-columns:1fr}
      .fcpt-inline{font-size:11px}

    }
  `);

  const btn = document.createElement('button');
  btn.id = 'fcpt-btn';
  btn.innerHTML = '💰 Preise';
  document.body.appendChild(btn);

  const panel = document.createElement('div');
  panel.id = 'fcpt-panel';
  panel.innerHTML = `
    <div class="fcpt-head">
      <div class="fcpt-top">
        <div class="fcpt-brand"><span class="fcpt-logo">💰</span>
          <div><div class="t">FC27 Preis-Tool <span class="fcpt-ver" title="Installierte Version">v${TOOL_VERSION}</span></div><div class="fcpt-stand"></div></div></div>
        <div class="fcpt-icons">
          <button class="ic" data-act="refresh" title="Transferliste neu laden">↻</button>
          <button class="ic" data-act="reload" title="Alle Preise sofort frisch von Futbin holen">⟳</button>
          <button class="ic" data-act="close" title="Schließen">✕</button>
        </div>
      </div>
      <div class="fcpt-tabs"><button data-tab="list" class="on">Transferliste</button><button data-tab="hist">Historie</button><button data-tab="trade">📈 Trading</button><button data-tab="settings" title="Einstellungen">⚙</button></div>
      <div class="fcpt-sum"></div>
      <div class="fcpt-toolbar">
        <select data-set="sort">
          <option value="status">Sortieren: Status</option>
          <option value="profitDesc">Profit – beste zuerst</option>
          <option value="profitAsc">Profit – schlechteste zuerst</option>
          <option value="marketDesc">Marktpreis – höchster zuerst</option>
          <option value="name">Name A–Z</option>
        </select>
      </div>
    </div>
    <div class="fcpt-settings">
      <div class="fcpt-sgroup"><h4>Preise</h4>
        <div class="fcpt-set"><span>Plattform</span><select data-set="platform"><option value="ps">Konsole</option><option value="pc">PC</option></select></div>
        <div class="fcpt-set" style="display:none"><select data-set="mainSource">${Object.entries(SOURCES).map(([k, s2]) => `<option value="${k}">${s2.label}</option>`).join('')}</select>
          ${Object.entries(SOURCES).map(([k, s2]) => `<input type="checkbox" data-src="${k}">`).join('')}</div>
        <div class="fcpt-set"><span>Automatisch aktualisieren<small>Alle 15 Min. neue Preise, solange der Tab offen ist</small></span><input type="checkbox" class="fcpt-sw" data-opt="autoRefresh"></div>
      </div>
      <div class="fcpt-sgroup"><h4>Anzeige</h4>
        <div class="fcpt-set"><span>Preise in EAs Liste anzeigen</span><input type="checkbox" class="fcpt-sw" data-opt="inline"></div>
        <div class="fcpt-set"><span>Einkaufspreis auf den Karten<small>Kaufpreis oben auf der Karte + Gewinn in % (nach Steuer) neben Startpreis, Sofortkauf und Gebot</small></span><input type="checkbox" class="fcpt-sw" data-opt="showBought"></div>
        <div class="fcpt-set"><span>Ampel-Farben<small>Grün = Gewinn, Rot = Verlust, Orange = Preis falsch</small></span><input type="checkbox" class="fcpt-sw" data-opt="ampel"></div>
        <div class="fcpt-set"><span>Schnäppchen ab<small>Mindest-Profit nach Steuer auf dem Transfermarkt</small></span><input type="number" min="0" step="100" data-num="minBargain"></div>
      </div>
      <div class="fcpt-sgroup"><h4>Tastenkürzel zum Snipen</h4>
        <div class="fcpt-set"><span>Tastenkürzel aktiv</span><input type="checkbox" class="fcpt-sw" data-opt="hotkeys"></div>
        <div class="fcpt-set"><span>Bei jeder Suche einen Preis ändern<small>Sorgt für frische Suchergebnisse</small></span><input type="checkbox" class="fcpt-sw" data-opt="bumpMinBin"></div>
        <div class="fcpt-set"><span>Welchen Preis?</span><select data-set="bumpField"><option value="minBin">Min.-Sofortkauf (hoch/runter)</option><option value="minBinUp">Min.-Sofortkauf hochzählen</option><option value="maxBid">Max.-Gebot hochzählen</option></select></div>
        <div class="fcpt-set"><span>Min.-Sofortkauf bis<small>Zählt je Suche eine Stufe hoch, danach von vorne</small></span><input type="number" min="200" step="50" data-num="bumpMinMax"></div>
        <div class="fcpt-set"><span>Max.-Gebot Startwert<small>Startet hier und steigt je Suche um eine Stufe</small></span><input type="number" min="1000" step="1000" data-num="bumpStart"></div>
        <div class="fcpt-set"><span>Snipe-Knöpfe auf dem Bildschirm<small>Fürs iPhone/iPad: Snipe- und OK-Knopf statt Tastatur</small></span><select data-set="touchBar"><option value="auto">Automatisch (Handy/Tablet)</option><option value="on">Immer</option><option value="off">Aus</option></select></div>
        <div class="fcpt-set"><span>Nach Bestätigen zurück zur Suche</span><input type="checkbox" class="fcpt-sw" data-opt="autoBack"></div>
        <div class="fcpt-set"><span>Preis-Tasten ändern</span>
          <select data-set="stepField">
            <option value="2">Min.-Sofortkauf</option><option value="3">Max.-Sofortkauf</option>
            <option value="0">Min.-Gebot</option><option value="1">Max.-Gebot</option>
          </select></div>
        <div class="fcpt-keys">
          <label>Suchen<input data-key="search" maxlength="12"></label>
          <label>Sofortkauf<input data-key="buy" maxlength="12"></label>
          <label>Bestätigen<input data-key="confirm" maxlength="12"></label>
          <label>Zurück<input data-key="back" maxlength="12"></label>
          <label>Preis hoch<input data-key="up" maxlength="12"></label>
          <label>Preis runter<input data-key="down" maxlength="12"></label>
          <label>Snipe (Suchen + Kaufen)<input data-key="snipe" maxlength="12"></label>
        </div>
        <small style="color:#7d8aa0;font-size:11px">In ein Feld klicken und die neue Taste drücken.</small>
      </div>
    </div>
    <div class="fcpt-trade"></div>
    <div class="fcpt-list"><div class="fcpt-msg">Klicke auf ↻, um deine Transferliste zu laden.</div></div>`;
  document.body.appendChild(panel);

  const listEl = panel.querySelector('.fcpt-list');
  const sumEl = panel.querySelector('.fcpt-sum');
  panel.querySelector('[data-set="platform"]').value = settings.platform;
  panel.querySelector('[data-set="mainSource"]').value = settings.mainSource;
  panel.querySelectorAll('[data-src]').forEach((cb) => { cb.checked = !!settings.sources[cb.dataset.src]; });
  panel.querySelector('[data-opt="inline"]').checked = !!settings.inline;
  panel.querySelector('[data-num="minBargain"]').value = settings.minBargain;
  panel.querySelector('[data-opt="autoRefresh"]').checked = !!settings.autoRefresh;
  panel.querySelector('[data-opt="ampel"]').checked = !!settings.ampel;
  panel.querySelector('[data-opt="showBought"]').checked = !!settings.showBought;
  panel.querySelector('[data-opt="hotkeys"]').checked = !!settings.hotkeys;
  panel.querySelector('[data-opt="bumpMinBin"]').checked = !!settings.bumpMinBin;
  panel.querySelector('[data-set="bumpField"]').value = settings.bumpField;
  panel.querySelector('[data-num="bumpStart"]').value = settings.bumpStart;
  panel.querySelector('[data-num="bumpMinMax"]').value = settings.bumpMinMax;
  panel.querySelector('[data-set="touchBar"]').value = settings.touchBar;
  panel.querySelector('[data-opt="autoBack"]').checked = !!settings.autoBack;
  panel.querySelector('[data-set="stepField"]').value = String(settings.stepField);
  const keyLabel = (k) => (k === ' ' ? 'Leertaste' : k.length === 1 ? k.toUpperCase() : k);
  panel.querySelectorAll('[data-key]').forEach((inp) => {
    inp.value = keyLabel(settings.keys[inp.dataset.key]);
    inp.addEventListener('keydown', (ev) => {
      ev.preventDefault(); ev.stopPropagation();
      if (['Shift', 'Control', 'Alt', 'Meta', 'Tab'].includes(ev.key)) return;
      settings.keys[inp.dataset.key] = ev.key.length === 1 ? ev.key.toLowerCase() : ev.key;
      inp.value = keyLabel(ev.key);
      saveSettings(); inp.blur();
    });
  });
  panel.querySelector('[data-set="sort"]').value = settings.sort;
  const standEl = panel.querySelector('.fcpt-stand');
  const updateStand = () => { standEl.textContent = `Preise: ${agoText(lastPriceFetch)}`; };
  updateStand();
  let view = 'list';

  let items = [];
  const ownIds = new Set();   // Item-IDs deiner eigenen Transferliste
  let priceStore = {};
  let runId = 0;

  const setMsg = (m) => { listEl.innerHTML = `<div class="fcpt-msg">${esc(m)}</div>`; sumEl.textContent = ''; };

  // Live-Preise vom EA-Markt (auf Knopfdruck ermittelt) – haben Vorrang, solange sie frisch sind
  if (!settings.livePx || typeof settings.livePx !== 'object') settings.livePx = {};
  const LIVE_MS = 30 * 60000;
  for (const k of Object.keys(settings.livePx)) if (Date.now() - settings.livePx[k].t > 6 * 3600000) delete settings.livePx[k];
  function liveGet(rid) { const e = settings.livePx[rid]; return e && Date.now() - e.t < LIVE_MS ? e : null; }
  function setLive(rid, v, n, s, o) { settings.livePx[rid] = { v: v || 0, n: n || 0, s: s || 0, o: o || 0, t: Date.now() }; saveSettings(); }
  const agoMin = (t) => { const m = Math.round((Date.now() - t) / 60000); return m < 1 ? 'gerade' : `vor ${m} Min`; };
  function liveChip(p) {
    const e = liveGet(p.resourceId);
    if (e && e.v) return `<button type="button" class="fcpt-chip live" data-live="${esc(p.resourceId)}" title="Günstigster Sofortkauf genau dieser Karte auf dem EA-Markt (${e.n} Angebot${e.n === 1 ? '' : 'e'} gesehen, ${e.s} Suche${e.s === 1 ? '' : 'n'}) – ${agoMin(e.t)}. Tippen = erneut prüfen">📡 Live <b>${fmt(e.v)}</b></button>`;
    if (e) return `<button type="button" class="fcpt-chip warn" data-live="${esc(p.resourceId)}" title="${e.o ? `Nur ${e.o} Angebot(e) anderer Versionen dieses Spielers gefunden – diese Version wird gerade nicht angeboten oder ist untergegangen.` : 'EA hat gerade kein einziges Sofortkauf-Angebot dieser Karte geliefert.'} ${agoMin(e.t)}. Tippen = erneut prüfen">📡 Live: ${e.o ? 'nur andere Versionen' : 'nichts auf dem Markt'} ↻</button>`;
    return `<button type="button" class="fcpt-chip fcpt-livebtn" data-live="${esc(p.resourceId)}" title="Aktuellen Preis direkt auf dem EA-Transfermarkt prüfen (1–4 Suchen)">📡 Live-Preis</button>`;
  }
  // Quellen uneinig? (Futbin vs. EA-Ø mehr als 35 % auseinander)
  function pricesDisagree(vals) { const v = vals.filter(Boolean); if (v.length < 2) return false; return Math.max(...v) / Math.min(...v) > 1.35; }
  document.addEventListener('click', (e) => {
    const b = e.target.closest && e.target.closest('[data-live]');
    if (!b) return;
    e.stopPropagation(); e.preventDefault();
    const p = b.__p || items.find((x) => String(x.resourceId) === b.dataset.live);
    if (!p || typeof BUY === 'undefined' || !BUY.livePrice) return;
    const ref = b.__ref || marketPrice(p.resourceId);
    b.disabled = true; b.textContent = '📡 prüfe …';
    BUY.livePrice(p, ref).then((r) => {
      showToast(r.v ? `📡 ${p.name}: günstigster Sofortkauf ${fmt(r.v)} (${r.n} Angebot${r.n === 1 ? '' : 'e'})` : r.other ? `📡 ${p.name}: diese Version gerade nicht auf dem Markt – nur ${r.other} Angebot(e) anderer Versionen. Preis bleibt Futbin/EA-Ø.` : `📡 ${p.name}: EA zeigt gerade kein Sofortkauf-Angebot dieser Karte (deine eigenen Angebote zeigt EA dir in der Suche nie). Preis bleibt Futbin/EA-Ø.`);
    }).catch((err) => { showToast('📡 ' + err.message, true); b.disabled = false; b.textContent = '📡 Live-Preis'; })
      .finally(() => { if (b.__redraw) b.__redraw(); try { if (panel.classList.contains('open')) render(); } catch (x) { /* */ } });
  }, true);

  function marketPrice(rid) {
    const lv = liveGet(rid); if (lv && lv.v) return lv.v;
    const ps = priceStore[rid] || {};
    if (settings.sources[settings.mainSource] && ps[settings.mainSource]?.v) return ps[settings.mainSource].v;
    for (const k of Object.keys(SOURCES)) if (settings.sources[k] && ps[k]?.v) return ps[k].v;
    return null;
  }

  function chipsHtml(rid) {
    const ps = priceStore[rid] || {};
    const it = items.find((x) => String(x.resourceId) === String(rid));
    const warn = !liveGet(rid) && pricesDisagree(Object.keys(SOURCES).map((k) => ps[k] && ps[k].v)) ? '<span class="fcpt-chip warn" title="Futbin und EA-Durchschnitt liegen weit auseinander – Live-Preis prüfen">⚠ Preise uneinig</span>' : '';
    return (it ? liveChip(it) : '') + warn + Object.entries(SOURCES)
      .filter(([k]) => settings.sources[k])
      .map(([k, s]) => {
        const e = ps[k] || {};
        const val = e.loading || (!('v' in e) && !e.err) ? '…' : e.err ? '✕' : fmt(e.v);
        const url = k === 'futbin' ? futbinUrl(rid) : null;
        return url
          ? `<a class="fcpt-chip" href="${url}" target="_blank" rel="noopener" title="Futbin-Seite öffnen">${s.label}: <b>${val}</b> ↗</a>`
          : `<span class="fcpt-chip" title="${esc(e.err || '')}">${s.label}: <b>${val}</b></span>`;
      }).join('');
  }

  const profitCls = (n) => (n == null ? '' : n >= 0 ? 'fcpt-pos-v' : 'fcpt-neg-v');

  function profitValue(p, market) {
    if (p.sold) return p.profit;
    if (p.potentialProfit != null) return p.potentialProfit;
    if (market && p.bought) return afterTax(market) - p.bought;
    return null;
  }

  function overviewHtml() {
    const open = items.filter((p) => p.isPlayer && !p.sold);
    let value = 0, profit = 0, withPrice = 0;
    for (const p of open) {
      const m = marketPrice(p.resourceId);
      if (!m) continue;
      withPrice++; value += m;
      if (p.bought) profit += afterTax(m) - p.bought;
    }
    const sold = items.filter((p) => p.sold);
    const soldProfit = sold.reduce((s2, p) => s2 + (p.profit || 0), 0);
    const nAct = items.filter((p) => p.active).length, nExp = items.filter((p) => p.expired).length, nOpen = items.filter((p) => !p.sold && !p.active && !p.expired).length;
    return `<div class="fcpt-overview lo">
      <div class="lo-a"><div class="l">Listenwert</div><div class="v">${fmt(value)}</div><div class="s">${open.length} offene Karten</div></div>
      <div class="lo-b"><div class="l">Möglicher Profit</div><div class="v ${profitCls(profit)}">${signed(profit)}</div><div class="s">nach 5 % Steuer</div></div>
      <div class="lo-c"><div class="l">Verkauft (${sold.length})</div><div class="v ${profitCls(soldProfit)}">${signed(soldProfit)}</div><div class="s">${sold.length ? 'bereit zum Abräumen' : 'noch nichts verkauft'}</div></div>
      <div class="lo-d"><div class="l">Belegung</div><div class="v">${items.length}<small>/100</small></div><div class="s"><i class="b-a"></i>${nAct} aktiv <i class="b-e"></i>${nExp} abgel. <i class="b-o"></i>${nOpen} offen</div><div class="lo-bar"><i class="b-a" style="width:${nAct}%"></i><i class="b-e" style="width:${nExp}%"></i><i class="b-o" style="width:${nOpen}%"></i><i class="b-s" style="width:${sold.length}%"></i></div></div>
    </div><div class="fcpt-stand lo-st">${items.length} Karten · Preise für ${withPrice} von ${open.length} offenen Karten geladen</div>`;
  }
  let ovTimer = null;
  const updateOverview = () => {
    if (view !== 'list' || !items.length) return;
    clearTimeout(ovTimer);
    ovTimer = setTimeout(() => { sumEl.innerHTML = overviewHtml(); updateStand(); }, 150);
  };

  function profitCell(p, market) {
    const v = profitValue(p, market);
    return v == null ? '<span class="fcpt-muted">–</span>' : `<span class="${profitCls(v)}">${signed(v)}</span>`;
  }
  const profitLabel = (p) => (p.sold ? 'Netto-Profit' : p.potentialProfit != null ? 'bei Sofortkauf' : 'bei Marktpreis');

  function cardHtml(p) {
    const cls = p.sold ? 'sold' : p.expired ? 'expired' : p.active ? 'active' : '';
    const status = p.sold ? '✓ Verkauft' : p.expired ? 'Abgelaufen' : p.active ? `⏱ ${fmtTime(p.expires)}` : 'Nicht gelistet';
    const midLabel = p.sold ? 'Verkauft' : 'Gebot';
    const midVal = p.sold ? fmt(p.soldFor) : fmt(p.currentBid);
    const market = p.isPlayer ? marketPrice(p.resourceId) : null;
    const boughtChip = p.sold
      ? `<span class="fcpt-chip">Gekauft: <b>${p.bought ? fmt(p.bought) : 'gezogen'}</b></span>`
      : `<button class="fcpt-chip fcpt-edit" data-act="editBought" data-iid="${p.itemId ?? ''}" title="Kaufpreis eintragen/ändern">Gekauft: <b>${p.bought ? fmt(p.bought) : 'gezogen'}</b>${p.boughtManual ? ' (manuell)' : p.boughtAuto ? ' (erfasst)' : ''} ✎</button>`;
    const beChip = !p.sold && p.bought ? `<span class="fcpt-chip be" title="Mindestpreis, damit du nach 5 % Steuer keinen Verlust machst">Ohne Verlust ab <b>${fmt(breakEven(p.bought))}</b></span>` : '';
    return `
      <div class="fcpt-card ${cls}" data-rid="${p.resourceId}" data-iid="${p.itemId ?? ''}">
        <div class="c-top">
          <div class="c-badge"><b>${esc(p.rating ?? '')}</b><small>${esc(p.position)}</small></div>
          <div class="c-main"><div class="c-name">${esc(p.name)}</div><span class="c-status ${cls}">${esc(status)}</span></div>
          <div class="c-profit"><div class="fcpt-profit">${profitCell(p, market)}</div><div class="c-plabel">${profitLabel(p)}</div></div>
        </div>
        <div class="c-stats">
          <div><span>Start</span><b>${fmt(p.startPrice)}</b></div>
          <div><span>Sofortkauf</span><b>${fmt(p.buyNow)}</b></div>
          <div><span>${midLabel}</span><b>${midVal}</b></div>
          <div><span>Markt</span><b class="fcpt-market">${p.isPlayer ? fmt(market) : '–'}</b></div>
        </div>
        <div class="fcpt-chips">${boughtChip}${beChip}${p.isPlayer ? expiredChip(p, market) : ''}${p.isPlayer && !p.sold ? `<button class="fcpt-chip fcpt-edit" data-act="target" data-iid="${p.itemId ?? ''}" title="Verkaufs-Alarm: melden, wenn der Futbin-Preis dein Ziel erreicht">${SELLALERT.has(p.itemId) ? '🎯 Ziel ' + fmt(SELLALERT.get(p.itemId).target) : '🎯 Verkaufsziel'}</button>` : ''}<span class="fcpt-prices" style="display:contents">${p.isPlayer ? chipsHtml(p.resourceId) : ''}</span></div>
        <div class="fcpt-warn">${p.isPlayer ? listingWarn(p, market) : ''}</div>
      </div>`;
  }

  function render() {
    if (view === 'settings' || view === 'trade') return;
    if (view === 'hist') return renderHistory();
    if (!items.length) return setMsg('Deine Transferliste ist leer.');
    const order = (p) => (p.sold ? 0 : p.expired ? 1 : p.active ? 2 : 3);
    const pv = (p) => profitValue(p, p.isPlayer ? marketPrice(p.resourceId) : null);
    const cmp = {
      status: (a, b) => order(a) - order(b),
      profitDesc: (a, b) => (pv(b) ?? -1e12) - (pv(a) ?? -1e12),
      profitAsc: (a, b) => (pv(a) ?? 1e12) - (pv(b) ?? 1e12),
      marketDesc: (a, b) => (marketPrice(b.resourceId) || 0) - (marketPrice(a.resourceId) || 0),
      name: (a, b) => String(a.name).localeCompare(String(b.name), 'de'),
    }[settings.sort] || ((a, b) => order(a) - order(b));
    const sorted = [...items].sort(cmp);
    listEl.innerHTML = UIB.headHtml() + UIB.listHtml(sorted);
    sumEl.innerHTML = overviewHtml();
    updateStand();
    UIB.after();
  }

  function updatePrices(rid) {
    UIB.updateRow(rid);
    if (view === 'home') UIB.after();
    panel.querySelectorAll(`.fcpt-card[data-rid="${rid}"]`).forEach((card) => {
      card.querySelector('.fcpt-prices').innerHTML = chipsHtml(rid);
      card.querySelector('.fcpt-market').textContent = fmt(marketPrice(rid));
      const p = items.find((x) => card.dataset.iid !== '' && String(x.itemId) === card.dataset.iid) ||
        items.find((x) => String(x.resourceId) === card.dataset.rid);
      if (p) {
        card.querySelector('.fcpt-warn').innerHTML = listingWarn(p, marketPrice(rid));
        const pc = card.querySelector('.fcpt-profit');
        if (pc) pc.innerHTML = profitCell(p, marketPrice(rid));
      }
    });
    updateOverview();
  }

  function sumSince(ms) {
    const from = ms == null ? 0 : ms;
    const rows = history.filter((h) => h.t >= from);
    return { n: rows.length, profit: rows.reduce((s, h) => s + (h.profit || 0), 0) };
  }

  function renderHistory() {
    const d0 = new Date(); d0.setHours(0, 0, 0, 0);
    const tiles = [
      ['Heute', sumSince(d0.getTime())],
      ['Letzte 7 Tage', sumSince(Date.now() - 7 * 864e5)],
      ['Letzte 30 Tage', sumSince(Date.now() - 30 * 864e5)],
      ['Gesamt', sumSince(null)],
    ].map(([l, x]) => `<div class="fcpt-tile"><div class="l">${l}</div><div class="v ${profitCls(x.profit)}">${signed(x.profit)}</div><div class="s">${x.n} Verkäufe</div></div>`).join('');
    const rows = [...history].sort((a, b) => b.t - a.t).slice(0, 200).map((h) => `
      <tr><td>${new Date(h.t).toLocaleString('de-DE', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}</td>
      <td>${esc(h.rating ?? '')} ${esc(h.name)}</td><td class="n">${h.bought ? fmt(h.bought) : 'gezogen'}</td>
      <td class="n">${fmt(h.sold)}</td><td class="n ${profitCls(h.profit)}">${signed(h.profit)}</td></tr>`).join('');
    listEl.innerHTML = `
      <div class="fcpt-tiles">${tiles}</div>
      ${history.length ? statsHtml() : ''}
      <div class="fcpt-actions"><button data-act="csv">⬇ Als CSV exportieren</button><button data-act="clear">Historie löschen</button></div>
      ${history.length ? `<table class="fcpt-hist"><thead><tr><th>Erkannt</th><th>Spieler</th><th style="text-align:right">Gekauft</th><th style="text-align:right">Verkauft</th><th style="text-align:right">Profit</th></tr></thead><tbody>${rows}</tbody></table>`
        : '<div class="fcpt-msg">Noch keine Verkäufe gespeichert. Öffne die Transferliste, dann werden verkaufte Karten automatisch erfasst.</div>'}`;
    sumEl.textContent = `${history.length} gespeicherte Verkäufe`;
  }
  // Profit-Statistik: Tagesprofit der letzten 14 Tage + beste/schlechteste Trades + lohnendste Spieler
  function statsHtml() {
    const days = 14;
    const d0 = new Date(); d0.setHours(0, 0, 0, 0);
    const buckets = [];
    for (let i = days - 1; i >= 0; i--) {
      const from = d0.getTime() - i * 864e5;
      const rows = history.filter((h) => h.t >= from && h.t < from + 864e5);
      buckets.push({ from, n: rows.length, v: rows.reduce((a, h) => a + (h.profit || 0), 0) });
    }
    const W = 380, H = 130, padL = 4, padR = 4, padT = 10, padB = 18;
    const max = Math.max(1, ...buckets.map((b) => b.v)), min = Math.min(0, ...buckets.map((b) => b.v));
    const y = (v) => padT + (max - v) / (max - min) * (H - padT - padB);
    const bw = (W - padL - padR) / days;
    const bars = buckets.map((b, i) => {
      const x = padL + i * bw + bw * 0.2, w = bw * 0.6;
      const y0 = y(0), y1 = y(b.v);
      const top = Math.min(y0, y1), h = Math.max(b.v ? 2 : 0, Math.abs(y1 - y0));
      const col = b.v >= 0 ? '#22c55e' : '#ef4444';
      const lbl = new Date(b.from).toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit' });
      const tip = `${lbl}: ${signed(b.v)} (${b.n} Verkäufe)`;
      const showX = i % 2 === (days - 1) % 2;
      return `<g><title>${tip}</title>
        <rect x="${padL + i * bw}" y="${padT}" width="${bw}" height="${H - padT - padB}" fill="transparent"></rect>
        ${h ? `<rect x="${x}" y="${top}" width="${w}" height="${h}" rx="3" fill="${col}"></rect>` : ''}
        ${showX ? `<text x="${x + w / 2}" y="${H - 5}" text-anchor="middle" font-size="9" fill="#8b98aa">${lbl}</text>` : ''}</g>`;
    }).join('');
    const zero = `<line x1="${padL}" x2="${W - padR}" y1="${y(0)}" y2="${y(0)}" stroke="#33425a" stroke-width="1"></line>`;
    const best = [...history].sort((a, b) => (b.profit || 0) - (a.profit || 0)).slice(0, 5);
    const worst = [...history].sort((a, b) => (a.profit || 0) - (b.profit || 0)).filter((h) => (h.profit || 0) < 0).slice(0, 5);
    const byPlayer = {};
    for (const h of history) {
      const k = `${h.rating ?? ''} ${h.name}`;
      const e = byPlayer[k] || (byPlayer[k] = { n: 0, v: 0 });
      e.n++; e.v += h.profit || 0;
    }
    const players = Object.entries(byPlayer).sort((a, b) => b[1].v - a[1].v).slice(0, 5);
    const row = (l, v, extra = '') => `<div class="r"><span>${esc(l)}${extra}</span><b class="${profitCls(v)}">${signed(v)}</b></div>`;
    const total14 = buckets.reduce((a, b) => a + b.v, 0);
    return `
      <div class="fcpt-sec">Statistik</div>
      <div class="fcpt-chart"><div class="cap"><span>Profit pro Tag – letzte 14 Tage</span><span class="${profitCls(total14)}">${signed(total14)}</span></div>
        <svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Profit pro Tag der letzten 14 Tage">${zero}${bars}</svg></div>
      <div class="fcpt-2col">
        <div class="fcpt-mini"><div class="h">Beste Trades</div>${best.map((h) => row(`${h.rating ?? ''} ${h.name}`, h.profit || 0)).join('')}</div>
        <div class="fcpt-mini"><div class="h">Lohnendste Spieler</div>${players.map(([k, e]) => row(k, e.v, ` <span class="fcpt-muted">(${e.n}×)</span>`)).join('')}</div>
      </div>
      ${worst.length ? `<div class="fcpt-mini"><div class="h">Verlust-Trades</div>${worst.map((h) => row(`${h.rating ?? ''} ${h.name}`, h.profit || 0)).join('')}</div>` : ''}
      <div class="fcpt-sec">Alle Verkäufe</div>`;
  }

  onHistoryChange = () => { if (view === 'hist' && panel.classList.contains('open')) renderHistory(); };

  function exportCsv() {
    const head = 'Erkannt am;Spieler;Rating;Gekauft;Verkauft;Netto-Profit';
    const lines = history.map((h) => [new Date(h.t).toLocaleString('de-DE'), `"${String(h.name).replace(/"/g, '""')}"`, h.rating ?? '', h.bought || 0, h.sold, h.profit ?? ''].join(';'));
    const blob = new Blob(['\ufeff' + [head, ...lines].join('\r\n')], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `fc27-verkaeufe-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  }

  async function fetchSource(key, players, myRun) {
    const src = SOURCES[key];
    await Promise.all(players.map(async (p) => {
      const rid = p.resourceId;
      priceStore[rid] = priceStore[rid] || {};
      priceStore[rid][key] = { loading: true };
      updatePrices(rid);
      try {
        priceStore[rid][key] = { v: await getPrice(key, p) };
      } catch (e) {
        priceStore[rid][key] = { err: `${src.label}: ${e.message}` };
        log(key, p.name, e);
      }
      if (myRun === runId) updatePrices(rid);
    }));
  }

  async function refresh() {
    const myRun = ++runId;
    setMsg('Lade Transferliste …');
    try {
      items = (await loadTransferList()).map((raw) => { const x = mapItem(raw); if (x) x.__raw = raw; return x; }).filter(Boolean);
    } catch (e) {
      setMsg(e.message);
      return;
    }
    if (myRun !== runId) return;
    items.forEach(recordSale);
    items.forEach(noteExpired);
    items.forEach((x) => { if (x.itemId != null) ownIds.add(x.itemId); });
    priceStore = {};
    render();
    if (view === 'hist') return;
    const seen = new Set();
    const players = items.filter((p) => p.isPlayer && !seen.has(p.resourceId) && seen.add(p.resourceId));
    await Promise.all(enabledSources().map((k) => fetchSource(k, players, myRun)));
    lastRefresh = Date.now();
    if (myRun === runId && view === 'list' && settings.sort !== 'status') render();
  }
  let lastRefresh = 0;

  // Ereignisse
  btn.addEventListener('click', () => {
    const open = panel.classList.toggle('open');
    if (open && !items.length) refresh();
  });
  panel.addEventListener('click', (e) => {
    const actEl = e.target.closest && e.target.closest('[data-act]');
    const act = actEl && actEl.dataset.act;
    if (act === 'close') panel.classList.remove('open');
    if (act === 'refresh') refresh();
    if (act === 'reload') { cacheClear(); refresh(); redecorateAll(); }
    if (act === 'target') {
      const b = e.target.closest('[data-act="target"]');
      const it = items.find((x) => String(x.itemId) === b.dataset.iid);
      if (it) { SELLALERT.toggle(it, marketPrice(it.resourceId)); render(); }
      return;
    }
    if (act === 'editBought') {
      const b = e.target.closest('[data-act="editBought"]');
      const it = items.find((x) => String(x.itemId) === b.dataset.iid);
      if (!it) return;
      const inp = document.createElement('input');
      inp.type = 'number'; inp.min = '0'; inp.step = '50'; inp.className = 'fcpt-boughtinput';
      inp.placeholder = 'Kaufpreis'; inp.value = it.bought || '';
      b.replaceWith(inp); inp.focus(); inp.select();
      let done = false;
      const save = () => {
        if (done) return; done = true;
        const v = Math.max(0, parseInt(inp.value, 10) || 0);
        setManualBought(it.itemId, v || null);
        items = items.map((x) => (x.itemId === it.itemId && x.__raw ? mapItem(x.__raw) : x));
        render(); redecorateAll();
      };
      inp.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') save(); if (ev.key === 'Escape') { done = true; render(); } });
      inp.addEventListener('blur', save);
    }
    if (act === 'csv') exportCsv();
    if (act === 'clear' && confirm('Gesamte Profit-Historie löschen?')) { history = []; GM_setValue(HIST_KEY, history); renderHistory(); }
    const tab = e.target.dataset && e.target.dataset.tab;
    if (tab) {
      view = tab;
      panel.querySelectorAll('[data-tab]').forEach((b) => b.classList.toggle('on', b.dataset.tab === tab));
      panel.classList.toggle('v-settings', tab === 'settings');
      panel.classList.toggle('v-hist', tab === 'hist');
      panel.classList.toggle('v-trade', tab === 'trade');
      if (tab === 'settings') return;
      if (tab === 'trade') { const tr = panel.querySelector('.fcpt-trade'); if (!tr.__mounted) { TRADE.mount(tr); tr.__mounted = true; } return; }
      if (tab === 'hist') renderHistory(); else if (items.length) render(); else refresh();
    }
  });
  panel.addEventListener('change', (e) => {
    const t = e.target;
    if (t.dataset.set) settings[t.dataset.set] = t.value;
    if (t.dataset.src) settings.sources[t.dataset.src] = t.checked;
    if (t.dataset.opt === 'inline') { settings.inline = t.checked; saveSettings(); return; }
    if (t.dataset.opt === 'autoRefresh') { settings.autoRefresh = t.checked; saveSettings(); return; }
    if (t.dataset.opt === 'hotkeys') { settings.hotkeys = t.checked; saveSettings(); return; }
    if (t.dataset.opt === 'bumpMinBin') { settings.bumpMinBin = t.checked; saveSettings(); return; }
    if (t.dataset.set === 'bumpField' || t.dataset.set === 'touchBar') { saveSettings(); return; }
    if (t.dataset.opt === 'autoBack') { settings.autoBack = t.checked; saveSettings(); return; }
    if (t.dataset.set === 'stepField') { settings.stepField = parseInt(t.value, 10); saveSettings(); return; }
    if (t.dataset.key) return;
    if (t.dataset.opt === 'ampel') { settings.ampel = t.checked; saveSettings(); redecorateAll(); return; }
    if (t.dataset.opt === 'showBought') { settings.showBought = t.checked; saveSettings(); redecorateAll(); return; }
    if (t.dataset.set === 'sort') { settings.sort = t.value; saveSettings(); if (items.length) render(); return; }
    if (t.dataset.num) { settings[t.dataset.num] = Math.max(0, parseInt(t.value, 10) || 0); saveSettings(); return; }
    saveSettings();
    if (t.dataset.set === 'mainSource') { if (items.length) render(); Object.keys(priceStore).forEach(updatePrices); }
    else refresh();
  });

  // ------------------------------------------------------------------
  // Anzeige direkt in EAs Transferliste (wie Paletools / FC Enhancer)
  // ------------------------------------------------------------------
  const decorated = new Map();   // Zeile -> Item, für Auto-Aktualisieren und Ampel
  let lastSelected = null;       // zuletzt angeklickte Karte (für "Preis übernehmen")
  function redecorateAll() {
    for (const [root, raw] of decorated) {
      if (!root.isConnected) { decorated.delete(root); continue; }
      decorateRow(root, raw);
    }
  }

  // Einkaufspreis oben auf der Karte + Gewinn-% (nach 5 % Steuer) neben Startpreis / Sofortkauf / Gebot
  const LBL_RE = { start: /^(startpreis|start price|startgebot|min\.? ?gebot)\b/i, bin: /^(sofortkauf|buy now)\b/i, bid: /^(gebot|aktuelles gebot|bid|current bid)\b/i };
  function boughtOnCard(root, p, isMarket) {
    root.querySelectorAll('.fcpt-buybadge,.fcpt-pct').forEach((e) => e.remove());
    if (!settings.showBought || isMarket || !p.isPlayer || !p.bought) return;
    // Plakette auf das Kartenbild (Fallback: Zeile selbst)
    const card = root.querySelector('.entityContainer, .ut-item-view, .player.item, .small.player, [class*="item-view"], .rowContent > div') || root;
    if (!/^(relative|absolute|fixed|sticky)$/.test(card.style.position || getComputedStyle(card).position || '')) card.style.position = 'relative';
    const bd = document.createElement('div');
    bd.className = 'fcpt-buybadge' + (p.boughtManual ? ' man' : '');
    bd.title = p.boughtManual ? 'Kaufpreis (von dir eingetragen)' : 'Kaufpreis';
    bd.innerHTML = `<span class="ck">✓</span>${fmt(p.bought)}`;
    card.appendChild(bd);
    // Prozente neben EAs Beschriftungen
    const pct = (v) => (v ? Math.round(((afterTax(v) - p.bought) / p.bought) * 100) : null);
    const vals = { start: p.startPrice, bin: p.buyNow, bid: p.currentBid || p.startPrice };
    const seen = new Set();
    for (const el of root.querySelectorAll('span, div, label, p')) {
      if (el.children.length || el.closest('.fcpt-inline, .fcpt-buybadge')) continue;
      const t = (el.textContent || '').replace(/\s+/g, ' ').trim().replace(/:$/, '');
      if (!t || t.length > 22) continue;
      const k = Object.keys(LBL_RE).find((x) => LBL_RE[x].test(t));
      if (!k || seen.has(k)) continue;
      const v = pct(vals[k]);
      if (v == null) continue;
      seen.add(k);
      const s2 = document.createElement('span');
      s2.className = 'fcpt-pct ' + (v >= 0 ? 'pos' : 'neg');
      s2.textContent = ` (${v > 0 ? '' : ''}${v}%)`;
      s2.title = `Gewinn nach 5 % Steuer, bezogen auf deinen Kaufpreis ${fmt(p.bought)}`;
      el.appendChild(s2);
    }
  }

  function decorateRow(root, raw) {
    if (!root || !raw) return;
    const p = mapItem(raw);
    if (!p) return;
    decorated.set(root, raw);
    if (!root.__fcptClick) {
      root.__fcptClick = true;
      root.addEventListener('click', () => { lastSelected = decorated.get(root) || raw; updateListButton(); }, true);
    }
    recordSale(p);
    noteExpired(p);
    // Fremde Angebote (Transfermarkt-Suche, Transferziele) vs. eigene Karten
    const inSearch = !!(root.closest && root.closest('.SearchResults, .ut-market-search-results-view, .ut-search-results-view'));
    // Nicht gelistete eigene Karten haben keine Auktion (tradeId 0) – die zählen nie als Markt-Angebot
    const hasAuction = !!toNum(p.tradeId);
    const isMarket = !ownIds.has(p.itemId) && hasAuction && (p.tradeOwner === false || (p.tradeOwner == null && inSearch));
    if (isMarket && p.active && p.tradeId != null) marketRows.set(p.tradeId, { raw, root });
    root.classList.remove('fcpt-bargain', 'fcpt-good', 'fcpt-bad', 'fcpt-meh', 'fcpt-watchhit');
    root.querySelectorAll('.fcpt-inline').forEach((e) => e.remove());
    boughtOnCard(root, p, isMarket);
    const box = document.createElement('div');
    box.className = 'fcpt-inline';
    root.classList.add('fcpt-has-inline');
    root.appendChild(box);
    const prices = {};

    const draw = () => {
      const keys = enabledSources();
      // Verbrauchsobjekte (Chemie-Styles): Preis aus der Futbin-Consumables-Liste
      const consV = !p.isPlayer && typeof CONS !== 'undefined' ? CONS.price(p) : null;
      const lv = p.isPlayer ? liveGet(p.resourceId) : null;
      const main = p.isPlayer ? ((lv && lv.v) || (prices[settings.mainSource] && prices[settings.mainSource].v) ||
        keys.map((k) => prices[k] && prices[k].v).find(Boolean) || null) : consV;
      // Nur mit echtem Futbin-Preis (bzw. Chemie-Style-Preis) als Schnäppchen markieren – EA-Schätzung ist dafür zu ungenau
      const reliable = !p.isPlayer || !!(lv && lv.v) || !!(prices.futbin && prices.futbin.v);
      let profitHtml = '';
      if (isMarket) {
        root.classList.remove('fcpt-bargain');
        if (main && p.buyNow && !reliable) {
          const v = afterTax(main) - p.buyNow;
          profitHtml = `<span class="fcpt-chip" title="Nur grobe Schätzung aus EAs Durchschnitt (korrigiert) – Futbin-Preis fehlt">≈ Gewinn ${signed(v)}?</span>`;
        } else if (main && p.buyNow) {
          const v = afterTax(main) - p.buyNow;
          if (v >= settings.minBargain) {
            root.classList.add('fcpt-bargain');
            profitHtml = `<span class="fcpt-chip deal" title="Gewinn nach 5 % Steuer">💰 Schnäppchen ${signed(v)}</span>`;
          } else {
            profitHtml = `<span class="fcpt-chip ${v >= 0 ? 'profit' : 'loss'}" title="Gewinn bei Weiterverkauf zum Marktpreis, nach 5 % Steuer">Gewinn <b>${signed(v)}</b></span>`;
          }
        }
      } else if (p.sold && p.profit != null) {
        profitHtml = `<span class="fcpt-chip ${p.profit >= 0 ? 'profit' : 'loss'}">Profit: <b>${signed(p.profit)}</b></span>`;
      } else if (p.potentialProfit != null) {
        profitHtml = `<span class="fcpt-chip ${p.potentialProfit >= 0 ? 'profit' : 'loss'}">Bei Sofortkauf: <b>${signed(p.potentialProfit)}</b></span>`;
      } else if (main && p.bought) {
        const v = afterTax(main) - p.bought;
        profitHtml = `<span class="fcpt-chip ${v >= 0 ? 'profit' : 'loss'}">Bei Marktpreis: <b>${signed(v)}</b></span>`;
      }
      // In Suchergebnissen nur das Wichtigste (Markt · Gewinn · Gebot) – die Einzelquellen stehen im Tooltip
      const chips = p.isPlayer && !isMarket ? keys.map((k) => {
        const e = prices[k];
        const val = !e ? '…' : e.err ? '✕' : fmt(e.v);
        const url = k === 'futbin' ? futbinUrl(p.resourceId) : null;
        return url
          ? `<a class="fcpt-chip" href="${url}" target="_blank" rel="noopener" title="Futbin-Seite öffnen">${SOURCES[k].label}: <b>${val}</b> ↗</a>`
          : `<span class="fcpt-chip" title="${esc((e && e.err) || '')}">${SOURCES[k].label}: <b>${val}</b></span>`;
      }).join('') : '';
      // Ampel: grün = Gewinn, rot = Verlust, orange = Preis falsch gesetzt
      root.classList.remove('fcpt-good', 'fcpt-bad', 'fcpt-meh');
      if (settings.ampel && !isMarket && p.isPlayer) {
        const warn = listingWarn(p, main);
        const v = profitValue(p, main);
        if (warn) root.classList.add('fcpt-meh');
        else if (v != null && v > 0) root.classList.add('fcpt-good');
        else if (v != null && v < 0) root.classList.add('fcpt-bad');
      }
      const srcTip = keys.map((k) => `${SOURCES[k].label}: ${prices[k] ? (prices[k].err ? '✕' : fmt(prices[k].v)) : '…'}`).join(' · ');
      box.innerHTML = (p.isPlayer ? `<span class="fcpt-chip main" title="${esc(srcTip)}">Markt <b>${fmt(main)}</b></span>` : consV ? `<span class="fcpt-chip main" title="Futbin – Chemie-Style">🧪 Markt: <b>${fmt(consV)}</b></span>` : '') + chips + profitHtml +
        (!isMarket ? listingWarn(p, main) : '') + (isMarket && p.active ? bidChip(p) : '') +
        (!isMarket && p.isPlayer && p.bought && !p.sold ? `<span class="fcpt-chip be">Ohne Verlust ab <b>${fmt(breakEven(p.bought))}</b></span>` : '') +
        (isMarket && p.isPlayer ? WATCH.marketChip(p, root) : '') +
        (!isMarket && p.isPlayer ? expiredChip(p, main) : '');
      if (p.isPlayer) box.insertAdjacentHTML('beforeend', lv ? liveChip(p) : `${!isMarket && pricesDisagree(keys.map((k) => prices[k] && prices[k].v)) ? '<span class="fcpt-chip warn">⚠ Preise uneinig</span>' : ''}${liveChip(p)}`);
      const lb = box.querySelector('[data-live]');
      if (lb) { lb.__p = p; lb.__ref = main; lb.__redraw = draw; }
    };

    draw();
    box.addEventListener('click', (e) => { if (e.target.closest('a')) e.stopPropagation(); });
    if (!p.isPlayer) return;
    enabledSources().forEach((k) => {
      getPrice(k, p)
        .then((v) => { prices[k] = { v }; })
        .catch((e) => { prices[k] = { err: e.message }; log(k, p.name, e); })
        .finally(() => { if (box.isConnected) draw(); });
    });
  }

  // ------------------------------------------------------------------
  // Gebots-Helfer: auf alle aktuell angezeigten Suchergebnisse bis Max-Gebot bieten
  // Wird nur durch deinen Klick gestartet – keine automatische Suche.
  // ------------------------------------------------------------------
  const marketRows = new Map();   // tradeId -> { raw, root }
  const bidDone = {};             // tradeId -> { ok, amount, err }
  let bidRunning = false, bidStop = false;

  const bidStep = (v) => (v < 1000 ? 50 : v < 10000 ? 100 : v < 50000 ? 250 : v < 100000 ? 500 : 1000);
  const nextBid = (p) => (p.currentBid ? p.currentBid + bidStep(p.currentBid) : p.startPrice || null);

  function bidChip(p) {
    const d = bidDone[p.tradeId];
    if (d && d.ok && p.bidState !== 'outbid') return `<span class="fcpt-chip bidok">✓ Geboten ${fmt(d.amount)}</span>`;
    if (d && d.err) return `<span class="fcpt-chip biderr" title="${esc(d.err)}">✕ Gebot abgelehnt</span>`;
    if (p.bidState === 'highest') return `<span class="fcpt-chip bidok">✓ Höchstbietender</span>`;
    const nb = nextBid(p);
    if (!nb) return '';
    return `<span class="fcpt-chip nb ${nb > settings.maxBid ? 'over' : ''}" title="${nb > settings.maxBid ? 'Liegt über deinem Max.-Gebot' : 'Nächstes gültiges Gebot'}">Gebot <b>${fmt(nb)}</b>${nb > settings.maxBid ? ' ↑' : ''}</span>`;
  }

  function eligibleBids() {
    const out = [];
    for (const [tid, r] of marketRows) {
      if (!r.root.isConnected) { marketRows.delete(tid); continue; }
      const p = mapItem(r.raw);
      if (!p || !p.active) continue;
      if (p.expires != null && p.expires >= 0 && p.expires < CONFIG.minSecondsLeft) continue;
      if (p.bidState === 'highest') continue;
      if (bidDone[tid] && bidDone[tid].ok && p.bidState !== 'outbid') continue;
      const nb = nextBid(p);
      if (nb && nb <= settings.maxBid) out.push({ tid, raw: r.raw, root: r.root, p, nb });
    }
    return out.sort((a, b) => (a.p.expires ?? 1e9) - (b.p.expires ?? 1e9));
  }

  function userCoins() {
    try {
      const u = W.services.User.getUser();
      return toNum(u.coins && (u.coins.amount ?? u.coins));
    } catch { return null; }
  }

  function placeBid(raw, amount) {
    return new Promise((resolve, reject) => {
      const svc = W.services && W.services.Item;
      if (!svc || typeof svc.bid !== 'function') return reject(new Error('Bieten-Funktion der Web App nicht gefunden'));
      try {
        svc.bid(raw, amount).observe(W, (obs, res) => {
          if (obs && typeof obs.unobserve === 'function') obs.unobserve(W);
          if (res && res.success) resolve();
          else reject(new Error('EA-Fehler ' + ((res && (res.status || (res.error && res.error.code))) || 'unbekannt')));
        });
      } catch (e) { reject(e); }
    });
  }

  const bidbar = document.createElement('div');
  bidbar.id = 'fcpt-bidbar';
  bidbar.innerHTML = `<span>Max-Gebot</span><input type="number" min="0" step="50" data-bid="max"><button data-bid="run">Alle bieten</button><span class="st"></span>`;
  document.body.appendChild(bidbar);
  const bidInput = bidbar.querySelector('[data-bid="max"]');
  const bidBtn = bidbar.querySelector('[data-bid="run"]');
  const bidStatus = bidbar.querySelector('.st');
  bidInput.value = settings.maxBid;
  const setBidStatus = (m) => { bidStatus.textContent = m; bidStatus.title = m; };

  function redrawRow(r) {
    // Chips der Zeile neu zeichnen, ohne neue Preisabrufe (Preise kommen aus dem Cache)
    if (r.root.isConnected) decorateRow(r.root, r.raw);
  }

  function updateBidBar() {
    for (const [tid, r] of marketRows) if (!r.root.isConnected) marketRows.delete(tid);
    bidbar.classList.toggle('show', marketRows.size > 0 || bidRunning);
    if (!bidRunning) bidBtn.textContent = `Alle bieten (${Math.min(eligibleBids().length, CONFIG.maxBidsPerRun)})`;
  }
  setInterval(updateBidBar, 1000);

  bidInput.addEventListener('change', () => {
    settings.maxBid = Math.max(0, parseInt(bidInput.value, 10) || 0);
    saveSettings();
    for (const r of marketRows.values()) redrawRow(r);
    updateBidBar();
  });

  bidBtn.addEventListener('click', async () => {
    if (bidRunning) { bidStop = true; setBidStatus('Wird nach dem laufenden Gebot gestoppt …'); return; }
    const list = eligibleBids().slice(0, CONFIG.maxBidsPerRun);
    if (!list.length) { setBidStatus(`Keine Karte mit nächstem Gebot bis ${fmt(settings.maxBid)}`); return; }
    const total = list.reduce((s, x) => s + x.nb, 0);
    const coins = userCoins();
    const msg = `${list.length} Gebote bis max. ${fmt(settings.maxBid)} Münzen abgeben?\n\n` +
      `Dafür werden bis zu ${fmt(total)} Münzen gebunden, bis du überboten wirst.` +
      (coins != null ? `\nDein Guthaben: ${fmt(coins)}` : '');
    if (!confirm(msg)) return;

    bidRunning = true; bidStop = false;
    bidBtn.textContent = '■ Stopp'; bidBtn.classList.add('stop');
    let ok = 0, failsInRow = 0, spent = 0, i = 0;
    for (const x of list) {
      i++;
      if (bidStop) break;
      if (!x.root.isConnected) continue;
      const c = userCoins();
      if (c != null && c < x.nb) { setBidStatus('Guthaben reicht nicht mehr – gestoppt'); break; }
      setBidStatus(`${i}/${list.length}: biete ${fmt(x.nb)} auf ${x.p.name} …`);
      try {
        await placeBid(x.raw, x.nb);
        bidDone[x.tid] = { ok: true, amount: x.nb };
        ok++; spent += x.nb; failsInRow = 0;
      } catch (e) {
        bidDone[x.tid] = { err: e.message };
        failsInRow++;
        log('Gebot fehlgeschlagen', x.p.name, e);
        if (failsInRow >= 3) { redrawRow(x); setBidStatus(`3 Fehler hintereinander – gestoppt (${e.message})`); break; }
      }
      redrawRow(x);
      await sleep(CONFIG.bidDelayMin + Math.random() * (CONFIG.bidDelayMax - CONFIG.bidDelayMin));
    }
    bidRunning = false;
    bidBtn.classList.remove('stop');
    if (!/gestoppt/.test(bidStatus.textContent) || bidStop) {
      setBidStatus(`${ok} Gebote abgegeben · ${fmt(spent)} Münzen gebunden${bidStop ? ' · abgebrochen' : ''}`);
    }
    updateBidBar();
  });

  // ------------------------------------------------------------------
  // Preis mit 1 Klick übernehmen (Schnellverkauf-/Anbieten-Bereich)
  // Füllt nur die Felder aus – anbieten musst du selbst.
  // ------------------------------------------------------------------
  const PRICE_STEPS = [[1000, 50], [10000, 100], [50000, 250], [100000, 500], [Infinity, 1000]];
  const stepFor = (v) => PRICE_STEPS.find(([lim]) => v < lim)[1];
  const roundPrice = (v) => { const st = stepFor(v); return Math.max(200, Math.round(v / st) * st); };
  const lowerStep = (v) => Math.max(150, v - stepFor(v - 1));

  function findListPanel() {
    const direct = document.querySelector('.ut-quick-list-panel-view, .QuickListPanel');
    if (direct) return direct;
    const btn = [...document.querySelectorAll('button')].find((b) => /auf transfermarkt anbieten|list on transfer market/i.test(b.textContent));
    return btn ? btn.closest('.ut-quick-list-panel-view, .panelActions, .DetailPanel, section, div') : null;
  }

  function setInputValue(input, value) {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    input.focus();
    setter.call(input, String(value));
    ['input', 'keyup', 'change', 'blur'].forEach((ev) => input.dispatchEvent(new Event(ev, { bubbles: true })));
  }

  let listBtn = null;
  const setText = (el, t) => { if (el.textContent !== t) el.textContent = t; };  // verhindert Endlosschleife mit dem MutationObserver
  function updateListButton() {
    const host = findListPanel();
    if (!host) { if (listBtn) { listBtn.remove(); listBtn = null; } return; }
    if (!listBtn || !host.contains(listBtn)) {
      if (listBtn) listBtn.remove();
      listBtn = document.createElement('div');
      listBtn.innerHTML = `<button id="fcpt-listbtn">💰 Futbin-Preis übernehmen</button><div class="fcpt-listhint"></div>`;
      host.insertBefore(listBtn, host.firstChild);
      listBtn.querySelector('button').addEventListener('click', applyListPrice);
    }
    const hint = listBtn.querySelector('.fcpt-listhint');
    const b = listBtn.querySelector('button');
    const p = lastSelected && mapItem(lastSelected);
    if (!p || !p.isPlayer) { b.disabled = true; setText(hint, 'Karte in der Liste anklicken, dann hier übernehmen.'); return; }
    const m = cacheGet(`futbin:${settings.platform}:${p.resourceId}`);
    if (b.disabled !== !m) b.disabled = !m;
    if (!m) { setText(hint, `${p.name}: Futbin-Preis wird noch geladen …`); return; }
    const sugg = listSuggest(p, m);
    const bin = sugg.bin;
    const start = lowerStep(bin);
    const prof = p.bought ? afterTax(bin) - p.bought : null;
    setText(hint, `${p.name}: Start ${fmt(start)} · Sofortkauf ${fmt(bin)}` + (sugg.n >= 2 ? ` · ${sugg.n}× abgelaufen → günstiger` : '') + (prof != null ? ` · Profit ${signed(prof)}` : '') +
      (p.bought && bin < breakEven(p.bought) ? ` · ⚠ unter „ohne Verlust“ (${fmt(breakEven(p.bought))})` : ''));
  }

  function applyListPrice(e) {
    e.preventDefault(); e.stopPropagation();
    const host = findListPanel();
    const p = lastSelected && mapItem(lastSelected);
    if (!host || !p) return;
    const m = cacheGet(`futbin:${settings.platform}:${p.resourceId}`);
    if (!m) return;
    const sugg = listSuggest(p, m);
    const bin = sugg.bin;
    const start = lowerStep(bin);
    const inputs = [...host.querySelectorAll('input')].filter((i) => i.type !== 'checkbox' && i.offsetParent !== null);
    if (inputs.length < 2) { listBtn.querySelector('.fcpt-listhint').textContent = 'Preisfelder nicht gefunden – bitte „Schnellverkauf/Anbieten“ aufklappen.'; return; }
    setInputValue(inputs[0], start);
    setInputValue(inputs[1], bin);
    listBtn.querySelector('.fcpt-listhint').textContent = `Eingetragen: Start ${fmt(start)} · Sofortkauf ${fmt(bin)} – prüfen und selbst auf „Anbieten“ klicken.`;
  }

  let listObsPending = false;
  new MutationObserver(() => {
    if (listObsPending) return;
    listObsPending = true;
    requestAnimationFrame(() => { listObsPending = false; updateListButton(); });
  }).observe(document.body, { childList: true, subtree: true });

  // ------------------------------------------------------------------
  // Automatisch aktualisieren: alle 15 Min. neue Preise (nur wenn der Tab sichtbar ist)
  // ------------------------------------------------------------------
  setInterval(() => {
    updateStand();
    if (!settings.autoRefresh || document.visibilityState !== 'visible') return;
    if (Date.now() - (lastPriceFetch || 0) < CONFIG.cacheMinutes * 60000) return;
    if (Date.now() - lastRefresh < CONFIG.cacheMinutes * 60000) return;
    lastRefresh = Date.now();
    log('Auto-Aktualisieren');
    redecorateAll();
    if (panel.classList.contains('open') && view === 'list') refresh();
  }, 60000);

  // ------------------------------------------------------------------
  // Tastenkürzel zum Snipen: jede Taste = genau EIN Klick, den du sonst mit der Maus machst.
  // Nichts läuft von allein – ohne Tastendruck passiert nichts.
  // ------------------------------------------------------------------
  const toast = document.createElement('div');
  toast.id = 'fcpt-toast';
  document.body.appendChild(toast);
  let toastTimer = null;
  function showToast(msg, err) {
    toast.textContent = msg;
    toast.classList.toggle('err', !!err);
    toast.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toast.classList.remove('show'), 1400);
  }

  // sichtbar? (offsetParent ist bei position:fixed immer null – EAs neue Dialoge sind fixed, daher über die Maße prüfen)
  const shown = (el) => {
    if (!el || !el.isConnected) return false;
    if (el.offsetParent !== null) return true;
    const r = el.getBoundingClientRect();
    if (!r.width || !r.height) return false;
    const cs = getComputedStyle(el);
    return cs.visibility !== 'hidden' && cs.display !== 'none' && cs.opacity !== '0';
  };
  const visible = (el) => !!el && shown(el) && !el.disabled && !el.classList.contains('disabled');
  const btnText = (b) => (b.textContent || '').replace(/\s+/g, ' ').trim();
  const findButton = (re, root = document) =>
    [...root.querySelectorAll('button')].find((b) => visible(b) && !b.closest('#fcpt-panel, #fcpt-bidbar') && re.test(btnText(b)));

  // EA-Buttons reagieren auf Maus-/Touch-Ereignisse, nicht nur auf click()
  function pressButton(b) {
    const opts = { bubbles: true, cancelable: true, view: W };
    ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click'].forEach((t) => {
      const Ev = t.startsWith('pointer') && typeof PointerEvent === 'function' ? PointerEvent : MouseEvent;
      b.dispatchEvent(new Ev(t, opts));
    });
  }

  function findSearchButton() {
    return findButton(/^(suchen|search)$/i);
  }
  function findBackButton() {
    return [...document.querySelectorAll('.ut-navigation-button-control, button.ut-navigation-button-control')].find(visible);
  }
  function findBuyButton() {
    return [...document.querySelectorAll('button.buyButton')].find(visible) ||
      findButton(/^(sofortkauf|jetzt kaufen|buy now)\b/i);
  }
  function findConfirmButton() {
    const OK = /^(ok|okay|bestätigen|ja|yes|kaufen|jetzt kaufen|confirm)$/i;
    const dlg = [...document.querySelectorAll('.ea-dialog-view, .Dialog, .ut-dialog-view, [class*="dialog"], [class*="Dialog"], [class*="modal"], [class*="Modal"], [role="dialog"], [role="alertdialog"]')]
      .filter((d) => shown(d) && !d.closest('#fcpt-panel, #fcpt-sbc') && [...d.querySelectorAll('button')].some(visible)).pop();
    if (dlg) {
      const b = findButton(OK, dlg);
      if (b) return b;
    }
    // Rückfall: sichtbarer „Ok“-Knopf neben einem „Abbrechen“-Knopf (EAs Kauf-Bestätigung)
    const oks = [...document.querySelectorAll('button')].filter((b) => visible(b) && !b.closest('#fcpt-panel, #fcpt-bidbar, #fcpt-sbc') && OK.test(btnText(b)));
    const withCancel = oks.find((b) => { const box = b.parentElement && b.parentElement.parentElement; return box && [...box.querySelectorAll('button')].some((x) => /^(abbrechen|cancel|nein|no)$/i.test(btnText(x))); });
    return withCancel || (dlg ? [...dlg.querySelectorAll('button')].filter(visible).pop() : null);
  }

  // Min.-Sofortkauf abwechselnd eine Stufe hoch/runter -> EA liefert frische statt zwischengespeicherte Ergebnisse
  let bumpUp = true;
  // Wert in ein EA-Preisfeld schreiben (wie getippt)
  function setPriceInput(input, v) {
    try {
      input.focus();
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
      setter.call(input, String(v));
      ['input', 'change', 'keyup'].forEach((t) => input.dispatchEvent(new Event(t, { bubbles: true })));
      input.blur();
      input.dispatchEvent(new Event('blur', { bubbles: true }));
      return true;
    } catch (e) { return false; }
  }
  // Max.-Gebot je Suche eine Stufe höher (ab Startwert, oben angekommen wieder von vorn)
  function bumpMaxBid() {
    const filters = [...document.querySelectorAll('.search-prices .price-filter, .price-filter')].filter((f) => shown(f));
    const f = filters[1];
    if (!f) return false;
    const input = f.querySelector('input');
    const up = f.querySelector('.increment-value, button[class*="increment"]');
    const cur = input ? toNum(input.value) || 0 : 0;
    const start = Math.max(1000, settings.bumpStart || 1000000);
    if (cur < start || cur >= 14900000 || !up || !visible(up)) {
      return input ? setPriceInput(input, start) : false;
    }
    pressButton(up);
    return true;
  }
  // Min.-Sofortkauf je Suche eine Stufe höher bis zur Grenze (z. B. 1.000), dann wieder von vorn (leer)
  function bumpMinBinUp() {
    const filters = [...document.querySelectorAll('.search-prices .price-filter, .price-filter')].filter((f) => shown(f));
    const f = filters[2];
    if (!f) return false;
    const input = f.querySelector('input');
    const up = f.querySelector('.increment-value, button[class*="increment"]');
    const cur = input ? toNum(input.value) || 0 : 0;
    if (cur >= Math.max(200, settings.bumpMinMax || 1000)) {
      const down = f.querySelector('.clear-value, button[class*="clear"]');
      if (down && visible(down)) { pressButton(down); return true; }
      return input ? setPriceInput(input, '') : false;
    }
    if (!up || !visible(up)) return false;
    pressButton(up);
    return true;
  }
  function bumpMinBin() {
    if (settings.bumpField === 'maxBid') return bumpMaxBid();
    if (settings.bumpField === 'minBinUp') return bumpMinBinUp();
    const filters = [...document.querySelectorAll('.search-prices .price-filter, .price-filter')].filter((f) => f.offsetParent !== null);
    const minBin = filters[2];
    if (!minBin) return false;
    const up = minBin.querySelector('.increment-value, button[class*="increment"]');
    const down = minBin.querySelector('.decrement-value, button[class*="decrement"]');
    const input = minBin.querySelector('input');
    const cur = input ? toNum(input.value) || 0 : 0;
    const target = bumpUp || cur === 0 ? up : down;
    if (!target || !visible(target)) return false;
    pressButton(target);
    bumpUp = !bumpUp;
    return true;
  }

  const FIELD_NAMES = ['Min.-Gebot', 'Max.-Gebot', 'Min.-Sofortkauf', 'Max.-Sofortkauf'];
  function stepPrice(dir) {
    const filters = [...document.querySelectorAll('.search-prices .price-filter, .price-filter')].filter((f) => f.offsetParent !== null);
    const f = filters[settings.stepField];
    if (!f) return showToast('Preisfelder nicht gefunden – öffne die Transfermarkt-Suche', true);
    const b = f.querySelector(dir > 0 ? '.increment-value, button[class*="increment"]' : '.decrement-value, button[class*="decrement"]');
    if (!b || !visible(b)) return showToast(`${FIELD_NAMES[settings.stepField]}: Button nicht gefunden`, true);
    pressButton(b);
    setTimeout(() => {
      const inp = f.querySelector('input');
      showToast(`${dir > 0 ? '▲' : '▼'} ${FIELD_NAMES[settings.stepField]}: ${inp ? fmt(toNum(inp.value) || 0) : ''}`);
    }, 60);
  }

  function doSearch() {
    if (typeof GUARD !== 'undefined' && GUARD.blocked()) return showToast(`🛑 ${GUARD.level().text} – Pause empfohlen. Nochmal drücken = trotzdem suchen.`, true);
    const s = findSearchButton();
    if (s) {
      if (settings.bumpMinBin) bumpMinBin();
      pressButton(s);
      showToast('🔍 Suche');
      return;
    }
    // Auf der Ergebnisseite: erst zurück, dann suchen
    const back = findBackButton();
    if (!back) return showToast('Kein Suchen-Button gefunden – öffne die Transfermarkt-Suche', true);
    pressButton(back);
    let tries = 0;
    const iv = setInterval(() => {
      const s2 = findSearchButton();
      if (s2) {
        clearInterval(iv);
        if (settings.bumpMinBin) bumpMinBin();
        pressButton(s2);
        showToast('🔍 Neue Suche');
      } else if (++tries > 20) { clearInterval(iv); showToast('Suchen-Button nicht gefunden', true); }
    }, 50);
  }

  function doBuy() {
    const b = findBuyButton();
    if (!b) return showToast('Kein Sofortkauf-Button – Karte in den Ergebnissen auswählen', true);
    pressButton(b);
    showToast('💰 ' + btnText(b));
  }

  function doConfirm() {
    const b = findConfirmButton();
    if (!b) return showToast('Kein Bestätigen-Dialog offen', true);
    pressButton(b);
    showToast('✔ Bestätigt');
    if (settings.autoBack) {
      // kurz warten, bis EA den Kauf verarbeitet hat, dann eine Seite zurück zur Suche
      let tries = 0;
      const iv = setInterval(() => {
        if (findConfirmButton() && ++tries < 30) return;       // Dialog noch offen
        clearInterval(iv);
        setTimeout(() => {
          if (findSearchButton()) return;                      // schon auf der Suchseite
          const back = findBackButton();
          if (back) { pressButton(back); showToast('✔ Bestätigt · ← zurück zur Suche'); }
        }, 250);
      }, 50);
    }
  }

  // SNIPE: EIN Tastendruck = neu suchen, günstigstes Angebot wählen, Sofortkauf drücken.
  // Stoppt immer beim Bestätigen-Dialog – den Kauf bestätigst DU (Taste „OK“ oder Klick).
  // Keine Schleife: nichts passiert ohne deinen nächsten Tastendruck.
  let snipeBusy = false;
  const waitFor = (fn, ms = 3000, step = 60) => new Promise((resolve) => {
    const t0 = Date.now();
    const tick = () => { let v = null; try { v = fn(); } catch (e) { /* */ } if (v || Date.now() - t0 > ms) resolve(v || null); else setTimeout(tick, step); };
    tick();
  });
  const noResults = () => [...document.querySelectorAll('.ut-no-results-view, .no-results, [class*="no-results"]')].some(shown);
  function marketOffers() {
    const out = [];
    for (const [, r] of marketRows) {
      if (!r.root.isConnected || !shown(r.root)) continue;
      const p = mapItem(r.raw);
      if (p && p.active && p.buyNow) out.push({ p, root: r.root });
    }
    return out;
  }
  async function doSnipe() {
    if (snipeBusy) return;
    if (typeof GUARD !== 'undefined' && GUARD.blocked()) return showToast(`🛑 ${GUARD.level().text} – Pause empfohlen. Nochmal drücken = trotzdem suchen.`, true);
    if (findConfirmButton()) return showToast(`Kauf-Dialog ist offen – bestätigen mit ${keyLabel(settings.keys.confirm)} oder „Ok“`);
    snipeBusy = true;
    try {
      // 1) neu suchen (von der Ergebnisseite erst zurück)
      let s = findSearchButton();
      if (!s) {
        const back = findBackButton();
        if (!back) { showToast('Öffne zuerst die Transfermarkt-Suche', true); return; }
        pressButton(back);
        s = await waitFor(findSearchButton, 1500, 40);
        if (!s) { showToast('Suchen-Button nicht gefunden', true); return; }
      }
      for (const [tid, r] of marketRows) if (!r.root.isConnected) marketRows.delete(tid);
      const before = new Set(marketRows.keys());
      if (settings.bumpMinBin) bumpMinBin();
      pressButton(s);
      // 2) auf Ergebnisse warten
      const got = await waitFor(() => (noResults() ? 'none' : marketOffers().some((o) => !before.has(o.p.tradeId)) ? 'rows' : null), 4000, 50);
      if (got !== 'rows') { showToast(got === 'none' ? '🔍 Nichts gefunden – nochmal drücken' : 'Keine Ergebnisse erkannt – nochmal drücken', got !== 'none'); return; }
      await new Promise((r) => setTimeout(r, 120));   // Liste fertig aufbauen lassen
      const offers = marketOffers().sort((a, b) => a.p.buyNow - b.p.buyNow);
      const best = offers[0];
      if (!best) { showToast('🔍 Nichts gefunden – nochmal drücken'); return; }
      // 3) günstigstes Angebot auswählen
      pressButton(best.root.querySelector('.rowContent') || best.root);
      const buy = await waitFor(findBuyButton, 1500, 40);
      if (!buy) { showToast(`${best.p.name} ${fmt(best.p.buyNow)} gewählt – Sofortkauf-Button nicht gefunden`, true); return; }
      // 4) Sofortkauf drücken -> EA fragt nach. Hier ist Schluss: bestätigen musst du.
      pressButton(buy);
      const dlg = await waitFor(findConfirmButton, 1500, 40);
      showToast(dlg ? `💰 ${best.p.rating ?? ''} ${best.p.name} für ${fmt(best.p.buyNow)} – bestätigen mit ${keyLabel(settings.keys.confirm)} oder „Ok“` : `💰 ${best.p.name} für ${fmt(best.p.buyNow)} gewählt`);
    } catch (e) { log('Snipe', e); showToast('Snipe fehlgeschlagen: ' + e.message, true); } finally { snipeBusy = false; }
  }

  function doBack() {
    const b = findBackButton();
    if (!b) return showToast('Kein Zurück-Button gefunden', true);
    pressButton(b);
    showToast('← Zurück');
  }

  const keyhint = document.createElement('div');
  keyhint.id = 'fcpt-keyhint';
  document.body.appendChild(keyhint);
  const kb = (k) => `<kbd>${esc(keyLabel(settings.keys[k]))}</kbd>`;
  setInterval(() => {
    const onMarket = settings.hotkeys && !panel.classList.contains('open') && (findSearchButton() || findBuyButton() || findConfirmButton());
    keyhint.classList.toggle('show', !!onMarket);
    if (!onMarket) return;
    const html = `<span>${kb('snipe')}Snipe</span><span>${kb('search')}Suchen</span><span>${kb('buy')}Kaufen</span><span>${kb('confirm')}OK</span><span>${kb('back')}Zurück</span><span>${kb('up')}${kb('down')}Preis ±</span>`;
    if (keyhint.__html !== html) { keyhint.__html = html; keyhint.innerHTML = html; }
  }, 700);

  // ---------- Snipe-Knöpfe für Touch (iPhone/iPad): ein Tipp = suchen + günstigstes wählen + Sofortkauf; OK tippst du selbst ----------
  const touchDev = () => (W.matchMedia && W.matchMedia('(pointer:coarse)').matches) || /iP(hone|od|ad)/.test(navigator.userAgent);
  const tbar = document.createElement('div');
  tbar.id = 'fcpt-touchbar';
  tbar.innerHTML = '<button data-tb="snipe" aria-label="Snipe: suchen und günstigstes kaufen">🔍<span>Snipe</span></button><button data-tb="ok" aria-label="Kauf bestätigen">✓<span>OK</span></button><button data-tb="back" aria-label="Zurück">←<span>Zurück</span></button>';
  document.body.appendChild(tbar);
  GM_addStyle(`
    #fcpt-touchbar{position:fixed;left:0;top:50%;transform:translateY(-50%);z-index:100000;display:none;flex-direction:column;gap:8px}
    #fcpt-touchbar.show{display:flex}
    #fcpt-touchbar button{width:64px;height:60px;border:0;border-radius:0 14px 14px 0;background:#f2c14e;color:#15120a;font:700 20px system-ui,sans-serif;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:1px;box-shadow:0 6px 18px rgba(0,0,0,.45);touch-action:manipulation;-webkit-tap-highlight-color:transparent}
    #fcpt-touchbar button span{font-size:11px;font-weight:700}
    #fcpt-touchbar button[data-tb="ok"]{background:#3dd68c;color:#06150d}
    #fcpt-touchbar button[data-tb="ok"].pulse{animation:fcptPulse .9s ease-in-out infinite}
    #fcpt-touchbar button[data-tb="back"]{background:#1b2336;color:#e9edf5;height:44px}
    #fcpt-touchbar button:active{transform:scale(.94)}
    @keyframes fcptPulse{0%,100%{box-shadow:0 0 0 0 rgba(61,214,140,.6)}50%{box-shadow:0 0 0 10px rgba(61,214,140,0)}}
  `);
  tbar.addEventListener('click', (e) => {
    const b = e.target.closest('[data-tb]');
    if (!b) return;
    e.preventDefault(); e.stopPropagation();
    if (b.dataset.tb === 'snipe') doSnipe();
    if (b.dataset.tb === 'ok') doConfirm();
    if (b.dataset.tb === 'back') doBack();
  }, true);
  setInterval(() => {
    const want = settings.touchBar === 'on' || (settings.touchBar === 'auto' && touchDev());
    const onMarket = want && !panel.classList.contains('open') && !!(findSearchButton() || findBuyButton() || findConfirmButton() || marketOffers().length);
    const sbOn = !!(document.getElementById('fcpt-snipebtn') && document.getElementById('fcpt-snipebtn').classList.contains('show'));
    tbar.classList.toggle('show', onMarket && !sbOn);
    const okb = tbar.querySelector('[data-tb="ok"]');
    if (okb) okb.classList.toggle('pulse', !!(onMarket && findConfirmButton()));
  }, 500);

  document.addEventListener('keydown', (ev) => {
    if (!settings.hotkeys || ev.ctrlKey || ev.metaKey || ev.altKey || ev.repeat) return;
    const a = document.activeElement;
    if (a && (/^(input|textarea|select)$/i.test(a.tagName) || a.isContentEditable)) return;
    const key = ev.key.length === 1 ? ev.key.toLowerCase() : ev.key;
    const k = settings.keys;
    const map = { [k.snipe]: doSnipe, [k.search]: doSearch, [k.buy]: doBuy, [k.confirm]: doConfirm, [k.back]: doBack,
      [k.up]: () => stepPrice(1), [k.down]: () => stepPrice(-1) };
    const fn = map[key];
    if (!fn) return;
    ev.preventDefault(); ev.stopPropagation();
    fn();
  }, true);

  // ==================================================================
  // SBC-SOLVER – Anbindung an die EA Web App + Oberfläche
  // ==================================================================
  const SBCUI = (() => {
    // ---------- 1) Netzwerk mitlesen (nur lesen): Anforderungen, Squad, Vereinsdaten ----------
    const NETHOOKS = [];   // weitere Module hängen sich hier an (Sperren-Schutz, Pack-Auswertung)
    const emitNet = (url, method, status, text, body) => {
      if (!url || !/\/ut\/game\//.test(url)) return;
      for (const h of NETHOOKS) { try { h(String(url), String(method || 'GET').toUpperCase(), status, text, body); } catch (e) { /* */ } }
    };
    const CAP = { hooks: NETHOOKS, challenges: new Map(), currentId: null, currentAt: 0, squads: new Map(), raw: new Map(), urls: [], activeIds: null };

    function findChallengeObjects(data, out = [], depth = 0) {
      if (!data || typeof data !== 'object' || depth > 5) return out;
      if (Array.isArray(data)) { data.forEach((x) => findChallengeObjects(x, out, depth + 1)); return out; }
      if (Array.isArray(data.elgReq) && data.challengeId != null) out.push(data);
      else Object.values(data).forEach((v) => findChallengeObjects(v, out, depth + 1));
      return out;
    }

    function capture(url, text) {
      if (!url || !text || !/\/ut\/game\//.test(url)) return;
      let data;
      try { data = JSON.parse(text); } catch { return; }
      const u = String(url).split('?')[0];
      if (CAP.urls.length > 40) CAP.urls.shift();
      CAP.urls.push(u.replace(/^.*\/ut\/game\/[^/]+/, ''));
      const setM = u.match(/\/sbs\/setId\/(\d+)\/challenges/);
      for (const c of findChallengeObjects(data)) { if (setM) c.__setId = +setM[1]; CAP.challenges.set(c.challengeId, c); }
      const m = u.match(/\/sbs\/challenge\/(\d+)(\/[a-zA-Z]+)*$/);
      if (m) {
        CAP.currentId = +m[1]; CAP.currentAt = Date.now();
        if (data && data.squad) CAP.squads.set(+m[1], data.squad);
      }
      if (/\/squad\/active$/.test(u) || (/\/squad\/\d+$/.test(u) && data && data.squadType === 'CLUB')) {
        const pl = (data && (data.players || (data.squad && data.squad.players))) || [];
        const ids = pl.map((x) => x && x.itemData && x.itemData.id).filter((x) => x);
        if (ids.length) CAP.activeIds = ids;
      }
      const arr = data && (Array.isArray(data.itemData) ? data.itemData : Array.isArray(data.items) ? data.items : null);
      // Transferliste / Beobachtungsliste / Suchergebnisse: Items stecken in auctionInfo[].itemData
      if (data && Array.isArray(data.auctionInfo)) {
        for (const ai of data.auctionInfo) {
          const it = ai && ai.itemData;
          if (it && it.id != null) CAP.raw.set(it.id, Object.assign({}, CAP.raw.get(it.id) || {}, it));
          // Kauf erkannt (Sofortkauf oder gewonnenes Gebot) -> Kaufpreis automatisch merken
          if (it && it.id != null && ai.tradeState === 'closed' && ai.bidState === 'highest' && ai.tradeOwner === false) {
            recordBuy(it.id, ai.currentBid || ai.buyNowPrice);
          }
        }
      }
      if (arr && /\/(club|purchased\/items|storagepile|item)/.test(u)) {
        const dupSrc = /purchased\/items/.test(u);
        for (const it of arr) if (it && it.id != null) CAP.raw.set(it.id, Object.assign({}, it, dupSrc ? { __unassigned: true } : {}));
      }
    }

    try {
      const XP = W.XMLHttpRequest && W.XMLHttpRequest.prototype;
      if (XP && !XP.__fcptSbc) {
        const oOpen = XP.open, oSend = XP.send;
        XP.open = function (m, url) { this.__fcptUrl = url; this.__fcptMethod = m; return oOpen.apply(this, arguments); };
        XP.send = function (body) {
          try {
            this.__fcptBody = body;
            this.addEventListener('load', function () {
              try {
                const txt = !this.responseType || this.responseType === 'text' ? this.responseText : this.responseType === 'json' ? JSON.stringify(this.response) : null;
                emitNet(this.__fcptUrl, this.__fcptMethod, this.status, txt, this.__fcptBody);
              } catch (e) { /* */ }
              try {
                if (!this.responseType || this.responseType === 'text') capture(this.__fcptUrl, this.responseText);
                else if (this.responseType === 'json') capture(this.__fcptUrl, JSON.stringify(this.response));
              } catch (e) { /* ignorieren */ }
            });
          } catch (e) { /* ignorieren */ }
          return oSend.apply(this, arguments);
        };
        XP.__fcptSbc = true;
      }
      if (typeof W.fetch === 'function' && !W.fetch.__fcptSbc) {
        const oFetch = W.fetch;
        const wrapped = function (input, init) {
          const url = typeof input === 'string' ? input : input && input.url;
          return oFetch.apply(this, arguments).then((res) => {
            try { if (/\/ut\/game\//.test(url || '')) res.clone().text().then((t) => { capture(url, t); emitNet(url, (init && init.method) || (input && input.method), res.status, t, init && init.body); }).catch(() => {}); } catch (e) { /* */ }
            return res;
          });
        };
        wrapped.__fcptSbc = true;
        W.fetch = wrapped;
      }
    } catch (e) { log('Netzwerk-Mitschnitt nicht möglich', e); }

    // ---------- 2) EA-Objekte finden ----------
    const observeOnce = (obs, ms = 10000) => new Promise((resolve, reject) => {
      if (!obs || typeof obs.observe !== 'function') return reject(new Error('Keine EA-Antwort (kein Observable)'));
      const sub = {};
      const t = setTimeout(() => reject(new Error('Zeitüberschreitung bei EA')), ms);
      obs.observe(sub, (o, ev) => { clearTimeout(t); try { o && o.unobserve && o.unobserve(sub); } catch (e) { /* */ } resolve(ev || {}); });
    });

    const isChallenge = (o) => !!o && typeof o === 'object' && ((W.UTSBCChallengeEntity && o instanceof W.UTSBCChallengeEntity) || ('elgReq' in o && ('squad' in o || 'scoreRequirement' in o)));
    const isSquad = (o) => !!o && typeof o === 'object' && ((W.UTSquadEntity && o instanceof W.UTSquadEntity) || (typeof o.getPlayers === 'function' && 'formation' in o));

    function scanFor(obj, depth, want, seen = new Set()) {
      if (!obj || typeof obj !== 'object' || seen.has(obj) || depth < 0) return null;
      seen.add(obj);
      if (want(obj)) return obj;
      let vals = [];
      try {
        if (obj instanceof Map || obj instanceof Set) vals = [...obj.values()];
        else vals = Object.keys(obj).map((k) => { try { return obj[k]; } catch (e) { return null; } });
      } catch (e) { return null; }
      for (const v of vals) {
        if (!v || typeof v !== 'object' || v === W || (v.nodeType && v.nodeType > 0)) continue;
        if (Array.isArray(v) && v.length > 300) continue;
        const r = scanFor(v, depth - 1, want, seen);
        if (r) return r;
      }
      return null;
    }

    function contextFromRepository(id) {
      if (id == null) return null;
      const repo = W.services && W.services.SBC && (W.services.SBC.repository || W.services.SBC.sbcDAO);
      const ch = scanFor(repo, 6, (o) => isChallenge(o) && (o.id === id || o.challengeId === id));
      if (!ch) return null;
      return { controller: null, challenge: ch, squad: isSquad(ch.squad) ? ch.squad : null, via: 'repository' };
    }

    // Nur lesen, nichts an EA verändern: erst EAs SBC-Daten, dann die Navigation durchsuchen
    function findSbcContext() {
      const w = findSbcContextWalk();
      if (w && w.squad) return w;
      const r = contextFromRepository(CAP.currentId);
      if (r && r.squad) return Object.assign(r, { controller: (w && w.controller) || null });
      return w || r || null;
    }

    function findSbcContextWalk() {
      let root = null;
      try { root = W.getAppMain && W.getAppMain().getRootViewController(); } catch (e) { /* */ }
      if (!root) return null;
      const seen = new Set();
      const queue = [[root, 0]];
      let noSquad = null;   // Diamanten-SBC (One-Click) hat keine Aufstellung
      const kids = ['_leftController', '_rightController', '_currentController', '_childViewControllers', '_viewControllers',
        '_presentedViewController', '_navigationController', '_rootController', '_controllers', '_tabController'];
      const getters = ['getPresentedViewController', 'getCurrentViewController', 'getCurrentController'];
      while (queue.length) {
        const [o, d] = queue.shift();
        if (!o || typeof o !== 'object' || seen.has(o) || d > 9) continue;
        seen.add(o);
        let chx = o._challenge || o._sbcChallenge || o._currentChallenge;
        if (!chx) {
          for (const k of Object.keys(o)) {
            if (!/challenge|sbc/i.test(k)) continue;
            let v; try { v = o[k]; } catch (e) { continue; }
            if (isChallenge(v) || (v && typeof v === 'object' && Number(v.scoreRequirement) > 0 && v.id != null)) { chx = v; break; }
          }
        }
        // weitere Controller (auch unter anderen Namen) mit durchsuchen
        if (d < 9) for (const k of Object.keys(o)) {
          if (kids.includes(k) || !/controller|view|presented|child|modal|overlay|navigation/i.test(k)) continue;
          let v; try { v = o[k]; } catch (e) { continue; }
          if (Array.isArray(v)) v.slice(0, 20).forEach((x) => { if (x && typeof x === 'object' && !x.nodeType) queue.push([x, d + 1]); });
          else if (v && typeof v === 'object' && !v.nodeType) queue.push([v, d + 1]);
        }
        if (chx && (o._squad || chx.squad)) return { controller: o, challenge: chx, squad: o._squad || chx.squad, via: 'walk' };
        if (chx && !noSquad && isChallenge(chx)) noSquad = { controller: o, challenge: chx, squad: null, via: 'walk-oneclick' };
        for (const k of kids) {
          const v = o[k];
          if (Array.isArray(v)) v.forEach((x) => queue.push([x, d + 1]));
          else if (v) queue.push([v, d + 1]);
        }
        for (const g of getters) {
          if (typeof o[g] === 'function') { try { const v = o[g](); if (v) queue.push([v, d + 1]); } catch (e) { /* */ } }
        }
      }
      return noSquad;
    }

    function slotList(squad) {
      if (!squad) return [];
      let arr = null;
      for (const fn of ['getPlayers', 'getFieldPlayers', 'getSlots']) {
        if (typeof squad[fn] === 'function') { try { arr = squad[fn](); } catch (e) { /* */ } if (Array.isArray(arr) && arr.length) break; }
      }
      if (!Array.isArray(arr)) arr = squad._players || squad.players || [];
      return arr;
    }
    const slotItem = (s) => (s && (typeof s.getItem === 'function' ? s.getItem() : s.item || s._item)) || null;
    function slotPos(s) {
      if (!s) return null;
      const p = typeof s.getPosition === 'function' ? s.getPosition() : s.position || s._position;
      if (p == null) return null;
      if (typeof p === 'object') return SBC.normPos(p.typeName || p.typeId);
      return SBC.normPos(p);
    }
    const slotBlocked = (s) => { try { return !!(s && ((typeof s.isBrick === 'function' && s.isBrick()) || s.isLocked === true || s.locked === true)); } catch (e) { return false; } };

    // ---------- 3) Verein laden ----------
    let club = null; // { at, players: [], ents: Map }
    // Nach dem Einreichen einer SBC sind deren Karten weg -> Vereinsdaten beim nächsten Lösen frisch laden
    function clubConsumed(ids) {
      if (!club) return;
      if (!ids) { club = null; return; }
      const set = new Set(ids);
      club.players = club.players.filter((p) => !set.has(p.id));
      set.forEach((id) => club.ents.delete(id));
    }
    NETHOOKS.push((url, method, status) => {
      if (method === 'GET' || !(status >= 200 && status < 300)) return;
      // Einreichen (nicht das Speichern der Aufstellung) -> Verein neu laden
      if (/\/sbs\/challenge\/\d+(\/submit)?(\?|$)/.test(url) || /\/sbs\/.*submit/i.test(url)) { if (!(settings.sbcSeries && settings.sbcSeries.on)) club = null; try { if (typeof lastSol !== 'undefined') lastSol = null; } catch (e) { /* */ } }
    });
    // zusätzlich EAs eigene Einreichen-Funktion beobachten (falls die Adresse anders aussieht)
    setInterval(() => {
      const S = W.services && W.services.SBC;
      if (!S) return;
      for (const fn of ['submitChallenge', 'submitOneClickChallenge']) {
        const f = S[fn];
        if (typeof f !== 'function' || f.__fcpt) continue;
        const g = function () { const r = f.apply(this, arguments); setTimeout(() => { if (!(settings.sbcSeries && settings.sbcSeries.on)) club = null; }, 1500); return r; };
        g.__fcpt = true; S[fn] = g;
      }
    }, 3000);

    const PRICE_EST = { 83: 1800, 84: 3200, 85: 5500, 86: 9500, 87: 14000, 88: 20000, 89: 30000, 90: 45000 };
    function estValue(rating, rarity) {
      if (rating < 65) return 150;
      if (rating < 75) return 250;
      if (rating < 80) return 350 + (rating - 75) * 80 + (rarity ? 100 : 0);
      if (rating < 83) return 700 + (rating - 80) * 200 + (rarity ? 150 : 0);
      if (PRICE_EST[rating]) return PRICE_EST[rating];
      return Math.round(45000 * Math.pow(1.45, rating - 90));
    }

    function toPlayer(ent, extra) {
      const raw = CAP.raw.get(ent.id) || {};
      const g = (...v) => v.find((x) => x !== undefined && x !== null);
      const isPl = typeof ent.isPlayer === 'function' ? ent.isPlayer() : (raw.itemType || ent.type) === 'player';
      if (!isPl) return null;
      const rating = g(raw.rating, ent.rating);
      const rarity = g(raw.rareflag, ent.rareflag, 0);
      const def = g(ent.definitionId, raw.resourceId, ent.resourceId);
      let posList = g(raw.possiblePositions, ent.possiblePositions, []);
      if (!Array.isArray(posList) || !posList.length) posList = [g(raw.preferredPosition, ent.preferredPosition)];
      const positions = [...new Set(posList.map(SBC.normPos).filter(Boolean))];
      const sd = typeof ent.getStaticData === 'function' ? ent.getStaticData() : ent._staticData || {};
      const untradeable = !!g(raw.untradeable, ent.untradeable, false);
      const loans = g(raw.loans, ent.loans, 0);
      const resId = g(ent.resourceId, raw.resourceId, def);
      const futbin = cacheGet(`futbin:${settings.platform}:${resId}`);
      const value = g(futbin, eaAvgValue(raw.marketAverage, rating, rarity, rarity > 1, raw.marketDataMinPrice), estValue(rating, rarity));
      const unassigned = !!(extra && extra.unassigned) || !!raw.__unassigned;
      const storage = !!(extra && extra.dup && !extra.unassigned);
      const dup = !!(extra && extra.dup) || !!raw.__unassigned || (typeof ent.isDuplicate === 'function' && (() => { try { return ent.isDuplicate(); } catch (e) { return false; } })());
      const mult = untradeable ? (dup ? 0.1 : settings.sbcPreferUntradeable ? 0.6 : 1) : 1;
      return {
        id: ent.id, def, resId, fullName: [sd.firstName, sd.lastName].filter(Boolean).join(' '), assetId: g(raw.assetId, ent.assetId, def != null ? def % 16777216 : ent.id),
        name: sd.name || [sd.firstName, sd.lastName].filter(Boolean).join(' ') || `#${def}`,
        rating, rarity, nationId: g(raw.nation, ent.nationId, ent.nation), leagueId: g(raw.leagueId, ent.leagueId),
        clubId: g(raw.teamid, ent.teamId, ent.teamid), positions, untradeable, loans, owners: g(raw.owners, ent.owners, 1),
        dup, unassigned, storage, value, priceSrc: futbin != null ? 'Futbin' : raw.marketAverage ? 'EA (korrigiert)' : 'Schätzung',
        cost: Math.round(value * mult) + rating * 0.01,
        special: rarity > 1,
      };
    }

    async function pagedSearch(fnName, service, label, setStatus, extra, maxPages = 50, patch) {
      const VM = W.UTBucketedItemSearchViewModel;
      const crit = VM ? new VM().searchCriteria : null;
      if (!crit) throw new Error('EA-Suchobjekt nicht gefunden (UTBucketedItemSearchViewModel)');
      try { if (W.SearchType && W.SearchType.PLAYER) crit.type = W.SearchType.PLAYER; } catch (e) { /* */ }
      if (patch) Object.assign(crit, patch);
      crit.count = 91;
      const ents = [];
      for (let page = 0, offset = 0; page < maxPages; page++) {
        crit.offset = offset;
        setStatus(`${label}: Seite ${page + 1} … (${ents.length} Karten)`);
        const ev = await observeOnce(service[fnName](crit));
        const payload = ev.response || ev.data || {};
        const items = payload.items || payload.itemData || [];
        items.forEach((it) => ents.push([it, extra]));
        offset += items.length;   // EA liefert evtl. weniger als 91 pro Seite – nichts überspringen
        if (!items.length || payload.retrievedAll === true || payload.endOfList === true) break;
        await sleep(300 + Math.random() * 300);
      }
      return ents;
    }

    async function loadClub(setStatus, force) {
      if (club && !force && Date.now() - club.at < 10 * 60000) return club;
      // günstigste Preise je Rating (Futbin) – damit EAs zu hohe Durchschnittspreise korrigiert werden können
      if (typeof RATINGS !== 'undefined' && !RATINGS.get()) { setStatus('Lade Rating-Preise von Futbin …'); try { await RATINGS.load(); } catch (e) { log('Ratings', e); } }
      const S = W.services;
      if (!S || !S.Club || typeof S.Club.search !== 'function') throw new Error('EA-Vereinssuche nicht gefunden');
      const all = await pagedSearch('search', S.Club, 'Verein', setStatus);
      if (S.Item && typeof S.Item.searchStorageItems === 'function') {
        try { (await pagedSearch('searchStorageItems', S.Item, 'SBC-Lager', setStatus, { dup: true })).forEach((x) => all.push(x)); } catch (e) { log('Lager', e); }
      }
      if (S.Item && typeof S.Item.requestUnassignedItems === 'function') {
        try {
          setStatus('Nicht zugewiesene Karten …');
          const ev = await observeOnce(S.Item.requestUnassignedItems());
          const items = (ev.response || ev.data || {}).items || [];
          items.forEach((it) => all.push([it, { dup: true, unassigned: true }]));
        } catch (e) { log('Unzugewiesen', e); }
      }
      const ents = new Map();
      const players = [];
      for (const [ent, extra] of all) {
        if (!ent || ents.has(ent.id)) continue;
        const p = toPlayer(ent, extra);
        if (!p) continue;
        ents.set(ent.id, ent);
        players.push(p);
      }
      club = { at: Date.now(), players, ents };
      return club;
    }

    // ---------- 3b) Konzept-Spieler (Karten, die du NICHT besitzt) ----------
    // Werden nur eingeplant, wenn „Konzept-Spieler nutzen“ an ist. EA lässt sie in die SBC einsetzen,
    // einreichen geht erst, wenn du sie gekauft hast.
    if (settings.sbcConcepts === undefined) settings.sbcConcepts = false;
    let concept = null; // { at, players, ents }
    const nrm = (x) => String(x || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z ]/g, ' ').trim();

    async function loadConcepts(setStatus, force) {
      if (!force && concept && Date.now() - concept.at < 3 * 3600000) return concept;
      const S = W.services;
      if (!S || !S.Item || typeof S.Item.searchConceptItems !== 'function') throw new Error('EA-Konzeptsuche nicht gefunden – bitte „Diagnose kopieren“ schicken');
      const owned = new Set((club ? club.players : []).map((p) => p.def).filter((x) => x != null));
      const all = await pagedSearch('searchConceptItems', S.Item, 'Konzept-Spieler laden (einmal pro Sitzung, ca. 1–2 Min.)', setStatus, null, 320);
      const ents = new Map(), players = [];
      for (const [ent] of all) {
        if (!ent) continue;
        try { if (typeof ent.isTimeLimited === 'function' && ent.isTimeLimited()) continue; } catch (e) { /* */ }
        const p = toPlayer(ent);
        if (!p || p.special || p.rating == null) continue;          // nur normale Gold/Silber/Bronze-Karten – Sonderkarten-Preise sind nicht schätzbar
        if (p.def != null && owned.has(p.def)) continue;             // hast du schon
        const key = 'c' + (p.def != null ? p.def : ent.id);
        if (ents.has(key)) continue;
        Object.assign(p, { id: key, concept: true, untradeable: false, dup: false, loans: 0 });
        ents.set(key, ent);
        players.push(p);
      }
      concept = { at: Date.now(), players, ents, raw: all.length, maxRating: players.reduce((m, p) => Math.max(m, p.rating || 0), 0) };
      return concept;
    }

    // Konzept-Spieler einer Liga (EAs Katalog liefert pro Abfrage nur ~180 Karten, höchstes Rating zuerst)
    async function conceptsByLeague(leagueId, setStatus, opts) {
      const S = W.services;
      if (!S || !S.Item || typeof S.Item.searchConceptItems !== 'function') return [];
      const all = await pagedSearch('searchConceptItems', S.Item, leagueId == null ? 'Katalog' : `Liga ${leagueId}`, setStatus || (() => {}), null, (opts && opts.pages) || 4, leagueId == null ? null : { league: leagueId });
      const out = [];
      for (const [ent] of all) {
        if (!ent) continue;
        const p = toPlayer(ent);
        if (p && (opts && opts.specials ? true : !p.special) && p.rating != null) out.push(p);
      }
      return out;
    }
    // Kaufpreis schätzen: Futbin-Preis (falls schon geprüft) > günstigste Karte des Ratings (Futbin) > Schätzung
    const conceptFail = new Set();
    // Aus geprüften Preisen lernen: Verhältnis echter Preis / Schätzung je Rating (Median)
    const ratios = {};
    const median = (a) => { const b = a.slice().sort((x, y) => x - y); return b[Math.floor(b.length / 2)]; };
    function factorFor(r) {
      const own = ratios[r];
      if (own && own.length) return median(own);
      const all = Object.values(ratios).flat();
      return all.length >= 2 ? median(all) : 1;
    }
    function priceConcept(p) {
      const fb = cacheGet(`futbin:${settings.platform}:${p.resId}`);
      let v, src;
      if (fb) {
        v = fb; src = 'Futbin';
        if (p.estBase && !p.ratioDone) { (ratios[p.rating] = ratios[p.rating] || []).push(Math.max(0.3, Math.min(5, fb / p.estBase))); p.ratioDone = true; }
      } else {
        const rp = typeof RATINGS !== 'undefined' ? RATINGS.get() : null;
        const floor = rp && rp.prices[p.rating];
        if (floor) {
          const last = nrm(p.name).split(' ').pop();
          const listed = (rp.names[p.rating] || []).some((n) => nrm(n).split(' ').includes(last));
          v = listed ? floor : Math.round(floor * 1.35); src = listed ? 'Futbin (günstigste)' : 'geschätzt';
        } else { v = Math.round(estValue(p.rating, p.rarity) * 1.2); src = 'geschätzt'; }
        p.estBase = v;
        v = Math.round(v * factorFor(p.rating));
        if (conceptFail.has(p.id)) v *= 3;   // bei Futbin nicht gefunden -> eher meiden
      }
      p.value = v; p.priceSrc = src; p.verified = !!fb;
      p.cost = Math.round(v * 1.05) + 50 + p.rating * 0.01;   // bei gleichem Preis lieber eigene Karten
    }

    // Auswahl verkleinern (Solver bleibt schnell): pro Rating je Liga/Nation/Verein nur die günstigsten
    function conceptPool(constraints, excludeIds) {
      if (!concept) return [];
      const tr = constraints.find((c) => c.kind === 'TEAM_RATING_1_TO_100' && !c.unsupported);
      const maxR = Math.min(settings.sbcMaxRating > 0 ? settings.sbcMaxRating : 99, tr ? tr.value + 5 : 99);
      const L = concept.players.filter((p) => p.rating <= maxR && !excludeIds.has(p.id));
      L.forEach(priceConcept);
      L.sort((a, b) => a.cost - b.cost);
      const cnt = {}, keep = [];
      const bump = (k, max) => { cnt[k] = (cnt[k] || 0) + 1; return cnt[k] <= max; };
      for (const p of L) {
        const a = bump(`l${p.rating}:${p.leagueId}`, 4), b = bump(`n${p.rating}:${p.nationId}`, 3), c = bump(`c${p.rating}:${p.clubId}`, 2), d = bump(`p${p.rating}:${p.positions[0]}`, 3);
        if (a || b || c || d || p.verified) keep.push(p);
      }
      return keep;
    }

    // Für gewählte Konzept-Spieler echte Futbin-Preise holen (max. 11 Abrufe)
    async function verifyConcepts(players, setStatus) {
      let n = 0;
      for (const p of players) {
        if (!p || !p.concept || p.verified || conceptFail.has(p.id)) continue;
        if (typeof futbinBlocked === 'function' && futbinBlocked()) return { n, blocked: true };
        setStatus(`Prüfe Futbin-Preis: ${p.name} (${p.rating}) …`);
        try {
          const v = await getPrice('futbin', { resourceId: p.resId, name: p.name, fullName: p.fullName, rating: p.rating, isPlayer: true });
          if (!v) conceptFail.add(p.id);
        } catch (e) { conceptFail.add(p.id); if (typeof futbinBlocked === 'function' && futbinBlocked()) return { n, blocked: true }; }
        priceConcept(p); n++;
      }
      return { n, blocked: false };
    }
    const findPlayer = (id) => (club && club.players.find((p) => p.id === id)) || (concept && concept.players.find((p) => p.id === id)) || null;
    const entOf = (id) => (club && club.ents.get(id)) || (concept && concept.ents.get(id)) || null;

    // ---------- 4) Challenge lesen ----------
    function readChallenge() {
      const ctx = findSbcContext();
      const ch = ctx && ctx.challenge;
      const id = (ch && (ch.id ?? ch.challengeId)) ?? CAP.currentId;
      const cap = id != null ? CAP.challenges.get(id) : null;
      const elgReq = (cap && cap.elgReq) || (ch && Array.isArray(ch.elgReq) && ch.elgReq) || null;
      const formation = (cap && cap.formation) || (ch && ch.formation) || null;
      const name = (cap && cap.name) || (ch && (ch.name || ch.title)) || 'SBC';
      const squadEnt = ctx && (ctx.squad || (ctx.challenge && ctx.challenge.squad));
      const slots = slotList(squadEnt);
      let positions = slots.slice(0, 11).map(slotPos);
      if (positions.length === 11 && positions.every(Boolean) && formation) {
        // Positions-Reihenfolge direkt von EA merken -> auch für andere Aufgaben (Gruppen-Lösung) nutzbar
        settings.sbcFormations = settings.sbcFormations || {};
        if (JSON.stringify(settings.sbcFormations[formation]) !== JSON.stringify(positions)) { settings.sbcFormations[formation] = positions; saveSettings(); }
      }
      if (!positions.length || positions.some((p) => !p)) positions = formationPositions(formation);
      const liveEnum = W.SBCEligibilityKey;
      const decoded = elgReq ? SBC.decodeRequirements(elgReq, liveEnum) : null;
      return { ctx, id, name, formation, elgReq, decoded, slots, positions };
    }

    function formationPositions(formation) {
      const learned = settings.sbcFormations && settings.sbcFormations[formation];
      if (learned) return learned.slice();
      const f = formation && SBC.FORMATIONS[formation];
      return f ? f.slice() : null;
    }

    // ---------- 5) Einsetzen ----------
    let lastApplyError = null;
    let applyArm = 0;
    async function apply(info, sol) {
      const ctx = findSbcContext() || info.ctx;
      const squad = ctx && (ctx.squad || (ctx.challenge && ctx.challenge.squad));
      if (!squad) throw new Error('SBC-Aufstellung nicht gefunden – geh einmal zurück, öffne die Aufgabe neu und versuche es erneut.');
      const slots = slotList(squad);
      const arr = slots.map((s, i) => {
        const p = sol.players[i];
        if (p && entOf(p.id)) return entOf(p.id);
        return slotItem(s);
      });
      let done = false;
      if (typeof squad.setPlayers === 'function') { squad.setPlayers(arr, true); done = true; }
      else {
        slots.forEach((s, i) => {
          for (const fn of ['setItem', 'setItemData', 'setPlayer']) if (typeof s[fn] === 'function' && arr[i]) { s[fn](arr[i]); done = true; break; }
        });
      }
      if (!done) throw new Error('EA-Funktion zum Setzen der Spieler nicht gefunden');
      const S = W.services && W.services.SBC;
      if (S && typeof S.saveChallenge === 'function' && ctx.challenge) {
        let ev = null;
        try { ev = await observeOnce(S.saveChallenge(ctx.challenge), 12000); } catch (e) { throw new Error('EA hat beim Speichern nicht geantwortet (' + e.message + ')'); }
        if (ev && ev.success === false) {
          const hint = ev.status === 404 ? ' – EA kennt eine der Karten an dieser Stelle nicht (z. B. noch unter „Neue Items“ oder inzwischen verkauft/verschoben). Bitte „Verein neu laden“ und erneut lösen'
            : ev.status === 409 ? ' – eine Karte steckt schon in einer anderen SBC-Aufstellung' : '';
          throw new Error('EA hat das Speichern abgelehnt' + (ev.status ? ` (Code ${ev.status})` : '') + hint);
        }
      }
      const c = ctx.controller;
      for (const fn of ['_pushSquadToView', 'refreshSquad', '_updateSquad', 'onDataChange', 'render']) {
        try { if (c && typeof c[fn] === 'function') c[fn](squad); } catch (e) { /* */ }
      }
      try { if (squad.onDataUpdated && typeof squad.onDataUpdated.notify === 'function') squad.onDataUpdated.notify(); } catch (e) { /* */ }
      // So aktualisiert EA selbst die Ansicht nach dem Laden einer Aufgabe (aus EAs Code: challenge.onDataChange.notify({squad}))
      try { const ch = ctx.challenge; if (ch && ch.onDataChange && typeof ch.onDataChange.notify === 'function') ch.onDataChange.notify({ squad }); } catch (e) { /* */ }
      return true;
    }

    // Liste von Karten in die geöffnete SBC setzen (Punkte-SBC ohne Positionen: der Reihe nach)
    async function applyPlayers(players) {
      const info = readChallenge();
      const ctx = findSbcContext();
      const squad = ctx && (ctx.squad || (ctx.challenge && ctx.challenge.squad));
      if (!squad) throw new Error('SBC-Aufstellung nicht gefunden – öffne die Aufgabe in der Web App.');
      const slots = slotList(squad);
      if (!slots.length) throw new Error('Die SBC hat keine Plätze zum Einsetzen.');
      if (players.length > slots.length) throw new Error(`Die SBC hat nur ${slots.length} Plätze, ausgewählt sind ${players.length} Karten.`);
      const missing = players.filter((p) => !entOf(p.id));
      if (missing.length) throw new Error('Einige Karten sind nicht mehr im Verein – bitte neu berechnen.');
      return apply(info, { players: slots.map((s, i) => players[i] || null) });
    }

    // ---------- 6) Oberfläche ----------
    if (settings.sbcSpecials === undefined) settings.sbcSpecials = false;
    if (settings.sbcMaxRating === undefined) settings.sbcMaxRating = 0;
    if (settings.sbcPreferUntradeable === undefined) settings.sbcPreferUntradeable = true;
    if (settings.sbcKeep === undefined) settings.sbcKeep = false;
    if (settings.sbcTime === undefined) settings.sbcTime = 4;
    if (settings.sbcProtectActive === undefined) settings.sbcProtectActive = true;
    if (!Array.isArray(settings.sbcLocked)) settings.sbcLocked = [];   // [{id, name, rating}]
    const lockedIds = () => new Set(settings.sbcLocked.map((x) => x.id));

    async function activeSquadIds() {
      const ids = new Set(CAP.activeIds || []);
      try {
        const S = W.services && W.services.Squad;
        if (S && typeof S.getActiveSquad === 'function') {
          const ev = await observeOnce(S.getActiveSquad(), 6000);
          const pay = ev.response || ev.data || {};
          const sq = pay.squad || pay;
          slotList(sq).forEach((s2) => { const it = slotItem(s2); if (it && it.id) ids.add(it.id); });
        }
      } catch (e) { log('Aktive Mannschaft', e); }
      return ids;
    }

    GM_addStyle(`
      #fcpt-sbcbtn{position:fixed;right:24px;bottom:84px;z-index:100000;display:none;background:linear-gradient(135deg,#60a5fa,#2563eb);color:#fff;border:0;border-radius:999px;padding:11px 18px;font:700 14px system-ui,sans-serif;cursor:pointer;box-shadow:0 6px 18px rgba(0,0,0,.45)}
      #fcpt-sbcbtn.show{display:block}
      #fcpt-sbc{--bg:#0b111c;--bg2:#121a28;--bg3:#1a2436;--line:#243149;--ink:#eef2f8;--ink2:#a7b3c6;--ink3:#7d8aa0;--gold:#f5c518;--pos:#22c55e;--neg:#ef4444;
        position:fixed;top:0;right:0;width:480px;max-width:100vw;height:100vh;z-index:100002;background:var(--bg);color:var(--ink);font:14px system-ui,-apple-system,Segoe UI,sans-serif;box-shadow:-10px 0 30px rgba(0,0,0,.55);display:none;flex-direction:column;border-left:1px solid var(--line)}
      #fcpt-sbc.open{display:flex}
      #fcpt-sbc *{box-sizing:border-box}
      #fcpt-sbc .hd{padding:14px;border-bottom:1px solid var(--line);display:flex;align-items:center;gap:10px}
      #fcpt-sbc .hd .lg{width:34px;height:34px;border-radius:10px;display:grid;place-items:center;background:linear-gradient(135deg,#60a5fa,#2563eb);font-size:18px}
      #fcpt-sbc .hd .t{font-weight:800;font-size:15px}#fcpt-sbc .hd .s{font-size:12px;color:var(--ink3)}
      #fcpt-sbc .hd .x{margin-left:auto;width:34px;height:34px;border-radius:10px;background:var(--bg3);border:1px solid var(--line);color:var(--ink);cursor:pointer}
      #fcpt-sbc .bd{overflow:auto;padding:12px 14px 40px;display:flex;flex-direction:column;gap:12px;flex:1}
      #fcpt-sbc .grp{background:var(--bg2);border:1px solid var(--line);border-radius:12px;padding:10px 12px;display:flex;flex-direction:column;gap:8px}
      #fcpt-sbc h4{margin:0;font-size:12px;text-transform:uppercase;letter-spacing:.6px;color:var(--ink3)}
      #fcpt-sbc .req{display:flex;gap:8px;align-items:flex-start;font-size:13px}
      #fcpt-sbc .req .ic{width:18px;flex:none;text-align:center}
      #fcpt-sbc .req.ok .ic{color:var(--pos)}#fcpt-sbc .req.bad .ic{color:var(--neg)}#fcpt-sbc .req.na .ic{color:#f59e0b}
      #fcpt-sbc .req .v{margin-left:auto;color:var(--ink3);font-variant-numeric:tabular-nums}
      #fcpt-sbc .opt{display:flex;align-items:center;justify-content:space-between;gap:10px;font-size:13px}
      #fcpt-sbc .opt small{display:block;color:var(--ink3);font-size:11px}
      #fcpt-sbc input[type=number]{width:80px;background:var(--bg3);color:var(--ink);border:1px solid var(--line);border-radius:8px;padding:6px 8px;font:inherit;text-align:right}
      #fcpt-sbc .btns{display:flex;gap:8px;flex-wrap:wrap}
      #fcpt-sbc .btn{flex:1;border:0;border-radius:10px;padding:11px 12px;font:700 14px system-ui,sans-serif;cursor:pointer;background:var(--bg3);color:var(--ink);border:1px solid var(--line)}
      #fcpt-sbc .btn.pri{background:linear-gradient(135deg,#60a5fa,#2563eb);border:0;color:#fff}
      #fcpt-sbc .btn.go{background:linear-gradient(135deg,#4ade80,#16a34a);border:0;color:#04120a}
      #fcpt-sbc .btn.warn{background:#3b2a0b;border:1px solid #f59e0b;color:#fcd34d}
      #fcpt-sbc .btn[disabled]{opacity:.5;cursor:default}
      #fcpt-sbc .st{font-size:12px;color:var(--ink2);min-height:16px}
      #fcpt-sbc .st.err{color:#fca5a5}
      #fcpt-sbc .sum{display:grid;grid-template-columns:repeat(auto-fit,minmax(72px,1fr));gap:6px}
      #fcpt-sbc .sum>div{background:var(--bg3);border-radius:10px;padding:7px 9px}
      #fcpt-sbc .sum .l{font-size:11px;color:var(--ink3)}#fcpt-sbc .sum .v{font-size:17px;font-weight:800}
      #fcpt-sbc table{width:100%;border-collapse:collapse;font-size:12.5px}
      #fcpt-sbc th{text-align:left;color:var(--ink3);font-weight:500;padding:5px 4px;border-bottom:1px solid var(--line)}
      #fcpt-sbc td{padding:6px 4px;border-bottom:1px solid #1a2436}
      #fcpt-sbc td.n{text-align:right;font-variant-numeric:tabular-nums}
      #fcpt-sbc .tag{font-size:10px;font-weight:700;border-radius:4px;padding:1px 4px;margin-left:4px;background:#1f2b3d;color:#a7b3c6}
      #fcpt-sbc .tag.buy{background:rgba(59,130,246,.18);color:#93c5fd}
      #fcpt-sbc .buybox{background:rgba(59,130,246,.08);border:1px solid rgba(59,130,246,.35);border-radius:10px;padding:8px 10px;margin:8px 0}
      #fcpt-sbc .buyrow{display:flex;justify-content:space-between;gap:8px;font-size:12px;padding:2px 0;border-bottom:1px dashed rgba(255,255,255,.08)}
      #fcpt-sbc .tag.nh{background:rgba(34,197,94,.15);color:#86efac}#fcpt-sbc .tag.dup{background:rgba(245,197,24,.15);color:#fde68a}
      #fcpt-sbc .ch{display:inline-block;min-width:18px;text-align:center;border-radius:4px;font-weight:700}
      #fcpt-sbc .ch0{background:#3a1515;color:#fca5a5}#fcpt-sbc .ch3{background:rgba(34,197,94,.18);color:#86efac}
      #fcpt-sbc .note{font-size:12px;color:var(--ink3)}
      #fcpt-sbc .lk{background:none;border:1px solid var(--line);border-radius:6px;color:var(--ink2);cursor:pointer;padding:1px 6px;font-size:12px}
      #fcpt-sbc .lk:hover{border-color:#ef4444;color:#fca5a5}
      #fcpt-sbc tr.locked td{opacity:.45;text-decoration:line-through}
      #fcpt-sbc .lockrow{display:flex;align-items:center;gap:8px;font-size:13px}
      #fcpt-sbc .lockrow button{margin-left:auto}
      #fcpt-sbc .ser-c{font-size:13px;color:var(--ink2)}#fcpt-sbc .ser-c b{color:var(--gold);font-size:18px}
      #fcpt-sbc .ser-c i{display:block;height:6px;border-radius:3px;background:var(--bg3);margin-top:6px;overflow:hidden}#fcpt-sbc .ser-c i u{display:block;height:100%;background:linear-gradient(90deg,#b8860b,#f0bf2e)}
      #fcpt-sbcgo{position:fixed;right:16px;bottom:140px;z-index:100001;display:none;background:linear-gradient(180deg,#ffd75e,#e0a800);color:#141006;border:0;border-radius:999px;padding:12px 20px;font:800 15px system-ui,-apple-system,sans-serif;box-shadow:0 8px 24px rgba(0,0,0,.5);cursor:pointer;touch-action:manipulation;-webkit-tap-highlight-color:transparent}
      #fcpt-sbcgo.show{display:block}#fcpt-sbcgo:disabled{opacity:.7}#fcpt-sbcgo small{font-weight:700;opacity:.8}
      #fcpt-sbcgo.err{background:linear-gradient(180deg,#ff8a8a,#d33);color:#fff}
      html.fcpt-btnsm #fcpt-sbcgo{padding:8px 14px;font-size:13px}
    `);

    const sbcBtn = document.createElement('button');
    sbcBtn.id = 'fcpt-sbcbtn';
    sbcBtn.textContent = '🧩 SBC';
    sbcBtn.setAttribute('aria-label', 'SBC lösen');
    document.body.appendChild(sbcBtn);

    const pane = document.createElement('div');
    pane.id = 'fcpt-sbc';
    pane.innerHTML = `
      <div class="hd"><span class="lg">🧩</span><div><div class="t">SBC-Solver <span class="fcpt-ver">v${TOOL_VERSION}</span></div><div class="s" data-el="name">–</div></div><button class="x" data-a="close">✕</button></div>
      <div class="bd">
        <div class="grp"><h4>Anforderungen</h4><div data-el="reqs"><div class="note">Öffne eine SBC-Aufgabe.</div></div></div>
        <div data-el="points" class="pts-in-sbc"></div>
        <div class="grp"><h4>Optionen</h4>
          <div class="opt"><span>🛒 Konzept-Spieler nutzen<small>Günstigste Variante: fehlende Karten als Konzept einsetzen – du kaufst sie danach selbst</small></span><input type="checkbox" class="fcpt-sw" data-o="sbcConcepts"></div>
          <div class="opt"><span>Sonderkarten erlauben<small>TOTW, Promos usw. – aus = nur normale Karten</small></span><input type="checkbox" class="fcpt-sw" data-o="sbcSpecials"></div>
          <div class="opt"><span>Nicht handelbare bevorzugen<small>Doppelte/Lager-Karten werden immer zuerst genommen</small></span><input type="checkbox" class="fcpt-sw" data-o="sbcPreferUntradeable"></div>
          <div class="opt"><span>Aktive Mannschaft schützen<small>Spieler aus deiner aktiven Mannschaft werden nie verwendet</small></span><input type="checkbox" class="fcpt-sw" data-o="sbcProtectActive"></div>
          <div class="opt"><span>Bereits eingesetzte Spieler behalten</span><input type="checkbox" class="fcpt-sw" data-o="sbcKeep"></div>
          <div class="opt"><span>Max. Rating pro Spieler<small>0 = keine Grenze · schützt deine Top-Spieler</small></span><input type="number" min="0" max="99" data-n="sbcMaxRating"></div>
          <div class="opt"><span>Rechenzeit (Sekunden)<small>Länger = oft günstigere Lösung</small></span><input type="number" min="1" max="30" data-n="sbcTime"></div>
        </div>
        <div class="grp ser"><h4>🔁 Serien-Modus (viele SBCs hintereinander)</h4>
          <div class="opt"><span>Serien-Modus an<small>Gelber Knopf „⚡ Nächste SBC“: ein Tipp = lösen, einsetzen und Einreichen antippen. Die nächste Aufgabe wird automatisch vorbereitet</small></span><input type="checkbox" class="fcpt-sw" data-ser="on"></div>
          <div class="opt"><span>Ziel (Anzahl SBCs)</span><input type="number" min="1" max="999" data-ser="target"></div>
          <div class="opt"><span>„Einreichen“ gleich mit antippen<small>Aus = nur einsetzen, Einreichen tippst du selbst</small></span><input type="checkbox" class="fcpt-sw" data-ser="submit"></div>
          <div class="ser-c" data-el="sercount"></div>
          <div class="btns"><button class="btn" data-a="serreset">Zähler auf 0</button></div>
        </div>
        <div class="grp" data-el="lockgrp"><h4>Gesperrte Spieler</h4><div data-el="locks"></div></div>
        <div class="btns"><button class="btn pri" data-a="solve">Verein laden &amp; lösen</button><button class="btn" data-a="group" title="Alle offenen Aufgaben dieser SBC-Gruppe planen – ohne doppelte Spieler">🧩 Ganze Gruppe</button></div>
        <div data-el="group"></div>
        <div class="st" data-el="status"></div>
        <div data-el="result"></div>
        <div class="btns"><button class="btn" data-a="reload">↻ Verein neu laden</button><button class="btn" data-a="diag">Diagnose kopieren</button></div>
        <div class="note">Der Solver setzt die Spieler nur ein – einreichen musst du selbst (im Serien-Modus tippt dein Tipp auf „⚡ Nächste SBC“ EAs „Einreichen“ für dich an). Nichts läuft ohne deinen Tipp.</div>
      </div>`;
    document.body.appendChild(pane);
    const el = (n) => pane.querySelector(`[data-el="${n}"]`);
    setTimeout(() => { try { POINTS.mount(el('points')); } catch (e) { log('Punkte-SBC', e); } }, 0);
    pane.querySelectorAll('[data-o]').forEach((i) => { i.checked = !!settings[i.dataset.o]; });
    pane.querySelectorAll('[data-n]').forEach((i) => { i.value = settings[i.dataset.n]; });
    pane.addEventListener('change', (e) => {
      const t = e.target;
      if (t.dataset.o) { settings[t.dataset.o] = t.checked; saveSettings(); }
      if (t.dataset.n) { settings[t.dataset.n] = Math.max(0, parseInt(t.value, 10) || 0); saveSettings(); }
      if (t.dataset.o === 'sbcPreferUntradeable') club = null;
    });

    let info = null, lastSol = null;
    const setStatus = (m, err) => { const s = el('status'); s.textContent = m || ''; s.classList.toggle('err', !!err); };

    function renderReqs(results) {
      if (!info || !info.decoded) {
        el('reqs').innerHTML = `<div class="note">Anforderungen noch nicht erkannt. Gehe einmal zurück zur SBC-Übersicht und öffne die Aufgabe erneut – das Tool liest die Anforderungen mit, wenn EA sie lädt.</div>`;
        return;
      }
      const res = results || info.decoded.constraints.map((c) => ({ c, ok: c.unsupported ? null : undefined }));
      el('reqs').innerHTML = res.map((r) => {
        const cls = r.ok === true ? 'ok' : r.ok === false ? 'bad' : r.c.unsupported ? 'na' : '';
        const ic = r.ok === true ? '✓' : r.ok === false ? '✕' : r.c.unsupported ? '!' : '•';
        const extra = r.c.unsupported ? ' <span class="tag">nicht unterstützt – selbst prüfen</span>' : '';
        return `<div class="req ${cls}"><span class="ic">${ic}</span><span>${esc(SBC.describe(r.c))}${extra}</span>${r.val != null ? `<span class="v">${esc(r.val)}</span>` : ''}</div>`;
      }).join('') + (info.positions ? '' : '<div class="note">⚠ Positionen der Formation unbekannt – Chemie wird ohne Positionsprüfung berechnet.</div>');
    }

    function renderLocks() {
      const L = settings.sbcLocked;
      el('locks').innerHTML = L.length
        ? L.map((x) => `<div class="lockrow">🔒 <span>${esc(x.rating ?? '')} ${esc(x.name)}</span><button class="lk" data-a="unlock" data-id="${x.id}" title="Wieder freigeben">✕ freigeben</button></div>`).join('')
        : '<div class="note">Keine. Klicke in einer Lösung auf 🔒, um einen Spieler dauerhaft für SBCs zu sperren.</div>';
    }
    renderLocks();

    // Vergleich: was würde die SBC kosten, wenn man alle Spieler kauft? (nur Teambewertung, laut Futbin-Rating-Preisen)
    function buyCostHtml(clubValue) {
      const tr = info && info.decoded && info.decoded.constraints.find((c) => c.kind === 'TEAM_RATING_1_TO_100' && !c.unsupported);
      const rp = typeof RATINGS !== 'undefined' ? RATINGS.get() : null;
      if (!tr) return '';
      if (!rp) return '<div class="note">💰 Kaufkosten-Vergleich: im Trading-Reiter einmal „Rating-Preise laden“.</div>';
      const c = SBC.cheapestCombo(rp.prices, tr.value);
      if (!c) return '';
      const save = c.cost - Math.round(clubValue);
      return `<div class="note">💰 Komplett gekauft ≈ <b>${fmt(c.cost)}</b> (Teambewertung ${tr.value}, günstigste Ratings) · deine Lösung nutzt Karten im Wert von ${fmt(Math.round(clubValue))}${save > 0 ? ` – du sparst ≈ <b class="fcpt-pos-v">${fmt(save)}</b>` : ''}.</div>`;
    }

    function renderResult(sol) {
      if (!sol) { el('result').innerHTML = ''; return; }
      const ev = sol.ev;
      const okCount = ev.results.filter((r) => r.ok === true).length;
      const total = ev.results.filter((r) => r.ok !== null).length;
      const rows = sol.players.map((p, i) => {
        const pos = (info.positions && info.positions[i]) || '–';
        if (!p) return `<tr><td>${pos}</td><td colspan="4" class="note">leer</td></tr>`;
        const ch = ev.chem.per[i];
        const isLocked = lockedIds().has(p.id);
        return `<tr class="${isLocked ? 'locked' : ''}"><td>${esc(pos)}</td><td><button class="lk" data-a="lock" data-i="${i}" title="Diesen Spieler nie für SBCs verwenden">🔒</button> ${esc(p.name)}${p.untradeable ? '<span class="tag nh">NH</span>' : ''}${p.dup ? '<span class="tag dup">Dup</span>' : ''}${p.concept ? '<span class="tag buy" title="Nicht in deinem Verein – musst du kaufen">🛒 kaufen</span>' : ''}</td>
          <td class="n">${p.rating}</td><td class="n"><span class="ch ch${ch}">${ch}</span></td><td class="n" title="${esc(p.priceSrc)}">${fmt(Math.round(p.value))}${p.concept && !p.verified ? '<small>≈</small>' : ''}</td></tr>`;
      }).join('');
      const value = sol.players.reduce((a, p) => a + (p && !p.concept ? p.value : 0), 0);
      const buyL = sol.players.filter((p) => p && p.concept);
      const buy = buyL.reduce((a, p) => a + p.value, 0);
      const buyHtml = buyL.length ? `<div class="buybox"><b>🛒 Zu kaufen: ${buyL.length} Spieler ≈ ${fmt(Math.round(buy))} Münzen</b>
          ${buyL.map((p) => `<div class="buyrow"><span>${esc(p.rating)} ${esc(p.name)}</span><span>${p.verified ? 'Futbin' : 'geschätzt'} <b>${fmt(Math.round(p.value))}</b></span></div>`).join('')}
          <div class="note">Werden als Konzept eingesetzt. Einreichen geht erst, wenn du sie gekauft hast (Transfermarkt → Spieler suchen, dann in die SBC tauschen).${buyL.some((p) => !p.verified) ? ' „geschätzt“ = Preis nicht geprüft, echter Preis kann abweichen.' : ''}</div></div>` : '';
      const anyLocked = sol.players.some((p) => p && lockedIds().has(p.id));
      el('result').innerHTML = `
        <div class="grp"><h4>${sol.feasible ? 'Lösung' : 'Keine vollständige Lösung gefunden'}</h4>${!sol.feasible && sol.hint ? `<div class="note" style="color:#ffae5c;font-size:12px;margin:4px 0">💡 ${esc(sol.hint)}</div>` : ''}
          <div class="sum">
            <div><div class="l">Teambewertung</div><div class="v">${ev.rating}</div></div>
            <div><div class="l">Chemie</div><div class="v">${ev.chem.total}</div></div>
            <div><div class="l">${buyL.length ? 'Eigene Karten' : 'Wert der Karten'}</div><div class="v">${fmt(Math.round(value))}</div></div>
            ${buyL.length ? `<div><div class="l">Kaufen</div><div class="v">${fmt(Math.round(buy))}</div></div>` : ''}
          </div>
          <div class="note">${okCount} von ${total} Anforderungen erfüllt · ${fmt(sol.iters || 0)} Kombinationen geprüft</div>
          ${buyHtml}${buyCostHtml(value + buy)}
          <table><thead><tr><th>Pos</th><th>Spieler</th><th style="text-align:right">OVR</th><th style="text-align:right">Chem</th><th style="text-align:right">Wert</th></tr></thead><tbody>${rows}</tbody></table>
          ${anyLocked ? '<div class="note" style="color:#fcd34d">🔒 Gesperrte Spieler in der Lösung – bitte „Nochmal lösen“.</div>' : ''}
          <div class="btns"><button class="btn ${sol.feasible ? 'go' : 'warn'}" data-a="apply" ${!anyLocked && sol.players.some(Boolean) ? '' : 'disabled'} title="${sol.feasible ? '' : 'Setzt die beste gefundene Aufstellung ein – fehlende Anforderungen passt du selbst an. Einreichen lässt EA erst, wenn alles erfüllt ist.'}">${sol.feasible ? '✓ In SBC einsetzen' : '⚠ Teil-Lösung trotzdem einsetzen'}</button><button class="btn" data-a="solve">Nochmal lösen</button></div>
          <div class="st" data-el="applyst"></div>
        </div>`;
    }

    function refreshInfo() {
      info = readChallenge();
      el('name').textContent = info.name + (info.formation ? ` · ${info.formation.replace(/^f/, '')}` : '');
      renderReqs(lastSol && lastSol.challengeId === info.id ? lastSol.ev.results : null);
      if (!lastSol || lastSol.challengeId !== info.id) renderResult(null);
      renderGroup();
    }

    // ---------- Gruppenplan: alle offenen Aufgaben einer SBC-Gruppe ohne doppelte Spieler ----------
    const PLAN_KEY = 'fcpt_sbc_plan';
    let plan = GM_getValue(PLAN_KEY, null);   // { setId, at, items: { [challengeId]: {...} } }
    const savePlan = () => GM_setValue(PLAN_KEY, plan);
    const planValid = () => plan && Date.now() - plan.at < 6 * 3600000;
    // Spieler, die im Plan für ANDERE Aufgaben reserviert sind
    function reservedIds(exceptId) {
      const r = new Set();
      if (!planValid()) return r;
      for (const [cid, it] of Object.entries(plan.items)) if (+cid !== exceptId && !it.done) (it.players || []).forEach((x) => r.add(x.id));
      return r;
    }

    async function buildPool(c, statusFn, constraints) {
      const locked = lockedIds();
      let pool = c.players.filter((p) => !(p.loans > 0) && !locked.has(p.id) && !(typeof FAV !== 'undefined' && FAV.protAsset(p.assetId)));
      let protectedN = 0, activeWarn = false;
      if (settings.sbcProtectActive) {
        statusFn('Lese aktive Mannschaft …');
        const act = await activeSquadIds();
        if (!act.size) activeWarn = true;
        const before = pool.length;
        pool = pool.filter((p) => !act.has(p.id));
        protectedN = before - pool.length;
      }
      if (!settings.sbcSpecials) pool = pool.filter((p) => !p.special);
      // „Neue Items“ (noch nicht zugewiesen) lehnt EA beim Speichern der SBC ab (Code 404) -> nicht verwenden
      pool = pool.filter((p) => !p.unassigned);
      if (settings.sbcMaxRating > 0) pool = pool.filter((p) => p.rating <= settings.sbcMaxRating);
      let conceptN = 0;
      if (settings.sbcConcepts && constraints) {
        if (typeof RATINGS !== 'undefined' && !RATINGS.get()) { statusFn('Lade Rating-Preise von Futbin …'); try { await RATINGS.load(); } catch (e) { log('Ratings', e); } }
        await loadConcepts(statusFn);
        const cp = conceptPool(constraints, locked);
        conceptN = cp.length;
        pool = pool.concat(cp);
      }
      return { pool, protectedN, activeWarn, locked, conceptN };
    }

    // Lösen; gewählte Konzept-Spieler bei Futbin nachprüfen und ggf. mit echten Preisen neu rechnen
    const conceptSum = (sol) => sol.players.reduce((a, p) => a + (p && p.concept ? p.value : 0), 0);
    async function solveSmart(pool, slots, constraints, setStatus) {
      const t = Math.min(30, Math.max(1, settings.sbcTime)) * 1000;
      let sol = SBC.solve(pool, slots, constraints, { timeMs: t });
      let blocked = false, rounds = 0;
      const open = (x) => x.players.some((p) => p && p.concept && !p.verified && !conceptFail.has(p.id));
      while (!sol.error && sol.feasible && open(sol) && rounds < 6) {
        rounds++;
        const before = conceptSum(sol);
        const r = await verifyConcepts(sol.players, setStatus);
        if (r.blocked) { blocked = true; break; }
        if (conceptSum(sol) <= before * 1.1 && !sol.players.some((p) => p && conceptFail.has(p.id))) break;   // Schätzung passte
        pool.forEach((p) => { if (p.concept && !p.verified) priceConcept(p); });
        setStatus(`Echte Preise weichen ab – rechne neu (${rounds}) …`);
        await sleep(30);
        sol = SBC.solve(pool, slots, constraints, { timeMs: t });
      }
      sol.unverified = sol.players.filter((p) => p && p.concept && !p.verified).length;
      sol.futbinBlocked = blocked;
      return sol;
    }

    async function runGroup() {
      refreshInfo();
      const cur = CAP.challenges.get(info.id);
      const setId = cur && cur.__setId;
      if (setId == null) { setStatus('Gruppe nicht erkannt – geh zurück zur SBC-Gruppe und öffne die Aufgabe neu.', true); return; }
      const list = [...CAP.challenges.values()].filter((c) => c.__setId === setId && String(c.status || '').toUpperCase() !== 'COMPLETED')
        .sort((a, b) => (a.challengeId === info.id ? -1 : b.challengeId === info.id ? 1 : a.challengeId - b.challengeId));
      if (!list.length) { setStatus('Keine offenen Aufgaben in dieser Gruppe.', true); return; }
      pane.querySelectorAll('[data-a="solve"],[data-a="group"]').forEach((b) => { b.disabled = true; });
      try {
        const c = await loadClub(setStatus, false);
        const base = await buildPool(c, setStatus, null);
        if (settings.sbcConcepts) {
          if (typeof RATINGS !== 'undefined' && !RATINGS.get()) { try { await RATINGS.load(); } catch (e) { log('Ratings', e); } }
          await loadConcepts(setStatus);
        }
        const used = new Set();
        plan = { setId, at: Date.now(), items: {} };
        let i = 0;
        for (const ch of list) {
          i++;
          setStatus(`Löse ${i}/${list.length}: ${ch.name} …`);
          await sleep(30);
          const dec = SBC.decodeRequirements(ch.elgReq || [], W.SBCEligibilityKey);
          const pos = formationPositions(ch.formation);
          const slots = Array.from({ length: 11 }, (_, k) => ({ position: pos ? pos[k] : null }));
          let pool = base.pool.filter((p) => !used.has(p.id));
          if (settings.sbcConcepts) pool = pool.concat(conceptPool(dec.constraints, new Set([...base.locked, ...used])));
          const sol = await solveSmart(pool, slots, dec.constraints, setStatus);
          const ok = !sol.error && sol.feasible;
          if (ok) sol.players.forEach((p) => p && used.add(p.id));
          plan.items[ch.challengeId] = {
            name: ch.name, feasible: ok, formation: ch.formation, posKnown: !!pos, unsupported: dec.unsupported.length,
            rating: sol.ev ? sol.ev.rating : null, chem: sol.ev ? sol.ev.chem.total : null,
            value: ok ? Math.round(sol.players.reduce((a, p) => a + (p && !p.concept ? p.value : 0), 0)) : 0,
            buy: ok ? Math.round(conceptSum(sol)) : 0, buyN: ok ? sol.players.filter((p) => p && p.concept).length : 0,
            players: ok ? sol.players.map((p, k) => p && { id: p.id, name: p.name, rating: p.rating, pos: pos ? pos[k] : null, concept: !!p.concept }).filter(Boolean) : [],
          };
        }
        savePlan();
        renderGroup();
        const okN = Object.values(plan.items).filter((x) => x.feasible).length;
        setStatus(`Gruppe geplant: ${okN} von ${list.length} Aufgaben lösbar. Öffne jede Aufgabe und klicke „Verein laden & lösen“ – der Plan wird dann automatisch verwendet.`, okN < list.length);
      } catch (e) { setStatus('Fehler: ' + e.message, true); log('SBC Gruppe', e); } finally {
        pane.querySelectorAll('[data-a="solve"],[data-a="group"]').forEach((b) => { b.disabled = false; });
      }
    }

    function renderGroup() {
      const el2 = el('group');
      if (!el2) return;
      if (!planValid() || !info || !CAP.challenges.get(info.id) || plan.setId !== CAP.challenges.get(info.id).__setId) { el2.innerHTML = ''; return; }
      const items = Object.entries(plan.items);
      const total = items.reduce((a, [, x]) => a + (x.value || 0), 0);
      const buyT = items.reduce((a, [, x]) => a + (x.done ? 0 : x.buy || 0), 0);
      el2.innerHTML = `<div class="grp"><h4>📋 Gruppenplan</h4>
        ${items.map(([cid, x]) => `<div class="req ${x.done ? 'ok' : x.feasible ? '' : 'bad'}"><span class="ic">${x.done ? '✓' : x.feasible ? (+cid === info.id ? '▶' : '•') : '✕'}</span>
          <span>${esc(x.name)}${+cid === info.id ? ' <b>(offen)</b>' : ''}${x.posKnown ? '' : ' <span class="tag" title="Positionen dieser Formation noch unbekannt – Chemie ohne Positionsprüfung">Pos.?</span>'}${x.unsupported ? ' <span class="tag">!</span>' : ''}</span>
          <span class="v">${x.feasible ? `${x.rating} · ${x.chem} Chem · ${fmt(x.value)}${x.buyN ? ` · 🛒 ${x.buyN}× ≈ ${fmt(x.buy)}` : ''}` : 'keine Lösung'}</span></div>`).join('')}
        <div class="note">Gesamtwert der verplanten Vereinskarten: <b>${fmt(total)}</b>${buyT ? ` · zu kaufen ≈ <b>${fmt(buyT)}</b> Münzen` : ''} · Kein Spieler wird doppelt verwendet. Plan gilt 6 Std.</div>
        <div class="btns"><button class="btn" data-a="planclear">Plan verwerfen</button></div></div>`;
    }

    async function runSolve(force) {
      refreshInfo();
      if (!info.decoded) { setStatus('Anforderungen nicht erkannt – Aufgabe neu öffnen.', true); return; }
      pane.querySelectorAll('[data-a="solve"]').forEach((b) => { b.disabled = true; });
      try {
        const c = await loadClub(setStatus, force);
        const bp = await buildPool(c, setStatus, info.decoded.constraints);
        const { protectedN, activeWarn, locked } = bp;
        const reserved = reservedIds(info.id);
        let pool = bp.pool.filter((p) => !reserved.has(p.id));   // für andere Gruppen-Aufgaben verplante Spieler nicht anrühren
        const planned = planValid() && plan.items[info.id] && plan.items[info.id].feasible ? plan.items[info.id].players : null;
        const n = Math.max(info.slots.length ? Math.min(11, info.slots.length) : 11, 11);
        const slots = [];
        for (let i = 0; i < n; i++) {
          const s = info.slots[i];
          const it = slotItem(s);
          const keep = settings.sbcKeep && it && it.id && c.ents.has(it.id) ? c.players.find((p) => p.id === it.id) : null;
          slots.push({ position: info.positions ? info.positions[i] : null, fixed: keep || null, blocked: slotBlocked(s) });
        }
        // Gruppenplan: geplante Spieler passend zu den echten EA-Positionen einsetzen
        let usedPlan = false;
        if (planned && !slots.some((x) => x.fixed)) {
          const avail = planned.map((x) => findPlayer(x.id) && Object.assign({}, x, { p: findPlayer(x.id) })).filter(Boolean);
          if (avail.length === planned.length) {
            const rest = avail.slice();
            slots.forEach((sl) => { if (sl.blocked) return; const k = rest.findIndex((x) => x.pos && x.pos === sl.position); if (k >= 0) sl.fixed = rest.splice(k, 1)[0].p; });
            slots.forEach((sl) => { if (!sl.fixed && !sl.blocked && rest.length) sl.fixed = rest.shift().p; });
            usedPlan = true;
          }
        }
        setStatus(`Suche Lösung aus ${fmt(pool.length)} Spielern …`);
        await sleep(30);
        let sol = await solveSmart(pool, slots, info.decoded.constraints, setStatus);
        if (usedPlan && !sol.feasible) {   // Plan passt nicht (z. B. andere Positionen) -> normal lösen
          usedPlan = false;
          slots.forEach((sl) => { sl.fixed = null; });
          sol = await solveSmart(pool, slots, info.decoded.constraints, setStatus);
        }
        if (sol.error) { setStatus(sol.error, true); return; }
        sol.challengeId = info.id;
        lastSol = sol;
        renderReqs(sol.ev.results);
        renderResult(sol);
        const prot = activeWarn ? ' ⚠ Aktive Mannschaft konnte nicht gelesen werden – prüfe selbst, ob Stammspieler dabei sind.' : settings.sbcProtectActive ? ` (${protectedN} Spieler der aktiven Mannschaft geschützt${locked.size ? `, ${locked.size} gesperrt` : ''})` : (locked.size ? ` (${locked.size} gesperrt)` : '');
        const buyN = sol.players.filter((p) => p && p.concept).length;
        const buyInfo = buyN ? ` · 🛒 ${buyN} Konzept-Spieler zu kaufen${sol.unverified ? (sol.futbinBlocked ? ' (Futbin pausiert – Preise teils geschätzt)' : ' (Preise teils geschätzt – „Nochmal lösen“ prüft weitere)') : ''}` : '';
        setStatus(sol.feasible ? (usedPlan ? '✓ Lösung aus dem Gruppenplan – prüfen und einsetzen.' : '✓ Lösung gefunden – prüfen und einsetzen.') + buyInfo + prot + (reserved.size ? ` · ${reserved.size} Spieler für andere Gruppen-Aufgaben reserviert` : '') : (settings.sbcConcepts ? 'Keine Lösung gefunden – auch nicht mit Konzept-Spielern. Mehr Rechenzeit versuchen.' : 'Keine Lösung mit deinem Verein gefunden. Tipp: „🛒 Konzept-Spieler nutzen“ einschalten, mehr Rechenzeit, Sonderkarten erlauben oder Max. Rating erhöhen.'), !sol.feasible);
      } catch (e) {
        setStatus('Fehler: ' + e.message, true);
        log('SBC', e);
      } finally {
        pane.querySelectorAll('[data-a="solve"]').forEach((b) => { b.disabled = false; });
      }
    }

    // Rückmeldung direkt unter dem Knopf (der Status oben ist beim Scrollen oft nicht sichtbar)
    const applyMsg = (m, err) => {
      setStatus(m, err);
      const a = el('applyst');
      if (a) { a.textContent = m; a.classList.toggle('err', !!err); }
      if (err) showToast(m.length > 140 ? m.slice(0, 137) + '…' : m, true);
    };
    async function runApply() {
      if (!lastSol || !lastSol.players || !lastSol.players.some(Boolean)) { applyMsg('Keine Lösung – bitte zuerst lösen.', true); return; }
      const partial = !lastSol.feasible;
      if (partial && !(applyArm && Date.now() - applyArm < 5000)) {
        applyArm = Date.now();
        const miss = (lastSol.ev.results || []).filter((r) => r.ok === false).map((r) => SBC.describe(r.c)).join(' · ');
        applyMsg(`⚠ Teil-Lösung: nicht erfüllt – ${miss || 'unbekannt'}. Nochmal tippen = trotzdem einsetzen. Danach selbst anpassen; EA lässt erst einreichen, wenn alles passt.`, true);
        return;
      }
      applyArm = 0;
      if (lastSol.players.some((p) => p && lockedIds().has(p.id))) { applyMsg('Lösung enthält gesperrte Spieler – bitte neu lösen.', true); return; }
      const btn = pane.querySelector('[data-a="apply"]');
      if (btn) { btn.disabled = true; btn.textContent = 'Setze ein …'; }
      try {
        applyMsg('Setze Spieler ein …');
        let solA = lastSol;
        if (partial) {   // gleiche Karte nie doppelt einsetzen
          const seenA = new Set();
          solA = { ...lastSol, players: lastSol.players.map((p) => { if (!p || p.concept && !entOf(p.id)) return p; const k = p.assetId ?? p.id; if (seenA.has(k)) return null; seenA.add(k); return p; }) };
        }
        await apply(info, solA);
        clubConsumed(solA.players.filter((p) => p && !p.concept).map((p) => p.id));   // diese Karten stecken jetzt in der SBC
        if (partial) {
          applyMsg('✓ Teil-Lösung eingesetzt – jetzt die fehlenden Anforderungen selbst anpassen (Spieler tauschen), dann einreichen.');
          setTimeout(() => { pane.classList.remove('open'); showToast('⚠ Teil-Lösung eingesetzt – fehlende Anforderungen selbst anpassen'); }, 900);
          return;
        }
        applyMsg('✓ Eingesetzt. Falls die Aufstellung nicht sofort erscheint: einmal zurück und die Aufgabe neu öffnen. Dann prüfen und selbst einreichen.');
        if (planValid() && plan.items[info.id]) { plan.items[info.id].done = true; plan.items[info.id].players = lastSol.players.filter(Boolean).map((p) => ({ id: p.id, name: p.name, rating: p.rating })); savePlan(); }
        // Fenster schließen, damit „Absenden“ und EAs Bestätigung nicht verdeckt werden
        setTimeout(() => { pane.classList.remove('open'); showToast('✓ Spieler eingesetzt – prüfen und selbst „Absenden“'); }, 700);
      } catch (e) {
        applyMsg('Einsetzen fehlgeschlagen: ' + e.message + ' – bitte „Diagnose kopieren“ und mir schicken.', true);
        lastApplyError = String(e && (e.stack || e.message) || e).slice(0, 600);
        if (/Code 404|Code 409/.test(e.message)) {   // Vereinsdaten veraltet (z. B. Karten schon in einer anderen SBC eingereicht) -> frisch laden und neu lösen
          club = null;
          applyMsg('Karten waren veraltet (schon eingereicht/verschoben) – lade den Verein neu und löse nochmal …', true);
          setTimeout(() => { try { runSolve(true); } catch (e2) { /* */ } }, 300);
        }
        log('SBC apply', e);
      } finally {
        if (btn && btn.isConnected) { btn.disabled = false; btn.textContent = lastSol && !lastSol.feasible ? '⚠ Teil-Lösung trotzdem einsetzen' : '✓ In SBC einsetzen'; }
      }
    }

    // Wo steckt die geöffnete Aufgabe? (für die Diagnose)
    function sbcProbe() {
      const out = { walk: [], repo: null };
      try {
        const root = W.getAppMain && W.getAppMain().getRootViewController();
        const seen = new Set(); const q = [[root, 0, 'root']];
        while (q.length && out.walk.length < 40) {
          const [o, d, path] = q.shift();
          if (!o || typeof o !== 'object' || seen.has(o) || d > 8) continue;
          seen.add(o);
          const name = (o.constructor && o.constructor.name) || '?';
          const ck = Object.keys(o).filter((k) => /challenge|sbc|squad|score/i.test(k));
          if (/controller/i.test(name) || ck.length) out.walk.push(`${path} ${name}${ck.length ? ' [' + ck.join(',') + ']' : ''}`);
          for (const k of Object.keys(o)) {
            if (!/controller|view|presented|child|modal|navigation|current/i.test(k)) continue;
            let v; try { v = o[k]; } catch (e) { continue; }
            if (Array.isArray(v)) v.slice(0, 10).forEach((x, i) => q.push([x, d + 1, `${path}.${k}[${i}]`]));
            else if (v && typeof v === 'object' && !v.nodeType) q.push([v, d + 1, `${path}.${k}`]);
          }
          for (const g of ['getPresentedViewController', 'getCurrentViewController', 'getCurrentController']) {
            if (typeof o[g] === 'function') { try { const v = o[g](); if (v) q.push([v, d + 1, `${path}.${g}()`]); } catch (e) { /* */ } }
          }
        }
      } catch (e) { out.walkErr = String(e); }
      try {
        const repo = W.services.SBC.repository;
        const found = [];
        const seen = new Set();
        const scan = (o, d) => {
          if (!o || typeof o !== 'object' || seen.has(o) || d > 5 || found.length > 15) return;
          seen.add(o);
          if (Number(o.scoreRequirement) > 0 || (o.type && /ONE_CLICK/i.test(String(o.type)))) found.push({ id: o.id, name: o.name, type: o.type, status: o.status, req: o.scoreRequirement, sub: o.submittedScore, keys: Object.keys(o).slice(0, 25) });
          const vals = o instanceof Map || o instanceof Set ? [...o.values()] : Object.values(o);
          vals.slice(0, 400).forEach((v) => scan(v, d + 1));
        };
        scan(repo, 0);
        out.repo = found;
      } catch (e) { out.repoErr = String(e); }
      return out;
    }
    function diagnose() {
      const ctx = findSbcContext();
      const sl = ctx ? slotList(ctx.squad || (ctx.challenge && ctx.challenge.squad)) : [];
      if (ctx && !ctx.squad && ctx.challenge) ctx.squad = ctx.challenge.squad;
      const methods = (o) => { const s = new Set(); let p = o; for (let d = 0; p && d < 4; d++, p = Object.getPrototypeOf(p)) Object.getOwnPropertyNames(p).forEach((k) => s.add(k)); return [...s].filter((k) => !k.startsWith('__')).slice(0, 120); };
      const sampleEnt = club && club.ents.size ? club.ents.values().next().value : null;
      const d = {
        version: GM_info && GM_info.script && GM_info.script.version,
        capturedChallenges: CAP.challenges.size, currentId: CAP.currentId, recentUrls: CAP.urls.slice(-15),
        info: info && { id: info.id, name: info.name, formation: info.formation, positions: info.positions, elgReq: info.elgReq },
        classes: ['UTSBCChallengeEntity', 'UTSquadEntity', 'UTSBCSquadOverviewViewController'].map((n) => ({ n, exists: !!W[n] })),
        repoKeys: (() => { try { const r = W.services.SBC.repository; return r ? Object.keys(r).slice(0, 30) : null; } catch (e) { return String(e); } })(),
        context: ctx ? { via: ctx.via, controllerKeys: ctx.controller ? Object.keys(ctx.controller).slice(0, 60) : null, challengeKeys: Object.keys(ctx.challenge || {}).slice(0, 60), squadMethods: ctx.squad ? methods(ctx.squad) : null, slots: sl.length, slot0Keys: sl[0] ? Object.keys(sl[0]).slice(0, 30) : null, slot0Pos: sl[0] ? slotPos(sl[0]) : null, slot0PosRaw: sl[0] ? (() => { try { const p = typeof sl[0].getPosition === 'function' ? sl[0].getPosition() : sl[0].position || sl[0]._position; return p && typeof p === 'object' ? Object.keys(p).slice(0, 15).reduce((a, k) => { const v = p[k]; if (typeof v !== 'object' && typeof v !== 'function') a[k] = v; return a; }, {}) : p; } catch (e) { return String(e); } })() : null } : null,
        sbcService: W.services && W.services.SBC ? methods(W.services.SBC) : null,
        club: club ? { players: club.players.length, sample: club.players.slice(0, 2) } : null,
        rawCaptured: CAP.raw.size, sampleRawKeys: CAP.raw.size ? Object.keys(CAP.raw.values().next().value).slice(0, 60) : null,
        sampleEntityKeys: sampleEnt ? Object.keys(sampleEnt).slice(0, 60) : null,
        concept: { fn: !!(W.services && W.services.Item && typeof W.services.Item.searchConceptItems === 'function'), loaded: concept ? concept.players.length : 0, sample: concept && concept.players[0] ? (({ name, rating, leagueId, nationId, clubId, positions, def }) => ({ name, rating, leagueId, nationId, clubId, positions, def }))(concept.players[0]) : null },
        points: (() => {
          const c = ctx && ctx.challenge;
          const pick = (o, ks) => ks.reduce((a2, k) => { try { const v = o && o[k]; if (v == null || typeof v !== 'object') a2[k] = v; else a2[k] = JSON.stringify(v).slice(0, 300); } catch (e) { a2[k] = String(e); } return a2; }, {});
          const src = (fn) => { try { const f = W.services.SBC[fn]; return f ? String(f).replace(/\s+/g, ' ').slice(0, 700) : null; } catch (e) { return String(e); } };
          const samples = [...CAP.raw.values()].filter((r) => r && r.rating).slice(0, 12).map((r) => ({ rating: r.rating, rareflag: r.rareflag, gradingScore: r.gradingScore, untradeable: r.untradeable, isCollected: r.isCollected }));
          return {
            challenge: c ? pick(c, ['id', 'name', 'type', 'status', 'formation', 'scoreRequirement', 'submittedScore', 'eligibilityOperation', 'timesCompleted', 'repeatable']) : null,
            squadType: c && c.squad ? (c.squad.constructor && c.squad.constructor.name) : null,
            samples,
            initiateOneClick: src('initiateOneClickChallenge'),
            submitOneClick: src('submitOneClickChallenge'),
            applyOneClick: src('_applyOneClickSubmission'),
            loadChallenge: src('loadChallenge'),
          };
        })(),
        lastApplyError,
        sbcProbe: (() => { try { return sbcProbe(); } catch (e) { return String(e); } })(),
        buy: (() => { try { return BUY.diag(); } catch (e) { return String(e); } })(),
        gallery: (() => { try { return GALLERY.diag(); } catch (e) { return String(e); } })(),
        evo: (() => { try { return EVO.diag(); } catch (e) { return String(e); } })(),
        newItems: (() => { try { return NEWITEMS.diag(); } catch (e) { return String(e); } })(),
        consSample: (() => { try { const x = items.find((i) => !i.isPlayer && i.__raw); if (!x) return null; const r = x.__raw; return { name: x.name, rid: x.resourceId, playStyle: r.playStyle, _playStyle: r._playStyle, def: r.definitionId, rating: r.rating, type: r.type, subtype: r.subtype, cons: (CONS.match(x) || {}).name || null, consRows: CONS.get() ? CONS.get().rows.length : 0, keys: Object.keys(r).slice(0, 70), futbin: CONS.get() ? CONS.get().rows.slice(0, 4) : null }; } catch (e) { return String(e); } })(),
        lastSolutionItems: lastSol ? lastSol.players.filter(Boolean).map((p) => ({ id: p.id, r: p.rating, nh: p.untradeable, dup: p.dup, st: p.storage, un: p.unassigned, c: !!p.concept })) : null,
        lastSolution: lastSol ? { feasible: lastSol.feasible, rating: lastSol.ev.rating, chem: lastSol.ev.chem.total } : null,
      };
      const text = JSON.stringify(d, null, 1);
      const done = () => setStatus('Diagnose kopiert – füge sie im Chat ein (Strg + V).');
      if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(done, () => fallbackCopy(text, done));
      else fallbackCopy(text, done);
    }
    function fallbackCopy(text, done) {
      const ta = document.createElement('textarea');
      ta.value = text; document.body.appendChild(ta); ta.select();
      try { document.execCommand('copy'); done(); } catch (e) { setStatus('Kopieren nicht möglich', true); }
      ta.remove();
    }

    // ---------- Serien-Modus: viele SBCs hintereinander – jede Abgabe löst DEIN Tipp aus ----------
    if (!settings.sbcSeries || typeof settings.sbcSeries !== 'object') settings.sbcSeries = { on: false, target: 100, done: 0, submit: true };
    const SER = settings.sbcSeries;
    const goBtn = document.createElement('button');
    goBtn.id = 'fcpt-sbcgo';
    document.body.appendChild(goBtn);
    let serBusy = false, serMsg = '', serErr = false, serPrepId = null, lastCount = 0;
    function drawSer() {
      pane.querySelectorAll('[data-ser]').forEach((i) => { const k = i.dataset.ser; if (i.type === 'checkbox') i.checked = !!SER[k]; else if (document.activeElement !== i) i.value = SER[k]; });
      const c = el('sercount');
      if (c) c.innerHTML = `<b>${SER.done}</b> / ${SER.target} SBCs eingereicht${serMsg ? ` · ${esc(serMsg)}` : ''}<i><u style="width:${Math.min(100, (SER.done / Math.max(1, SER.target)) * 100)}%"></u></i>`;
      goBtn.className = (goBtn.classList.contains('show') ? 'show ' : '') + (serErr ? 'err' : '');
      goBtn.disabled = serBusy;
      goBtn.innerHTML = serBusy ? `⏳ ${esc(serMsg || 'Arbeite …')}` : serErr ? `⚠ ${esc(serMsg)} <small>(Tipp = nochmal)</small>` : `⚡ Nächste SBC <small>${SER.done}/${SER.target}${lastSol && info && lastSol.challengeId === info.id && lastSol.feasible ? ' · bereit' : ''}</small>`;
    }
    pane.addEventListener('change', (e) => {
      const t = e.target; if (!t.dataset || !t.dataset.ser) return;
      e.stopPropagation();
      const k = t.dataset.ser;
      if (t.type === 'checkbox') SER[k] = t.checked; else SER[k] = Math.max(1, Math.min(999, parseInt(t.value, 10) || 100));
      if (k === 'on' && SER.on) { serErr = false; serMsg = ''; if (settings.sbcConcepts) showToast('Hinweis: Serien-Modus nimmt nur Karten aus deinem Verein – Konzept-Spieler werden übersprungen'); }
      saveSettings(); drawSer();
    });
    // EAs „Einreichen“-Knopf finden (nicht in unseren Fenstern), sichtbar und freigegeben
    function findSubmit() {
      const cand = [...document.querySelectorAll('button, .btn-standard, [role="button"]')].filter((b) => !b.closest('#fcpt-sbc,#fcpt-panel,#fcpt-sbcgo,#fcpt-snipebtn'));
      return cand.find((b) => /^(einreichen|abgeben|absenden|submit)$/i.test((b.textContent || '').replace(/\s+/g, ' ').trim()) && b.offsetParent !== null && !b.disabled && !b.classList.contains('disabled')) || null;
    }
    async function waitSubmit(ms) { const t0 = Date.now(); while (Date.now() - t0 < ms) { const b = findSubmit(); if (b) return b; await sleep(300); } return null; }
    const serFail = (m) => { serErr = true; serMsg = m; drawSer(); showToast('🔁 ' + m, true); };
    async function seriesGo(retry) {
      if (serBusy) return;
      serBusy = true; serErr = false; serMsg = 'Löse …'; drawSer();
      try {
        refreshInfo();
        if (!info || info.id == null || !info.decoded) { serFail('Öffne zuerst die SBC-Aufgabe in der Web App'); return; }
        if (!lastSol || lastSol.challengeId !== info.id || !lastSol.feasible) await runSolve(false);
        if (!lastSol || lastSol.challengeId !== info.id) { serFail('Lösen fehlgeschlagen – Aufgabe neu öffnen'); return; }
        if (!lastSol.feasible) { serFail('Keine passende Lösung mehr im Verein – Futter aufgebraucht?'); return; }
        if (lastSol.players.some((p) => p && p.concept)) { serFail('Lösung bräuchte Konzept-Spieler (müssten gekauft werden) – „Konzept-Spieler nutzen“ ausschalten'); return; }
        if (lastSol.players.some((p) => p && lockedIds().has(p.id))) { lastSol = null; serFail('Lösung enthielt gesperrte Spieler – nochmal tippen'); return; }
        serMsg = 'Setze ein …'; drawSer();
        const used = lastSol.players.filter(Boolean).map((p) => p.id);
        try { await apply(info, lastSol); } catch (e) {
          if (/Code 404|Code 409/.test(e.message) && !retry) { club = null; lastSol = null; serBusy = false; return seriesGo(true); }
          throw e;
        }
        clubConsumed(used);
        if (!SER.submit) { serMsg = ''; showToast('✓ Eingesetzt – jetzt „Einreichen“ antippen'); return; }
        serMsg = 'Warte auf „Einreichen“ …'; drawSer();
        const b = await waitSubmit(6000);
        if (!b) { serMsg = ''; showToast('✓ Eingesetzt – „Einreichen“ nicht gefunden, bitte selbst antippen'); return; }
        b.click();
        serMsg = ''; showToast('📨 Eingereicht – ggf. EAs Bestätigung/Belohnung antippen, dann die nächste Aufgabe öffnen');
      } catch (e) {
        serFail('Fehler: ' + e.message);
        log('SBC-Serie', e);
      } finally { serBusy = false; drawSer(); }
    }
    goBtn.addEventListener('click', (e) => { e.stopPropagation(); seriesGo(false); });
    // erfolgreiche Abgabe zählen
    NETHOOKS.push((url, method, status) => {
      if (!SER.on || method === 'GET' || !(status >= 200 && status < 300)) return;
      if (!(/\/sbs\/challenge\/\d+\/submit/i.test(url) || /\/sbs\/.*submit/i.test(url))) return;
      if (Date.now() - lastCount < 2500) return;
      lastCount = Date.now();
      SER.done++; saveSettings();
      lastSol = null; serPrepId = null;
      if (SER.done >= SER.target) { SER.on = false; saveSettings(); showToast(`🏁 Ziel erreicht: ${SER.done} SBCs eingereicht!`); }
      else showToast(`✓ SBC ${SER.done}/${SER.target} eingereicht`);
      drawSer();
    });
    // Knopf zeigen + nächste Aufgabe im Hintergrund vorbereiten (nur rechnen, nichts einsetzen)
    setInterval(() => {
      const show = SER.on && sbcBtn.classList.contains('show') && CAP.currentId != null;
      goBtn.classList.toggle('show', show);
      if (show && !serBusy && serPrepId !== CAP.currentId) {
        serPrepId = CAP.currentId;
        setTimeout(async () => {
          if (serBusy) return;
          try { refreshInfo(); if (info && info.decoded && (!lastSol || lastSol.challengeId !== info.id)) { serBusy = true; serMsg = 'Bereite vor …'; drawSer(); await runSolve(false); } } catch (e) { /* */ } finally { serBusy = false; serMsg = ''; serErr = !!(lastSol && info && lastSol.challengeId === info.id && !lastSol.feasible); if (serErr) serMsg = 'Keine passende Lösung im Verein'; drawSer(); }
        }, 600);
      }
      if (show) drawSer();
    }, 1500);
    drawSer();

    pane.addEventListener('click', (e) => {
      const a = e.target.closest && e.target.closest('[data-a]');
      if (!a) return;
      const act = a.dataset.a;
      if (act === 'close') pane.classList.remove('open');
      if (act === 'solve') runSolve(false);
      if (act === 'group') runGroup();
      if (act === 'planclear') { plan = null; savePlan(); renderGroup(); setStatus('Gruppenplan verworfen.'); }
      if (act === 'reload') { club = null; runSolve(true); }
      if (act === 'apply') runApply();
      if (act === 'diag') diagnose();
      if (act === 'serreset') { SER.done = 0; serErr = false; serMsg = ''; saveSettings(); drawSer(); }
      if (act === 'lock' && lastSol) {
        const p = lastSol.players[+a.dataset.i];
        if (p && !lockedIds().has(p.id)) { settings.sbcLocked.push({ id: p.id, name: p.name, rating: p.rating }); saveSettings(); }
        renderLocks(); renderResult(lastSol);
      }
      if (act === 'unlock') {
        settings.sbcLocked = settings.sbcLocked.filter((x) => String(x.id) !== a.dataset.id); saveSettings();
        renderLocks(); if (lastSol) renderResult(lastSol);
      }
    });
    sbcBtn.addEventListener('click', () => {
      const open = pane.classList.toggle('open');
      if (open) { panel.classList.remove('open'); refreshInfo(); setStatus(''); }
    });

    // Button nur auf SBC-Aufgaben zeigen
    let visTick = 0;
    setInterval(() => {
      let on = false;
      on = CAP.currentId != null && Date.now() - CAP.currentAt < 30 * 60000;
      // Auch ohne Netzwerk-Mitschnitt (z. B. Diamanten-SBC aus EAs Zwischenspeicher): geöffnete Aufgabe direkt suchen
      if (!on || ++visTick % 4 === 0) {
        try {
          const w = findSbcContextWalk();
          const id = w && w.challenge && (w.challenge.id ?? w.challenge.challengeId);
          if (id != null) { CAP.currentId = id; CAP.currentAt = Date.now(); on = true; if (!CAP.challenges.has(id) && Array.isArray(w.challenge.elgReq)) CAP.challenges.set(id, w.challenge); }
        } catch (e) { /* */ }
      }
      sbcBtn.classList.toggle('show', on || pane.classList.contains('open'));
    }, 1500);

    // Aktive Mannschaft komplett (für den Kader-Optimierer): Formation + Spieler-IDs
    async function activeSquadInfo() {
      try {
        const S = W.services && W.services.Squad;
        if (!S || typeof S.getActiveSquad !== 'function') return null;
        const ev = await observeOnce(S.getActiveSquad(), 6000);
        const pay = ev.response || ev.data || {};
        const sq = pay.squad || pay;
        let f = null;
        try { f = typeof sq.getFormation === 'function' ? sq.getFormation() : sq._formation || sq.formation; } catch (e) { /* */ }
        if (f && typeof f === 'object') f = f.name || f.id || f.formation || null;
        const ids = slotList(sq).slice(0, 11).map((s2) => { const it = slotItem(s2); return it && it.id; });
        return { formation: f ? String(f) : null, ids };
      } catch (e) { return null; }
    }
    return { conceptsByLeague, diagnose, applyPlayers, activeSquadInfo, loadConcepts, conceptPrice: (p) => { priceConcept(p); return p; }, CAP, readChallenge, findSbcContext, loadClub, activeSquadIds, userCoins: () => { try { const u = W.services.User.getUser(); return toNum(u.coins && (u.coins.amount ?? u.coins)); } catch (e) { return null; } } };
  })();


  // ==================================================================
  // TRADING-FINDER: Spieler mit lohnender Tages-Preisspanne (Futbin-Stundenpreise)
  // Liest nur Futbin – kauft oder bietet nichts.
  // ==================================================================
  const TRADE = (() => {
    if (settings.tradeMin === undefined) settings.tradeMin = 5000;
    if (settings.tradeMax === undefined) settings.tradeMax = 30000;
    if (settings.tradeMinProfit === undefined) settings.tradeMinProfit = 500;
    if (settings.tradeCount === undefined || settings.tradeCount > 60) settings.tradeCount = 25;
    if (settings.tradeHideFalling === undefined) settings.tradeHideFalling = true;
    if (settings.tradeSort === undefined) settings.tradeSort = 'profit';
    if (settings.tradeOnlyReliable === undefined) settings.tradeOnlyReliable = true;

    // Ergebnisse 60 Min. dauerhaft merken (auch nach Neuladen) -> weniger Futbin-Abrufe
    const TC_KEY = 'fcpt_trade_cache';
    const TCACHE = GM_getValue(TC_KEY, {});
    for (const k of Object.keys(TCACHE)) if (Date.now() - TCACHE[k].t > 60 * 60000) delete TCACHE[k];
    const saveTC = () => GM_setValue(TC_KEY, TCACHE);
    let running = false, stopFlag = false, results = [];

    const pct = (arr, q) => {
      const a = [...arr].sort((x, y) => x - y);
      if (!a.length) return null;
      const i = Math.min(a.length - 1, Math.max(0, Math.round(q * (a.length - 1))));
      return a[i];
    };
    const stepDown = (v) => { const st = stepFor(v); return Math.floor(v / st) * st; };
    const stepUp = (v) => { const st = stepFor(v); return Math.ceil(v / st) * st; };

    async function candidates(min, max, want) {
      const plat = settings.platform === 'pc' ? 'pc' : 'ps';
      const out = [];
      for (let page = 1; page <= 3 && out.length < want; page++) {
        const url = `https://www.futbin.com/27/players?${plat}_price=${min}-${max}&sort=${plat}_price&order=desc&page=${page}`;
        const html = await gmGet(url, 'text');
        if (isCfPage(html)) throw new Error('Futbin-Schutzseite – öffne futbin.com einmal in einem Tab');
        const doc = new DOMParser().parseFromString(html, 'text/html');
        const rows = [...doc.querySelectorAll('tbody tr')];
        if (!rows.length) break;
        for (const r of rows) {
          const a = r.querySelector('a[href*="/player/"]');
          if (!a) continue;
          const path = a.getAttribute('href').split('?')[0];
          if (out.some((x) => x.path === path)) continue;
          const nameEl = r.querySelector('.table-player-name, .player-name') || a;
          out.push({
            path,
            name: (nameEl.textContent || '').replace(/\s+/g, ' ').trim().replace(/\s+(Normal|Rare).*$/i, ''),
            rating: toNum((r.querySelector('.table-rating') || {}).textContent),
          });
          if (out.length >= want) break;
        }
        await sleep(600);
      }
      return out;
    }

    async function analyse(c, maxAge = 60 * 60000) {
      const hit = TCACHE[c.path];
      if (hit && Date.now() - hit.t < maxAge && hit.data && hit.data.nDays != null) return hit.data;
      const html = await gmGet(`https://www.futbin.com${c.path}/market`, 'text');
      if (isCfPage(html)) throw new Error('Futbin-Schutzseite');
      const doc = new DOMParser().parseFromString(html, 'text/html');
      const plat = settings.platform === 'pc' ? 'pc' : 'ps';
      const series = [...doc.querySelectorAll(`[data-${plat}-data]`)].map((e) => {
        try { return JSON.parse(e.getAttribute(`data-${plat}-data`)); } catch (err) { return []; }
      }).filter((a) => Array.isArray(a) && a.length > 1);
      const hourly = series.filter((a) => a[1][0] - a[0][0] <= 3600000 * 1.5).sort((a, b) => b.length - a.length)[0];
      const daily = series.find((a) => a[1][0] - a[0][0] >= 3600000 * 20);
      if (!hourly || hourly.length < 24) return null;
      const last72 = hourly.slice(-72).map((x) => x[1]).filter((v) => v > 0);
      const current = hourly[hourly.length - 1][1];
      // Tages-Schwankung statt Gesamtspanne: je 24-Std.-Fenster Tief (P10) und Hoch (P90), davon der Median.
      // So zählt ein fallender Preis nicht als "Spanne".
      const days = [];
      for (let end = last72.length; end >= 12; end -= 24) days.push(last72.slice(Math.max(0, end - 24), end));
      const med = (a) => pct(a, 0.5);
      const buy = stepDown(med(days.map((d) => pct(d, 0.1))));
      const sell = stepUp(med(days.map((d) => pct(d, 0.9))));
      const profit = afterTax(sell) - buy;
      // Zuverlässigkeit: an wie vielen der letzten Tage gab es wirklich Kaufpreis UND Verkaufspreis?
      const nDays = days.length;
      const hitDays = days.filter((d) => Math.min(...d) <= buy * 1.01 && Math.max(...d) >= sell * 0.99).length;
      let trend = null;
      if (daily && daily.length >= 4) {
        const d = daily.map((x) => x[1]);
        const ref = d[d.length - 4];
        if (ref > 0) trend = (current - ref) / ref;
      }
      const data = { current, buy, sell, profit, margin: buy ? profit / buy : 0, trend, low: Math.min(...last72), high: Math.max(...last72), spark: last72, nDays, hitDays };
      TCACHE[c.path] = { t: Date.now(), data }; saveTC();
      return data;
    }

    const falling = (r) => r.trend != null && r.trend < -0.15;
    function signal(r) {
      if (falling(r)) return '<span class="tsig bad" title="Preis ist in 3 Tagen um mehr als 15 % gefallen">⚠ Fällt stark – Finger weg</span>';
      if (r.current <= r.buy * 1.02) return '<span class="tsig good" title="Aktueller Preis liegt im Tagestief">● Guter Kaufpreis</span>';
      if (r.current >= r.sell * 0.98) return '<span class="tsig hot" title="Preis liegt im Tageshoch – zum Kaufen zu teuer. Besitzt du die Karte: guter Verkaufszeitpunkt.">● Gerade teuer – nicht kaufen</span>';
      return '<span class="tsig" title="Preis liegt zwischen Tief und Hoch">○ Auf Kaufpreis warten</span>';
    }
    function reliability(r) {
      if (r.nDays == null) return '';
      const cls = r.hitDays >= 2 ? 'good' : r.hitDays === 1 ? 'mid' : 'bad';
      const txt = r.hitDays >= 2 ? `Regelmäßig: an ${r.hitDays} von ${r.nDays} Tagen machbar` : r.hitDays === 1 ? `Nur an 1 von ${r.nDays} Tagen machbar` : `An keinem Tag ganz erreicht`;
      return `<span class="trel ${cls}" title="An wie vielen der letzten Tage der Preis sowohl bis „Kaufen bis“ fiel als auch bis „Verkaufen für“ stieg">${txt}</span>`;
    }

    // Mini-Preisverlauf (72 Std.) mit Kauf- und Verkaufslinie
    function spark(r) {
      const d = r.spark || [];
      if (d.length < 2) return '';
      const W2 = 300, H2 = 46, pad = 3;
      const lo = Math.min(...d, r.buy), hi = Math.max(...d, r.sell);
      const y = (v) => pad + (hi - v) / Math.max(1, hi - lo) * (H2 - 2 * pad);
      const x = (i) => (i / (d.length - 1)) * W2;
      const pts = d.map((v, i) => `${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(' ');
      return `<svg class="tspark" viewBox="0 0 ${W2} ${H2}" preserveAspectRatio="none" aria-label="Preisverlauf 72 Stunden">
        <line x1="0" x2="${W2}" y1="${y(r.sell)}" y2="${y(r.sell)}" class="ls"/>
        <line x1="0" x2="${W2}" y1="${y(r.buy)}" y2="${y(r.buy)}" class="lb"/>
        <polyline points="${pts}" class="pl"/>
        <circle cx="${x(d.length - 1)}" cy="${y(d[d.length - 1])}" r="3" class="pt"/></svg>`;
    }

    function renderRows(box) {
      let list = results.filter((r) => r.profit >= settings.tradeMinProfit);
      const hidden = settings.tradeHideFalling ? list.filter(falling).length : 0;
      if (settings.tradeHideFalling) list = list.filter((r) => !falling(r));
      const hiddenRare = settings.tradeOnlyReliable ? list.filter((r) => (r.hitDays ?? 0) < 2).length : 0;
      if (settings.tradeOnlyReliable) list = list.filter((r) => (r.hitDays ?? 0) >= 2);
      const rank = (r) => (r.current <= r.buy * 1.02 ? 0 : r.current >= r.sell * 0.98 ? 2 : 1);
      const sorters = {
        profit: (a, b) => b.profit - a.profit,
        margin: (a, b) => b.margin - a.margin,
        now: (a, b) => rank(a) - rank(b) || b.profit - a.profit,
        reliable: (a, b) => (b.hitDays ?? -1) - (a.hitDays ?? -1) || b.profit - a.profit,
      };
      list.sort(sorters[settings.tradeSort] || sorters.profit);
      const cards = list.map((r) => `
        <div class="tcard">
          <div class="tc-top">
            <span class="tc-ovr">${esc(r.rating ?? '')}</span>
            <a class="tc-name" href="https://www.futbin.com${r.path}/market" target="_blank" rel="noopener" title="Futbin-Preisverlauf öffnen">${esc(r.name)} ↗</a>
            <div class="tc-profit"><b>${signed(r.profit)}</b><small>${Math.round(r.margin * 100)} % Profit</small></div>
            <button class="tc-star ${WATCH.has(r.path) ? 'on' : ''}" data-star="${esc(r.path)}" title="${WATCH.has(r.path) ? 'Auf der Watchlist' : 'Beobachten – Alarm, sobald die Karte unter „Kaufen bis“ auftaucht'}">${WATCH.has(r.path) ? '★' : '☆'}</button>
          </div>
          <div class="tc-sig">${signal(r)}${reliability(r)}${r.trend == null ? '' : `<span class="tc-trend ${r.trend >= 0 ? 'up' : 'down'}">${r.trend >= 0 ? '↑' : '↓'} ${Math.abs(Math.round(r.trend * 100))} % in 3 Tagen</span>`}</div>
          ${spark(r)}
          <div class="tc-stats">
            <div><span>Aktuell</span><b>${fmt(r.current)}</b></div>
            <div class="buy"><span>Kaufen bis</span><b>${fmt(r.buy)}</b></div>
            <div class="sell"><span>Verkaufen für</span><b>${fmt(r.sell)}</b></div>
          </div>
        </div>`).join('');
      const head = `<div class="tbar">
          <select data-ts="tradeSort">
            <option value="profit">Sortieren: höchster Profit</option>
            <option value="margin">Sortieren: höchster Profit in %</option>
            <option value="now">Sortieren: guter Kaufpreis zuerst</option>
            <option value="reliable">Sortieren: am regelmäßigsten zuerst</option>
          </select>
          <label class="tchk"><input type="checkbox" data-tc="tradeHideFalling"> Fallende ausblenden${hidden ? ` (${hidden})` : ''}</label>
          <label class="tchk"><input type="checkbox" data-tc2="tradeOnlyReliable"> Nur regelmäßige${hiddenRare ? ` (${hiddenRare} ausgeblendet)` : ''}</label>
        </div>`;
      box.innerHTML = results.length || running ? head + (list.length ? `<div class="tlist">${cards}</div>`
        : `<div class="fcpt-msg">${running ? 'Suche läuft …' : `Keine passenden Spieler mit mind. ${fmt(settings.tradeMinProfit)} Profit – Budget oder Mindest-Profit ändern.`}</div>`)
        : '<div class="fcpt-msg">Budget einstellen und „Spieler suchen“ klicken.</div>';
      const sel = box.querySelector('[data-ts]');
      if (sel) { sel.value = settings.tradeSort; sel.onchange = () => { settings.tradeSort = sel.value; saveSettings(); renderRows(box); }; }
      box.querySelectorAll('[data-star]').forEach((b) => b.addEventListener('click', (e) => {
        e.stopPropagation();
        const r = results.find((x) => x.path === b.dataset.star);
        if (!r) return;
        if (WATCH.has(r.path)) WATCH.remove(r.path); else WATCH.add(r);
        renderRows(box);
      }));
      const chk2 = box.querySelector('[data-tc2]');
      if (chk2) { chk2.checked = !!settings.tradeOnlyReliable; chk2.onchange = () => { settings.tradeOnlyReliable = chk2.checked; saveSettings(); renderRows(box); }; }
      const chk = box.querySelector('[data-tc]');
      if (chk) { chk.checked = !!settings.tradeHideFalling; chk.onchange = () => { settings.tradeHideFalling = chk.checked; saveSettings(); renderRows(box); }; }
    }

    function html() {
      return `
        <div class="fcpt-sgroup"><h4>Trading-Finder</h4>
          <div class="note" style="font-size:12px;color:#a7b3c6">Findet Spieler, deren Preis im Tagesverlauf schwankt: im Tagestief kaufen, im Tageshoch verkaufen. Am verlässlichsten sind Karten mit „Regelmäßig“ – dort hat die Spanne an mehreren Tagen geklappt. Profit nach 5 % Steuer, berechnet aus den Futbin-Stundenpreisen der letzten 3 Tage.</div>
          <div class="fcpt-set"><span>Budget von</span><input type="number" step="500" min="0" data-t="tradeMin"></div>
          <div class="fcpt-set"><span>Budget bis</span><input type="number" step="500" min="0" data-t="tradeMax"></div>
          <div class="fcpt-set"><span>Mindest-Profit pro Karte</span><input type="number" step="100" min="0" data-t="tradeMinProfit"></div>
          <div class="fcpt-set"><span>Spieler prüfen<small>~2 Sek. pro Spieler · max. 60, sonst blockt Futbin</small></span><input type="number" step="5" min="10" max="60" data-t="tradeCount"></div>
          <button class="fcpt-bigbtn" data-act="tradeRun">📈 Spieler suchen</button>
          <div class="fcpt-stand" data-el="tradeStatus"></div>
        </div>
        <div data-el="tradeRes"></div>
        <div class="note" style="font-size:11px;color:#7d8aa0">Grafik: Preis der letzten 72 Std. · <span style="color:#86efac">grüne Linie</span> = Kaufen bis · <span style="color:#fca5a5">rote Linie</span> = Verkaufen für. Futbin-Werte sind Durchschnitte – keine Garantie. Nichts wird automatisch gekauft.</div>`;
    }

    async function run(root) {
      const st = root.querySelector('[data-el="tradeStatus"]');
      const box = root.querySelector('[data-el="tradeRes"]');
      const btn = root.querySelector('[data-act="tradeRun"]');
      if (running) { stopFlag = true; st.textContent = 'Wird gestoppt …'; return; }
      running = true; stopFlag = false; results = [];
      futbinBlockedUntil = 0;   // du startest bewusst neu -> eigene Pause aufheben
      btn.textContent = '■ Stopp';
      try {
        st.textContent = 'Lade Spieler aus Futbin …';
        const min = Math.min(settings.tradeMin, settings.tradeMax), max = Math.max(settings.tradeMin, settings.tradeMax);
        const cands = await candidates(min, max, Math.max(10, Math.min(60, settings.tradeCount)));
        let i = 0, blocked = null;
        for (const c of cands) {
          if (stopFlag) break;
          i++;
          st.textContent = `Prüfe ${i}/${cands.length}: ${c.name} …`;
          try {
            const d = await analyse(c);
            if (d) { results.push(Object.assign({}, c, d)); renderRows(box); }
          } catch (e) {
            log('Trade', c.name, e);
            if (isFutbinBlock(e) || /Schutzseite/.test(e.message)) { blocked = e.message; break; }
          }
          await sleep(1300 + Math.random() * 900);
        }
        const good = results.filter((r) => r.profit >= settings.tradeMinProfit).length;
        st.textContent = blocked
          ? `⚠ ${blocked} Bisher ${results.length} Spieler geprüft – die Ergebnisse bleiben stehen.`
          : `${stopFlag ? 'Gestoppt' : 'Fertig'}: ${results.length} Spieler geprüft, ${good} mit mind. ${fmt(settings.tradeMinProfit)} Profit.`;
      } catch (e) {
        st.textContent = 'Fehler: ' + e.message;
      } finally {
        running = false; btn.textContent = '📈 Spieler suchen'; renderRows(box);
      }
    }

    // ---------- Vereinswert (nur handelbare Karten) ----------
    function clubValueHtml() {
      return `<div class="fcpt-sgroup"><h4>💼 Vereinswert</h4>
          <div class="note" style="font-size:12px;color:#a7b3c6">Wert aller <b>handelbaren</b> Spieler in deinem Verein, im SBC-Lager und in der Transferliste – nicht handelbare und Leihspieler zählen nicht. Bewertet mit Futbin (falls schon geladen), sonst EAs Durchschnittspreis.</div>
          <button class="fcpt-bigbtn" data-act="clubValue">💼 Vereinswert berechnen</button>
          <div class="fcpt-stand" data-el="cvStatus"></div>
          <div data-el="cvRes"></div></div>`;
    }

    async function runClubValue(root) {
      const st = root.querySelector('[data-el="cvStatus"]');
      const box = root.querySelector('[data-el="cvRes"]');
      const btn = root.querySelector('[data-act="clubValue"]');
      btn.disabled = true;
      try {
        const c = await SBCUI.loadClub((m) => { st.textContent = m; }, false);
        const seen = new Set();
        const rows = [];
        for (const p of c.players) {
          if (p.untradeable || p.loans > 0 || seen.has(p.id)) continue;
          seen.add(p.id);
          const ent = c.ents.get(p.id);
          const resId = ent && (ent.resourceId || ent.definitionId);
          const fb = resId != null ? cacheGet(`futbin:${settings.platform}:${resId}`) : null;
          const raw = SBCUI.CAP.raw.get(p.id) || {};
          const val = fb || eaAvgValue(raw.marketAverage, p.rating, p.rarity, p.special) || null;
          rows.push({ name: p.name, rating: p.rating, where: 'Verein', value: val || p.value, src: fb ? 'Futbin' : raw.marketAverage ? 'EA' : 'Schätzung' });
        }
        // Transferliste (nicht verkaufte Karten) – wird bei Bedarf automatisch geladen
        if (!items || !items.length) {
          try {
            st.textContent = 'Lade Transferliste …';
            items = (await loadTransferList()).map((raw) => { const x = mapItem(raw); if (x) x.__raw = raw; return x; }).filter(Boolean);
          } catch (e) { log('Vereinswert: Transferliste', e); }
        }
        let tlCount = 0;
        for (const it of items || []) {
          if (!it.isPlayer || it.sold || seen.has(it.itemId)) continue;
          seen.add(it.itemId);
          const fb = cacheGet(`futbin:${settings.platform}:${it.resourceId}`);
          const raw = SBCUI.CAP.raw.get(it.itemId) || {};
          const val = fb || eaAvgValue(raw.marketAverage, it.rating, raw.rareflag, (raw.rareflag || 0) > 1);
          if (!val) continue;
          rows.push({ name: it.name, rating: it.rating, where: 'Transferliste', value: val, src: fb ? 'Futbin' : 'EA' });
          tlCount++;
        }
        const total = rows.reduce((a, r) => a + (r.value || 0), 0);
        const net = rows.reduce((a, r) => a + afterTax(r.value || 0), 0);
        const coins = SBCUI.userCoins();
        const bySrc = (k) => rows.filter((r) => r.src === k).length;
        const bands = [[90, 99, '90+'], [85, 89, '85–89'], [80, 84, '80–84'], [75, 79, '75–79'], [0, 74, 'unter 75']].map(([lo, hi, l]) => {
          const b = rows.filter((r) => r.rating >= lo && r.rating <= hi);
          return { l, n: b.length, v: b.reduce((a, r) => a + r.value, 0) };
        }).filter((b) => b.n);
        const top = [...rows].sort((a, b) => b.value - a.value).slice(0, 10);
        const maxBand = Math.max(1, ...bands.map((b) => b.v));
        box.innerHTML = `
          <div class="fcpt-overview" style="margin-top:4px">
            <div><div class="l">Marktwert (${rows.length} Karten)</div><div class="v">${fmt(Math.round(total))}</div></div>
            <div><div class="l">Nach 5 % Steuer</div><div class="v fcpt-pos-v">${fmt(Math.round(net))}</div></div>
            <div><div class="l">+ Münzen = Gesamt</div><div class="v">${coins != null ? fmt(Math.round(net + coins)) : '–'}</div></div>
          </div>
          <div class="cv-bands">${bands.map((b) => `<div class="cv-band"><span>${b.l}</span><div class="cv-bar"><i style="width:${Math.max(2, Math.round(b.v / maxBand * 100))}%"></i></div><b>${fmt(Math.round(b.v))}</b><small>${b.n}×</small></div>`).join('')}</div>
          <div class="fcpt-mini"><div class="h">Wertvollste handelbare Karten</div>${top.map((r) => `<div class="r"><span>${esc(r.rating)} ${esc(r.name)}${r.where === 'Transferliste' ? ' <span class="fcpt-muted">(TL)</span>' : ''}</span><b>${fmt(Math.round(r.value))} <small class="fcpt-muted">${r.src}</small></b></div>`).join('')}</div>
          <div class="fcpt-stand">Davon ${tlCount} Karten aus der Transferliste · Preisquellen: ${bySrc('Futbin')}× Futbin · ${bySrc('EA')}× EA-Durchschnitt · ${bySrc('Schätzung')}× geschätzt${coins != null ? ` · Münzen: ${fmt(coins)}` : ''}</div>`;
        st.textContent = `Stand: ${new Date().toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })} · Verein wird 10 Min. zwischengespeichert.`;
      } catch (e) {
        st.textContent = 'Fehler: ' + e.message;
      } finally { btn.disabled = false; }
    }

    function mount(root) {
      const SUBS = [['markt', '📈 Markt'], ['verein', '💼 Verein'], ['futter', '📊 Futter']];
      if (!SUBS.some((x) => x[0] === settings.tradeSub)) settings.tradeSub = 'markt';
      root.innerHTML = '<div class="fcpt-subtabs">' + SUBS.map(([k, l]) => `<button data-sub="${k}">${l}</button>`).join('') + '</div>' +
        '<div class="fcpt-subpane" data-pane="markt"><div data-el="timing"></div><div data-el="mx"></div><div data-el="ihm"></div><div data-el="guard"></div>' + html() + '</div>' +
        '<div class="fcpt-subpane" data-pane="verein"><div data-el="newitems"></div><div data-el="fav"></div><div data-el="evo"></div><div data-el="packs"></div>' + clubValueHtml() + '<div data-el="points"></div><div data-el="sell"></div><div data-el="sellalert"></div></div>' +
        '<div class="fcpt-subpane" data-pane="futter"><div data-el="ratings"></div><div data-el="cons"></div></div>';
      const showSub = () => {
        root.querySelectorAll('[data-sub]').forEach((b) => b.classList.toggle('on', b.dataset.sub === settings.tradeSub));
        root.querySelectorAll('[data-pane]').forEach((d) => { d.style.display = d.dataset.pane === settings.tradeSub ? '' : 'none'; });
      };
      root.querySelectorAll('[data-sub]').forEach((b) => b.addEventListener('click', (e) => { e.stopPropagation(); settings.tradeSub = b.dataset.sub; saveSettings(); showSub(); }));
      showSub();
      SELLALERT.mount(root.querySelector('[data-el="sellalert"]'));
      POINTS.mount(root.querySelector('[data-el="points"]'));
      NEWITEMS.mount(root.querySelector('[data-el="newitems"]'));
      EVO.mount(root.querySelector('[data-el="evo"]'));
      FAV.mount(root.querySelector('[data-el="fav"]'));
      PACKS.mount(root.querySelector('[data-el="packs"]'));
      CONS.mount(root.querySelector('[data-el="cons"]'));
      GUARD.mount(root.querySelector('[data-el="guard"]'));
      const tim = root.querySelector('[data-el="timing"]');
      const drawTiming = () => { tim.innerHTML = TIMING.html(); };
      drawTiming(); setInterval(drawTiming, 5 * 60000);
      SELL.mount(root.querySelector('[data-el="sell"]'));
      RATINGS.mount(root.querySelector('[data-el="ratings"]'));
      IHM.mount(root.querySelector('[data-el="ihm"]'));
      MX.mount(root.querySelector('[data-el="mx"]'));
      root.querySelector('[data-act="clubValue"]').addEventListener('click', (e) => { e.stopPropagation(); runClubValue(root); });
      root.querySelectorAll('[data-t]').forEach((i) => {
        i.value = settings[i.dataset.t];
        i.addEventListener('change', () => {
          settings[i.dataset.t] = Math.max(0, parseInt(i.value, 10) || 0); saveSettings();
          renderRows(root.querySelector('[data-el="tradeRes"]'));
        });
      });
      root.querySelector('[data-act="tradeRun"]').addEventListener('click', (e) => { e.stopPropagation(); run(root); });
      renderRows(root.querySelector('[data-el="tradeRes"]'));
    }
    return { mount, analyse };
  })();


  // ==================================================================
  // WATCHLIST + PREIS-ALARM
  // Karten mit Wunsch-Kaufpreis merken. Alarm (Ton + Meldung), wenn
  //  a) eine passende Karte in deinen Transfermarkt-Suchergebnissen darunter auftaucht
  //  b) der Futbin-Preis auf/unter dein Ziel fällt (Prüfung alle 10 Min., schonend)
  // Kauft nichts – du entscheidest.
  // ==================================================================
  const WATCH = (() => {
    if (!Array.isArray(settings.watch)) settings.watch = [];
    if (settings.watchCheck === undefined) settings.watchCheck = true;
    if (settings.watchSound === undefined) settings.watchSound = true;
    if (settings.ntfyTopic === undefined) settings.ntfyTopic = '';
    if (settings.watchEvery === undefined) settings.watchEvery = 5;   // Minuten je Spieler
    const st = { q: '', res: null, msg: '', busy: false, checking: null };
    // Ziel erreicht? „below“ = Preis fällt auf/unter Ziel (kaufen), „above“ = steigt auf/über Ziel (verkaufen)
    const hit = (w) => w.last != null && (w.dir === 'above' ? w.last >= w.target : w.last <= w.target);

    // Push aufs Handy über ntfy.sh (kostenlose App „ntfy“, Thema abonnieren)
    function push(msg, title = 'FC27 Watchlist') {
      const topic = String(settings.ntfyTopic || '').trim();
      if (!topic) return Promise.resolve(false);
      return new Promise((resolve) => {
        GM_xmlhttpRequest({
          method: 'POST', url: 'https://ntfy.sh/' + encodeURIComponent(topic), data: msg, timeout: 10000,
          headers: { Title: title, Tags: 'soccer,star', Priority: 'high' },
          onload: (r) => resolve(r.status >= 200 && r.status < 300), onerror: () => resolve(false), ontimeout: () => resolve(false),
        });
      });
    }
    const alerted = {};
    let box = null;

    const norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();

    function add(r) {
      if (settings.watch.some((w) => w.path === r.path)) return false;
      settings.watch.push({ path: r.path, name: r.name, rating: r.rating, ver: r.ver || '', target: r.buy, dir: r.dir || 'below', sell: r.sell, last: r.current, lastAt: r.current != null ? Date.now() : 0 });
      saveSettings(); render();
      showToast(`⭐ ${r.name} wird beobachtet – Alarm ${r.dir === 'above' ? 'ab' : 'bis'} ${fmt(r.buy)}`);
      return true;
    }
    function remove(path) { settings.watch = settings.watch.filter((w) => w.path !== path); saveSettings(); render(); }
    const has = (path) => settings.watch.some((w) => w.path === path);

    function beep() {
      if (!settings.watchSound) return;
      try {
        const Ctx = W.AudioContext || W.webkitAudioContext;
        const ctx = new Ctx();
        [0, 0.18].forEach((t, i) => {
          const o = ctx.createOscillator(), g = ctx.createGain();
          o.frequency.value = i ? 1320 : 880; o.type = 'sine';
          g.gain.setValueAtTime(0.0001, ctx.currentTime + t);
          g.gain.exponentialRampToValueAtTime(0.25, ctx.currentTime + t + 0.02);
          g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + t + 0.16);
          o.connect(g); g.connect(ctx.destination); o.start(ctx.currentTime + t); o.stop(ctx.currentTime + t + 0.17);
        });
        setTimeout(() => ctx.close(), 800);
      } catch (e) { /* kein Ton möglich */ }
    }
    function alarm(key, msg, minGapMs) {
      if (alerted[key] && Date.now() - alerted[key] < minGapMs) return;
      alerted[key] = Date.now();
      showToast('⭐ ' + msg);
      beep();
      try { if (W.Notification && W.Notification.permission === 'granted') new W.Notification('FC27 Watchlist', { body: msg }); } catch (e) { /* */ }
      push(msg);
    }

    // EA-Karte (aus mapItem) einer Watchlist-Karte zuordnen: gleiches Rating + Name passt
    function match(p) {
      if (!settings.watch.length || !p || !p.name) return null;
      const en = norm(p.name);
      const last = en.split(' ').pop();
      return settings.watch.find((w) => {
        if (w.rating != null && p.rating != null && w.rating !== p.rating) return false;
        const wn = norm(w.name);
        return wn === en || wn.includes(en) || (last.length > 2 && wn.split(' ').includes(last));
      }) || null;
    }

    // Aufruf aus der Listen-Anzeige für fremde Angebote (Transfermarkt/Transferziele)
    function marketChip(p, root) {
      const w = match(p);
      if (!w || w.dir === 'above') return '';
      const nb = p.currentBid ? p.currentBid + (p.currentBid < 1000 ? 50 : p.currentBid < 10000 ? 100 : p.currentBid < 50000 ? 250 : p.currentBid < 100000 ? 500 : 1000) : p.startPrice;
      const binOk = p.buyNow && p.buyNow <= w.target;
      const bidOk = nb && nb <= w.target;
      if (binOk || bidOk) {
        root.classList.add('fcpt-watchhit');
        alarm(`m${p.tradeId}`, `${w.name}: ${binOk ? `Sofortkauf ${fmt(p.buyNow)}` : `Gebot ab ${fmt(nb)}`} – dein Ziel ${fmt(w.target)}`, 10 * 60000);
        return `<span class="fcpt-chip watch">⭐ Unter deinem Ziel (${fmt(w.target)})</span>`;
      }
      return `<span class="fcpt-chip">⭐ Watchlist · Ziel ${fmt(w.target)}</span>`;
    }

    // Futbin-Preis eines Spielers holen: Preisverlauf (genauer), sonst Suchergebnis
    async function priceOf(w) {
      try { const d = await TRADE.analyse(w, Math.max(60000, settings.watchEvery * 60000 - 30000)); if (d && d.current) return { v: d.current, sell: d.sell }; } catch (e) { if (/Schutzseite/.test(e.message)) throw e; }
      const list = await PROGNOSE.search(w.name);
      const m = list.find((x) => x.path === w.path) || list.find((x) => x.rating === w.rating);
      return m && m.price ? { v: m.price } : null;
    }
    async function check(w, manual) {
      st.checking = w.path; render();
      try {
        const r = await priceOf(w);
        if (r) {
          const prev = w.last;
          w.last = r.v; if (r.sell) w.sell = r.sell;
          w.hist = (w.hist || []).concat([[Date.now(), r.v]]).slice(-24);
          if (prev != null && prev !== r.v) w.prev = prev;
          if (hit(w)) {
            if (!w.hitAt) w.hitAt = Date.now();
            alarm(`f${w.path}`, `${w.rating ?? ''} ${w.name}: ${fmt(r.v)} (Futbin) – Ziel ${w.dir === 'above' ? '≥' : '≤'} ${fmt(w.target)} erreicht! ${w.dir === 'above' ? 'Jetzt verkaufen.' : 'Jetzt suchen und kaufen.'}`, 60 * 60000);
          } else w.hitAt = 0;
        } else if (manual) showToast(`${w.name}: kein Futbin-Preis gefunden`, true);
      } catch (e) { log('Watch', e); if (manual) showToast('Futbin: ' + e.message, true); }
      w.lastAt = Date.now(); saveSettings(); st.checking = null; render();
    }
    // Prüfung im Hintergrund: höchstens alle 20 Sek. EINE Karte, jede alle X Min. -> schonend für Futbin
    setInterval(() => {
      if (!box || !settings.watchCheck || !settings.watch.length || st.checking || document.visibilityState !== 'visible' || futbinBlocked()) return;
      const every = Math.max(2, settings.watchEvery) * 60000;
      const due = settings.watch.filter((w) => !w.paused && Date.now() - (w.lastAt || 0) > every).sort((a, b2) => (a.lastAt || 0) - (b2.lastAt || 0))[0];
      if (due) check(due, false);
    }, 20000);

    async function find() {
      const q = st.q.trim();
      if (q.length < 2) return;
      st.busy = true; st.msg = 'Suche bei Futbin …'; st.res = null; render();
      try { st.res = await PROGNOSE.search(q); st.msg = st.res.length ? '' : 'Nichts gefunden – anders schreiben (z. B. nur Nachname).'; }
      catch (e) { st.msg = 'Fehler: ' + e.message; } finally { st.busy = false; render(); }
    }

    function rowHtml(w) {
      const h = hit(w);
      const dist = w.last != null && !h ? Math.abs(w.last - w.target) : null;
      const trend = w.prev != null && w.last != null && w.prev !== w.last ? (w.last < w.prev ? '<span class="wl-dn">▼</span>' : '<span class="wl-up">▲</span>') : '';
      const busy = st.checking === w.path;
      return `<div class="wl-row ${h ? 'hit' : ''} ${w.paused ? 'paused' : ''}">
        <div class="wl-name"><div class="wl-h"><b>${esc(w.rating ?? '')} ${esc(w.name)}</b>${w.ver ? ` <span class="wl-ver">${esc(w.ver)}</span>` : ''}</div>
          <small>${busy ? 'prüfe …' : `Futbin <b>${w.last != null ? fmt(w.last) : '–'}</b> ${trend}${w.lastAt ? ' · ' + agoText(w.lastAt) : ''}`}</small>
          <small class="wl-st">${w.paused ? '⏸ pausiert' : h ? `✓ Ziel erreicht${w.hitAt ? ' · ' + agoText(w.hitAt) : ''}` : dist != null ? `noch ${fmt(dist)} ${w.dir === 'above' ? 'bis zum Ziel (steigen)' : 'bis zum Ziel (fallen)'}` : 'wartet auf ersten Preis'}</small></div>
        <div class="wl-ctl">
          <select data-wd="${esc(w.path)}" title="Alarm wenn der Preis …"><option value="below" ${w.dir !== 'above' ? 'selected' : ''}>fällt auf ≤</option><option value="above" ${w.dir === 'above' ? 'selected' : ''}>steigt auf ≥</option></select>
          <input type="number" step="50" min="0" data-wt="${esc(w.path)}" value="${w.target}" aria-label="Zielpreis">
          <button class="wl-b" data-wc="${esc(w.path)}" title="Jetzt prüfen" ${busy ? 'disabled' : ''}>↻</button>
          <button class="wl-b" data-wp="${esc(w.path)}" title="${w.paused ? 'Fortsetzen' : 'Pausieren'}">${w.paused ? '▶' : '⏸'}</button>
          <button class="wl-b" data-wx="${esc(w.path)}" title="Entfernen">✕</button>
        </div></div>`;
    }
    function render() {
      if (!box) return;
      const L = settings.watch;
      box.innerHTML = `
        <div class="fcpt-sgroup"><h4>⭐ Spieler-Monitoring</h4>
          <div class="note" style="font-size:12px;color:var(--ink2)">Spieler eintragen, Zielpreis festlegen – das Tool prüft den Futbin-Preis regelmäßig und meldet sich (Ton, Meldung, optional aufs Handy), sobald das Ziel erreicht ist. Gekauft wird nichts.</div>
          <div class="ntfy-row"><input type="text" data-wq="q" placeholder="Spieler suchen, z. B. Wirtz" value="${esc(st.q)}"><button class="fcpt-smallbtn go" data-wa="find" ${st.busy ? 'disabled' : ''}>🔎 Suchen</button></div>
          ${st.msg ? `<div class="fcpt-stand">${esc(st.msg)}</div>` : ''}
          ${st.res && st.res.length ? `<div class="wl-res">${st.res.map((r, i) => `<button class="wl-pick" data-wr="${i}" ${has(r.path) ? 'disabled' : ''}><b>${esc(r.rating ?? '')} ${esc(r.name)}</b> <small>${esc(r.ver || '')}</small><span>${r.price ? fmt(r.price) : '–'}${has(r.path) ? ' · schon drin' : ' · + beobachten'}</span></button>`).join('')}</div>` : ''}
          ${L.length ? `<div class="wl-list">${L.map(rowHtml).join('')}</div>` : '<div class="note" style="font-size:12px;color:#7d8aa0">Noch kein Spieler im Monitoring.</div>'}
          <div class="fcpt-set"><span>Automatisch prüfen<small>Nur solange die Web App offen ist · schonend: max. 1 Futbin-Abruf alle 20 Sek.</small></span><input type="checkbox" class="fcpt-sw" data-wo="watchCheck"></div>
          <div class="fcpt-set"><span>Jeden Spieler prüfen alle</span><select data-we="1">${[2, 5, 10, 30].map((m) => `<option value="${m}" ${settings.watchEvery === m ? 'selected' : ''}>${m} Min.</option>`).join('')}</select></div>
          <div class="fcpt-set"><span>Ton bei Alarm</span><input type="checkbox" class="fcpt-sw" data-wo="watchSound"></div>
          <button class="fcpt-smallbtn" data-wa="notify">🔔 Browser-Benachrichtigungen erlauben</button>
          <div class="fcpt-set"><span>📱 Push aufs Handy (ntfy)<small>App „ntfy“ installieren und dieses Thema abonnieren</small></span></div>
          <div class="ntfy-row"><input type="text" data-wn="topic" placeholder="Thema, z. B. fc27-abc123" value="${esc(settings.ntfyTopic)}"><button class="fcpt-smallbtn" data-wa="gen">Erzeugen</button><button class="fcpt-smallbtn" data-wa="test">Test senden</button></div>
        </div>`;
      const q = box.querySelector('[data-wq]');
      q.addEventListener('input', () => { st.q = q.value; });
      q.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.stopPropagation(); e.preventDefault(); st.q = q.value; find(); } });
      box.querySelector('[data-wa="find"]').addEventListener('click', (e) => { e.stopPropagation(); st.q = q.value; find(); });
      box.querySelectorAll('[data-wr]').forEach((b2) => b2.addEventListener('click', (e) => {
        e.stopPropagation();
        const r = st.res[+b2.dataset.wr];
        if (!r || has(r.path)) return;
        add({ path: r.path, name: r.name, rating: r.rating, ver: r.ver, buy: r.price ? roundPrice(r.price * 0.95) : 0, current: r.price || null, dir: 'below' });
        st.res = null; st.q = ''; render();
      }));
      const W8 = (sel, ev, fn) => box.querySelectorAll(sel).forEach((x) => x.addEventListener(ev, (e) => { e.stopPropagation(); const w = settings.watch.find((y) => y.path === Object.values(x.dataset)[0]); if (w) fn(w, x); }));
      W8('[data-wt]', 'change', (w, x) => { w.target = Math.max(0, parseInt(x.value, 10) || 0); w.hitAt = 0; saveSettings(); render(); });
      W8('[data-wd]', 'change', (w, x) => { w.dir = x.value; w.hitAt = 0; saveSettings(); render(); });
      W8('[data-wc]', 'click', (w) => check(w, true));
      W8('[data-wp]', 'click', (w) => { w.paused = !w.paused; saveSettings(); render(); });
      box.querySelectorAll('[data-wx]').forEach((b2) => b2.addEventListener('click', (e) => { e.stopPropagation(); remove(b2.dataset.wx); }));
      const we = box.querySelector('[data-we]');
      we.addEventListener('change', (e) => { e.stopPropagation(); settings.watchEvery = parseInt(we.value, 10) || 5; saveSettings(); });
      box.querySelectorAll('[data-wo]').forEach((c) => { c.checked = !!settings[c.dataset.wo]; c.addEventListener('change', () => { settings[c.dataset.wo] = c.checked; saveSettings(); }); });
      const tp = box.querySelector('[data-wn="topic"]');
      if (tp) tp.addEventListener('change', () => { settings.ntfyTopic = tp.value.trim().replace(/[^A-Za-z0-9_-]/g, ''); tp.value = settings.ntfyTopic; saveSettings(); });
      const gen = box.querySelector('[data-wa="gen"]');
      if (gen) gen.addEventListener('click', (e) => {
        e.stopPropagation();
        settings.ntfyTopic = 'fc27-' + Math.random().toString(36).slice(2, 8) + Math.random().toString(36).slice(2, 8);
        saveSettings(); render();
      });
      const tb = box.querySelector('[data-wa="test"]');
      if (tb) tb.addEventListener('click', async (e) => {
        e.stopPropagation();
        if (!settings.ntfyTopic) { showToast('Erst ein Thema eintragen oder erzeugen', true); return; }
        const ok = await push('Test: Monitoring-Alarme kommen hier an ✅', 'FC27 Tool');
        showToast(ok ? '📱 Test gesendet – kam die Nachricht an?' : 'Senden fehlgeschlagen – Tampermonkey muss ntfy.sh erlauben', !ok);
      });
      const nb = box.querySelector('[data-wa="notify"]');
      if (nb) nb.addEventListener('click', (e) => {
        e.stopPropagation();
        try { W.Notification.requestPermission().then((r) => showToast(r === 'granted' ? '🔔 Benachrichtigungen erlaubt' : 'Benachrichtigungen nicht erlaubt')); } catch (err) { showToast('Dein Browser unterstützt das nicht', true); }
      });
    }
    function mount(el) { box = el; render(); }
    return { add, remove, has, hit, match, marketChip, mount, render, alarm, push };
  })();


  // ==================================================================
  // EXTRAS: Timing-Ampel · Rating-Preise (+ Futter-Rechner) · Verkaufs-Assistent
  // ==================================================================

  // ---------- Timing-Ampel (deutsche Zeit) ----------
  const TIMING = (() => {
    function info(d = new Date()) {
      const day = d.getDay();          // 0 So … 5 Fr … 6 Sa
      const h = d.getHours() + d.getMinutes() / 60;
      if (day === 5 && h >= 16 && h < 19) return { cls: 'warn', icon: '⚠', title: 'Promo-Freitag – gleich 19 Uhr neue Inhalte', text: 'Preise fallen um 19 Uhr oft deutlich. Jetzt nichts Teures kaufen, eher verkaufen.' };
      if (day === 5 && h >= 19 && h < 23) return { cls: 'buy', icon: '🟢', title: 'Promo ist raus – Kaufgelegenheit', text: 'Nach dem ersten Preissturz (ab ca. 20–21 Uhr) günstig einkaufen, später teurer verkaufen.' };
      if (h >= 18.75 && h < 19.5) return { cls: 'warn', icon: '⚡', title: '19 Uhr: neue Inhalte & SBCs', text: 'Neue SBCs können Futter-Preise (83–88er) sprunghaft steigen lassen. Beobachten!' };
      if (h >= 1 && h < 9) return { cls: 'buy', icon: '🟢', title: 'Kaufzeit', text: 'Wenige Spieler online – Preise meist im Tagestief. Gute Zeit zum Einkaufen.' };
      const wl = day === 4 || day === 5 || day === 6 || day === 0;
      if (h >= 17 && h < 23.5) return { cls: 'sell', icon: '🔴', title: wl ? 'Verkaufszeit (Weekend League)' : 'Verkaufszeit', text: wl ? 'Abends Do–So kaufen viele für die Weekend League – beste Zeit zum Verkaufen.' : 'Abends sind die meisten Käufer online – gute Zeit zum Verkaufen.' };
      return { cls: 'mid', icon: '○', title: 'Neutrale Zeit', text: 'Kein besonderer Vorteil – normal handeln, auf Kaufpreise warten.' };
    }
    const html = () => { const t = info(); return `<div class="tim ${t.cls}"><b>${t.icon} ${t.title}</b><span>${t.text}</span></div>`; };
    return { info, html };
  })();

  // ---------- Rating-Preise von Futbin (1 Abruf) + Futter-Rechner ----------
  const RATINGS = (() => {
    if (settings.comboTarget === undefined) settings.comboTarget = 84;
    const RC_KEY = 'fcpt_rating_prices';
    let data = GM_getValue(RC_KEY, null);   // { t, plat, prices: {r: p}, names: {r: [..]} }

    const parseK = (t) => {
      const m = String(t || '').replace(/\s/g, '').match(/([\d.,]+)\s*([KkMm])?/);
      if (!m) return null;
      let v = parseFloat(m[1].replace(/,/g, '.').replace(/\.(?=\d{3}\b)/g, ''));
      if (m[2]) v *= /[Kk]/.test(m[2]) ? 1000 : 1e6;
      return Math.round(v) || null;
    };

    function parse(html, plat) {
      const doc = new DOMParser().parseFromString(html, 'text/html');
      const heads = [...doc.querySelectorAll('h1,h2,h3,h4,h5,div,span,p')].filter((e) => e.children.length === 0 && /^\s*\d{2}\s+Rated Players\s*$/i.test(e.textContent));
      const prices = {}, names = {}, players = {};
      heads.forEach((h, idx) => {
        const r = parseInt(h.textContent, 10);
        let box = h.parentElement;
        while (box && !box.querySelector('a[href*="/player/"]')) box = box.parentElement;
        if (!box) return;
        // Enthält die Box mehrere Rating-Blöcke? Dann nur bis zur nächsten Überschrift lesen.
        const next = heads[idx + 1];
        const inBlock = (el) => {
          if (!next || !box.contains(next)) return true;
          return !!(h.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING) && !!(el.compareDocumentPosition(next) & Node.DOCUMENT_POSITION_FOLLOWING);
        };
        const vals = [...box.querySelectorAll(`.platform-${plat}-only`)].filter(inBlock).map((e) => parseK(e.textContent)).filter((v) => v && v >= 150);
        const nm = [...box.querySelectorAll('a[href*="/player/"]')].filter(inBlock).map((a) => a.textContent.replace(/\s+/g, ' ').trim()).filter(Boolean);
        if (vals.length) { prices[r] = Math.min(...vals); names[r] = [...new Set(nm)].slice(0, 3); }
        // Spieler mit EA-ID (aus dem Futbin-Bild) – für die Rating-Snipe-Rotation
        const seenIds = new Set();
        players[r] = [];
        for (const a of box.querySelectorAll('a[href*="/player/"]')) {
          if (!inBlock(a)) continue;
          let row = a, img = null;
          for (let i = 0; i < 6 && row; i++, row = row.parentElement) { img = row.querySelector('img[src*="/players/"], img[data-src*="/players/"]'); if (img) break; }
          const src = img ? (img.getAttribute('src') || img.getAttribute('data-src') || '') : '';
          const m = src.match(/\/players\/(?:p)?(\d{3,})\.(?:png|webp)/);
          if (!m || seenIds.has(m[1])) continue;
          seenIds.add(m[1]);
          const pe = row && row.querySelector(`.platform-${plat}-only`);
          players[r].push({ name: a.textContent.replace(/\s+/g, ' ').trim(), id: Number(m[1]), price: pe ? parseK(pe.textContent) : null });
        }
      });
      return { prices, names, players };
    }

    async function load(force) {
      const plat = settings.platform === 'pc' ? 'pc' : 'ps';
      if (!force && data && data.plat === plat && Date.now() - data.t < 30 * 60000) return data;
      const html = await gmGet('https://www.futbin.com/27/stc/cheapest', 'text');
      if (isCfPage(html)) throw new Error(CHECK_MSG);
      const res = parse(html, plat);
      if (!Object.keys(res.prices).length) throw new Error('Futbin-Seite konnte nicht gelesen werden (Aufbau geändert?)');
      data = { t: Date.now(), plat, prices: res.prices, names: res.names, players: res.players };
      GM_setValue(RC_KEY, data);
      return data;
    }
    const get = () => data;

    function comboHtml() {
      if (!data) return '';
      const c = SBC.cheapestCombo(data.prices, settings.comboTarget);
      if (!c) return `<div class="note">Für Teambewertung ${settings.comboTarget} keine Kombination aus den Futbin-Ratings möglich.</div>`;
      const groups = {};
      c.ratings.forEach((r) => { groups[r] = (groups[r] || 0) + 1; });
      const txt = Object.keys(groups).sort((a, b) => b - a).map((r) => `<b>${groups[r]}× ${r}</b>`).join(' + ');
      return `<div class="combo">${txt}<span>≈ <b>${fmt(c.cost)}</b> Münzen (wenn alles gekauft)</span></div>`;
    }

    let box = null;
    function render(msg) {
      if (!box) return;
      const rows = data ? Object.keys(data.prices).map(Number).sort((a, b) => a - b).map((r) => `
        <div class="rp-row"><span class="rp-r">${r}</span><b>${fmt(data.prices[r])}</b><small>${esc((data.names[r] || []).join(', '))}</small></div>`).join('') : '';
      box.innerHTML = `
        <div class="fcpt-sgroup"><h4>📊 Rating-Preise (günstigste Karte)</h4>
          <div class="note" style="font-size:12px;color:#a7b3c6">Günstigste Karte pro Rating laut Futbin – zeigt, was SBC-Futter gerade kostet. 1 Abruf, 30 Min. gespeichert.</div>
          <button class="fcpt-bigbtn" data-ra="load">📊 Rating-Preise laden</button>
          <div class="fcpt-stand">${msg || (data ? `Stand: ${agoText(data.t)} · ${data.plat === 'pc' ? 'PC' : 'Konsole'}` : '')}</div>
          ${rows ? `<div class="rp-list">${rows}</div>
          <div class="fcpt-set"><span>Futter-Rechner: Teambewertung<small>Günstigste Rating-Kombination, wenn du alle 11 kaufst</small></span><input type="number" min="60" max="95" data-ra="target" value="${settings.comboTarget}"></div>
          <div data-ra="combo">${comboHtml()}</div>` : ''}
        </div>`;
      box.querySelector('[data-ra="load"]').addEventListener('click', async (e) => {
        e.stopPropagation();
        render('Lade von Futbin …');
        try { await load(true); render(); } catch (err) { render('Fehler: ' + err.message); }
      });
      const t = box.querySelector('[data-ra="target"]');
      if (t) t.addEventListener('change', () => {
        settings.comboTarget = Math.max(60, Math.min(95, parseInt(t.value, 10) || 84)); saveSettings();
        box.querySelector('[data-ra="combo"]').innerHTML = comboHtml();
      });
    }
    function mount(el) { box = el; render(); }
    return { load, get, mount, parse };
  })();

  // ---------- Verkaufs-Assistent ----------
  const SELL = (() => {
    if (settings.sellMinValue === undefined) settings.sellMinValue = 1000;
    let box = null, list = null, status = '';
    const setSt = (m) => { status = m; const el = box && box.querySelector('[data-sa="st"]'); if (el) el.textContent = m; };
    async function run() {
      const btn = box.querySelector('[data-sa="run"]');
      btn.disabled = true;
      try {
        const c = await SBCUI.loadClub((m) => setSt(m), false);
        setSt('Lese aktive Mannschaft …');
        const act = await SBCUI.activeSquadIds();
        const locked = new Set((settings.sbcLocked || []).map((x) => x.id));
        const L = [];
        for (const p of c.players) {
          if (p.untradeable || p.loans > 0 || act.has(p.id) || FAV.protAsset(p.assetId)) continue;
          const ent = c.ents.get(p.id);
          const resId = ent && (ent.resourceId || ent.definitionId);
          const fb = resId != null ? cacheGet(`futbin:${settings.platform}:${resId}`) : null;
          const raw = SBCUI.CAP.raw.get(p.id) || {};
          const val = fb || eaAvgValue(raw.marketAverage, p.rating, p.rarity, p.special) || p.value || null;
          if (!val || val < settings.sellMinValue) continue;
          const srcName = fb ? 'Futbin' : raw.marketAverage ? 'EA' : 'geschätzt';
          const bin = roundPrice(val);
          const quick = raw.discardValue || (ent && ent.discardValue) || 0;
          if (locked.has(p.id)) continue;   // Favorit -> nie zum Verkauf vorschlagen
          L.push({ id: p.id, name: p.name, rating: p.rating, val, src: srcName, bin, start: lowerStep(bin), net: afterTax(bin), quick });
        }
        L.sort((a, b) => b.val - a.val);
        list = { L, activeRead: act.size > 0 };
        status = `${L.length} Karten ab ${fmt(settings.sellMinValue)} gefunden · aktive Mannschaft ${act.size ? 'ausgeschlossen' : 'konnte nicht gelesen werden – selbst prüfen!'}`;
        render();
      } catch (e) { setSt('Fehler: ' + e.message); } finally { const b2 = box.querySelector('[data-sa="run"]'); if (b2) b2.disabled = false; }
    }
    function render() {
      if (!box) return;
      const t = TIMING.info();
      const rows = list ? list.L.slice(0, 40).map((r) => `
        <div class="sa-row">
          <div class="sa-n"><b>${esc(r.rating)} ${esc(r.name)}</b> ${FAV.btn({ id: r.id, name: r.name, rating: r.rating })}<small>Wert ${fmt(r.val)} (${r.src})${r.quick && r.quick > r.net ? ' · <span class="fcpt-neg-v">Schnellverkauf bringt mehr!</span>' : ''}</small></div>
          <div class="sa-p"><span>Einstellen</span><b>${fmt(r.start)} / ${fmt(r.bin)}</b><small>du bekommst ${fmt(r.net)}</small></div>
        </div>`).join('') : '';
      const total = list ? list.L.reduce((a, r) => a + r.net, 0) : 0;
      box.innerHTML = `
        <div class="fcpt-sgroup"><h4>🏷 Verkaufs-Assistent</h4>
          <div class="note" style="font-size:12px;color:#a7b3c6">Handelbare Spieler, die <b>nicht in deiner aktiven Mannschaft</b> stehen – mit Preisvorschlag (Start / Sofortkauf). Einstellen machst du selbst in der Web App (Tipp: „Futbin-Preis übernehmen“).</div>
          ${TIMING.html()}
          <div class="fcpt-set"><span>Nur Karten ab Wert</span><input type="number" step="500" min="0" data-sa="min" value="${settings.sellMinValue}"></div>
          <button class="fcpt-bigbtn" data-sa="run">🏷 Verkaufs-Kandidaten suchen</button>
          <div class="fcpt-stand" data-sa="st">${esc(status)}</div>
          ${list && list.L.length ? `<div class="fcpt-stand">Alles verkauft brächte ca. <b class="fcpt-pos-v">${fmt(total)}</b> nach Steuer${t.cls === 'sell' ? ' · 🔴 jetzt ist Verkaufszeit' : t.cls === 'buy' ? ' · besser abends einstellen' : ''}</div><div class="sa-list">${rows}</div>` : ''}
        </div>`;
      box.querySelector('[data-sa="run"]').addEventListener('click', (e) => { e.stopPropagation(); run(); });
      box.querySelector('[data-sa="min"]').addEventListener('change', (e) => { settings.sellMinValue = Math.max(0, parseInt(e.target.value, 10) || 0); saveSettings(); });
    }
    function mount(el) { box = el; render(); }
    return { mount };
  })();


  // ---------- Verkaufs-Alarm ----------
  // Für eigene Karten ein Verkaufsziel setzen. Meldung (Ton, Toast, Handy-Push),
  // sobald der Futbin-Preis das Ziel erreicht. Stellt nichts selbst ein.
  const SELLALERT = (() => {
    if (!Array.isArray(settings.sellTargets)) settings.sellTargets = [];
    let box = null;
    const find = (iid) => settings.sellTargets.find((t) => String(t.itemId) === String(iid));
    const has = (iid) => iid != null && !!find(iid);
    const get = (iid) => find(iid) || null;
    function toggle(p, market) {
      if (p.itemId == null) return;
      if (has(p.itemId)) { remove(p.itemId); showToast(`🎯 Verkaufsziel für ${p.name} entfernt`); return; }
      const base = Math.max(market ? market * 1.05 : 0, p.bought ? breakEven(p.bought) * 1.05 : 0);
      if (!base) { showToast('Noch kein Preis bekannt – erst Preise laden', true); return; }
      const target = roundPrice(base);
      settings.sellTargets.push({ itemId: p.itemId, resourceId: p.resourceId, name: p.name, fullName: p.fullName, rating: p.rating,
        bought: p.bought || 0, target, last: market || null, lastAt: market ? Date.now() : 0 });
      saveSettings(); render();
      showToast(`🎯 Verkaufsziel ${fmt(target)} für ${p.name} – Alarm, sobald Futbin das erreicht (Ziel im Trading-Reiter › Verein änderbar)`);
    }
    function remove(iid) { settings.sellTargets = settings.sellTargets.filter((t) => String(t.itemId) !== String(iid)); saveSettings(); render(); }
    function sold(iid) { if (has(iid)) remove(iid); }

    setInterval(async () => {
      if (!settings.sellTargets.length || document.visibilityState !== 'visible' || futbinBlocked()) return;
      const due = settings.sellTargets.filter((t) => Date.now() - (t.lastAt || 0) > 10 * 60000).sort((a, b) => (a.lastAt || 0) - (b.lastAt || 0))[0];
      if (!due) return;
      due.lastAt = Date.now();
      try {
        const v = await getPrice('futbin', { resourceId: due.resourceId, name: due.name, fullName: due.fullName, rating: due.rating, isPlayer: true });
        if (v) {
          due.last = v; saveSettings(); render();
          if (v >= due.target) WATCH.alarm(`s${due.itemId}`, `${due.name} steht bei ${fmt(v)} (Futbin) – dein Verkaufsziel ${fmt(due.target)} ist erreicht. Jetzt einstellen!`, 60 * 60000);
        } else saveSettings();
      } catch (e) { log('SellAlert', e); saveSettings(); }
    }, 60000);

    function render() {
      if (!box) return;
      const L = settings.sellTargets;
      box.innerHTML = `
        <div class="fcpt-sgroup"><h4>🎯 Verkaufs-Alarm</h4>
          ${L.length ? L.map((t) => {
            const hit = t.last != null && t.last >= t.target;
            const prof = t.bought ? afterTax(t.target) - t.bought : null;
            return `<div class="wl-row ${hit ? 'hit' : ''}">
              <div class="wl-name"><b>${esc(t.rating ?? '')} ${esc(t.name)}</b><small>Futbin: ${t.last != null ? fmt(t.last) : '–'}${t.lastAt ? ' · ' + agoText(t.lastAt) : ''}${prof != null ? ` · Profit am Ziel ${signed(prof)}` : ''}</small></div>
              <label class="wl-t">Ziel ≥<input type="number" step="50" min="0" data-st="${esc(t.itemId)}" value="${t.target}"></label>
              <button class="wl-x" data-sx="${esc(t.itemId)}" title="Entfernen">✕</button></div>`;
          }).join('') : '<div class="note" style="font-size:12px;color:#7d8aa0">Noch leer. In der Transferliste (Panel) bei einer eigenen Karte auf „🎯 Verkaufsziel“ tippen.</div>'}
          <div class="note" style="font-size:11px;color:#7d8aa0">Prüft jede Karte alle 10 Min. bei Futbin, solange die Web App offen ist. Alarm per Ton, Meldung und – falls eingerichtet – Push aufs Handy (ntfy, siehe Markt › Watchlist).</div>
        </div>`;
      box.querySelectorAll('[data-st]').forEach((i) => i.addEventListener('change', () => {
        const t = find(i.dataset.st);
        if (t) { t.target = Math.max(0, parseInt(i.value, 10) || 0); saveSettings(); render(); }
      }));
      box.querySelectorAll('[data-sx]').forEach((b) => b.addEventListener('click', (e) => { e.stopPropagation(); remove(b.dataset.sx); }));
    }
    function mount(el) { box = el; render(); }
    return { has, get, toggle, remove, sold, mount };
  })();

  // ---------- Preis-Einschätzung: steigt / fällt? ----------
  // Regeln aus Futbin-Verlauf (Trend, Lage in der Spanne, Kartenalter, Futter-Boden, Wochentag).
  // Keine Garantie – die Trefferquote der Regeln für genau diese Karte wird mit angezeigt.
  const PROGNOSE = (() => {
    let box = null, state = { q: '', list: null, pick: null, res: null, msg: '' };
    const DAY = 86400000;
    const slope = (a) => {   // Steigung von log(Preis) pro Tag
      const n = a.length; if (n < 2) return 0;
      const ys = a.map((v) => Math.log(Math.max(1, v)));
      const mx = (n - 1) / 2, my = ys.reduce((s, v) => s + v, 0) / n;
      let num = 0, den = 0;
      ys.forEach((y, i) => { num += (i - mx) * (y - my); den += (i - mx) * (i - mx); });
      return den ? num / den : 0;
    };
    const P = (x) => `${x > 0 ? '+' : ''}${Math.round(x * 100)} %`;

    // Bewertung nur aus Tageswerten (für den Rückblick-Test wiederverwendbar)
    function dailyScore(d) {
      const n = d.length, cur = d[n - 1];
      const out = { s: 0, why: [] };
      const add = (v, t) => { out.s += v; out.why.push({ v, t }); };
      if (n < 7) add(-2, `Neue Karte (erst ${n} Tage auf dem Markt) – neue Karten fallen meist in den ersten 1–2 Wochen`);
      else if (n < 14) add(-1, `Noch recht neue Karte (${n} Tage) – oft noch leicht fallend`);
      const w = d.slice(-7), sl = slope(w);
      const wk = Math.exp(sl * (w.length - 1)) - 1;
      if (sl > 0.02) add(1, `Trend 7 Tage steigend (${P(wk)})`);
      else if (sl < -0.02) add(-1, `Trend 7 Tage fallend (${P(wk)})`);
      else out.why.push({ v: 0, t: `Trend 7 Tage flach (${P(wk)})` });
      const r = d.slice(-30), lo = Math.min(...r), hi = Math.max(...r);
      if (hi > lo * 1.08 && n >= 10) {
        const pos = (cur - lo) / (hi - lo);
        if (pos <= 0.2) add(1, `Liegt nahe am ${r.length}-Tage-Tief (${fmt(lo)}) – Luft nach oben`);
        else if (pos >= 0.85) add(-1, `Liegt nahe am ${r.length}-Tage-Hoch (${fmt(hi)}) – Rücksetzer wahrscheinlich`);
      }
      if (n >= 3) {
        const d3 = cur / d[n - 3] - 1;
        if (d3 < -0.2) add(1, `In 2 Tagen um ${P(d3)} gefallen – nach starkem Absturz oft Gegenbewegung`);
        if (d3 > 0.25) add(-1, `In 2 Tagen um ${P(d3)} gestiegen – nach Sprüngen oft Gewinnmitnahmen`);
      }
      return out;
    }

    function forecast(daily, hourly, rating, floor, now = new Date()) {
      const d = daily.map((x) => x[1]).filter((v) => v > 0);
      const h = (hourly || []).map((x) => x[1]).filter((v) => v > 0);
      const cur = h.length ? h[h.length - 1] : d[d.length - 1];
      if (d.length) d[d.length - 1] = cur;
      const base = dailyScore(d);
      let s = base.s; const why = base.why.slice();
      const add = (v, t) => { s += v; why.push({ v, t }); };
      if (h.length >= 30) {
        const ch = cur / h[Math.max(0, h.length - 25)] - 1;
        if (ch > 0.05) add(0.5, `Letzte 24 Std. ${P(ch)} – Schwung nach oben`);
        else if (ch < -0.05) add(-0.5, `Letzte 24 Std. ${P(ch)} – Schwung nach unten`);
      }
      if (floor && rating >= 82) {
        if (cur <= floor * 1.15) add(1, `Kostet kaum mehr als die günstigste ${rating}er (${fmt(floor)}) – SBC-Futter, viel tiefer geht es kaum`);
        const dow = now.getDay(), hr = now.getHours();
        if ((dow === 3 && hr >= 19) || dow === 4 || (dow === 5 && hr < 19)) add(0.5, 'Vor neuen SBCs/Promo (Do/Fr) steigen Futter-Preise oft');
      }
      const dow = now.getDay(), hr = now.getHours();
      if (dow === 5 && hr >= 12 && hr < 19) add(-1, 'Freitag vor 19 Uhr: neue Promo-Karten drücken die Preise oft');
      else if ((dow === 4 || dow === 5) && hr >= 19 || dow === 6 || dow === 0) {
        if (!floor || rating < 82) add(0.5, 'Weekend League (Do–So): mehr Nachfrage nach guten Spielern');
      }
      // Rückblick: Wie oft lagen die Tagesregeln bei DIESER Karte richtig (3 Tage später)?
      let bt = null;
      if (d.length >= 20) {
        let ok = 0, tot = 0;
        for (let i = 14; i < d.length - 3; i++) {
          const sc = dailyScore(d.slice(0, i + 1)).s;
          if (Math.abs(sc) < 1) continue;
          const fut = d[i + 3] / d[i] - 1;
          if (Math.abs(fut) < 0.02) continue;
          tot++; if (Math.sign(fut) === Math.sign(sc)) ok++;
        }
        if (tot >= 5) bt = { ok, tot };
      }
      const rets = []; for (let i = Math.max(1, d.length - 14); i < d.length; i++) rets.push(d[i] / d[i - 1] - 1);
      const vol = rets.length ? Math.sqrt(rets.reduce((a, r) => a + r * r, 0) / rets.length) : 0;
      const verdict = s >= 1.5 ? 'up' : s <= -1.5 ? 'down' : 'flat';
      let conf = Math.abs(s) >= 3 ? 'mittel' : 'niedrig';
      if (bt && bt.ok / bt.tot >= 0.62 && Math.abs(s) >= 1.5) conf = Math.abs(s) >= 3 ? 'hoch' : 'mittel';
      if (bt && bt.ok / bt.tot < 0.5) conf = 'niedrig';
      const last3 = h.slice(-72);
      return { cur, s, verdict, conf, why, bt, vol, lo3: last3.length ? roundPrice(Math.min(...last3)) : null, hi3: last3.length ? roundPrice(Math.max(...last3)) : null, days: d.length };
    }

    async function search(q) {
      const html = await gmGet('https://www.futbin.com/players?search=' + encodeURIComponent(q), 'text');
      if (isCfPage(html)) throw new Error(CHECK_MSG);
      const doc = new DOMParser().parseFromString(html, 'text/html');
      const out = [];
      for (const tr of doc.querySelectorAll('tbody tr')) {
        const a = tr.querySelector('a[href*="/player/"]');
        if (!a) continue;
        const path = a.getAttribute('href').split('?')[0];
        if (!/^\/27\/player\//.test(path) || out.some((x) => x.path === path)) continue;
        const nameEl = tr.querySelector('.table-player-name, .player-name') || a;
        const name = (nameEl.textContent || '').replace(/\s+/g, ' ').trim();
        const rating = toNum((tr.querySelector('.table-rating, .rating') || {}).textContent) || toNum((tr.textContent.match(/\b([4-9]\d)\b/) || [])[1]);
        const ver = ((tr.querySelector('.table-player-revision, .player-revision, .revision') || {}).textContent || '').replace(/\s+/g, ' ').trim();
        const plat = settings.platform === 'pc' ? 'pc' : 'ps';
        const pt = String((tr.querySelector(`.platform-${plat}-only`) || {}).textContent || '').replace(/\s/g, '');
        const pm = pt.match(/([\d.,]+)([KkMm])?/);
        const price = pm ? Math.round(parseFloat(pm[2] ? pm[1].replace(',', '.') : pm[1].replace(/[.,]/g, '')) * (pm[2] ? (/k/i.test(pm[2]) ? 1000 : 1e6) : 1)) : null;
        out.push({ path, name: name || path.split('/').pop(), rating, ver, price });
        if (out.length >= 10) break;
      }
      return out;
    }

    async function market(path) {
      const html = await gmGet(`https://www.futbin.com${path}/market`, 'text');
      if (isCfPage(html)) throw new Error(CHECK_MSG);
      const doc = new DOMParser().parseFromString(html, 'text/html');
      const plat = settings.platform === 'pc' ? 'pc' : 'ps';
      const series = [...doc.querySelectorAll(`[data-${plat}-data]`)].map((e) => {
        try { return JSON.parse(e.getAttribute(`data-${plat}-data`)); } catch (err) { return []; }
      }).filter((a) => Array.isArray(a) && a.length > 1);
      const hourly = series.filter((a) => a[1][0] - a[0][0] <= 3600000 * 1.5).sort((a, b) => b.length - a.length)[0] || [];
      const daily = series.find((a) => a[1][0] - a[0][0] >= 3600000 * 20) || [];
      if (!daily.length && !hourly.length) throw new Error('Kein Preisverlauf bei Futbin gefunden');
      return { daily, hourly };
    }

    async function pick(c) {
      state.pick = c; state.res = null; state.msg = `Lade Preisverlauf von ${c.name} …`; render();
      try {
        const m = await market(c.path);
        let floor = null;
        try { const rp = RATINGS.get() || (c.rating >= 82 ? await RATINGS.load() : null); floor = rp && rp.prices[c.rating]; } catch (e) { /* ohne Futter-Boden */ }
        const daily = m.daily.length ? m.daily : [];
        state.res = forecast(daily.length ? daily : m.hourly.filter((x, i) => i % 24 === 0), m.hourly, c.rating, floor);
        state.msg = '';
      } catch (e) { state.msg = 'Fehler: ' + e.message; }
      render();
    }

    async function doSearch() {
      const q = state.q.trim();
      if (q.length < 3) { state.msg = 'Mindestens 3 Buchstaben eingeben'; render(); return; }
      state.list = null; state.pick = null; state.res = null; state.msg = 'Suche bei Futbin …'; render();
      try {
        state.list = await search(q);
        state.msg = state.list.length ? '' : 'Nichts gefunden – Schreibweise prüfen (z. B. „Mbappe“)';
        if (state.list.length === 1) { render(); return pick(state.list[0]); }
      } catch (e) { state.msg = 'Fehler: ' + e.message; }
      render();
    }

    function resHtml() {
      const r = state.res, c = state.pick;
      if (!r || !c) return '';
      const V = { up: ['up', '📈 Wird eher steigen'], down: ['down', '📉 Wird eher fallen'], flat: ['flat', '➡️ Eher seitwärts'] }[r.verdict];
      const tip = r.verdict === 'up' ? `Kaufen lohnt eher jetzt${r.lo3 ? ` (Tief der letzten 3 Tage: ${fmt(r.lo3)})` : ''}. Besitzt du sie: noch halten.`
        : r.verdict === 'down' ? `Nicht kaufen – abwarten. Besitzt du sie: eher bald verkaufen${r.hi3 ? ` (Hoch der letzten 3 Tage: ${fmt(r.hi3)})` : ''}.`
          : `Kein klarer Trend. Nur mit Spanne handeln: unter ${r.lo3 ? fmt(r.lo3) : '–'} kaufen, bei ${r.hi3 ? fmt(r.hi3) : '–'} verkaufen.`;
      return `<div class="pg-res ${V[0]}">
          <div class="pg-h"><b>${esc(c.rating ?? '')} ${esc(c.name)}</b>${c.ver ? ` <small>${esc(c.ver)}</small>` : ''}<span>jetzt ${fmt(r.cur)}</span></div>
          <div class="pg-v">${V[1]}</div>
          <div class="pg-c">Sicherheit: <b>${r.conf}</b> · Zeitraum: nächste 1–3 Tage${r.bt ? ` · Diese Regeln lagen bei der Karte ${r.bt.ok} von ${r.bt.tot} Mal richtig` : ''}</div>
          <ul class="pg-w">${r.why.map((w) => `<li class="${w.v > 0 ? 'p' : w.v < 0 ? 'n' : ''}">${w.v > 0 ? '▲' : w.v < 0 ? '▼' : '•'} ${esc(w.t)}</li>`).join('')}</ul>
          <div class="pg-tip">💡 ${esc(tip)}</div>
          <div class="btns"><button class="fcpt-smallbtn" data-pg="watch">${WATCH.has(c.path) ? '⭐ Auf der Watchlist' : '☆ Auf Watchlist (Alarm)'}</button></div>
          <div class="note" style="font-size:11px;color:#7d8aa0">Schätzung aus dem Futbin-Verlauf – keine Garantie. Promos, neue SBCs oder Content können alles schnell drehen.</div>
        </div>`;
    }

    function render() {
      if (!box) return;
      const L = state.list;
      box.innerHTML = `
        <div class="fcpt-sgroup"><h4>🔮 Preis-Einschätzung</h4>
          <div class="note" style="font-size:12px;color:#a7b3c6">Spielername eingeben – das Tool sagt, ob der Preis eher steigt oder fällt, und warum.</div>
          <div class="ntfy-row"><input type="text" data-pg="q" placeholder="z. B. Wirtz" value="${esc(state.q)}"><button class="fcpt-smallbtn" data-pg="go">🔮 Einschätzen</button></div>
          ${state.msg ? `<div class="fcpt-stand">${esc(state.msg)}</div>` : ''}
          ${L && L.length > 1 && !state.res ? `<div class="pg-list">${L.map((c, i) => `<button class="pg-item${state.pick === c ? ' on' : ''}" data-pi="${i}"><b>${esc(c.rating ?? '')}</b> ${esc(c.name)}${c.ver ? ` <small>${esc(c.ver)}</small>` : ''}${c.price ? `<span>${fmt(c.price)}</span>` : ''}</button>`).join('')}</div>` : ''}
          ${resHtml()}
          ${state.res && L && L.length > 1 ? '<button class="fcpt-smallbtn" data-pg="back">← andere Version wählen</button>' : ''}
        </div>`;
      const q = box.querySelector('[data-pg="q"]');
      q.addEventListener('input', () => { state.q = q.value; });
      q.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') doSearch(); });
      box.querySelector('[data-pg="go"]').addEventListener('click', (e) => { e.stopPropagation(); doSearch(); });
      box.querySelectorAll('[data-pi]').forEach((b) => b.addEventListener('click', (e) => { e.stopPropagation(); pick(state.list[+b.dataset.pi]); }));
      const bk = box.querySelector('[data-pg="back"]');
      if (bk) bk.addEventListener('click', (e) => { e.stopPropagation(); state.res = null; state.pick = null; render(); });
      const wb = box.querySelector('[data-pg="watch"]');
      if (wb) wb.addEventListener('click', (e) => {
        e.stopPropagation();
        const c = state.pick, r = state.res;
        if (WATCH.has(c.path)) return;
        WATCH.add({ path: c.path, name: c.name, rating: c.rating, buy: roundPrice(r.lo3 || r.cur * 0.95), sell: r.hi3 || r.cur, current: r.cur });
        render();
      });
    }
    function mount(el) { box = el; render(); }
    return { mount, forecast, search };
  })();

  // ==================================================================
  // PUNKTE-SBC („Streamlined SBC“, Diamanten / Item Score) – FC 27
  // Keine Chemie/Positionen: Karten abgeben, bis die Punktzahl erreicht ist.
  // Rechner: günstigste Auswahl aus deinem Verein + optional Futter kaufen.
  // Punkte je Rating laut Community-Messungen (EA veröffentlicht keine Tabelle).
  // ==================================================================
  const POINTS = (() => {
    const TABLE = { 99: 100000, 98: 90000, 97: 85000, 96: 55000, 95: 40000, 94: 30000, 93: 25000, 92: 20000, 91: 19000, 90: 14000,
      89: 11000, 88: 8300, 87: 5500, 86: 4100, 85: 2100, 84: 830, 83: 410, 82: 340, 81: 280, 80: 180, 79: 160, 78: 140, 77: 120, 76: 100, 75: 90 };
    const base = (r) => (r == null ? 0 : r >= 75 ? (TABLE[Math.min(99, r)] || 0) : r >= 65 ? 35 : 20);
    if (settings.ptsTarget === undefined) settings.ptsTarget = 10000;
    if (settings.ptsMinOvr === undefined) settings.ptsMinOvr = 0;
    if (settings.ptsBuy === undefined) settings.ptsBuy = true;

    // Punkte einer Karte: falls EA den Wert mitliefert, den nehmen, sonst Tabelle
    function scoreOf(p) {
      const raw = (SBCUI.CAP && SBCUI.CAP.raw && SBCUI.CAP.raw.get(p.id)) || {};
      // EA liefert den Diamanten-Wert als „gradingScore“ (per Diagnose bestätigt: 88 = 8.300, 84 = 830 …)
      if (typeof raw.gradingScore === 'number' && raw.gradingScore > 0) return { v: raw.gradingScore, live: true };
      return { v: base(p.rating), live: false };
    }

    // Ziel aus der geöffneten Aufgabe erkennen (Anforderung mit „SCORE“ im Namen)
    function detectTarget() {
      try {
        // FC 27: die Aufgabe selbst hat „scoreRequirement“ und „submittedScore“ (bereits abgegeben)
        const ctx = SBCUI.findSbcContext();
        const c = ctx && ctx.challenge;
        const req = c && Number(c.scoreRequirement);
        if (req > 0) {
          let done = Number(c.submittedScore) || 0;
          // Wiederholbare SBC schon abgeschlossen -> die nächste Runde beginnt wieder bei 0
          if (c.repeatable && (String(c.status).toUpperCase() === 'COMPLETED' || done >= req)) done = 0;
          return Object.assign({ v: Math.max(1, req - done), total: req, done, name: c.name || 'SBC', oneClick: c.type === 'ONE_CLICK_CHALLENGE', id: c.id }, ovrBounds(c.id));
        }
        const id = SBCUI.CAP.currentId;
        const ch = id != null ? SBCUI.CAP.challenges.get(id) : null;
        if (ch && Number(ch.scoreRequirement) > 0) return { v: Math.max(1, ch.scoreRequirement - (Number(ch.submittedScore) || 0)), total: ch.scoreRequirement, done: Number(ch.submittedScore) || 0, name: ch.name };
        if (!ch || !Array.isArray(ch.elgReq)) return null;
        const e = ch.elgReq.find((x) => /SCORE|POINT|GEM/i.test(String(x.type || '')));
        return e && e.eligibilityValue > 0 ? { v: e.eligibilityValue, name: ch.name } : null;
      } catch (e) { return null; }
    }

    // OVR-Grenzen der Aufgabe (Eintrag „ACADEMY_PLAYER_SLOTTING“ mit SCOPE: 0 = mind., 1 = max., 2 = genau)
    // z. B. „Bronze- und Silber-Neu-Ziehung“: max. 74
    function ovrBounds(id) {
      const ch = SBCUI.CAP.challenges.get(id);
      const L = (ch && ch.elgReq) || [];
      const e = L.find((x) => x.type === 'ACADEMY_PLAYER_SLOTTING' || x.eligibilityKey === 40);
      if (!e) return {};
      const sc = L.find((x) => x.eligibilitySlot === e.eligibilitySlot && (x.type === 'SCOPE' || x.eligibilityKey === 13));
      const scope = sc ? sc.eligibilityValue : 0;
      const v = e.eligibilityValue;
      if (scope === 1) return { maxOvr: v };
      if (scope === 2) return { minOvr: v, maxOvr: v };
      return v > 45 ? { minOvr: v } : {};
    }

    // Günstigste Auswahl: 0/1-Rucksack über den Verein + beliebig viele Kauf-Karten je Rating
    function solve(club, buys, target, U = 5) {
      const cap = Math.max(1, Math.ceil(target / U));
      const INF = 1e15;
      const dp = new Float64Array(cap + 1).fill(INF); dp[0] = 0;
      const words = Math.ceil((cap + 1) / 32);
      const take = [], capFrom = new Int32Array(club.length).fill(-1), W = [];
      club.forEach((it, i) => {
        const w = Math.max(1, Math.floor(it.score / U)); W.push(w);
        const bits = new Uint32Array(words);
        for (let s = cap - 1; s >= 0; s--) {
          if (dp[s] >= INF) continue;
          const ns = Math.min(cap, s + w), v = dp[s] + it.cost;
          if (v < dp[ns]) { dp[ns] = v; bits[ns >> 5] |= 1 << (ns & 31); if (ns === cap) capFrom[i] = s; }
        }
        take.push(bits);
      });
      const bPrev = new Int32Array(cap + 1).fill(-1), bItem = new Int16Array(cap + 1).fill(-1);
      const bw = buys.map((b) => Math.max(1, Math.floor(b.score / U)));
      for (let s = 0; s < cap; s++) {
        if (dp[s] >= INF) continue;
        buys.forEach((b, j) => {
          const ns = Math.min(cap, s + bw[j]), v = dp[s] + b.price;
          if (v < dp[ns]) { dp[ns] = v; bPrev[ns] = s; bItem[ns] = j; }
        });
      }
      if (dp[cap] >= INF) return null;
      let s = cap;
      const bought = [];
      while (bItem[s] >= 0) { bought.push(buys[bItem[s]]); s = bPrev[s]; }
      const used = [];
      for (let i = club.length - 1; i >= 0 && s > 0; i--) {
        if (take[i][s >> 5] & (1 << (s & 31))) { used.push(club[i]); s = s === cap ? capFrom[i] : s - W[i]; }
      }
      return { cost: dp[cap], used, bought };
    }

    let box = null, state = { msg: '', res: null, busy: false };
    async function run() {
      if (state.busy) return;
      const target = Math.max(1, parseInt(settings.ptsTarget, 10) || 0);
      state.busy = true; state.res = null; state.msg = 'Lade Verein …'; render();
      try {
        const c = await SBCUI.loadClub((m) => { state.msg = m; render(); }, !!state.reload);
        state.reload = false; state.club = c;
        let act = new Set();
        if (settings.sbcProtectActive !== false) { state.msg = 'Lese aktive Mannschaft …'; render(); act = await SBCUI.activeSquadIds(); }
        const locked = new Set((settings.sbcLocked || []).map((x) => x.id));
        const d = detectTarget() || {};
        const minO = Math.max(settings.ptsMinOvr || 0, d.minOvr || 0);
        const maxO = d.maxOvr || 99;
        let pool = c.players.filter((p) => !(p.loans > 0) && !locked.has(p.id) && !FAV.protAsset(p.assetId) && !act.has(p.id) && (settings.sbcSpecials || !p.special) && (p.rating || 0) >= minO && (p.rating || 0) <= maxO)
          .map((p) => { const sc = scoreOf(p); return { p, score: sc.v, live: sc.live, cost: Math.max(1, p.cost) }; })
          .filter((x) => x.score > 0);
        // große Vereine: nur die günstigsten pro Punkt behalten (Rechner bleibt schnell)
        pool.sort((a, b) => a.cost / a.score - b.cost / b.score);
        if (pool.length > 1200) pool = pool.slice(0, 1200);
        let buys = [];
        if (settings.ptsBuy) {
          let rp = RATINGS.get();
          if (!rp) { state.msg = 'Lade Rating-Preise von Futbin …'; render(); try { rp = await RATINGS.load(); } catch (e) { rp = null; } }
          if (rp) buys = Object.keys(rp.prices).map(Number).filter((r) => r >= minO && r <= maxO && base(r) > 0).map((r) => ({ rating: r, price: rp.prices[r], score: base(r) }));
        }
        state.msg = `Rechne mit ${pool.length} Karten${buys.length ? ` + Kauf-Futter (${buys.length} Ratings)` : ''} …`; render();
        await sleep(30);
        const res = solve(pool, buys, target);
        const onlyBuy = buys.length ? solve([], buys, target) : null;
        if (!res) { state.msg = 'Ziel nicht erreichbar – Futter kaufen einschalten oder Min. OVR senken.'; }
        else {
          const pts = res.used.reduce((a, x) => a + x.score, 0) + res.bought.reduce((a, b) => a + b.score, 0);
          const own = res.used.reduce((a, x) => a + x.p.value, 0);
          const buy = res.bought.reduce((a, b) => a + b.price, 0);
          state.res = { target, pts, own, buy, challengeId: d.id, oneClick: !!d.oneClick, ownPts: res.used.reduce((a, x) => a + x.score, 0), bounds: d.maxOvr || d.minOvr ? `${d.minOvr ? `mind. ${d.minOvr}` : ''}${d.minOvr && d.maxOvr ? ', ' : ''}${d.maxOvr ? `max. ${d.maxOvr}` : ''} OVR` : '', used: res.used.sort((a, b) => b.score - a.score), bought: res.bought, onlyBuy: onlyBuy ? onlyBuy.cost : null, live: pool.some((x) => x.live) };
          state.msg = '';
        }
      } catch (e) { state.msg = 'Fehler: ' + e.message; } finally { state.busy = false; render(); }
    }

    function resHtml() {
      const r = state.res;
      if (!r) return '';
      const grp = {};
      r.bought.forEach((b) => { const g = grp[b.rating] || (grp[b.rating] = { n: 0, price: b.price, score: b.score }); g.n++; });
      const buyRows = Object.keys(grp).map(Number).sort((a, b) => b - a).map((k) => `<div class="pt-r"><span>${grp[k].n}× ${k}er kaufen</span><span>je ≈ ${fmt(grp[k].price)} · ${fmt(grp[k].score)} 💎</span></div>`).join('');
      const own = r.used.map((x) => `<div class="pt-r"><span><b>${esc(x.p.rating)}</b> ${esc(x.p.name)}${x.p.untradeable ? ' <em>NH</em>' : ''}${x.p.dup ? ' <em>Dup</em>' : ''}</span><span>${fmt(x.score)} 💎 · ${fmt(Math.round(x.p.value))}</span></div>`).join('');
      const save = r.onlyBuy != null ? r.onlyBuy - (r.own + r.buy) : null;
      return `<div class="pt-res">
        <div class="pt-sum"><div><span>Punkte</span><b>${fmt(r.pts)} / ${fmt(r.target)}</b></div><div><span>Eigene Karten</span><b>${fmt(Math.round(r.own))}</b></div><div><span>Kaufen</span><b>${fmt(Math.round(r.buy))}</b></div></div>
        ${save != null && save > 0 ? `<div class="pt-note">Komplett mit Kauf-Futter ≈ <b>${fmt(Math.round(r.onlyBuy))}</b> – mit deinem Verein sparst du ≈ <b class="fcpt-pos-v">${fmt(Math.round(save))}</b>.</div>` : ''}
        ${buyRows ? `<div class="pt-h">🛒 Futter kaufen</div>${buyRows}` : ''}
        ${own ? `<div class="pt-h">Aus deinem Verein (${r.used.length})</div><div class="pt-list">${own}</div>` : ''}
        ${r.bounds ? `<div class="pt-note">Vorgabe der Aufgabe beachtet: ${esc(r.bounds)}</div>` : ''}
        <div class="pt-note">${r.live ? 'Punkte direkt von EA gelesen.' : 'Punkte laut Community-Tabelle.'} Teilabgaben sind erlaubt.</div>
        ${submitHtml(r)}
      </div>`;
    }

    // ---------- Abgeben (nur auf deinen Klick + Bestätigung) ----------
    // Welche Abgabe-Art ist gerade möglich? (wird bei jedem Zeichnen neu geprüft)
    function submitMode(r) {
      const cur = detectTarget();
      const ctx = SBCUI.findSbcContext();
      const ch = ctx && ctx.challenge;
      if (cur && cur.oneClick && W.services && W.services.SBC && typeof W.services.SBC.submitOneClickChallenge === 'function') {
        r.challengeId = cur.id; r.oneClick = true;
        return { mode: 'oneclick', cur };
      }
      if (ch && ctx.squad) return { mode: 'squad', cur, ch };
      return { mode: 'none', cur };
    }
    function submitHtml(r) {
      if (!r.used.length) return '';
      const m = submitMode(r);
      if (m.mode === 'none') {
        return `<div class="pt-open"><b>Zum Einsetzen die SBC öffnen</b><span>Öffne in der Web App die Diamanten-SBC selbst (die Aufgabe mit der Punktzahl). Dann hier auf „Günstigste Auswahl berechnen“ tippen – danach erscheint der Knopf zum Einsetzen/Abgeben.</span></div>`;
      }
      if (m.mode === 'squad') {
        return `<button class="fcpt-bigbtn" data-pt="place" ${state.busy ? 'disabled' : ''}>🧩 ${r.used.length} Karte(n) in die SBC setzen</button>
          <div class="pt-note">Setzt die Karten in die geöffnete SBC. Abgeben/Einreichen machst du danach selbst in der Web App.</div>`;
      }
      if (state.confirm) {
        return `<div class="pt-confirm"><b>${r.used.length} Karte(n) mit ${fmt(r.ownPts)} 💎 abgeben?</b>
          <span>Wert zusammen ≈ ${fmt(Math.round(r.own))} Münzen${r.used.some((x) => !x.p.untradeable) ? ' · enthält handelbare Karten' : ''}. Die Karten sind danach weg – das lässt sich nicht rückgängig machen.</span>
          <div class="btns2"><button class="fcpt-smallbtn go" data-pt="yes">Ja, abgeben</button><button class="fcpt-smallbtn" data-pt="no">Abbrechen</button></div></div>`;
      }
      return `<button class="fcpt-bigbtn" data-pt="submit" ${state.busy ? 'disabled' : ''}>💎 Diese ${r.used.length} Karte(n) abgeben (${fmt(r.ownPts)} Punkte)</button>
        ${m.cur && m.cur.v && r.ownPts < m.cur.v ? `<div class="pt-note">Das sind ${fmt(r.ownPts)} von noch ${fmt(m.cur.v)} Punkten – Teilabgabe.</div>` : ''}
        ${r.bought.length ? '<div class="pt-note">Die Kauf-Karten fehlen noch – erst kaufen, dann neu berechnen. Du kannst die eigenen Karten aber schon jetzt abgeben (Teilabgabe).</div>' : ''}`;
    }
    async function place() {
      const r = state.res;
      if (!r) return;
      state.busy = true; state.msg = 'Setze Karten ein …'; render();
      try {
        await SBCUI.applyPlayers(r.used.map((x) => x.p));
        state.msg = `✓ ${r.used.length} Karte(n) eingesetzt – jetzt in der Web App prüfen und einreichen.`;
        showToast('🧩 Karten eingesetzt');
      } catch (e) { state.msg = 'Fehler: ' + e.message; } finally { state.busy = false; render(); }
    }
    const obs = (o, ms = 15000) => new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new Error('Zeitüberschreitung')), ms);
      o.observe(box, (ob, ev) => { clearTimeout(t); try { ob.unobserve(box); } catch (e) { /* */ } resolve(ev); });
    });
    function findSet(setId) {
      try {
        const sets = W.services.SBC.repository.sets;
        const vals = sets instanceof Map ? [...sets.values()] : Array.isArray(sets) ? sets : Object.values(sets || {});
        return vals.find((x) => x && x.id === setId) || null;
      } catch (e) { return null; }
    }
    async function submit() {
      const r = state.res;
      const ctx = SBCUI.findSbcContext();
      const ch = ctx && ctx.challenge;
      const S = W.services && W.services.SBC;
      if (!ch || (r.challengeId != null && ch.id !== r.challengeId) || !S || typeof S.submitOneClickChallenge !== 'function') { state.msg = 'Die Diamanten-SBC ist in der Web App nicht geöffnet – bitte die Aufgabe öffnen und erneut tippen.'; render(); return; }
      const ents = r.used.map((x) => state.club && state.club.ents.get(x.p.id)).filter(Boolean);
      if (ents.length !== r.used.length) { state.msg = 'Karten nicht mehr gefunden – bitte neu berechnen.'; render(); return; }
      state.busy = true; state.msg = 'Gebe ab …'; render();
      try {
        if (typeof ch.hasNotStarted === 'function' && ch.hasNotStarted() && typeof S.initiateOneClickChallenge === 'function') {
          const e0 = await obs(S.initiateOneClickChallenge(ch));
          if (e0 && e0.success === false) throw new Error(`EA hat den Start abgelehnt (${e0.status || '?'})`);
        }
        const set = findSet(ch.setId) || { id: ch.setId, totalSubmittedScore: 0 };
        let ev;
        try { ev = await obs(S.submitOneClickChallenge(ch, set, ents)); } catch (e) { ev = { success: false, error: e }; }
        // Falls EA IDs statt Karten erwartet: einmal mit IDs versuchen (nur wenn der erste Versuch abgelehnt wurde)
        if (ev && ev.success === false && ev.status !== 409 && ev.status >= 400 && ev.status < 500) {
          ev = await obs(S.submitOneClickChallenge(ch, set, ents.map((x) => x.id)));
        }
        if (ev && ev.success !== false) {
          const d = ev.data || {};
          showToast(d.challengeCompleted ? '💎 SBC abgeschlossen!' : `💎 Abgegeben – jetzt ${fmt(d.submittedScore ?? ch.submittedScore)} Punkte`);
          state.msg = d.challengeCompleted ? (ch.repeatable ? '✓ Runde abgeschlossen – Belohnung einsammeln. Für die nächste Runde einfach neu berechnen.' : '✓ SBC abgeschlossen – Belohnung einsammeln.') : `✓ Abgegeben. Stand: ${fmt(d.submittedScore ?? ch.submittedScore)} von ${fmt(ch.scoreRequirement)}.`;
          state.res = null; state.reload = true;
        } else if (ev && ev.status === 409) {
          state.msg = 'Einige Karten stecken noch in anderen SBC-Aufstellungen – dort entfernen oder sperren und neu berechnen.';
        } else {
          state.msg = `EA hat die Abgabe abgelehnt (${(ev && ev.status) || '?'}). Bitte „Diagnose kopieren“ schicken.`;
          log('Abgabe', ev);
        }
      } catch (e) { state.msg = 'Fehler: ' + e.message; } finally { state.busy = false; state.confirm = false; render(); }
    }

    function render() {
      if (!box) return;
      const d = detectTarget();
      if (d && d.id != null && state.autoFor !== `${d.id}:${d.v}`) { state.autoFor = `${d.id}:${d.v}`; settings.ptsTarget = d.v; saveSettings(); }
      const collapsed = !!box.closest('#fcpt-sbc') && !d && !state.res && !state.busy && !state.msg;
      box.innerHTML = `<details class="fcpt-sgroup pt-det" ${collapsed ? '' : 'open'}><summary><h4 style="display:inline">💎 Punkte-SBC (Diamanten)</h4></summary>
        <div class="note" style="font-size:12px;color:var(--ink2)">Neue FC-27-SBCs ohne Chemie: Karten abgeben, bis die Diamanten-Punkte erreicht sind. Das Tool sucht die günstigste Kombination aus deinem Verein – und rechnet Kauf-Futter mit ein.</div>
        <div class="fcpt-set"><span>Ziel-Punkte${d ? `<small>Aus „${esc(d.name)}“ erkannt: ${d.total ? `noch ${fmt(d.v)} von ${fmt(d.total)}` : fmt(d.v)}</small>` : '<small>Die Zahl neben dem Diamanten in der SBC</small>'}</span><input type="number" min="1" step="100" data-pt="target" value="${settings.ptsTarget}"></div>
        <div class="fcpt-set"><span>Min. OVR pro Karte<small>0 = keine Vorgabe</small></span><input type="number" min="0" max="99" data-pt="min" value="${settings.ptsMinOvr}"></div>
        <div class="fcpt-set"><span>Futter kaufen einrechnen<small>Günstigste Karte je Rating laut Futbin</small></span><input type="checkbox" class="fcpt-sw" data-pt="buy" ${settings.ptsBuy ? 'checked' : ''}></div>
        ${d && d.v !== settings.ptsTarget ? `<button class="fcpt-smallbtn" data-pt="use">Erkanntes Ziel ${fmt(d.v)} übernehmen</button>` : ''}
        <button class="fcpt-bigbtn" data-pt="run" ${state.busy ? 'disabled' : ''}>💎 Günstigste Auswahl berechnen</button>
        ${!d ? '<button class="fcpt-smallbtn" data-pt="diag" title="Kopiert Infos, damit Claude die SBC-Erkennung anpassen kann">📋 Diagnose kopieren (SBC nicht erkannt)</button>' : ''}
        ${state.msg ? `<div class="fcpt-stand">${esc(state.msg)}</div>` : ''}
        ${resHtml()}
        ${cheapHtml()}
      </details>`;
      const on = (sel, ev, fn) => { const x = box.querySelector(sel); if (x) x.addEventListener(ev, (e) => { e.stopPropagation(); fn(x); }); };
      on('[data-pt="target"]', 'change', (x) => { settings.ptsTarget = Math.max(1, parseInt(x.value, 10) || 1); saveSettings(); });
      on('[data-pt="min"]', 'change', (x) => { settings.ptsMinOvr = Math.max(0, Math.min(99, parseInt(x.value, 10) || 0)); saveSettings(); });
      on('[data-pt="buy"]', 'change', (x) => { settings.ptsBuy = x.checked; saveSettings(); });
      on('[data-pt="use"]', 'click', () => { settings.ptsTarget = d.v; saveSettings(); render(); });
      on('[data-pt="run"]', 'click', () => { state.confirm = false; run(); });
      on('[data-pt="submit"]', 'click', () => { state.confirm = true; render(); });
      on('[data-pt="no"]', 'click', () => { state.confirm = false; render(); });
      on('[data-pt="yes"]', 'click', () => submit());
      on('[data-pt="place"]', 'click', () => place());
      on('[data-pt="diag"]', 'click', () => { try { SBCUI.diagnose(); showToast('📋 Diagnose kopiert – im Chat einfügen'); } catch (e) { showToast('Diagnose fehlgeschlagen: ' + e.message, true); } });
    }

    // Welches Rating ist gerade das günstigste Futter pro Punkt?
    function cheapHtml() {
      const rp = typeof RATINGS !== 'undefined' ? RATINGS.get() : null;
      if (!rp) return '<div class="pt-note">Tipp: Unter Verein › Rating-Preise laden, dann siehst du hier das günstigste Futter pro Punkt.</div>';
      const L = Object.keys(rp.prices).map(Number).filter((r) => base(r) > 0).map((r) => ({ r, per: rp.prices[r] / base(r) * 1000 })).sort((a, b) => a.per - b.per).slice(0, 4);
      if (!L.length) return '';
      return `<div class="pt-h">Günstigstes Futter pro 1.000 💎</div>${L.map((x, i) => `<div class="pt-r"><span>${i === 0 ? '⭐ ' : ''}${x.r}er</span><span>≈ ${fmt(Math.round(x.per))} Münzen</span></div>`).join('')}`;
    }

    function mount(el) { box = el; render(); }
    return { baseScore: base, mount, solve, base, render };
  })();

  // ==================================================================
  // „NEUE ITEMS“-SORTIERER
  // Nach dem Pack-Öffnen: jede Karte bewerten und auf Klick verteilen
  // (Transferliste, SBC-Lager, Verein, Schnellverkauf). Nichts passiert ohne Bestätigung.
  // ==================================================================
  const NEWITEMS = (() => {
    if (settings.niSellMin === undefined) settings.niSellMin = 1000;   // ab diesem Wert: verkaufen
    let box = null;
    const st = { items: null, msg: '', busy: false, confirm: false, count: null, choice: {}, manual: {} };
    const ACT = { tl: 'Transferliste', store: 'SBC-Lager', club: 'Verein', qs: 'Schnellverkauf', keep: 'Liegen lassen' };

    const obs = (o, ms = 12000) => new Promise((resolve, reject) => {
      if (!o || typeof o.observe !== 'function') return reject(new Error('Keine EA-Antwort'));
      const sub = {};
      const t = setTimeout(() => reject(new Error('Zeitüberschreitung bei EA')), ms);
      o.observe(sub, (ob, ev) => { clearTimeout(t); try { ob.unobserve(sub); } catch (e) { /* */ } resolve(ev || {}); });
    });
    // EAs Stapel-Konstanten (z. B. ItemPile.TRANSFER) – je nach Version verschieden benannt
    function pile(kind) {
      const P = W.ItemPile || {};
      const keys = Object.keys(P);
      const find = (re) => { const k = keys.find((x) => re.test(x)); return k != null ? P[k] : null; };
      if (kind === 'tl') return find(/^TRANSFER$/) ?? find(/TRANSFER/);
      if (kind === 'club') return find(/^CLUB$/) ?? find(/CLUB/);
      if (kind === 'store') return find(/STORAGE/) ?? find(/SBC/);
      return null;
    }
    const canQS = () => !!(W.services && W.services.Item && typeof W.services.Item.discard === 'function');

    function info(ent) {
      const raw = (SBCUI.CAP.raw.get(ent.id)) || {};
      const isPl = typeof ent.isPlayer === 'function' ? ent.isPlayer() : ent.type === 'player';
      let sd = {};
      try { sd = typeof ent.getStaticData === 'function' ? ent.getStaticData() || {} : {}; } catch (e) { /* */ }
      const name = sd.name || [sd.firstName, sd.lastName].filter(Boolean).join(' ') || (isPl ? `#${ent.definitionId}` : 'Gegenstand');
      const rating = ent.rating ?? raw.rating ?? null;
      const untr = !!(ent.untradeable ?? raw.untradeable ?? (ent.tradable === false));
      let dup = false;
      try { dup = (typeof ent.isDuplicate === 'function' && ent.isDuplicate()) || !!(ent.duplicateId && ent.duplicateId > 0); } catch (e) { /* */ }
      const rid = ent.resourceId ?? ent.definitionId;
      const fb = isPl && rid != null ? cacheGet(`futbin:${settings.platform}:${rid}`) : null;
      const rar = raw.rareflag ?? ent._rareflag ?? 0;
      const value = fb || (isPl ? eaAvgValue(raw.marketAverage || ent._marketAverage, rating, rar, rar > 1, raw.marketDataMinPrice) : (raw.marketAverage || ent._marketAverage ? Math.round((raw.marketAverage || ent._marketAverage) * 0.85) : null)) || null;
      const qs = raw.discardValue ?? ent.discardValue ?? 0;
      const pts = raw.gradingScore || null;
      return { ent, id: ent.id, isPl, name, rating, rid, rar, untr, dup, value, src: fb ? 'Futbin' : (raw.marketAverage || ent._marketAverage) ? 'EA korr.' : value ? 'Schätzung' : '', qs, pts };
    }

    // Vorschlag: teure handelbare Karten verkaufen, Duplikate ins SBC-Lager, sonst Verein
    function suggest(x) {
      if (!x.isPl) return 'club';
      if (FAV.has(x.id, x.rid)) return 'club';   // geschützt -> behalten
      if (!x.untr && x.value && x.value >= settings.niSellMin) return 'tl';
      if (!x.untr && x.value && afterTax(x.value) < x.qs) return 'qs';
      if (x.dup) return pile('store') != null ? 'store' : (x.untr ? 'qs' : 'tl');
      return 'club';
    }

    async function load() {
      const S = W.services && W.services.Item;
      if (!S || typeof S.requestUnassignedItems !== 'function') { st.msg = 'EA-Funktion für „Neue Items“ nicht gefunden.'; render(); return; }
      st.busy = true; st.msg = 'Lade neue Items …'; render();
      try {
        const ev = await obs(S.requestUnassignedItems());
        const L = ((ev.response || ev.data || {}).items || []).map(info);
        L.sort((a, b) => (b.value || 0) - (a.value || 0) || (b.rating || 0) - (a.rating || 0));
        st.items = L; st.count = L.length; st.choice = {}; st.manual = {};
        try { PACKS.learnNames(L); } catch (e) { /* */ }
        L.forEach((x) => { st.choice[x.id] = suggest(x); });
        st.msg = L.length ? '' : 'Keine neuen Items – alles sortiert. 👍';
        // die besten handelbaren Spieler gleich bei Futbin nachschlagen (auch Silber/Bronze)
        fetchPrices(L.filter((x) => x.isPl && !x.untr && x.src !== 'Futbin').sort((a, b) => (b.rar > 1) - (a.rar > 1) || (b.rating || 0) - (a.rating || 0)).slice(0, 6), true);
      } catch (e) { st.msg = 'Fehler: ' + e.message; } finally { st.busy = false; render(); }
    }

    // Futbin-Preise für neue Karten (eigene, schonende Warteschlange)
    let fetching = false;
    async function fetchPrices(list, quiet) {
      if (fetching || !list.length) return;
      fetching = true; let n = 0;
      if (!quiet) { st.msg = `Hole Futbin-Preise (0/${list.length}) …`; render(); }
      for (const x of list) {
        try {
          const v = await getPrice('futbin', { resourceId: x.rid, name: x.name, fullName: x.name, rating: x.rating, isPlayer: true }, 'futbin:ni');
          if (v) { x.value = v; x.src = 'Futbin'; if (!(x.id in st.manual)) st.choice[x.id] = suggest(x); }
        } catch (e) { if (/Schutzseite/.test(e.message)) { st.msg = e.message; break; } }
        n++; if (!quiet) st.msg = `Hole Futbin-Preise (${n}/${list.length}) …`; render();
      }
      fetching = false;
      if (!quiet && !/Schutzseite/.test(st.msg)) st.msg = '';
      render();
    }
    async function apply() {
      const S = W.services.Item;
      const L = st.items.filter((x) => st.choice[x.id] && st.choice[x.id] !== 'keep');
      st.busy = true; st.confirm = false;
      let ok = 0, fail = 0;
      const errs = {};
      for (let i = 0; i < L.length; i++) {
        const x = L[i], a = st.choice[x.id];
        st.msg = `${i + 1}/${L.length}: ${x.name} → ${ACT[a]} …`; render();
        try {
          let ev;
          if (a === 'qs') {
            if (!canQS()) throw new Error('Schnellverkauf nicht verfügbar');
            ev = await obs(S.discard([x.ent]));
          } else {
            const p = pile(a);
            if (p == null) throw new Error(`Ziel „${ACT[a]}“ unbekannt`);
            ev = await obs(S.move(x.ent, p));
          }
          if (ev && ev.success === false) { fail++; errs[ev.status || '?'] = (errs[ev.status || '?'] || 0) + 1; } else ok++;
        } catch (e) { fail++; errs[e.message] = (errs[e.message] || 0) + 1; }
        await sleep(350 + Math.random() * 400);
      }
      const why = Object.entries(errs).map(([k, n]) => `${n}× ${k}`).join(', ');
      st.busy = false;
      showToast(`📦 ${ok} verteilt${fail ? ` · ${fail} fehlgeschlagen` : ''}`, fail > 0);
      await load();
      if (fail) st.msg = `${ok} verteilt, ${fail} fehlgeschlagen (${why}). Häufigster Grund: Transferliste oder SBC-Lager voll.`;
      render();
    }

    function sum() {
      const L = st.items || [];
      const by = {};
      L.forEach((x) => { const a = st.choice[x.id]; by[a] = (by[a] || 0) + 1; });
      const qsCoins = L.filter((x) => st.choice[x.id] === 'qs').reduce((a, x) => a + (x.qs || 0), 0);
      const tlVal = L.filter((x) => st.choice[x.id] === 'tl').reduce((a, x) => a + (x.value ? afterTax(x.value) : 0), 0);
      return { by, qsCoins, tlVal };
    }

    function render() {
      if (!box) return;
      const L = st.items;
      const s = L ? sum() : null;
      const opts = (x) => Object.keys(ACT).filter((k) => !(FAV.has(x.id, x.rid) && (k === 'qs' || k === 'tl')) && (k !== 'qs' || canQS()) && (k !== 'store' || pile('store') != null) && (k !== 'tl' || !x.untr))
        .map((k) => `<option value="${k}" ${st.choice[x.id] === k ? 'selected' : ''}>${ACT[k]}</option>`).join('');
      const rows = L ? L.map((x) => `<div class="ni-r">
          <span class="ni-n">${x.isPl ? FAV.btn({ id: x.id, name: x.name, rating: x.rating }) : ''}<b>${esc(x.rating ?? '')}</b> ${esc(x.name)}${x.untr ? ' <em>NH</em>' : ''}${x.dup ? ' <em class="d">Dup</em>' : ''}
            <small>${x.value ? `Wert ${fmt(x.value)}${x.src && x.src !== 'Futbin' ? ` <i title="${x.src === 'Schätzung' ? 'Schätzung nach Rating/Seltenheit' : 'EA-Durchschnitt, korrigiert'}">(${x.src})</i>` : ''}` : 'Wert –'}${x.qs ? ` · Schnell ${fmt(x.qs)}` : ''}${x.pts ? ` · ${fmt(x.pts)} 💎` : ''}</small></span>
          <select data-ni="${x.id}" aria-label="Ziel für ${esc(x.name)}">${opts(x)}</select></div>`).join('') : '';
      box.innerHTML = `<div class="fcpt-sgroup"><h4>📦 Neue Items sortieren</h4>
        <div class="note" style="font-size:12px;color:var(--ink2)">Nach dem Pack-Öffnen: das Tool schlägt für jede Karte ein Ziel vor – du kannst alles ändern und bestätigst am Ende.</div>
        <div class="fcpt-set"><span>Verkaufen ab Wert<small>Handelbare Karten ab diesem Marktwert → Transferliste</small></span><input type="number" min="0" step="250" data-ni-min value="${settings.niSellMin}"></div>
        <button class="fcpt-bigbtn" data-ni-load ${st.busy ? 'disabled' : ''}>📦 Neue Items laden${st.count != null ? ` (${st.count})` : ''}</button>
        ${st.msg ? `<div class="fcpt-stand">${esc(st.msg)}</div>` : ''}
        ${L && L.length ? `
          <div class="ni-sum">${Object.entries(s.by).map(([k, n]) => `<span>${n}× ${ACT[k]}</span>`).join('')}</div>
          ${s.tlVal ? `<div class="pt-note">Transferliste bringt ca. <b>${fmt(s.tlVal)}</b> nach Steuer${s.qsCoins ? ` · Schnellverkauf <b>${fmt(s.qsCoins)}</b> sofort` : ''}.</div>` : s.qsCoins ? `<div class="pt-note">Schnellverkauf bringt sofort <b>${fmt(s.qsCoins)}</b>.</div>` : ''}
          ${L.some((x) => x.isPl && !x.untr && x.src !== 'Futbin') ? `<button class="fcpt-smallbtn" data-ni-fb ${fetching ? 'disabled' : ''}>💰 Futbin-Preise für alle handelbaren holen (${L.filter((x) => x.isPl && !x.untr && x.src !== 'Futbin').length})</button>` : ''}
          <div class="ni-list">${rows}</div>
          ${st.confirm ? `<div class="pt-confirm"><b>${L.filter((x) => st.choice[x.id] !== 'keep').length} Items verteilen?</b>
              <span>${s.by.qs ? `${s.by.qs}× Schnellverkauf ist endgültig. ` : ''}Verschieben lässt sich in der Web App wieder ändern.</span>
              <div class="btns2"><button class="fcpt-smallbtn go" data-ni-yes>Ja, verteilen</button><button class="fcpt-smallbtn" data-ni-no>Abbrechen</button></div></div>`
            : `<button class="fcpt-bigbtn" data-ni-go ${st.busy ? 'disabled' : ''}>✓ Alle verteilen</button>`}` : ''}
      </div>`;
      const q = (sel) => box.querySelector(sel);
      const on = (el, ev, fn) => el && el.addEventListener(ev, (e) => { e.stopPropagation(); fn(e); });
      on(q('[data-ni-load]'), 'click', () => load());
      on(q('[data-ni-fb]'), 'click', () => fetchPrices((st.items || []).filter((x) => x.isPl && !x.untr && x.src !== 'Futbin')));
      on(q('[data-ni-go]'), 'click', () => { st.confirm = true; render(); });
      on(q('[data-ni-no]'), 'click', () => { st.confirm = false; render(); });
      on(q('[data-ni-yes]'), 'click', () => apply());
      on(q('[data-ni-min]'), 'change', (e) => {
        settings.niSellMin = Math.max(0, parseInt(e.target.value, 10) || 0); saveSettings();
        if (st.items) { st.items.forEach((x) => { st.choice[x.id] = suggest(x); }); render(); }
      });
      box.querySelectorAll('[data-ni]').forEach((sel) => on(sel, 'change', () => { st.choice[sel.dataset.ni] = sel.value; st.manual[sel.dataset.ni] = 1; render(); }));
    }

    // Anzahl im Hintergrund nachsehen (für die Übersicht) – höchstens alle 5 Min., nur wenn das Panel offen ist
    let lastCount = 0;
    async function peek() {
      if (Date.now() - lastCount < 5 * 60000 || st.busy) return st.count;
      lastCount = Date.now();
      try {
        const S = W.services && W.services.Item;
        if (!S || typeof S.requestUnassignedItems !== 'function') return null;
        const ev = await obs(S.requestUnassignedItems());
        st.count = ((ev.response || ev.data || {}).items || []).length;
        render();
      } catch (e) { /* */ }
      return st.count;
    }

    function mount(el) {
      box = el; render();
      FAV.onChange(() => { if (st.items) { st.items.forEach((x) => { if (FAV.has(x.id, x.rid)) st.choice[x.id] = 'club'; }); render(); } });
    }
    const diag = () => ({ itemPileKeys: Object.keys(W.ItemPile || {}), move: !!(W.services && W.services.Item && W.services.Item.move), discard: canQS(), count: st.count });
    return { mount, peek, count: () => st.count, diag };
  })();

  // ==================================================================
  // VERBRAUCHSOBJEKTE: Chemie-Styles – Preise von Futbin (1 Abruf, 30 Min. gespeichert)
  // Zuordnung über den Namen (Englisch/Deutsch) oder EAs ID im Futbin-Bild.
  // ==================================================================
  // eslint-disable-next-line no-var
  var CONS = (() => {
    const KEY = 'fcpt_cons_prices';
    let data = GM_getValue(KEY, null);   // { t, plat, rows: [{ name, key, price, min, max, ids: [] }] }
    let loading = null, box = null, msg = '';
    const canon = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/ß/g, 'ss').replace(/[^a-z]/g, '');
    // Deutsch -> Englisch (Futbin listet englisch); mehrere Varianten, falls EA anders übersetzt
    const DE = {
      basis: 'basic', grundlage: 'basic', scharfschutze: 'sniper', vollstrecker: 'finisher', prazision: 'deadeye', prazisionsschutze: 'deadeye', adlerauge: 'deadeye',
      torjager: 'marksman', schutze: 'marksman', falke: 'hawk', kunstler: 'artist', architekt: 'architect', kraftpaket: 'powerhouse', maestro: 'maestro',
      motor: 'engine', wachposten: 'sentinel', wachter: 'guardian', beschutzer: 'guardian', gladiator: 'gladiator', ruckgrat: 'backbone',
      anker: 'anchor', jager: 'hunter', katalysator: 'catalyst', schatten: 'shadow', mauer: 'wall', schild: 'shield', katze: 'cat', handschuh: 'glove',
    };
    const CHEM_EN = { 250: 'Basic', 251: 'Sniper', 252: 'Finisher', 253: 'Deadeye', 254: 'Marksman', 255: 'Hawk', 256: 'Artist', 257: 'Architect',
      258: 'Powerhouse', 259: 'Maestro', 260: 'Engine', 261: 'Sentinel', 262: 'Guardian', 263: 'Gladiator', 264: 'Backbone', 265: 'Anchor',
      266: 'Hunter', 267: 'Catalyst', 268: 'Shadow', 269: 'Wall', 270: 'Shield', 271: 'Cat', 272: 'Glove', 273: 'GK Basic' };
    const fresh = () => data && data.plat === settings.platform && Date.now() - data.t < 30 * 60000;
    const parseK = (t) => {
      const m = String(t || '').replace(/\s/g, '').match(/([\d.,]+)([KkMm])?/);
      if (!m) return null;
      const v = m[2] ? parseFloat(m[1].replace(',', '.')) * (/k/i.test(m[2]) ? 1000 : 1e6) : parseFloat(m[1].replace(/[.,]/g, ''));
      return Number.isFinite(v) && v > 0 ? Math.round(v) : null;
    };

    function parse(html) {
      const doc = new DOMParser().parseFromString(html, 'text/html');
      const plat = settings.platform === 'pc' ? 'pc' : 'ps';
      const rows = [];
      for (const tr of doc.querySelectorAll('tbody tr, .consumable-row, [class*="consumable"] tr')) {
        const a = tr.querySelector('a') || tr.querySelector('td');
        let name = ((tr.querySelector('.table-name, .name, [class*="name"]') || a || {}).textContent || '').replace(/\s+/g, ' ').trim();
        if (!name) continue;
        name = name.replace(/\s*(Chemistry Style|Chem Style)$/i, '');
        const platEls = [...tr.querySelectorAll(`.platform-${plat}-only`)].map((e) => parseK(e.textContent)).filter(Boolean);
        const nums = [...tr.querySelectorAll('td')].slice(1).map((td) => parseK(td.textContent)).filter(Boolean);
        const price = platEls[0] || nums[0] || null;
        if (!price) continue;
        const ids = [...tr.querySelectorAll('img')].map((im) => ((im.getAttribute('src') || '').match(/(\d{2,})\.(png|webp|jpg)/) || [])[1]).filter(Boolean).map(Number);
        rows.push({ name, key: canon(name), price, min: platEls[1] || nums[1] || null, max: platEls[2] || nums[2] || null, ids });
      }
      // doppelte Namen: niedrigsten Preis behalten
      const by = {};
      rows.forEach((r) => { if (!by[r.key] || r.price < by[r.key].price) by[r.key] = r; });
      return Object.values(by);
    }

    function load(force) {
      if (!force && fresh()) return Promise.resolve(data);
      if (loading) return loading;
      msg = 'Lade Chemie-Style-Preise von Futbin …'; drawBox();
      loading = gmGet('https://www.futbin.com/27/consumables', 'text').then((html) => {
        if (isCfPage(html)) throw new Error(CHECK_MSG);
        const rows = parse(html);
        if (!rows.length) throw new Error('Futbin-Seite konnte nicht gelesen werden (Aufbau geändert?)');
        data = { t: Date.now(), plat: settings.platform, rows };
        GM_setValue(KEY, data);
        msg = '';
        // Transferliste und EA-Listen mit den neuen Preisen neu zeichnen
        setTimeout(() => { try { if (items.length) render(); redecorateAll(); } catch (e) { /* */ } }, 0);
        return data;
      }).catch((e) => { msg = 'Fehler: ' + e.message; throw e; }).finally(() => { loading = null; drawBox(); });
      return loading;
    }

    // Ist das ein Chemie-Style? Preis dazu (Futbin, sonst EA-Durchschnitt)
    function match(p) {
      if (!p || p.isPlayer || !data) return null;
      // zuerst über den englischen Namen zur Style-ID, dann über die ID im Futbin-Bild, dann über den Namen
      if (p.playStyle != null) {
        const en = canon(CHEM_EN[p.playStyle] || CHEM_EN[Number(p.playStyle) % 1000]);
        const byEn = en && data.rows.find((x) => x.key === en);
        if (byEn) return byEn;
        const byId = data.rows.find((x) => x.ids.includes(Number(p.playStyle)));
        if (byId) return byId;
      }
      const k = canon(p.name);
      const en = DE[k] || k;
      let r = data.rows.find((x) => x.key === en || x.key === k);
      if (!r && p.defId) r = data.rows.find((x) => x.ids.includes(p.defId) || x.ids.includes(p.defId % 1000));
      return r || null;
    }
    let autoTried = 0;
    function price(p) {
      if (!p || p.isPlayer) return null;
      if (!fresh() && Date.now() - autoTried > 5 * 60000) { autoTried = Date.now(); load().catch(() => {}); }
      const r = match(p);
      return r ? r.price : (p.marketAverage || null);
    }

    function drawBox() {
      if (!box) return;
      const rows = data ? [...data.rows].sort((a, b) => b.price - a.price) : [];
      box.innerHTML = `<div class="fcpt-sgroup"><h4>🧪 Chemie-Styles</h4>
        <div class="note" style="font-size:12px;color:var(--ink2)">Aktuelle Futbin-Preise. Chemie-Styles in deiner Transferliste bekommen automatisch Marktpreis, Profit und Festpreis-Vorschlag – und lassen sich mit „Alle einstellen“ verkaufen.</div>
        <button class="fcpt-bigbtn" data-cs="load" ${loading ? 'disabled' : ''}>🧪 Preise laden</button>
        <div class="fcpt-stand">${esc(msg || (data ? `Stand: ${agoText(data.t)} · ${data.rows.length} Styles` : ''))}</div>
        ${rows.length ? `<div class="ni-list">${rows.map((r) => `<div class="pt-r"><span>${esc(r.name)}</span><span><b>${fmt(r.price)}</b>${r.min && r.max ? ` <small>(EA ${fmt(r.min)}–${fmt(r.max)})</small>` : ''} · netto ${fmt(afterTax(r.price))}</span></div>`).join('')}</div>` : ''}
      </div>`;
      const b = box.querySelector('[data-cs="load"]');
      if (b) b.addEventListener('click', (e) => { e.stopPropagation(); load(true).catch(() => {}); });
    }
    function mount(el) { box = el; drawBox(); }
    const status = () => loading ? 'Lade Futbin-Preise …' : (msg || (!data ? 'Futbin-Preise noch nicht geladen.' : (fresh() ? '' : 'Futbin-Preise veraltet.')));
    return { load, price, match, mount, get: () => data, parse, status };
  })();

  // ==================================================================
  // FAVORITEN-SCHUTZ: Karten als „behalten“ markieren – kein Modul schlägt sie
  // zum Verkaufen, Einstellen, Schnellverkauf oder für SBCs vor.
  // (gleiche Liste wie die 🔒-Sperre im SBC-Solver)
  // ==================================================================
  // eslint-disable-next-line no-var
  var FAV = (() => {
    if (!Array.isArray(settings.sbcLocked)) settings.sbcLocked = [];
    if (!Array.isArray(settings.protAssets)) settings.protAssets = [];   // ganze Spieler (alle Versionen): {a: assetId, n: Name, r: Rating}
    const A = (x) => (x == null ? null : Number(x) % 16777216);
    const protAsset = (a) => a != null && settings.protAssets.some((x) => x.a === A(a));
    // geschützt = diese Karte (Item-ID) ODER der ganze Spieler (Asset-ID / Resource-ID)
    const has = (id, asset) => (id != null && settings.sbcLocked.some((x) => String(x.id) === String(id))) || protAsset(asset);
    const st2 = { q: '', found: [], busy: false, msg: '' };
    async function findInClub(q) {
      q = String(q || '').trim().toLowerCase();
      st2.q = q; st2.found = [];
      if (q.length < 3) { st2.msg = 'Mindestens 3 Buchstaben.'; render(); return; }
      st2.busy = true; st2.msg = 'Suche im Verein …'; render();
      try {
        const c = await SBCUI.loadClub((m) => { st2.msg = m; render(); }, false);
        const seen = new Set();
        for (const p of c.players) {
          if (!String(`${p.name} ${p.fullName || ''}`).toLowerCase().includes(q)) continue;
          const a = A(p.assetId);
          if (seen.has(a)) continue; seen.add(a);
          st2.found.push({ a, n: p.name, r: p.rating, cnt: c.players.filter((x) => A(x.assetId) === a).length });
        }
        st2.msg = st2.found.length ? '' : `„${q}“ nicht in deinem Verein gefunden.`;
      } catch (e) { st2.msg = 'Fehler: ' + e.message; } finally { st2.busy = false; render(); }
    }
    const listeners = [];
    const changed = () => listeners.forEach((f) => { try { f(); } catch (e) { /* */ } });
    function toggle(p) {
      if (!p || p.id == null) return;
      if (has(p.id)) {
        settings.sbcLocked = settings.sbcLocked.filter((x) => String(x.id) !== String(p.id));
        showToast(`☆ ${p.name} nicht mehr geschützt`);
      } else {
        settings.sbcLocked.push({ id: /^\d+$/.test(String(p.id)) ? Number(p.id) : p.id, name: p.name, rating: p.rating === '' || p.rating == null ? null : Number(p.rating) });
        showToast(`⭐ ${p.name} wird behalten – nie zum Verkauf oder für SBCs vorgeschlagen`);
      }
      saveSettings(); changed(); render();
    }
    const btn = (p) => `<button class="fav-b ${has(p.id) ? 'on' : ''}" data-fav="${esc(p.id)}" data-favn="${esc(p.name)}" data-favr="${esc(p.rating ?? '')}" title="Behalten (Favorit)" aria-label="Als Favorit behalten">${has(p.id) ? '⭐' : '☆'}</button>`;
    // ein Klick-Handler für alle ☆-Knöpfe im Tool
    document.addEventListener('click', (e) => {
      const b = e.target.closest && e.target.closest('[data-fav]');
      if (!b) return;
      e.preventDefault(); e.stopPropagation();
      toggle({ id: b.dataset.fav, name: b.dataset.favn, rating: b.dataset.favr });
      b.classList.toggle('on', has(b.dataset.fav)); b.textContent = has(b.dataset.fav) ? '⭐' : '☆';
    }, true);

    let box = null;
    function render() {
      if (!box) return;
      const L = settings.sbcLocked;
      const PA = settings.protAssets;
      box.innerHTML = `<div class="fcpt-sgroup"><h4>🔒 Geschützte Spieler (${PA.length + L.length})</h4>
        <div class="note" style="font-size:12px;color:var(--ink2)">Geschützte Karten nimmt das Tool <b>nirgends</b>: nicht beim Verkaufen/Neu-Einstellen, nicht im Sortierer (Neue Items), kein Schnellverkauf, nicht im SBC-Solver, Diamanten-SBCs oder Verkaufs-Assistenten.</div>
        <div class="pt-h">Ganze Spieler (alle Versionen)</div>
        <div class="by-lst-add"><input type="text" data-pq placeholder="Spielername aus deinem Verein, z. B. Mbappé" value="${esc(st2.q)}"><button class="fcpt-smallbtn" data-pf ${st2.busy ? 'disabled' : ''}>🔍</button></div>
        ${st2.msg ? `<div class="fcpt-stand">${esc(st2.msg)}</div>` : ''}
        ${st2.found.length ? `<div class="ni-list">${st2.found.map((x, i) => `<div class="ni-r"><span class="ni-n"><b>${esc(x.r ?? '')}</b> ${esc(x.n)}<small>${x.cnt}× im Verein</small></span>${protAsset(x.a) ? '<span class="tg-no">🔒 geschützt</span>' : `<button class="fcpt-smallbtn go" data-padd="${i}">🔒 schützen</button>`}</div>`).join('')}</div>` : ''}
        ${PA.length ? `<div class="ni-list">${PA.map((x) => `<div class="ni-r"><span class="ni-n">🔒 <b>${esc(x.r ?? '')}</b> ${esc(x.n)}<small>alle Versionen</small></span><button class="fcpt-smallbtn" data-pdel="${x.a}">Entfernen</button></div>`).join('')}</div>` : '<div class="pt-note">Noch kein ganzer Spieler geschützt.</div>'}
        <div class="pt-h">Einzelne Karten (⭐ / 🔒 markiert)</div>
        ${L.length ? `<div class="ni-list">${L.map((x) => `<div class="ni-r"><span class="ni-n"><b>${esc(x.rating ?? '')}</b> ${esc(x.name)}</span><button class="fcpt-smallbtn" data-favdel="${esc(x.id)}">Entfernen</button></div>`).join('')}</div>` : '<div class="pt-note">Einzelne Karten markierst du mit ☆ in Transferliste, Neue Items, Verkaufs-Assistent oder 🔒 im SBC-Solver.</div>'}
      </div>`;
      const pq = box.querySelector('[data-pq]');
      if (pq) {
        ['keydown', 'keyup', 'keypress'].forEach((ev) => pq.addEventListener(ev, (e) => { e.stopPropagation(); if (ev === 'keydown' && e.key === 'Enter') findInClub(pq.value); }));
      }
      const pf = box.querySelector('[data-pf]'); if (pf) pf.addEventListener('click', (e) => { e.stopPropagation(); findInClub(pq && pq.value); });
      box.querySelectorAll('[data-padd]').forEach((b) => b.addEventListener('click', (e) => {
        e.stopPropagation(); const x = st2.found[+b.dataset.padd]; if (!x || protAsset(x.a)) return;
        settings.protAssets.push({ a: x.a, n: x.n, r: x.r }); saveSettings(); changed(); showToast(`🔒 ${x.n} geschützt – alle Versionen`); render();
      }));
      box.querySelectorAll('[data-pdel]').forEach((b) => b.addEventListener('click', (e) => {
        e.stopPropagation(); settings.protAssets = settings.protAssets.filter((x) => String(x.a) !== b.dataset.pdel); saveSettings(); changed(); render();
      }));
      box.querySelectorAll('[data-favdel]').forEach((b) => b.addEventListener('click', (e) => {
        e.stopPropagation();
        settings.sbcLocked = settings.sbcLocked.filter((x) => String(x.id) !== b.dataset.favdel); saveSettings(); changed(); render();
      }));
    }
    function mount(el) { box = el; render(); }
    return { has, protAsset, toggle, btn, mount, onChange: (f) => listeners.push(f) };
  })();

  // ==================================================================
  // SPERREN-SCHUTZ: zählt Suchen/Gebote/Einstellungen und warnt, bevor EA bremst
  // ==================================================================
  // eslint-disable-next-line no-var
  var GUARD = (() => {
    if (settings.guardOn === undefined) settings.guardOn = true;
    if (settings.guardPerMin === undefined) settings.guardPerMin = 20;
    if (settings.guardPerHour === undefined) settings.guardPerHour = 300;
    if (settings.guardBlock === undefined) settings.guardBlock = true;
    const ev = { search: [], bid: [], list: [], all: [] };
    let lastBlock = null, lastWarn = 0, override = 0;
    const prune = (a, ms) => { const t = Date.now() - ms; while (a.length && a[0] < t) a.shift(); };
    const BLOCK_CODES = [429, 458, 459, 460, 512, 521];

    SBCUI.CAP.hooks.push((url, method, status) => {
      const now = Date.now();
      ev.all.push(now);
      if (/\/transfermarket(\?|$)/.test(url) && method === 'GET') ev.search.push(now);
      if (/\/trade\/\d+\/bid/.test(url)) ev.bid.push(now);
      if (/\/auctionhouse(\?|$)/.test(url) && method === 'POST') ev.list.push(now);
      Object.values(ev).forEach((a) => prune(a, 3600000));
      if (BLOCK_CODES.includes(Number(status)) || (Number(status) === 403 && /\/transfermarket|\/trade\/|\/bid/.test(url))) {
        lastBlock = { t: now, status };
        showToast(`⛔ EA bremst (Code ${status}) – mach jetzt 5–10 Min. Pause, sonst droht eine Markt-Sperre.`, true);
        try { if (typeof WATCH !== 'undefined') WATCH.push(`EA bremst dein Konto (Code ${status}) – Pause machen!`, 'FC27 Sperren-Schutz'); } catch (e) { /* */ }
      }
      const l = level();
      if (settings.guardOn && l.level !== 'ok' && now - lastWarn > 45000) {
        lastWarn = now;
        showToast(l.level === 'red' ? `🛑 ${l.text} – kurz Pause machen!` : `⚠ ${l.text} – etwas langsamer`, l.level === 'red');
      }
    });

    function stats() {
      const now = Date.now();
      const inWin = (a, ms) => a.filter((t) => t > now - ms).length;
      return { sMin: inWin(ev.search, 60000), sHour: ev.search.length, bMin: inWin(ev.bid, 60000), lMin: inWin(ev.list, 60000), allMin: inWin(ev.all, 60000) };
    }
    function level() {
      const s = stats();
      if (lastBlock && Date.now() - lastBlock.t < 10 * 60000) return { level: 'red', text: `EA hat vor ${Math.round((Date.now() - lastBlock.t) / 60000)} Min. gebremst (Code ${lastBlock.status})`, s };
      if (s.sMin >= settings.guardPerMin || s.sHour >= settings.guardPerHour) return { level: 'red', text: `${s.sMin} Suchen/Min · ${s.sHour}/Std`, s };
      if (s.sMin >= settings.guardPerMin * 0.75 || s.sHour >= settings.guardPerHour * 0.8) return { level: 'warn', text: `${s.sMin} Suchen/Min · ${s.sHour}/Std`, s };
      return { level: 'ok', text: `${s.sMin} Suchen/Min · ${s.sHour}/Std`, s };
    }
    // Für Such-/Snipe-Taste: bei Rot einmal anhalten; zweiter Druck innerhalb von 4 Sek. geht trotzdem
    function blocked() {
      if (!settings.guardOn || !settings.guardBlock) return false;
      if (level().level !== 'red') return false;
      if (Date.now() - override < 4000) { override = 0; return false; }
      override = Date.now();
      return true;
    }

    let box = null;
    function render() {
      if (!box) return;
      const l = level();
      box.innerHTML = `<div class="fcpt-sgroup"><h4>🛡 Sperren-Schutz</h4>
        <div class="gd ${l.level}"><b>${l.level === 'ok' ? '🟢 Alles im grünen Bereich' : l.level === 'warn' ? '🟡 Etwas langsamer' : '🔴 Pause empfohlen'}</b><span>${esc(l.text)} · Gebote ${l.s.bMin}/Min · Einstellungen ${l.s.lMin}/Min</span></div>
        <div class="fcpt-set"><span>Schutz aktiv<small>Warnt bei vielen Suchen und wenn EA bremst (inkl. Handy-Push)</small></span><input type="checkbox" class="fcpt-sw" data-gd="on" ${settings.guardOn ? 'checked' : ''}></div>
        <div class="fcpt-set"><span>Such-Tasten bei Rot anhalten<small>Nochmal drücken (innerhalb 4 Sek.) = trotzdem suchen</small></span><input type="checkbox" class="fcpt-sw" data-gd="block" ${settings.guardBlock ? 'checked' : ''}></div>
        <div class="fcpt-set"><span>Grenze Suchen pro Minute</span><input type="number" min="5" max="60" data-gd="min" value="${settings.guardPerMin}"></div>
        <div class="fcpt-set"><span>Grenze Suchen pro Stunde</span><input type="number" min="50" max="2000" step="50" data-gd="hour" value="${settings.guardPerHour}"></div>
        <div class="pt-note">EA nennt keine festen Grenzen – die Werte sind vorsichtige Erfahrungswerte. Gezählt wird nur, was in diesem Tab passiert.</div>
      </div>`;
      const on = (sel, fn) => { const x = box.querySelector(sel); if (x) x.addEventListener('change', (e) => { e.stopPropagation(); fn(x); saveSettings(); render(); }); };
      on('[data-gd="on"]', (x) => { settings.guardOn = x.checked; });
      on('[data-gd="block"]', (x) => { settings.guardBlock = x.checked; });
      on('[data-gd="min"]', (x) => { settings.guardPerMin = Math.max(5, parseInt(x.value, 10) || 20); });
      on('[data-gd="hour"]', (x) => { settings.guardPerHour = Math.max(50, parseInt(x.value, 10) || 300); });
    }
    setInterval(() => { if (box && box.offsetParent !== null) render(); }, 5000);
    function mount(el) { box = el; render(); }
    return { level, stats, blocked, mount };
  })();

  // ==================================================================
  // PACK-AUSWERTUNG: merkt sich, was du aus Packs ziehst
  // ==================================================================
  const PACKS = (() => {
    const KEY = 'fcpt_packs';
    let log2 = GM_getValue(KEY, []);
    const store = GM_getValue('fcpt_packstore', {});   // packId -> { name, coins }
    const names = {};                                  // itemId -> Name (aus „Neue Items“/Verein gelernt)
    const save = () => GM_setValue(KEY, log2.slice(-300));

    function walk(o, fn, d = 0) {
      if (!o || typeof o !== 'object' || d > 7) return;
      if (Array.isArray(o)) { o.forEach((x) => walk(x, fn, d + 1)); return; }
      fn(o); Object.values(o).forEach((v) => walk(v, fn, d + 1));
    }
    SBCUI.CAP.hooks.push((url, method, status, text, body) => {
      if (!text) return;
      // Shop: Pack-Namen und Münzpreise lernen
      if (/\/store\/purchaseGroup/.test(url)) {
        try {
          walk(JSON.parse(text), (o) => {
            if (o.id != null && (o.coins != null || o.price != null)) {
              const nm = o.packName || o.name || o.description || o.localizationKey || store[o.id]?.name || `Pack ${o.id}`;
              store[o.id] = { name: String(nm).replace(/^.*\./, ''), coins: Number(o.coins ?? o.price) || 0 };
            }
          });
          GM_setValue('fcpt_packstore', store);
        } catch (e) { /* */ }
        return;
      }
      // Pack geöffnet = POST auf /purchased/items mit packId
      if (method !== 'POST' || !/\/purchased\/items/.test(url) || !(status >= 200 && status < 300)) return;
      let data, req = {};
      try { data = JSON.parse(text); } catch (e) { return; }
      try { req = typeof body === 'string' ? JSON.parse(body) : body || {}; } catch (e) { /* */ }
      const items = (data && (data.itemList || data.itemData || data.items)) || [];
      if (!Array.isArray(items) || !items.length) return;
      const pk = req.packId ?? req.packID ?? null;
      const info = (pk != null && store[pk]) || {};
      const currency = String(req.currency || (info.coins ? 'COINS' : '')).toUpperCase();
      const its = items.filter((x) => x && x.id != null).map((x) => {
        const fb = x.resourceId != null ? cacheGet(`futbin:${settings.platform}:${x.resourceId}`) : null;
        const pl = x.itemType === 'player', rar = x.rareflag || 0;
        const v = x.untradeable ? 0 : (fb || (pl ? eaAvgValue(x.marketAverage, x.rating, rar, rar > 1, x.marketDataMinPrice) : (x.marketAverage ? Math.round(x.marketAverage * 0.85) : 0)) || 0);
        return { id: x.id, r: x.rating || null, pl, untr: !!x.untradeable, v, qs: x.discardValue || 0, pos: x.preferredPosition };
      });
      log2.push({ t: Date.now(), pk, name: info.name || (pk != null ? `Pack ${pk}` : 'Pack'), cost: currency === 'COINS' ? info.coins || 0 : 0, cur: currency || '?', items: its });
      save();
      const val = its.reduce((a, x) => a + x.v, 0);
      const top = its.filter((x) => x.pl).sort((a, b) => (b.r || 0) - (a.r || 0))[0];
      showToast(`🎁 Pack erfasst: ${its.length} Items · Marktwert ≈ ${fmt(val)}${top ? ` · bester: ${top.r}` : ''}`);
      render();
    });
    function learnNames(list) { (list || []).forEach((x) => { if (x && x.id != null && x.name) names[x.id] = x.name; }); }

    let box = null;
    function render() {
      if (!box) return;
      const L = log2;
      const sum = (f) => L.reduce((a, p) => a + f(p), 0);
      const val = (p) => p.items.reduce((a, x) => a + x.v, 0);
      const coinsSpent = sum((p) => p.cost || 0);
      const coinsPacks = L.filter((p) => p.cost);
      const valPaid = coinsPacks.reduce((a, p) => a + val(p), 0);
      const best = L.flatMap((p) => p.items.map((x) => Object.assign({ t: p.t, pack: p.name }, x))).filter((x) => x.pl).sort((a, b) => (b.v - a.v) || ((b.r || 0) - (a.r || 0))).slice(0, 5);
      const byName = {};
      L.forEach((p) => { const g = byName[p.name] || (byName[p.name] = { n: 0, v: 0, c: 0, top: 0 }); g.n++; g.v += val(p); g.c += p.cost || 0; g.top = Math.max(g.top, ...p.items.map((x) => x.r || 0)); });
      box.innerHTML = `<div class="fcpt-sgroup"><h4>🎁 Pack-Auswertung</h4>
        ${L.length ? `<div class="pt-sum"><div><span>Packs</span><b>${L.length}</b></div><div><span>Münzen bezahlt</span><b>${fmt(coinsSpent)}</b></div><div><span>Wert gezogen</span><b>${fmt(sum(val))}</b></div></div>
          ${coinsPacks.length ? `<div class="pt-note">Gekaufte Packs: ${fmt(coinsSpent)} Münzen → ${fmt(valPaid)} handelbarer Marktwert (<b class="${valPaid >= coinsSpent ? 'fcpt-pos-v' : 'fcpt-neg-v'}">${Math.round(valPaid / Math.max(1, coinsSpent) * 100)} %</b>).</div>` : ''}
          <div class="pt-h">Nach Pack</div>${Object.entries(byName).sort((a, b) => b[1].n - a[1].n).slice(0, 6).map(([n, g]) => `<div class="pt-r"><span>${esc(n)} (${g.n}×)</span><span>Ø ${fmt(Math.round(g.v / g.n))}${g.c ? ` · kostet Ø ${fmt(Math.round(g.c / g.n))}` : ''} · bestes ${g.top || '–'}</span></div>`).join('')}
          ${best.length ? `<div class="pt-h">Beste Ziehungen</div>${best.map((x) => `<div class="pt-r"><span><b>${esc(x.r ?? '')}</b> ${esc(names[x.id] || x.pos || 'Spieler')}${x.untr ? ' <em>NH</em>' : ''}</span><span>${x.v ? fmt(x.v) : 'NH'} · ${new Date(x.t).toLocaleDateString('de-DE')}</span></div>`).join('')}` : ''}
          <div class="pt-note">Wert = Marktwert handelbarer Karten (Futbin, sonst EA-Durchschnitt korrigiert bzw. Schätzung nach Rating – auch Silber/Bronze). Nicht handelbare zählen mit 0.</div>
          <button class="fcpt-smallbtn" data-pk="clear">Auswertung zurücksetzen</button>`
        : '<div class="note" style="font-size:12px;color:var(--ink2)">Noch keine Packs erfasst. Öffne ein Pack in der Web App (dieser Tab) – das Tool merkt sich automatisch Inhalt und Wert.</div>'}
      </div>`;
      const c = box.querySelector('[data-pk="clear"]');
      if (c) c.addEventListener('click', (e) => { e.stopPropagation(); if (confirm('Pack-Auswertung löschen?')) { log2 = []; save(); render(); } });
    }
    function mount(el) { box = el; render(); }
    return { mount, learnNames, count: () => log2.length };
  })();

  // ==================================================================
  // KADER-OPTIMIERER: stärkste Elf mit möglichst hoher Chemie aus deinem Verein
  // (+ optional günstige Upgrades vom Markt). Setzt nichts automatisch ein.
  // ==================================================================
  const SQUADOPT = (() => {
    if (settings.soFormation === undefined) settings.soFormation = '';
    if (settings.soMinChem === undefined) settings.soMinChem = 24;
    let box = null;
    const st = { msg: '', busy: false, res: null, ups: null, active: null };

    const formations = () => {
      const all = Object.assign({}, SBC.FORMATIONS, settings.sbcFormations || {});
      return Object.keys(all).filter((k) => Array.isArray(all[k]) && all[k].length === 11).sort();
    };
    const posOf = (f) => (settings.sbcFormations && settings.sbcFormations[f]) || SBC.FORMATIONS[f] || null;
    const label = (f) => String(f).replace(/^f/, '').replace(/[^0-9]/g, '').split('').join('-');

    async function run() {
      st.busy = true; st.res = null; st.ups = null; st.msg = 'Lade Verein …'; render();
      try {
        const c = await SBCUI.loadClub((m) => { st.msg = m; render(); }, false);
        if (!st.active) st.active = await SBCUI.activeSquadInfo();
        let f = settings.soFormation;
        if (!f && st.active && st.active.formation && posOf(st.active.formation)) f = st.active.formation;
        if (!f || !posOf(f)) f = formations().includes('f4231') ? 'f4231' : 'f442';
        const positions = posOf(f);
        const pool = c.players.filter((p) => !p.storage && !p.unassigned && p.rating)
          .map((p) => Object.assign({}, p, { cost: Math.pow(100 - p.rating, 2) }));   // Ziel: hohe Ratings
        const slots = positions.map((position) => ({ position }));
        const variants = [];
        for (const t of [33, 30, 27, settings.soMinChem]) {
          st.msg = `Suche beste Elf (${label(f)}) mit Chemie ≥ ${t} …`; render();
          await sleep(30);
          const sol = SBC.solve(pool, slots, [{ id: 1, kind: 'CHEMISTRY_POINTS', value: t, scope: 'MIN' }], { timeMs: 2500 });
          if (!sol.error && sol.feasible) variants.push({ t, sol });
          if (variants.length && t <= settings.soMinChem) break;
        }
        if (!variants.length) { st.msg = 'Keine Elf mit genug Chemie gefunden – Mindest-Chemie senken.'; return; }
        // Varianten: höchste Chemie und höchstes Rating (falls verschieden)
        const byChem = variants[0];
        const byRating = [...variants].sort((a, b) => b.sol.ev.ratingRaw - a.sol.ev.ratingRaw || b.sol.ev.chem.total - a.sol.ev.chem.total)[0];
        st.res = { f, positions, pool, list: byRating === byChem ? [byChem] : [byChem, byRating] };
        st.msg = '';
      } catch (e) { st.msg = 'Fehler: ' + e.message; } finally { st.busy = false; render(); }
    }

    // Upgrades: Konzept-Spieler gleicher Position, besser bewertet, gleiche Liga oder Nation (Chemie bleibt ähnlich)
    async function upgrades() {
      const r = st.res && st.res.list[0];
      if (!r) return;
      st.busy = true; st.msg = 'Lade Marktspieler (einmal pro Sitzung, ca. 1–2 Min.) …'; render();
      try {
        if (typeof RATINGS !== 'undefined' && !RATINGS.get()) { try { await RATINGS.load(); } catch (e) { /* */ } }
        const con = await SBCUI.loadConcepts((m) => { st.msg = m; render(); });
        const out = [];
        r.sol.players.forEach((cur, i) => {
          if (!cur) return;
          const pos = st.res.positions[i];
          let best = null;
          for (const p of con.players) {
            if (p.rating <= cur.rating || !(p.positions || []).includes(pos)) continue;
            if (p.leagueId !== cur.leagueId && p.nationId !== cur.nationId) continue;
            SBCUI.conceptPrice(p);
            const gain = p.rating - cur.rating;
            const per = p.value / gain;
            if (!best || per < best.per) best = { p, gain, per, pos, cur };
          }
          if (best) out.push(best);
        });
        out.sort((a, b) => a.per - b.per);
        st.ups = out.slice(0, 6);
        st.msg = out.length ? '' : 'Keine passenden Upgrades gefunden.';
      } catch (e) { st.msg = 'Fehler: ' + e.message; } finally { st.busy = false; render(); }
    }

    function solHtml(v, i) {
      const ev = v.sol.ev;
      const rows = v.sol.players.map((p, k) => p ? `<div class="so-r"><span class="so-p">${esc(st.res.positions[k])}</span><span class="so-n"><b>${esc(p.rating)}</b> ${esc(p.name)}${p.untradeable ? ' <em>NH</em>' : ''}</span><span class="ch ch${ev.chem.per[k]}">${ev.chem.per[k]}</span></div>` : '').join('');
      return `<div class="so-v"><div class="so-h"><b>${i === 0 ? 'Beste Chemie' : 'Bestes Rating'}</b><span>Rating <b>${ev.rating}</b> · Chemie <b>${ev.chem.total}</b>/33</span></div>${rows}</div>`;
    }

    function render() {
      if (!box) return;
      const fs = formations();
      const cur = settings.soFormation;
      box.innerHTML = `<div class="fcpt-sgroup"><h4>⚽ Kader-Optimierer</h4>
        <div class="note" style="font-size:12px;color:var(--ink2)">Baut aus deinem Verein die stärkste Elf mit möglichst hoher Chemie. Setzt nichts ein – du stellst die Mannschaft in der Web App selbst auf.</div>
        <div class="fcpt-set"><span>Formation${st.active && st.active.formation ? `<small>Aktive Mannschaft: ${esc(label(st.active.formation))}</small>` : ''}</span>
          <select data-so="f"><option value="">Automatisch${st.active && st.active.formation && posOf(st.active.formation) ? ' (wie aktive)' : ''}</option>${fs.map((f) => `<option value="${f}" ${cur === f ? 'selected' : ''}>${esc(label(f))}</option>`).join('')}</select></div>
        <div class="fcpt-set"><span>Mindest-Chemie<small>Für die Variante „Bestes Rating“</small></span><input type="number" min="0" max="33" data-so="c" value="${settings.soMinChem}"></div>
        <button class="fcpt-bigbtn" data-so="run" ${st.busy ? 'disabled' : ''}>⚽ Beste Elf berechnen</button>
        ${st.msg ? `<div class="fcpt-stand">${esc(st.msg)}</div>` : ''}
        ${st.res ? `<div class="pt-note">Formation ${esc(label(st.res.f))} · aus ${fmt(st.res.pool.length)} Spielern</div>${st.res.list.map(solHtml).join('')}
          <button class="fcpt-smallbtn" data-so="ups" ${st.busy ? 'disabled' : ''}>💡 Günstige Upgrades vom Markt suchen</button>` : ''}
        ${st.ups && st.ups.length ? `<div class="pt-h">Günstigste Upgrades (Chemie bleibt ähnlich)</div>${st.ups.map((u) => `<div class="pt-r"><span>${esc(u.pos)}: ${esc(u.cur.rating)} ${esc(u.cur.name)} → <b>${esc(u.p.rating)} ${esc(u.p.name)}</b></span><span>+${u.gain} · ≈ ${fmt(Math.round(u.p.value))}</span></div>`).join('')}
          <div class="pt-note">Preise teils geschätzt (Futbin, günstigste Karte je Rating) – vor dem Kauf prüfen.</div>` : ''}
      </div>`;
      const on = (sel, ev, fn) => { const x = box.querySelector(sel); if (x) x.addEventListener(ev, (e) => { e.stopPropagation(); fn(x); }); };
      on('[data-so="f"]', 'change', (x) => { settings.soFormation = x.value; saveSettings(); });
      on('[data-so="c"]', 'change', (x) => { settings.soMinChem = Math.max(0, Math.min(33, parseInt(x.value, 10) || 0)); saveSettings(); });
      on('[data-so="run"]', 'click', () => run());
      on('[data-so="ups"]', 'click', () => upgrades());
    }
    function mount(el) { box = el; render(); }
    return { mount };
  })();

  // ==================================================================
  // TRANSFERZIELE-MANAGER: deine Gebote im Blick – überboten? lohnt Nachbieten?
  // Geboten wird nur, wenn du auf „Nachbieten“ klickst.
  // ==================================================================
  const TARGETS = (() => {
    if (settings.tgMinProfit === undefined) settings.tgMinProfit = 200;
    if (settings.tgAuto === undefined) settings.tgAuto = false;
    if (settings.tgWatch === undefined) settings.tgWatch = true;   // eigene Gebote überwachen (nur Transferziele lesen, nie selbst bieten)
    if (!settings.tgLimits || typeof settings.tgLimits !== 'object') settings.tgLimits = {};   // tradeId -> {l: Limit, t: Zeit}
    let box = null, timer = null;
    const st = { list: null, msg: '', busy: false, prev: {}, alerts: [], aTids: new Set(), watchUntil: 0, lastLoad: 0 };
    let actx = null;
    function tone() {
      try {
        actx = actx || new (W.AudioContext || W.webkitAudioContext)();
        const o = actx.createOscillator(), g = actx.createGain();
        o.type = 'triangle'; o.frequency.value = 660; g.gain.value = 0.09;
        o.connect(g); g.connect(actx.destination); o.start();
        o.frequency.setValueAtTime(440, actx.currentTime + 0.12); o.frequency.setValueAtTime(660, actx.currentTime + 0.24);
        o.stop(actx.currentTime + 0.36);
      } catch (e) { /* */ }
    }
    const limitOf = (tid, maxBid) => { const x = settings.tgLimits[tid]; return x && x.l ? x.l : maxBid; };
    // Gebot aus „Kaufen & Bieten“ merken: Limit + Überwachung starten
    function track(tid, limit) {
      if (tid == null) return;
      if (limit) settings.tgLimits[tid] = { l: limit, t: Date.now() };
      const now = Date.now();
      for (const k of Object.keys(settings.tgLimits)) if (now - (settings.tgLimits[k].t || 0) > 2 * 86400000) delete settings.tgLimits[k];
      saveSettings();
      st.watchUntil = Date.now() + 70 * 60000;
      st.prev[tid] = 'lead';
      setTimeout(() => load(true), 4000);
    }
    const obs = (o, ms = 12000) => new Promise((resolve, reject) => {
      if (!o || typeof o.observe !== 'function') return reject(new Error('Keine EA-Antwort'));
      const sub = {};
      const t = setTimeout(() => reject(new Error('Zeitüberschreitung bei EA')), ms);
      o.observe(sub, (ob, ev) => { clearTimeout(t); try { ob.unobserve(sub); } catch (e) { /* */ } resolve(ev || {}); });
    });
    const nextBid = (cur, start) => (cur ? cur + stepFor(cur) : start || 150);

    function row(ent) {
      const p = mapItem(ent);
      if (!p) return null;
      let a = {};
      try { a = ent.getAuctionData ? ent.getAuctionData() : ent._auction || {}; } catch (e) { /* */ }
      const bidState = String(a.bidState || '').toLowerCase();
      const trade = String(a.tradeState || '').toLowerCase();
      const lead = bidState === 'highest';
      const status = trade === 'closed' ? (lead ? 'won' : 'lost') : trade === 'expired' ? (lead ? 'won' : 'lost') : lead ? 'lead' : bidState === 'outbid' ? 'outbid' : 'watch';
      const market = p.isPlayer ? (marketPrice(p.resourceId) || cacheGet(`futbin:${settings.platform}:${p.resourceId}`) || null) : null;
      const maxBid = market ? Math.floor((afterTax(market) - settings.tgMinProfit) / stepFor(market)) * stepFor(market) : null;
      const nb = nextBid(a.currentBid, a.startingBid);
      const tid = a.tradeId;
      const limit = limitOf(tid, maxBid), own = !!(settings.tgLimits[tid] && settings.tgLimits[tid].l);
      return { ent, p, status, tid, cur: a.currentBid || 0, bin: a.buyNowPrice, exp: a.expires, endAt: Date.now() + (a.expires || 0) * 1000, market, maxBid, limit, own, nb, worth: limit != null && nb <= limit };
    }

    async function load(quiet) {
      const S = W.services && W.services.Item;
      if (!S || typeof S.requestWatchedItems !== 'function') { st.msg = 'EA-Funktion für Transferziele nicht gefunden.'; render(); return; }
      if (!quiet) { st.busy = true; st.msg = 'Lade Transferziele …'; render(); }
      try {
        const ev = await obs(S.requestWatchedItems());
        const items = (ev.response || ev.data || {}).items || [];
        st.list = items.map(row).filter(Boolean);
        const order = { outbid: 0, lead: 1, watch: 2, won: 3, lost: 4 };
        st.list.sort((a, b) => order[a.status] - order[b.status] || (a.exp || 0) - (b.exp || 0));
        st.msg = st.list.length ? '' : 'Keine Transferziele.';
        st.lastLoad = Date.now();
        // Überboten erkennen (vorher führend / gerade selbst geboten -> jetzt überboten)
        const fresh = [];
        st.list.forEach((r) => {
          const was = st.prev[r.tid];
          if (r.status === 'outbid' && was && was !== 'outbid') fresh.push(r);
          if (r.status === 'won' && (was === 'lead' || was === 'outbid') && settings.tgWatch) { showToast(`🏆 Gewonnen: ${r.p.name} für ${fmt(r.cur)} – liegt in „Nicht zugewiesen“ bzw. Transferzielen`); try { if (typeof WATCH !== 'undefined' && document.visibilityState !== 'visible') WATCH.push(`Gewonnen: ${r.p.name} für ${fmt(r.cur)}`, 'FC27 Gebote'); } catch (e) { /* */ } }
          if (r.status === 'lost' && was === 'outbid' && settings.tgWatch) showToast(`Auktion verloren: ${r.p.name} (${fmt(r.cur)})`, true);
          st.prev[r.tid] = r.status;
        });
        fresh.forEach((r) => st.aTids.add(r.tid));
        st.list.forEach((r) => { if (r.status !== 'outbid') st.aTids.delete(r.tid); });
        st.alerts = st.list.filter((r) => st.aTids.has(r.tid) && r.endAt > Date.now());
        if (fresh.length && settings.tgWatch) {
          const r0 = fresh[0];
          tone(); try { if (navigator.vibrate) navigator.vibrate([120, 80, 120]); } catch (e) { /* */ }
          showToast(`🔔 Überboten: ${r0.p.name} (jetzt ${fmt(r0.cur)})${r0.worth ? ` – nachbieten ${fmt(r0.nb)}, dein Limit ${fmt(r0.limit)}` : ' – über deinem Limit'}`, !r0.worth);
          try { if (typeof WATCH !== 'undefined' && document.visibilityState !== 'visible') WATCH.push(`Überboten: ${r0.p.name} – jetzt ${fmt(r0.cur)}`, 'FC27 Gebote'); } catch (e) { /* */ }
        }
        if (st.list.some((r) => (r.status === 'lead' || r.status === 'outbid') && r.endAt > Date.now())) st.watchUntil = Math.max(st.watchUntil, Date.now() + 5 * 60000);
        try { if (typeof BUY !== 'undefined' && BUY.render) BUY.render(); } catch (e) { /* */ }
        // fehlende Futbin-Preise nachladen (gedrosselt)
        st.list.filter((r) => r.p.isPlayer && !r.market).slice(0, 8).forEach((r) => {
          getPrice('futbin', r.p).then(() => { const n = row(r.ent); if (n) Object.assign(r, n); render(); }).catch(() => {});
        });
      } catch (e) { st.msg = 'Fehler: ' + e.message; } finally { st.busy = false; render(); }
    }

    // gültiges Gebot auf EA-Preisstufe abrunden
    const floorStep = (v) => { const s0 = stepFor(v); return Math.floor(v / s0) * s0; };
    // Sprung-Gebot: statt +1 Schritt direkt ein höheres Gebot (Mitte bis Limit oder Limit selbst)
    function jumpOf(r, how) {
      if (r.limit == null || r.limit <= r.nb) return null;
      const v = how === 'limit' ? floorStep(r.limit) : floorStep(r.nb + (r.limit - r.nb) / 2);
      return v > r.nb ? Math.min(v, floorStep(r.limit)) : null;
    }
    async function bid(i, amount) {
      const r = st.list[i];
      if (!r || r.busy) return;
      const amt = amount && amount >= r.nb ? amount : r.nb;
      if (r.limit != null && amt > r.limit) { showToast(`${r.p.name}: ${fmt(amt)} liegt über deinem Limit ${fmt(r.limit)} – nicht geboten.`, true); return; }
      if ((SBCUI.userCoins() ?? Infinity) < amt) { showToast(`Nicht genug Münzen für ${fmt(amt)}.`, true); return; }
      st.alerts = st.alerts.filter((x) => x.tid !== r.tid); st.aTids.delete(r.tid);
      const S = W.services.Item;
      r.busy = true; render();
      try {
        const ev = await obs(S.bid(r.ent, amt));
        showToast(ev && ev.success === false ? `Gebot abgelehnt (${ev.status || '?'})` : `✓ ${r.p.name}: ${fmt(amt)} geboten`, ev && ev.success === false);
        if (!(ev && ev.success === false)) { st.prev[r.tid] = 'lead'; st.watchUntil = Date.now() + 70 * 60000; }
      } catch (e) { showToast('Gebot fehlgeschlagen: ' + e.message, true); }
      r.busy = false;
      await load(true);
    }

    const LBL = { outbid: ['Überboten', 'bad'], lead: ['Führend', 'good'], watch: ['Beobachtet', ''], won: ['Gewonnen', 'good'], lost: ['Verloren', 'mid'] };
    function render() {
      if (!box) return;
      const L = st.list || [];
      const cnt = (s) => L.filter((r) => r.status === s).length;
      box.innerHTML = `<div class="fcpt-sgroup"><h4>🎯 Meine Gebote</h4>
        <div class="note" style="font-size:12px;color:var(--ink2)">Deine Gebote: wo du überboten wurdest und bis wohin Nachbieten noch Profit bringt (Futbin-Preis nach Steuer minus Mindest-Profit).</div>
        <div class="fcpt-set"><span>Mindest-Profit beim Weiterverkauf</span><input type="number" min="0" step="50" data-tg="min" value="${settings.tgMinProfit}"></div>
        <div class="fcpt-set"><span>Überboten-Alarm<small>Nach einem Gebot prüft das Tool alle 15 Sek. deine Transferziele (nur lesen) und meldet sich mit Ton, wenn du überboten wirst</small></span><input type="checkbox" class="fcpt-sw" data-tg="watch" ${settings.tgWatch ? 'checked' : ''}></div>
        <div class="fcpt-set"><span>Alle 20 Sek. aktualisieren<small>Nur solange dieser Bereich offen ist</small></span><input type="checkbox" class="fcpt-sw" data-tg="auto" ${settings.tgAuto ? 'checked' : ''}></div>
        <button class="fcpt-bigbtn" data-tg="load" ${st.busy ? 'disabled' : ''}>🎯 Transferziele laden</button>
        ${st.msg ? `<div class="fcpt-stand">${esc(st.msg)}</div>` : ''}
        ${L.length ? `<div class="ni-sum"><span>${cnt('outbid')}× überboten</span><span>${cnt('lead')}× führend</span><span>${cnt('won')}× gewonnen</span></div>
        <div class="ni-list">${L.map((r, i) => `<div class="ni-r tg-${r.status}">
          <span class="ni-n"><b>${esc(r.p.rating ?? '')}</b> ${esc(r.p.name)} <span class="trel ${LBL[r.status][1]}">${LBL[r.status][0]}</span>
            <small>Gebot ${fmt(r.cur)}${r.bin ? ` · SK ${fmt(r.bin)}` : ''}${r.market ? ` · Futbin ${fmt(r.market)}` : ''}${r.limit != null ? ` · ${r.own ? 'dein Limit' : 'lohnt bis'} <b>${fmt(r.limit)}</b>` : ''}${r.status === 'outbid' || r.status === 'lead' || r.status === 'watch' ? ` · ${fmtTime(r.exp)}` : ''}</small></span>
          ${r.status === 'outbid' || r.status === 'watch' ? (r.worth ? `<button class="fcpt-smallbtn go" data-tg-bid="${i}" ${r.busy ? 'disabled' : ''}>Bieten ${fmt(r.nb)}</button>${jumpOf(r, 'limit') ? `<button class="fcpt-smallbtn" data-tg-jump="${i}" title="Direkt bis zu deinem Limit bieten">⤒ ${fmt(jumpOf(r, 'limit'))}</button>` : ''}` : `<span class="tg-no">${r.limit != null ? (r.own ? 'über deinem Limit' : 'lohnt nicht mehr') : 'Preis fehlt'}</span>`) : ''}
        </div>`).join('')}</div>` : ''}
      </div>`;
      const on = (sel, ev, fn) => box.querySelectorAll(sel).forEach((x) => x.addEventListener(ev, (e) => { e.stopPropagation(); fn(x); }));
      on('[data-tg="load"]', 'click', () => load());
      on('[data-tg="min"]', 'change', (x) => { settings.tgMinProfit = Math.max(0, parseInt(x.value, 10) || 0); saveSettings(); if (st.list) { st.list = st.list.map((r) => row(r.ent) || r); render(); } });
      on('[data-tg="auto"]', 'change', (x) => { settings.tgAuto = x.checked; saveSettings(); });
      on('[data-tg="watch"]', 'change', (x) => { settings.tgWatch = x.checked; saveSettings(); });
      on('[data-tg-bid]', 'click', (x) => bid(+x.dataset.tgBid));
      on('[data-tg-jump]', 'click', (x) => { const r = st.list[+x.dataset.tgJump]; if (r) bid(+x.dataset.tgJump, jumpOf(r, 'limit')); });
    }

    timer = setInterval(() => {
      if (!settings.tgAuto || !box || !st.list || st.busy || document.visibilityState !== 'visible') return;
      const visible = box.offsetParent !== null && panel.classList.contains('open');
      if (visible) load(true);
    }, 20000);

    // Überwachung eigener Gebote: nur solange Gebote laufen, Tab sichtbar ist und höchstens alle 15 Sek.
    setInterval(() => {
      if (!settings.tgWatch || st.busy || Date.now() > st.watchUntil || document.visibilityState !== 'visible') return;
      if (Date.now() - st.lastLoad < 14000) return;
      load(true);
    }, 3000);
    // Für „Kaufen & Bieten“: aktuelle Überboten-Meldung (noch laufend)
    function alert() {
      st.alerts = st.alerts.filter((r) => r.endAt > Date.now() && r.status === 'outbid');
      return st.alerts[0] || null;
    }
    function alerts() { alert(); return st.alerts.slice(0, 3); }
    // tid = welche Auktion (leer = erste Meldung) · how: 'step' | 'half' | 'limit'
    function rebid(tid, how) {
      const a = tid != null ? st.alerts.find((x) => String(x.tid) === String(tid)) : alert();
      if (!a) return false;
      const i = st.list.indexOf(a); if (i < 0) return false;
      bid(i, how && how !== 'step' ? jumpOf(a, how) : null);
      return true;
    }
    function dismiss(tid) { const a = tid != null ? st.alerts.find((x) => String(x.tid) === String(tid)) : alert(); if (a) { st.alerts = st.alerts.filter((x) => x !== a); st.aTids.delete(a.tid); } }
    // Überblick für „Kaufen & Bieten“
    function summary() {
      const L = (st.list || []).filter((r) => r.endAt > Date.now() || r.status === 'won');
      const lead = L.filter((r) => r.status === 'lead'), out = L.filter((r) => r.status === 'outbid'), won = L.filter((r) => r.status === 'won');
      return { lead: lead.length, outbid: out.length, won: won.length, tied: lead.reduce((a, r) => a + (r.cur || 0), 0), next: lead.concat(out).sort((a, b) => a.endAt - b.endAt)[0] || null, loaded: !!st.list };
    }
    function mount(el) { box = el; render(); }
    return { mount, reload: () => load(true), track, alert, alerts, rebid, dismiss, summary, jumpOf };
  })();

  // ==================================================================
  // EVOLUTIONS-HELFER: welche Vereinsspieler passen in welche Evolution?
  // Liest nur mit (Netzwerk + EA-Objekte), startet/bezahlt keine Evolution.
  // ==================================================================
  // eslint-disable-next-line no-var
  var EVO = (() => {
    const KEY = 'fcpt_evo';
    const saved = GM_getValue(KEY, null);   // { t, evos }
    const st = { evos: saved ? saved.evos : [], t: saved ? saved.t : 0, urls: [], msg: '', busy: false, open: null, res: {}, eligCap: {}, svcInfo: null };
    let box = null;

    // ---------- Hilfen ----------
    const obsOnce = (obs, ms = 10000) => new Promise((resolve, reject) => {
      if (!obs || typeof obs.observe !== 'function') { resolve(obs); return; }
      const t = setTimeout(() => reject(new Error('Zeitüberschreitung')), ms);
      const ctx = {};
      obs.observe(ctx, (o, ev) => { clearTimeout(t); try { o.unobserve(ctx); } catch (e) { /* */ } resolve(ev); });
    });
    const plain = (o) => { try { return JSON.parse(JSON.stringify(o, (k, v) => (k.startsWith('_') && k.length > 1 && typeof v === 'function' ? undefined : v))); } catch (e) { return null; } };
    const pick = (o, re) => { for (const k of Object.keys(o || {})) if (re.test(k)) return o[k]; return undefined; };
    const enumOf = (re) => { for (const k of Object.keys(W)) { if (!re.test(k)) continue; const v = W[k]; if (v && typeof v === 'object' && !Array.isArray(v)) return v; } return null; };
    function keyNameOf(n) {
      const E = enumOf(/^(Academy|Evolution).*Eligib.*Key$/i) || enumOf(/^(Academy|Evolution).*(Key|Requirement)/i);
      if (E) { if (typeof E[n] === 'string') return E[n]; const hit = Object.keys(E).find((k) => E[k] === n); if (hit) return hit; }
      return (typeof SBC !== 'undefined' && SBC.KEY_FALLBACK && SBC.KEY_FALLBACK[n]) || `KEY_${n}`;
    }

    // ---------- Evolutionen in beliebigem JSON erkennen ----------
    const isEvoObj = (o) => o && typeof o === 'object' && !Array.isArray(o)
      && (o.slotId != null || o.academySlotId != null || o.id != null)
      && typeof (o.slotName || o.name || o.title || o.displayName) === 'string'
      && Object.keys(o).some((k) => /elig|requir|criteria|levels|award|upgrade/i.test(k));
    function findEvos(data, out = [], depth = 0) {
      if (!data || typeof data !== 'object' || depth > 7) return out;
      if (Array.isArray(data)) { data.forEach((x) => findEvos(x, out, depth + 1)); return out; }
      if (isEvoObj(data)) { out.push(data); return out; }
      Object.values(data).forEach((v) => findEvos(v, out, depth + 1));
      return out;
    }
    // Anforderungen in eine einheitliche Form bringen: { key, scope, values, raw }
    function normReqs(o) {
      const arr = [];
      const src = pick(o, /^(eligibility|elgReq|requirements|eligibilityRequirements|criteria)/i);
      const walk = (x) => {
        if (!x) return;
        if (Array.isArray(x)) { x.forEach(walk); return; }
        if (typeof x !== 'object') return;
        const k = x.type ?? x.eligibilityKey ?? x.key ?? x.attribute ?? x.requirementType ?? x.name;
        const v = x.eligibilityValue ?? x.value ?? x.values ?? x.eligibilityValues ?? x.threshold;
        if (k != null && v != null && typeof v !== 'object' || (k != null && Array.isArray(v))) {
          arr.push({ key: typeof k === 'number' ? keyNameOf(k) : String(k), slot: x.eligibilitySlot ?? x.slot ?? null, scope: x.scope ?? x.eligibilityScope ?? null, values: Array.isArray(v) ? v : [v], raw: x });
        } else Object.values(x).forEach(walk);
      };
      walk(src);
      // SBC-ähnliches Format: SCOPE-Einträge im selben Slot anwenden
      const scopeBySlot = {};
      arr.filter((r) => /^SCOPE$/i.test(r.key)).forEach((r) => { scopeBySlot[r.slot] = r.values[0]; });
      return arr.filter((r) => !/^SCOPE$/i.test(r.key)).map((r) => Object.assign(r, { scope: r.scope ?? scopeBySlot[r.slot] ?? null }));
    }
    function normUpgrades(o) {
      const out = [];
      const src = pick(o, /^(levels|awards|upgrades|rewards|boosts)/i);
      const walk = (x, lvl) => {
        if (!x) return;
        if (Array.isArray(x)) { x.forEach((y, i) => walk(y, lvl ?? (y && (y.level ?? y.levelId)) ?? i + 1)); return; }
        if (typeof x !== 'object') return;
        const k = x.statType ?? x.attribute ?? x.stat ?? x.awardType ?? x.type;
        const v = x.value ?? x.boost ?? x.amount;
        if (k != null && typeof v === 'number') out.push({ lvl, key: String(k), v });
        else Object.values(x).forEach((y) => walk(y, lvl));
      };
      walk(src);
      return out;
    }
    function toEvo(o) {
      const id = o.slotId ?? o.academySlotId ?? o.id;
      const end = o.endTime ?? o.expiryTime ?? o.endDate ?? o.expires ?? null;
      const cost = o.coinCost ?? o.coins ?? o.price ?? (o.cost && typeof o.cost === 'object' ? o.cost.coins : o.cost) ?? null;
      const pts = o.pointsCost ?? o.points ?? (o.cost && typeof o.cost === 'object' ? o.cost.points : null) ?? null;
      return { id, name: o.slotName || o.name || o.title || o.displayName, end, cost, pts, status: o.status ?? o.slotStatus ?? null, reqs: normReqs(o), ups: normUpgrades(o), keys: Object.keys(o).slice(0, 40) };
    }
    function addEvos(list, from) {
      if (!list.length) return false;
      const by = new Map(st.evos.map((e) => [String(e.id), e]));
      list.map(toEvo).forEach((e) => { e.from = from; by.set(String(e.id), e); });
      st.evos = [...by.values()];
      st.t = Date.now();
      GM_setValue(KEY, { t: st.t, evos: st.evos.slice(0, 60) });
      return true;
    }

    // ---------- 1) Mitlesen: alles mit „academy“/„evolution“ in der Adresse ----------
    SBCUI.CAP.hooks.push((url, method, status, text) => {
      if (!/academy|evolution/i.test(url) || status !== 200 || !text) return;
      st.urls.push(`${method} ${url.replace(/^https?:\/\/[^/]+/, '').slice(0, 90)}`); if (st.urls.length > 12) st.urls.shift();
      let j; try { j = JSON.parse(text); } catch (e) { return; }
      if (addEvos(findEvos(j), 'Netz')) render();
      // Liste geeigneter Spieler zu einer Evolution? (z. B. …/slot/123/… mit itemData)
      const items = (j && (j.itemData || j.items || (j.data && j.data.items))) || null;
      const m = url.match(/(?:slot|evolution)s?\/(\d+)/i);
      if (Array.isArray(items) && m) { st.eligCap[m[1]] = items.map((x) => x.id).filter((x) => x != null); render(); }
    });

    // ---------- 2) EA-Objekte/Service direkt fragen (falls vorhanden) ----------
    function services() {
      const S = W.services || {};
      return Object.keys(S).filter((k) => /academy|evolution/i.test(k)).map((k) => [k, S[k]]);
    }
    function discover() {
      const svc = services().map(([k, s]) => {
        const ms = new Set();
        let o = s; for (let i = 0; o && i < 3; i++, o = Object.getPrototypeOf(o)) Object.getOwnPropertyNames(o).forEach((n) => { try { if (typeof s[n] === 'function') ms.add(n); } catch (e) { /* */ } });
        return { k, methods: [...ms].filter((n) => n !== 'constructor').slice(0, 40), repo: s && s.repository ? Object.keys(s.repository).slice(0, 20) : null };
      });
      const globals = Object.keys(W).filter((k) => /academy|evolution/i.test(k)).slice(0, 30).map((k) => {
        const v = W[k];
        const pm = v && v.prototype ? Object.getOwnPropertyNames(v.prototype).filter((n) => /elig|requir|valid|check|can/i.test(n)).slice(0, 12) : null;
        return pm && pm.length ? `${k}(${pm.join(',')})` : k;
      });
      return { svc, globals };
    }
    async function loadFromService() {
      let found = false;
      for (const [k, s] of services()) {
        // a) bereits geladene Daten im Repository
        try { if (s.repository) { const p = plain(s.repository); if (addEvos(findEvos(p), `${k}.repository`)) found = true; } } catch (e) { /* */ }
        // b) Methoden ohne Parameter, die nach „hub/slots“ klingen
        const names = [];
        let o = s; for (let i = 0; o && i < 3; i++, o = Object.getPrototypeOf(o)) Object.getOwnPropertyNames(o).forEach((n) => { if (/^(request|get|load|fetch).*(hub|slots?|academ|evolution)/i.test(n)) names.push(n); });
        for (const n of [...new Set(names)].slice(0, 4)) {
          try {
            if (typeof s[n] !== 'function' || s[n].length > 1) continue;
            const ev = await obsOnce(s[n].call(s));
            const p = plain(ev && (ev.response || ev.data || ev));
            if (addEvos(findEvos(p), `${k}.${n}`)) found = true;
            // Entitäten mit Prüf-Methode merken
            const ents = ev && (ev.response || ev.data);
            if (ents) st.svcRaw = ents;
          } catch (e) { log('Evo', n, e); }
          await sleep(400);
        }
      }
      return found;
    }

    // ---------- 3) Spieler prüfen ----------
    const STAT_IDX = { PAC: 0, PACE: 0, SHO: 1, SHOOTING: 1, PAS: 2, PASSING: 2, DRI: 3, DRIBBLING: 3, DEF: 4, DEFENDING: 4, PHY: 5, PHYSICAL: 5, PHYSICALITY: 5 };
    function checkReq(r, p, raw) {
      const K = r.key.toUpperCase();
      const v = r.values.map(Number);
      const sc = String(r.scope ?? '').toUpperCase();
      const isMax = sc === '1' || sc === 'MAX' || /MAX/.test(K), isExact = sc === '2' || sc === 'EXACT' || /EXACT/.test(K);
      const cmp = (x) => (x == null ? null : isExact ? v.includes(x) : isMax ? x <= v[0] : x >= v[0]);
      if (/OVR|OVERALL|RATING/.test(K) && !/TEAM/.test(K)) return cmp(p.rating);
      if (/POSITION/.test(K)) { const want = r.values.map((x) => SBC.normPos(x)); return p.positions.some((x) => want.includes(x)); }
      if (/RARITY/.test(K)) return v.includes(Number(p.rarity));
      if (/NATION/.test(K)) return v.includes(Number(p.nationId));
      if (/LEAGUE/.test(K)) return v.includes(Number(p.leagueId));
      if (/CLUB_ID|TEAM_ID/.test(K)) return v.includes(Number(p.clubId));
      if (/TRADAB|UNTRADE/.test(K)) return true;   // Evolutionen verlangen meist nicht handelbar – EA prüft selbst
      if (/PLAYSTYLE.*PLUS|TRAIT.*PLUS/.test(K)) { const n = Array.isArray(raw.iconTraits) ? raw.iconTraits.length : null; return n == null ? null : cmp(n); }
      if (/SKILL/.test(K)) return cmp(raw.skillmoves != null ? raw.skillmoves + 1 : null);
      if (/WEAK|WEAKFOOT/.test(K)) return cmp(raw.weakfootabilitytypecode ?? null);
      const s = Object.keys(STAT_IDX).find((x) => K.includes(x));
      if (s && Array.isArray(raw.attributeArray)) return cmp(raw.attributeArray[STAT_IDX[s]]);
      return null;   // unbekannt -> nicht geprüft
    }
    const reqText = (r) => {
      const sc = String(r.scope ?? '').toUpperCase();
      const op = sc === '1' || sc === 'MAX' || /MAX/i.test(r.key) ? '≤' : sc === '2' || sc === 'EXACT' ? '=' : (sc === '0' || sc === 'MIN' || /MIN/i.test(r.key) ? '≥' : '');
      return `${r.key.replace(/^PLAYER_|_/g, (m) => (m === '_' ? ' ' : '')).toLowerCase()} ${op} ${r.values.slice(0, 6).join(', ')}`;
    };

    async function candidates(evo) {
      st.busy = true; st.msg = 'Lade Verein …'; render();
      try {
        const c = await SBCUI.loadClub((m) => { st.msg = m; render(); }, false);
        const capIds = st.eligCap[String(evo.id)];
        let pool = c.players.filter((p) => !p.unassigned);
        let mode = 'geprüft';
        if (capIds && capIds.length) { const S = new Set(capIds.map(String)); pool = pool.filter((p) => S.has(String(p.id))); mode = 'von EA'; }
        const rows = [];
        for (const p of pool) {
          const raw = SBCUI.CAP.raw.get(p.id) || {};
          let ok = true, unk = 0;
          if (mode !== 'von EA') for (const r of evo.reqs) { const x = checkReq(r, p, raw); if (x === false) { ok = false; break; } if (x == null) unk++; }
          if (ok) rows.push({ p, unk });
        }
        rows.sort((a, b) => (b.p.untradeable - a.p.untradeable) || (a.unk - b.unk) || (b.p.rating - a.p.rating) || (a.p.value - b.p.value));
        const unknownReqs = evo.reqs.filter((r) => rows.length && rows.every((x) => checkReq(r, x.p, SBCUI.CAP.raw.get(x.p.id) || {}) == null));
        st.res[evo.id] = { rows: rows.slice(0, 25), total: rows.length, mode, unknownReqs };
        st.msg = '';
      } catch (e) { st.msg = 'Fehler: ' + e.message; } finally { st.busy = false; render(); }
    }

    async function refresh() {
      st.busy = true; st.msg = 'Suche Evolutionen …'; render();
      try {
        const ok = await loadFromService();
        st.msg = ok ? '' : 'Keine Evolutionen gefunden. Öffne in der Web App einmal „Evolutionen“ – das Tool liest dann automatisch mit.';
      } catch (e) { st.msg = 'Fehler: ' + e.message; } finally { st.busy = false; render(); }
    }

    // ---------- Oberfläche ----------
    const endText = (e) => { if (!e) return ''; const t = e > 1e12 ? e : e > 1e9 ? e * 1000 : Date.now() + e * 1000; const d = Math.round((t - Date.now()) / 36e5); return d > 48 ? `noch ${Math.round(d / 24)} Tage` : d > 0 ? `noch ${d} Std.` : ''; };
    function evoHtml(e) {
      const open = st.open === String(e.id);
      const r = st.res[e.id];
      const ups = e.ups.length ? `<div class="ev-ups">${e.ups.slice(0, 16).map((u) => `<span>${u.lvl ? `L${esc(u.lvl)} ` : ''}${esc(u.key)} +${esc(u.v)}</span>`).join('')}</div>` : '';
      const reqs = e.reqs.length ? `<div class="ev-req">${e.reqs.map((x) => `<span>${esc(reqText(x))}</span>`).join('')}</div>` : '<div class="pt-note">Anforderungen nicht im erkannten Format – siehe Diagnose.</div>';
      const res = r ? `<div class="pt-h">${r.total} passende Spieler (${esc(r.mode)})${r.total > r.rows.length ? ` · zeige ${r.rows.length}` : ''}</div>
        ${r.rows.map(({ p, unk }) => `<div class="pt-r"><span><b>${esc(p.rating)}</b> ${esc(p.name)} <small>${esc((p.positions || []).join('/'))}</small>${p.untradeable ? ' <em>NH</em>' : ''}${unk ? ` <small title="${unk} Bedingung(en) konnte das Tool nicht prüfen">?</small>` : ''}</span><span>${p.untradeable ? '' : `≈ ${fmt(Math.round(p.value))}`}</span></div>`).join('')}
        ${r.unknownReqs.length ? `<div class="pt-note">Nicht geprüft: ${r.unknownReqs.map((x) => esc(reqText(x))).join(' · ')} – EA prüft beim Einsetzen selbst.</div>` : ''}` : '';
      return `<div class="ev ${open ? 'open' : ''}"><div class="ev-h" data-ev="${esc(e.id)}"><b>${esc(e.name)}</b><span>${e.cost ? `${fmt(e.cost)} 🪙 ` : ''}${e.pts ? `${fmt(e.pts)} FP ` : ''}<small>${esc(endText(e.end))}</small></span></div>
        ${open ? `<div class="ev-b">${reqs}${ups}<button class="fcpt-smallbtn" data-evc="${esc(e.id)}" ${st.busy ? 'disabled' : ''}>🔎 Passende Spieler aus meinem Verein</button>${res}</div>` : ''}</div>`;
    }
    function render() {
      if (!box) return;
      box.innerHTML = `<div class="fcpt-sgroup"><h4>🧬 Evolutionen</h4>
        <div class="note" style="font-size:12px;color:var(--ink2)">Zeigt deine verfügbaren Evolutionen und welche Vereinsspieler die Bedingungen erfüllen – nicht handelbare zuerst. Startet und bezahlt nichts.</div>
        <button class="fcpt-bigbtn" data-evr="1" ${st.busy ? 'disabled' : ''}>🧬 Evolutionen laden</button>
        <div class="fcpt-stand">${esc(st.msg || (st.evos.length ? `${st.evos.length} Evolution(en) · Stand: ${agoText(st.t)}` : 'Tipp: In der Web App einmal „Evolutionen“ öffnen, dann hier laden.'))}</div>
        ${st.evos.map(evoHtml).join('')}
      </div>`;
      box.querySelector('[data-evr]').addEventListener('click', (ev) => { ev.stopPropagation(); refresh(); });
      box.querySelectorAll('[data-ev]').forEach((h) => h.addEventListener('click', (ev) => { ev.stopPropagation(); st.open = st.open === h.dataset.ev ? null : h.dataset.ev; render(); }));
      box.querySelectorAll('[data-evc]').forEach((b) => b.addEventListener('click', (ev) => { ev.stopPropagation(); const e = st.evos.find((x) => String(x.id) === b.dataset.evc); if (e) candidates(e); }));
    }
    function mount(el) { box = el; render(); }
    const diag = () => {
      let d = {}; try { d = discover(); } catch (e) { d = { err: String(e) }; }
      return Object.assign(d, { urls: st.urls, n: st.evos.length, sample: st.evos.slice(0, 2).map((e) => ({ id: e.id, name: e.name, keys: e.keys, reqs: e.reqs.slice(0, 8).map((r) => ({ key: r.key, scope: r.scope, values: r.values.slice(0, 5), raw: JSON.stringify(r.raw).slice(0, 160) })), ups: e.ups.slice(0, 6) })), eligCap: Object.keys(st.eligCap) });
    };
    return { mount, diag, findEvos, toEvo, checkReq };
  })();

  // ==================================================================
  // KAUFEN & BIETEN: eigene Ansicht im Tool. Ein Tipp = eine Suche (EAs Suche,
  // im Hintergrund unter dem Tool). Treffer erscheinen hier mit Gewinn,
  // Kaufen (mit Rückfrage) und Bieten (Betrag steht auf dem Knopf).
  // Nichts läuft von allein: jede Suche und jedes Gebot startest du.
  // ==================================================================
  // eslint-disable-next-line no-var
  var BUY = (() => {
    if (settings.buyConfirm === undefined) settings.buyConfirm = true;   // Kaufen: zweimal tippen
    if (settings.bidConfirm === undefined) settings.bidConfirm = false;  // Bieten: ein Tipp (Betrag steht drauf)
    if (settings.snipeArm === undefined) settings.snipeArm = true;       // bester Deal nach der Suche sofort kaufbereit (1× K)
    if (settings.snipeSound === undefined) settings.snipeSound = true;   // Ton bei lohnendem Treffer
    if (settings.snipeInstant === undefined) settings.snipeInstant = false;   // Treffer bis Max.-Sofortkauf sofort kaufen (1 Tipp)
    if (settings.snipeOneKey === undefined) settings.snipeOneKey = true;  // Leertaste: suchen – bei bereitem Deal kaufen
    if (settings.snipeMinProfit === undefined) settings.snipeMinProfit = 200;
    if (settings.snKind === undefined) settings.snKind = 'bin';     // 'bin' = Sofortkauf · 'bid' = Auktionen bieten
    if (settings.bdMaxMin === undefined) settings.bdMaxMin = 10;    // Bieten-Modus: nur Auktionen, die in so vielen Minuten enden
    let box = null;
    const st = { rows: [], msg: '', busy: false, t: 0, arm: null, armT: 0, armMs: 4000, label: '', sel: 0, lastSearch: 0,
      stats: { n: 0, hits: 0, buys: 0, miss: 0, ms: 0 }, log: [], flash: null };
    let actx = null;
    function beep() {
      if (!settings.snipeSound) return;
      try {
        actx = actx || new (W.AudioContext || W.webkitAudioContext)();
        const o = actx.createOscillator(), g = actx.createGain();
        o.type = 'sine'; o.frequency.value = 880; g.gain.value = 0.08;
        o.connect(g); g.connect(actx.destination); o.start();
        o.frequency.setValueAtTime(1320, actx.currentTime + 0.08);
        o.stop(actx.currentTime + 0.18);
      } catch (e) { /* */ }
    }
    function failTone() {
      if (!settings.snipeSound) return;
      try {
        actx = actx || new (W.AudioContext || W.webkitAudioContext)();
        const o = actx.createOscillator(), g = actx.createGain();
        o.type = 'square'; o.frequency.value = 220; g.gain.value = 0.06;
        o.connect(g); g.connect(actx.destination); o.start();
        o.frequency.setValueAtTime(160, actx.currentTime + 0.12);
        o.stop(actx.currentTime + 0.3);
      } catch (e) { /* */ }
    }
    // Ergebnis eines Kaufversuchs deutlich anzeigen (Knopf färbt sich, Ton, Meldung, Liste)
    function result(r, ok, why) {
      st.log.unshift({ t: Date.now(), name: `${r.p.rating ?? ''} ${r.p.name}`.trim(), price: r.bin, ok, why });
      st.log = st.log.slice(0, 12);
      if (ok) { st.stats.buys++; dayLog('b'); dayLog('sp', r.bin || 0); } else st.stats.miss++;
      { const key = st.lastKey || { k: `${r.p.resourceId}-0`, name: null };
        stat({ k: key.k, name: key.name || `${r.p.rating ?? ''} ${r.p.name}`.trim() }, (e) => { if (ok) { e.buy++; e.spent += r.bin || 0; } else e.miss++; }); saveSettings(); }
      const short = String(why || '').replace(/ – .*/, '').slice(0, 28);
      st.flash = { ok, text: ok ? `✓ GEKAUFT ${fmt(r.bin)}` : '✗ VERPASST', sub: ok ? '' : short, until: Date.now() + 3500 };
      if (!ok) { failTone(); showToast(`✗ Nicht bekommen: ${r.p.name} ${fmt(r.bin)} – ${why}`, true); try { if (navigator.vibrate) navigator.vibrate([80, 60, 80]); } catch (e) { /* */ } }
      setTimeout(() => { if (st.flash && Date.now() >= st.flash.until) { st.flash = null; render(); } }, 3600);
    }
    // Ist gerade ein Deal kaufbereit, der mit derselben Taste gekauft werden darf?
    // (kurze Sperre, damit ein schon „unterwegs“ gedrückter Tastendruck nicht ungesehen kauft)
    const readyBuy = () => settings.snipeOneKey && st.arm && /^(buy|bid):/.test(st.arm) && st.armMs > 4000
      && Date.now() - st.armT > 180 && Date.now() - st.armT < st.armMs;
    // Nach einer Sperr-Antwort von EA: Zwangspause, damit das Konto nicht gesperrt wird
    const BLOCK = [403, 426, 429, 458, 459, 460, 512, 521];
    // Wiederholte Sperr-Antworten innerhalb von 10 Min. -> Pause wird jedes Mal länger (bis 10 Min.)
    function cooldown(status) {
      const c = Number(status); if (!BLOCK.includes(c)) return;
      const now = Date.now();
      st.coolHits = (st.coolHits || []).filter((t) => now - t < 600000); st.coolHits.push(now);
      const base = c === 426 ? 15000 : c === 458 ? 30000 : 90000;
      const ms = c === 426 || c === 458 ? base : Math.min(600000, base * Math.pow(2, st.coolHits.length - 1));
      st.cool = now + ms; st.coolCode = status;
    }
    const coolLeft = () => Math.max(0, Math.ceil(((st.cool || 0) - Date.now()) / 1000));
    function mainAction() {
      if (coolLeft()) { st.msg = `⛔ EA hat mit Code ${st.coolCode} geantwortet – Pause, noch ${coolLeft()} Sek. ${st.coolCode === 458 ? 'Bitte in der Web App die Prüfung (Captcha) erledigen.' : 'Danach langsamer suchen.'}`; render(); return; }
      if (readyBuy()) act(+st.arm.split(':')[1], st.arm.split(':')[0], true);
      else if (!(settings.snipeOneKey && st.arm && st.armMs > 4000 && Date.now() - st.armT <= 180)) search();
    }
    // ---------- TURBO: EAs eigene Marktsuche direkt aufrufen (ohne Seitenwechsel) ----------
    // Die Suchkriterien übernimmt das Tool, sobald du in der Web App einmal normal suchst.
    if (settings.snipeTurbo === undefined) settings.snipeTurbo = true;
    // Rating-Snipe: nur Karten mit bestimmtem Rating aus einer Suche OHNE Spielernamen (z. B. „Gold, alle Spieler“)
    if (settings.rfMin === undefined) settings.rfMin = 0;      // 0 = aus
    if (settings.rfMax === undefined) settings.rfMax = 0;      // 0 = keine Obergrenze
    if (settings.rfWin === undefined || (settings.rfWin === 35 && !settings.rfWinSet)) settings.rfWin = 15;   // Preisfenster in % unter dem Max.-Sofortkauf (klein = weniger fremde Karten)
    if (settings.rfPages === undefined) settings.rfPages = 1;
    if (settings.rfMode === undefined) settings.rfMode = 'rot';   // 'rot' = Spieler-Rotation (fängt neue Angebote) · 'win' = Preisfenster
    const ROT = { list: [], i: 0, cur: null, loading: false };
    if (!settings.rotExcl || typeof settings.rotExcl !== 'object') settings.rotExcl = {};   // asset -> 1 (von dir) | 'auto' (zu teuer)
    if (settings.rotFactor === undefined) settings.rotFactor = 1.5;   // Spieler entfernen, deren Futbin-Preis > Faktor × Max.-Preis
    const RCHK = { run: false, done: 0, total: 0 };
    const rotActive = () => ROT.list.filter((x) => !settings.rotExcl[x.asset]);
    function autoExclude(x) {
      const mx = settings.snMax || critMaxBuy();
      if (!mx || !x.fb || !settings.rotFactor) return;
      if (x.fb > mx * settings.rotFactor) { if (!settings.rotExcl[x.asset]) settings.rotExcl[x.asset] = 'auto'; }
      else if (settings.rotExcl[x.asset] === 'auto') delete settings.rotExcl[x.asset];
    }
    // Futbin-Preise der Liste prüfen (schonend, eigene Warteschlange) und zu teure automatisch entfernen
    async function rotPriceCheck() {
      if (RCHK.run) { RCHK.run = false; return; }
      const todo = ROT.list.filter((x) => !x.fb && !x.fbErr && settings.rotExcl[x.asset] !== 1);
      RCHK.run = true; RCHK.done = 0; RCHK.total = todo.length; render();
      for (const x of todo) {
        if (!RCHK.run) break;
        try { const v = await getPrice('futbin', { resourceId: x.rid || x.asset, name: x.name, fullName: x.name, rating: x.rating, isPlayer: true }, 'futbin:rot'); if (v) { x.fb = v; autoExclude(x); } else x.fbErr = 1; } catch (e) { x.fbErr = 1; if (/Schutzseite/.test(e.message)) { st.msg = e.message; break; } }
        RCHK.done++; if (RCHK.done % 3 === 0 || RCHK.done === RCHK.total) { saveSettings(); render(); }
      }
      RCHK.run = false; ROT.list.sort((a, b) => (b.fb || b.price) - (a.fb || a.price)); saveSettings(); render();
    }
    function rotListHtml() {
      if (!ROT.list.length) return '';
      const mx = settings.snMax || critMaxBuy();
      const act = rotActive().length, ex = ROT.list.length - act;
      return `<details class="by-rot"${ROT.open ? ' open' : ''}><summary>📋 Spielerliste: ${act} aktiv${ex ? ` · ${ex} entfernt` : ''}</summary>
        <div class="by-rot-tools"><button class="fcpt-smallbtn" data-rc="1">${RCHK.run ? `⏹ Stopp (${RCHK.done}/${RCHK.total})` : '💰 Preise prüfen (Futbin)'}</button>
          <label>zu teuer ab<input type="number" step="0.1" min="0" max="10" data-rf2="1" value="${settings.rotFactor}">× Max.-Preis${mx ? ` (> ${fmt(Math.round(mx * settings.rotFactor))})` : ''}</label>
          <button class="fcpt-smallbtn" data-rall="1">alle wieder rein</button></div>
        <div class="by-rot-list">${ROT.list.map((x) => { const e = settings.rotExcl[x.asset]; return `<div class="pt-r ${e ? 'ex' : ''}"><span><b>${x.rating}</b> ${esc(x.name)}</span><span>${x.fb ? fmt(x.fb) : x.fbErr ? '–' : `≈ ${fmt(x.price)}`}${e === 'auto' ? ' · zu teuer' : ''} <button class="by-rx" data-ra="${x.asset}" title="in „Meine Liste“ übernehmen (eigener Preis)">＋</button><button class="by-rx" data-rx="${x.asset}" title="${e ? 'wieder aufnehmen' : 'entfernen'}">${e ? '↺' : '✕'}</button></span></div>`; }).join('')}</div></details>`;
    }
    const rotOn = () => rfOn() && settings.rfMode === 'rot';
    async function loadRotation() {
      ROT.loading = true; st.msg = 'Lade alle Spieler mit diesem Rating (einmal pro Sitzung, ca. 1–2 Min.) …'; render();
      try {
        const con = await SBCUI.loadConcepts((m) => { st.msg = m; render(); }, ROT.reload);
        ROT.reload = true;   // beim nächsten „Liste neu“ wirklich neu laden
        const lo = settings.rfMin, hi = settings.rfMax || 99;
        const seen = new Set();
        ROT.list = con.players.filter((p) => p.rating >= lo && p.rating <= hi && p.assetId != null && !seen.has(p.assetId) && seen.add(p.assetId))
          .map((p) => { SBCUI.conceptPrice(p); return { name: p.name, rating: p.rating, asset: p.assetId, rid: p.resId || p.def || null, price: Math.round(p.value || 0) }; });
        // EAs Katalog liefert pro Abfrage nur ~180 Karten (höchstes Rating zuerst) -> zusätzlich je Liga abfragen
        const LEAGUES = [13, 53, 19, 31, 16, 350, 308, 10, 39, 14, 4, 68, 2216, 2222, 2215, 2228, 2218];
        let lg = 0;
        for (const id of LEAGUES) {
          st.msg = `Lade Spieler je Liga … (${LEAGUES.indexOf(id) + 1}/${LEAGUES.length}, bisher ${ROT.list.length})`; render();
          try {
            const ps = await SBCUI.conceptsByLeague(id);
            for (const p of ps) {
              if (p.rating < lo || p.rating > hi || p.assetId == null || seen.has(p.assetId)) continue;
              seen.add(p.assetId); lg++;
              SBCUI.conceptPrice(p);
              ROT.list.push({ name: p.name, rating: p.rating, asset: p.assetId, rid: p.resId || p.def || null, price: Math.round(p.value || 0) });
            }
          } catch (e) { log('Rotation Liga', id, e); }
          await sleep(250);
        }
        ROT.fromLeagues = lg;
        // Zusätzlich: günstigste Spieler je Rating von Futbin
        let fb = 0;
        try {
          st.msg = 'Lade günstigste Spieler je Rating von Futbin …'; render();
          const rd = await RATINGS.load(true);
          for (let r = lo; r <= Math.min(hi, 99); r++) {
            for (const x of ((rd && rd.players && rd.players[r]) || [])) {
              const aid = x.id % 16777216;   // Futbin-Bild-ID = Karten-ID (Sonderkarten: Basis-ID + n×2^24)
              if (seen.has(aid)) continue;
              seen.add(aid); fb++;
              ROT.list.push({ name: x.name, rating: r, asset: aid, rid: x.id, price: x.price || 0 });
            }
          }
        } catch (e) { log('Rotation Futbin', e); ROT.fbErr = e.message; }
        ROT.list.forEach((x) => { const c = cacheGet(`futbin:${settings.platform}:${x.rid || x.asset}`); if (c) { x.fb = c; autoExclude(x); } });
        ROT.list.sort((a, b) => (b.fb || b.price) - (a.fb || a.price));
        ROT.fromFutbin = fb; saveSettings();
        ROT.i = 0; ROT.cur = null; ROT.key = `${lo}-${hi}`;
        const dist = {};
        con.players.forEach((p) => { if (p.rating >= 80) dist[p.rating] = (dist[p.rating] || 0) + 1; });
        st.msg = ROT.list.length ? `${ROT.list.length} Spieler${lg || fb ? ` (${lg} aus Liga-Suche, ${fb} von Futbin)` : ''} mit Rating ${lo}${hi === 99 ? '+' : hi !== lo ? `–${hi}` : ''} geladen – jeder Tipp sucht den nächsten Spieler gezielt.`
          : `Keine Spieler mit Rating ${lo}${hi === 99 ? '+' : ''} gefunden. EA hat ${con.raw ?? '?'} Karten geliefert, ${con.players.length} normale, höchstes Rating ${con.maxRating || '–'}. ${Object.keys(dist).length ? 'Ab 80: ' + Object.keys(dist).sort().map((r) => `${r}er×${dist[r]}`).join(', ') : ''} · Liga-Suche: ${ROT.fromLeagues ?? 0} · Futbin: ${fb}${ROT.fbErr ? ` (${ROT.fbErr})` : ''} – bitte Screenshot an Claude.`;
      } catch (e) { st.msg = 'Fehler: ' + e.message; } finally { ROT.loading = false; render(); }
    }
    function rotRestore() { if (ROT.k && TC.crit) { TC.crit[ROT.k] = ROT.orig; ROT.k = null; ROT.cur = null; } }
    // Pro Suche den nächsten Spieler einsetzen (Feld für den Spieler in EAs Suchkriterien)
    function rotApply() {
      if (!rotOn() || !ROT.list.length || ROT.key !== `${settings.rfMin}-${settings.rfMax || 99}`) return false;
      const k = fld(/^masked_?def_?id$/i) || fld(/^def_?id$/i) || 'maskedDefId';
      if (ROT.k !== k) { ROT.k = k; ROT.orig = TC.crit[k]; }
      const act = ROT.list.filter((x) => !settings.rotExcl[x.asset]);
      if (!act.length) return false;
      ROT.cur = act[ROT.i % act.length]; ROT.i++;
      TC.crit[k] = ROT.cur.asset;
      return true;
    }   // Ergebnisseiten pro Suche (mehr = mehr Anfragen!)
    const rfOn = () => settings.rfMin > 0;
    const rfOk = (p) => !rfOn() || (p.isPlayer && p.rating >= settings.rfMin && (!settings.rfMax || p.rating <= settings.rfMax));
    const TC = { crit: null, at: 0, keys: [], hooked: false };
    const fld = (re) => (TC.crit ? Object.keys(TC.crit).find((k) => re.test(k)) : null);
    function hookSearch() {
      const S = W.services && W.services.Item;
      if (!S || typeof S.searchTransferMarket !== 'function') return;
      if (S.searchTransferMarket.__fcpt) { TC.hooked = true; return; }
      const orig = S.searchTransferMarket;
      const f = function (crit) {
        try { if (crit && typeof crit === 'object' && !f.own) { TC.crit = crit; TC.own = false; TC.at = Date.now(); TC.keys = Object.keys(crit).slice(0, 40); render(); } } catch (e) { /* */ }
        return orig.apply(this, arguments);
      };
      f.__fcpt = true; f.orig = orig;
      S.searchTransferMarket = f;
      TC.hooked = true;
    }
    hookSearch(); setInterval(hookSearch, 2000);
    // Cache von EA umgehen: Min.-Sofortkauf (bzw. Max.-Gebot) bei jeder Suche eine Stufe weiter
    // Kopie der Suchkriterien nur für die Anfrage – deine Felder in der Web App bleiben unverändert
    function cloneCrit(c) {
      try { const o = Object.create(Object.getPrototypeOf(c)); for (const k of Object.keys(c)) { const v = c[k]; o[k] = Array.isArray(v) ? v.slice() : v; } return o; } catch (e) { return c; }
    }
    // Cache von EA umgehen: jede Anfrage leicht anders, OHNE passende Angebote wegzufiltern. Zustand liegt im Tool, nicht in EAs Feldern.
    const BMP = { n: {}, win: 0, mb: 0, mx: 0, expect: 0, bad: 0 };
    // Prüfen, ob EA unser „Max. Gebot“ wirklich so abschickt (sonst automatisch auf den alten Trick wechseln)
    try {
      SBCUI.CAP.hooks.push((url) => {
        if (!BMP.expect || !/\/transfermarket\?/.test(url)) return;
        const m = String(url).match(/[?&]maxb=(\d+)/);
        const got = m ? +m[1] : 0;
        if (got === BMP.expect) { BMP.bad = 0; return; }
        if (++BMP.bad >= 2 && settings.cacheMode !== 'minbuy') {
          settings.cacheMode = 'minbuy'; saveSettings();
          showToast('Cache-Trick: EA ändert das Max. Gebot – Tool nutzt jetzt wieder „Min. Sofortkauf“ (nur weit unter deinem Max.-Preis).', true);
        }
      });
    } catch (e) { /* */ }
    function bumpCrit(c) {
      if (!c || !settings.bumpMinBin) return;
      const k = fld(/^min_?(buy|bin|buynow)$/i) || 'minBuy';
      const kd = fld(/^max_?bid$/i) || 'maxBid';
      const km = fld(/^max_?(buy|bin|buynow)$/i);
      const mb = km ? toNum(c[km]) || 0 : 0;
      BMP.expect = 0;
      if (settings.bumpField === 'maxBid') {
        const start = Math.max(1000, settings.bumpStart || 1000000);
        BMP.mx = BMP.mx < start || BMP.mx >= 14900000 ? start : BMP.mx + stepFor(BMP.mx);
        c[kd] = BMP.mx; return;
      }
      if (rfOn() && !rotOn() && mb > 0) {
        // Rating-Preisfenster: Min. Sofortkauf knapp unter dem Fenster, Cache-Trick nach UNTEN
        const base = roundPrice(mb * (1 - settings.rfWin / 100)), lo = Math.max(150, base - 6 * stepFor(base));
        BMP.win = BMP.win > base || BMP.win <= lo ? base : BMP.win - stepFor(BMP.win - 1);
        c[k] = BMP.win; return;
      }
      if (!bidMode() && mb > 0 && settings.cacheMode !== 'minbuy') {
        // „Max. Gebot“ knapp ÜBER deinem Max.-Sofortkauf: Startgebot < Sofortkauf ≤ Max. -> filtert nie ein passendes Angebot weg
        const s0 = stepFor(mb), kid = fld(/^masked_?def_?id$/i), bk = `${kid ? c[kid] : ''}:${mb}`;
        const n = ((BMP.n[bk] || 0) % 15) + 1; BMP.n[bk] = n;
        c[kd] = mb + n * s0; BMP.expect = c[kd]; return;
      }
      BMP.expect = 0;
      // ohne Max.-Preis (oder Bieten-Modus): Min. Sofortkauf in kleinen Schritten, aber nur weit unter deinem Limit
      let lim = Math.max(200, settings.bumpMinMax || 1000);
      if (mb > 0) lim = Math.min(lim, Math.max(150, Math.floor(mb * 0.5)));
      if (bidMode() && toNum(c[kd])) lim = Math.min(lim, Math.max(150, Math.floor(toNum(c[kd]) * 0.5)));
      BMP.mb = BMP.mb >= lim ? 0 : BMP.mb ? BMP.mb + stepFor(BMP.mb) : 150;
      if (!toNum(c[k]) || toNum(c[k]) < BMP.mb) c[k] = BMP.mb;   // ein von dir gesetzter höherer Min.-Wert bleibt
    }
    // ---------- Such-Zähler: wie viele Anfragen an den Markt in letzter Zeit (eigene + vom Sperren-Schutz gezählte) ----------
    st.hist = []; let rateWarnT = 0, rateLvl = 'ok';
    function rate() {
      const now = Date.now();
      while (st.hist.length && st.hist[0] < now - 3600000) st.hist.shift();
      const w = st.hist.filter((t) => t > now - 60000);
      const g = typeof GUARD !== 'undefined' ? GUARD.level() : null;
      const gs = (g && g.s) || {};
      const m = Math.max(w.length, gs.sMin || 0), h = Math.max(st.hist.length, gs.sHour || 0);
      const lim = settings.guardPerMin || 20, limH = settings.guardPerHour || 300;
      let lvl = m >= lim || h >= limH ? 'red' : m >= lim * 0.75 || h >= limH * 0.8 ? 'warn' : 'ok';
      const block = g && g.level === 'red' && /Code/.test(g.text) ? g.text : '';
      if (block) lvl = 'red';
      let wait = 0;
      const thr = Math.ceil(lim * 0.75) - 1;   // darunter ist es wieder grün
      if (m > thr && w.length > thr) { const k = w.length - thr; wait = Math.max(1, Math.ceil((w[k - 1] + 60000 - now) / 1000)); }
      return { m, h, lim, limH, lvl, wait, block, own: w.length, gMin: gs.sMin || 0 };
    }
    function rateHtml(coins) {
      const r = rate(), pct = Math.min(100, Math.round((r.m / r.lim) * 100));
      return `<div class="by-rate ${r.lvl}"><div class="by-rate-t"><b>${r.lvl === 'ok' ? '🟢 Sicher' : r.lvl === 'warn' ? '🟡 Etwas langsamer' : '🔴 Pause machen'}</b><span>${r.m}/${r.lim} Suchen pro Min · ${r.h}/${r.limH} pro Std${coins != null ? ` · ${fmt(coins)} Münzen` : ''}</span></div>
        <div class="by-rate-bar"><i style="width:${pct}%"></i></div>
        ${r.block ? `<div class="by-rate-w">⛔ ${esc(r.block)} – 5–10 Min. nichts suchen</div>` : r.lvl !== 'ok' && r.wait ? `<div class="by-rate-w">In ${r.wait} Sek. wieder im grünen Bereich${r.lvl === 'red' ? ' – bis dahin Pause' : ''}</div>` : ''}</div>`;
    }
    function noteSearch() {
      dayLog('s');
      st.hist.push(Date.now());
      const r = rate();
      if (r.lvl !== 'ok' && r.lvl !== rateLvl && Date.now() - rateWarnT > 30000 && r.own >= r.gMin) {
        rateWarnT = Date.now();
        showToast(r.lvl === 'red' ? `🛑 ${r.m} Suchen in der letzten Minute – kurz Pause machen, sonst bremst EA (Code 403/429).` : `⚠ ${r.m} Suchen/Min – etwas langsamer tippen.`, r.lvl === 'red');
        try { if (navigator.vibrate && r.lvl === 'red') navigator.vibrate(200); } catch (e) { /* */ }
      }
      rateLvl = r.lvl;
    }
    setInterval(() => {
      if (!box) return;
      box.querySelectorAll('.by-cd[data-end]').forEach((x) => { const left = Math.max(0, Math.round((+x.dataset.end - Date.now()) / 1000)); x.textContent = left ? fmtTime(left) : 'beendet'; x.classList.toggle('hot', left < 60); });
    }, 1000);
    setInterval(() => { if (!box || !panel.classList.contains('open') || !panel.classList.contains('v-buy')) return; const el = box.querySelector('.by-rate'); if (el) { const c = SBCUI.userCoins(); el.outerHTML = rateHtml(c); } }, 1000);
    // ---------- Snipe-Statistik pro Spieler ----------
    if (!settings.snStats || typeof settings.snStats !== 'object') settings.snStats = {};
    if (settings.snDouble === undefined) settings.snDouble = false;   // 2 Spieler pro Tastendruck (Liste/Rotation)
    function curKey() {
      if (settings.snMode === 'list' && LST.cur) return { k: `${LST.cur.asset}-${LST.cur.rating || 0}`, name: `${LST.cur.rating ? LST.cur.rating + ' ' : ''}${LST.cur.name}` };
      if (rotOn() && ROT.cur) return { k: `${ROT.cur.asset}-${ROT.cur.rating}`, name: `${ROT.cur.rating} ${ROT.cur.name}` };
      const kd = TC.crit && fld(/^masked_?def_?id$/i), id = kd && toNum(TC.crit[kd]);
      return id ? { k: `${id}-0`, name: null } : null;
    }
    function stat(key, f) {
      if (!key) return;
      const S = settings.snStats;
      const e = S[key.k] || (S[key.k] = { name: key.name || '', n: 0, hit: 0, buy: 0, miss: 0, spent: 0, t: 0 });
      if (key.name) e.name = key.name;
      f(e); e.t = Date.now();
      const ks = Object.keys(S);
      if (ks.length > 150) { ks.sort((a, b) => (S[a].t || 0) - (S[b].t || 0)).slice(0, ks.length - 150).forEach((x) => delete S[x]); }
    }
    function statsHtml() {
      const S = settings.snStats, L = Object.values(S).filter((e) => e.n).sort((a, b) => b.buy - a.buy || b.hit - a.hit || b.n - a.n).slice(0, 20);
      return `<details class="by-st"><summary>📊 Snipe-Statistik pro Spieler${L.length ? ` (${Object.keys(S).length})` : ''}</summary>
        ${L.length ? `<div class="by-st-h"><span>Spieler</span><span>Suchen</span><span>Treffer</span><span>✓</span><span>✗</span><span>Ø Preis</span></div>
        ${L.map((e) => `<div class="by-st-r ${e.n >= 30 && !e.hit ? 'dead' : ''}"><span>${esc(e.name || '?')}</span><span>${e.n}</span><span>${e.hit}${e.n ? ` <small>(${Math.round((e.hit / e.n) * 100)} %)</small>` : ''}</span><span>${e.buy}</span><span>${e.miss}</span><span>${e.buy ? fmt(Math.round(e.spent / e.buy)) : '–'}</span></div>`).join('')}
        <div class="by-keys">Grau = 30+ Suchen ohne einen Treffer – Max.-Preis zu niedrig oder kaum Angebote. <button class="fcpt-smallbtn" data-stx="1">Statistik zurücksetzen</button></div>` : '<div class="by-keys">Noch keine Daten – füllt sich beim Snipen.</div>'}</details>`;
    }
    async function directSearch() {
      const S = W.services.Item;
      if (rotOn() && !rotApply()) throw new Error('Erst „Spielerliste laden“ tippen (Rating-Snipe).');
      const reqCrit = cloneCrit(TC.crit);
      bumpCrit(reqCrit);
      st.lastCrit = reqCrit;
      st.lastKey = curKey(); stat(st.lastKey, (e) => { e.n++; });
      const t0 = performance.now();
      const fn = S.searchTransferMarket.orig || S.searchTransferMarket;
      const pages = rfOn() && !rotOn() ? Math.max(1, Math.min(3, settings.rfPages || 1)) : 1;
      let items = [];
      st.pageFull = false;
      const pg0 = settings.snMode === 'custom' ? Math.max(1, CS.page || 1) : 1;
      for (let pg = pg0; pg < pg0 + pages; pg++) {
        if (pg > pg0) await sleep(250 + Math.random() * 200);
        noteSearch();
        const ev = await obs(fn.call(S, reqCrit, pg), 8000);
        if (pg === pg0) st.lastMs = Math.round(performance.now() - t0);
        if (ev && ev.success === false) { cooldown(ev.status); if (pg === pg0) throw Object.assign(new Error(`${ERR[ev.status] || 'EA lehnt ab'} (Code ${ev.status || '?'})`), { status: ev.status }); break; }
        const got = ((ev && (ev.response || ev.data)) || {}).items || [];
        items = items.concat(got);
        st.pageSize = Math.max(st.pageSize || 0, got.length);
        st.pageFull = got.length >= 20;   // volle Seite -> es gibt vermutlich noch mehr Angebote
        if (!st.pageFull) break;
      }
      const all = items.map((raw) => ({ raw, p: mapItem(raw) })).filter((o) => o.p && o.p.active && o.p.tradeOwner !== true && o.p.buyNow);
      st.rfSkipped = rfOn() ? all.filter((o) => !rfOk(o.p)).length : 0;
      st.rfTotal = all.length;
      st.lstSkipped = all.filter((o) => rfOk(o.p) && !lstOk(o.p)).length;
      return all.filter((o) => rfOk(o.p) && lstOk(o.p));
    }
    // ---------- Snipe-Ziele: mehrere Turbo-Suchen speichern und per Klick / Shift+1…9 / Q·E wechseln ----------
    if (!Array.isArray(settings.snipeTargets)) settings.snipeTargets = [];
    let activeTarget = null;
    const critFields = (c) => {
      const o = {};
      for (const k of Object.keys(c || {})) {
        const v = c[k];
        if (v == null || typeof v === 'function') continue;
        if (typeof v !== 'object' || (Array.isArray(v) && v.every((x) => x == null || typeof x !== 'object'))) o[k] = Array.isArray(v) ? v.slice() : v;
      }
      return o;
    };
    function saveTarget() {
      if (!TC.crit) { st.msg = 'Erst einmal in der Web App suchen – dann kann das Tool die Suche speichern.'; render(); return; }
      const f = critFields(TC.crit);
      if (rotOn() && ROT.k) f[ROT.k] = ROT.orig;
      const mbK = fld(/^max_?(buy|bin|buynow)$/i), minK = fld(/^min_?(buy|bin|buynow)$/i);
      if (minK) f[minK] = 0;
      const norm = (x) => { const y = Object.assign({}, x); if (minK) y[minK] = 0; if (mbK) delete y[mbK]; return JSON.stringify(y); };
      const same = settings.snipeTargets.find((t) => norm(t.fields) === norm(f) && JSON.stringify(t.rf || null) === JSON.stringify(rfOn() ? { min: settings.rfMin, max: settings.rfMax, win: settings.rfWin } : null));
      if (same) { activeTarget = same.id; st.msg = `„${same.label}“ ist schon gespeichert.`; render(); return; }
      const label = st.rows.length && new Set(st.rows.map((r) => r.p.resourceId)).size === 1 ? `${st.rows[0].p.rating ?? ''} ${st.rows[0].p.name}`.trim() : `Suche ${settings.snipeTargets.length + 1}`;
      const t = { id: Date.now().toString(36), label: rfOn() ? `${settings.rfMin}${settings.rfMax ? `–${settings.rfMax}` : '+'}er bis ${fmt(mbK ? toNum(f[mbK]) || 0 : 0)}` : label, fields: f, maxBuy: mbK ? toNum(f[mbK]) || 0 : 0, rf: rfOn() ? { min: settings.rfMin, max: settings.rfMax, win: settings.rfWin } : null };
      settings.snipeTargets.push(t);
      if (settings.snipeTargets.length > 12) settings.snipeTargets.shift();
      activeTarget = t.id; saveSettings();
      st.msg = `Gespeichert: „${label}“. Umbenennen per Doppelklick auf den Namen.`; render();
    }
    function useTarget(id) {
      const t = settings.snipeTargets.find((x) => x.id === id);
      if (!t) return;
      if (!TC.crit && typeof W.UTSearchCriteriaDTO === 'function') { try { TC.crit = new W.UTSearchCriteriaDTO(); } catch (e) { /* */ } }
      if (!TC.crit) { st.msg = 'Einmal in der Web App normal suchen (egal was) – danach lassen sich gespeicherte Ziele per Klick laden.'; render(); return; }
      for (const k of Object.keys(critFields(TC.crit))) if (!(k in t.fields)) { try { delete TC.crit[k]; } catch (e) { /* */ } }
      Object.assign(TC.crit, JSON.parse(JSON.stringify(t.fields)));
      const mbK = fld(/^max_?(buy|bin|buynow)$/i);
      if (mbK && t.maxBuy) TC.crit[mbK] = t.maxBuy;
      if (t.rf) { settings.rfMin = t.rf.min; settings.rfMax = t.rf.max; settings.rfWin = t.rf.win; } else { settings.rfMin = 0; settings.rfMax = 0; }
      saveSettings();
      activeTarget = id; st.rows = []; st.arm = null; st.label = t.label;
      st.msg = `🎯 Ziel „${t.label}“ aktiv${t.maxBuy ? ` · Max. Sofortkauf ${fmt(t.maxBuy)}` : ''} – Leertaste zum Suchen.`;
      render();
    }
    function targetsHtml() {
      const L = settings.snipeTargets;
      return `<div class="by-tgts"><div class="by-tgts-h"><b>🎯 Snipe-Ziele</b><button class="by-tsave" data-by="tsave" ${TC.crit ? '' : 'disabled'} title="Aktuelle Suche (Spieler, Qualität, Max. Sofortkauf …) speichern">+ Aktuelle Suche speichern</button></div>
        ${L.length ? `<div class="by-tlist">${L.map((t, i) => `<div class="by-t ${activeTarget === t.id ? 'on' : ''}">
          <button class="by-tn" data-tu="${t.id}" title="Laden${i < 9 ? ` (Shift+${i + 1})` : ''} · Doppelklick = umbenennen">${i < 9 ? `<kbd>${i + 1}</kbd>` : ''}${esc(t.label)}</button>
          <label title="Max. Sofortkauf für dieses Ziel">≤<input type="number" step="50" min="0" data-tm="${t.id}" value="${t.maxBuy || ''}" placeholder="Max"></label>
          <button class="by-tx" data-tx="${t.id}" title="Löschen">✕</button></div>`).join('')}</div>
          ${pc() ? '<div class="by-keys"><kbd>Shift</kbd>+<kbd>1</kbd>…<kbd>9</kbd> Ziel laden · <kbd>Q</kbd>/<kbd>E</kbd> vorheriges/nächstes Ziel</div>' : ''}`
        : '<div class="by-keys">Stell in der Web App eine Suche ein, such einmal und speichere sie hier. Danach wechselst du zwischen deinen Zielen per Klick – ohne die Web App anzufassen.</div>'}</div>`;
    }
    function cycleTarget(dir) {
      const L = settings.snipeTargets;
      if (!L.length) return;
      const i = Math.max(-1, L.findIndex((t) => t.id === activeTarget));
      useTarget(L[(i + dir + L.length) % L.length].id);
    }

    const critMaxBuy = () => { const k = fld(/^max_?(buy|bin|buynow)$/i); return k ? toNum(TC.crit[k]) || 0 : 0; };

    // Bester lohnender Deal -> Kaufen-Knopf vorbereiten (dann reicht 1× K / Enter / Klick)
    // Bieten-Modus: Limit für Gebote (Liste: Preis des Spielers · sonst Max. Preis · sonst „lohnt bis“)
    function bidMode() { return settings.snKind === 'bid'; }
    function rowLimit(r) { return (bidMode() && st.bidLimit) || r.maxBid || null; }
    function autoArm() {
      if (bidMode()) {
        if (!settings.snipeArm || st.arm) return;
        let bi = -1;
        st.rows.forEach((r, i) => { const L = rowLimit(r); if (bi < 0 && !r.done && !r.lead && r.nb < r.bin && L && r.nb <= L && r.endAt > Date.now() + 3000) bi = i; });
        if (bi < 0) return;
        st.sel = bi; st.arm = `bid:${bi}`; st.armT = Date.now(); st.armMs = 6000; st.stats.hits++; beep();
        const key = st.arm; setTimeout(() => { if (st.arm === key) { st.arm = null; render(); } }, 6000);
        return;
      }
      if (!settings.snipeArm || !settings.buyConfirm || st.arm) return;
      let bi = -1, bv = -Infinity;
      const mb = critMaxBuy();
      st.rows.forEach((r, i) => {
        if (r.done) return;
        // Eigener Max.-Sofortkauf gesetzt -> jeder Treffer darunter ist gewollt; sonst zählt der Futbin-Gewinn
        const ok = mb > 0 ? r.bin <= mb : (r.profBin != null && r.profBin >= settings.snipeMinProfit);
        const score = mb > 0 ? -r.bin : (r.profBin != null ? r.profBin : -r.bin);
        if (ok && score > bv) { bv = score; bi = i; }
      });
      if (bi < 0 || Date.now() - st.t > 8000) return;
      st.sel = bi; st.arm = `buy:${bi}`; st.armT = Date.now(); st.armMs = 6000;
      st.stats.hits++;
      beep();
      const key = st.arm;
      setTimeout(() => { if (st.arm === key) { st.arm = null; render(); } }, 6000);
    }
    // EAs Feld „Max. Sofortkauf“ auf „lohnt bis“ setzen (Suchseite, 4. Preisfeld)
    async function setMaxBin(v) {
      const k = fld(/^max_?(buy|bin|buynow)$/i);
      if (TC.crit && k) { TC.crit[k] = v; st.msg = `Max. Sofortkauf für die Turbo-Suche auf ${fmt(v)} gesetzt – jeder Treffer lohnt sich und ist sofort kaufbereit.`; render(); return; }
      let s = findSearchButton();
      if (!s) { const back = findBackButton(); if (back) { pressButton(back); s = await waitFor(findSearchButton, 1500, 40); } }
      const filters = [...document.querySelectorAll('.search-prices .price-filter, .price-filter')].filter((f) => shown(f));
      const f = filters[3];
      const input = f && f.querySelector('input');
      if (!input) { st.msg = 'Feld „Max. Sofortkauf“ nicht gefunden – bitte die Suchseite in der Web App öffnen.'; render(); return; }
      setPriceInput(input, v);
      st.msg = `Max. Sofortkauf auf ${fmt(v)} gesetzt – ab jetzt zeigt EA nur noch Angebote, die sich lohnen.`; render();
    }
    const pc = () => !!(W.matchMedia && W.matchMedia('(hover: hover) and (pointer: fine)').matches);
    const kb = (k) => (pc() ? `<kbd>${k}</kbd>` : '');
    const obs = (o, ms = 12000) => new Promise((resolve, reject) => {
      if (!o || typeof o.observe !== 'function') return reject(new Error('Keine EA-Antwort'));
      const sub = {};
      const t = setTimeout(() => reject(new Error('Zeitüberschreitung bei EA')), ms);
      o.observe(sub, (ob, ev) => { clearTimeout(t); try { ob.unobserve(sub); } catch (e) { /* */ } resolve(ev || {}); });
    });
    const ERR_SHORT = { 403: 'EA-Sperre', 426: 'zu schnell', 429: 'EA bremst', 458: 'Captcha', 461: 'zu spät', 470: 'zu wenig Münzen', 473: 'eigene Karte', 478: 'Gebot zu niedrig', 409: 'schon weg', 512: 'EA-Sperre', 521: 'EA-Sperre' };
    const ERR = { 426: 'EA lehnt ab: zu schnell nach dem letzten Kauf – ein paar Sekunden warten', 403: 'EA verweigert den Zugriff (zu viele Anfragen oder Markt kurz gesperrt) – Pause machen', 458: 'EA will eine Prüfung (Captcha) – in der Web App bestätigen', 461: 'zu spät – schon verkauft oder überboten', 470: 'nicht genug Münzen', 478: 'Gebot zu niedrig', 473: 'eigene Karte', 409: 'schon vergeben', 429: 'EA bremst – kurz Pause', 512: 'EA bremst – Pause machen', 521: 'EA bremst – Pause machen' };

    function mk(o) {
      const raw = o.raw, p = o.p;
      let a = {};
      try { a = raw.getAuctionData ? raw.getAuctionData() : raw._auction || {}; } catch (e) { /* */ }
      const market = p.isPlayer ? (marketPrice(p.resourceId) || cacheGet(`futbin:${settings.platform}:${p.resourceId}`) || null) : CONS.price(p);
      const cur = toNum(a.currentBid) || 0;
      const nb = cur ? cur + stepFor(cur) : (toNum(a.startingBid) || 150);
      const bin = toNum(a.buyNowPrice) || p.buyNow;
      const maxBid = market ? Math.floor((afterTax(market) - settings.tgMinProfit) / stepFor(market)) * stepFor(market) : null;
      return { raw, p, bin, cur, nb, lead: String(a.bidState || '').toLowerCase() === 'highest', exp: a.expires, endAt: Date.now() + (toNum(a.expires) || 0) * 1000, tid: a.tradeId, market, maxBid, profBin: market ? afterTax(market) - bin : null, profBid: market ? afterTax(market) - nb : null, done: null, busy: false };
    }

    // ---------- Tempo (gegen EA-Sperren) ----------
    if (settings.snPace === undefined) settings.snPace = 'normal';
    const PACE = {
      safe: { gap: 4000, jit: 1500, buy: 6000, pass: 1500, label: '🐢 Sicher', note: 'ca. 11–15 Suchen/Min, Pause nach Kauf 6 s – für lange Sessions' },
      normal: { gap: 2800, jit: 1000, buy: 4000, pass: 1000, label: '⚖ Normal', note: 'ca. 16–20 Suchen/Min, Pause nach Kauf 4 s' },
      fast: { gap: 1500, jit: 700, buy: 2500, pass: 500, label: '⚡ Schnell', note: 'ca. 27–40 Suchen/Min – nur kurz nutzen, hohes Sperr-Risiko' },
    };
    const nextGap = () => { const P = PACE[settings.snPace] || PACE.normal; return P.gap + Math.random() * P.jit; };
    function paceWait() {
      const P = PACE[settings.snPace] || PACE.normal;
      const now = Date.now();
      let w = (st.lastSearch || 0) + (st.gap || 0) - now;
      if (st.lastBuyAt) w = Math.max(w, st.lastBuyAt + P.buy - now);
      // nach EA-Warnung (gelb) automatisch etwas ruhiger
      try { if (rate().lvl === 'warn') w = Math.max(w, (st.lastSearch || 0) + P.gap * 1.6 - now); } catch (e) { /* */ }
      return Math.max(0, Math.round(w));
    }
    // Sicher/Normal: verbleibende Pause, in der der Such-Knopf gesperrt ist (0 = frei)
    function paceLocked() { return settings.snPace !== 'fast' && !st.busy && !(st.arm && st.armMs > 4000) ? paceWait() : 0; }
    let paceWasLocked = false;
    setInterval(() => {
      const w = paceLocked();
      if (!w && !paceWasLocked) return;
      paceWasLocked = !!w;
      if (box) {
        const g = box.querySelector('.by-go[data-by="search"]');
        if (g && !g.classList.contains('buy')) {
          g.disabled = !!w || st.busy; g.classList.toggle('wait', !!w);
          g.innerHTML = `${st.busy ? 'Sucht …' : w ? `⏳ Pause ${(w / 1000).toFixed(1).replace('.', ',')} s` : 'Suchen'}${kb('Leertaste')}`;
        }
        if (!w && /^⏳ Pause/.test(st.msg || '')) { st.msg = ''; const m = box.querySelector('.by-msg'); if (m) m.remove(); }
      }
      updateFloat();
    }, 200);
    async function search() {
      if (st.busy) return;
      if (Date.now() - st.lastSearch < 600) return;   // Doppeltipp abfangen
      // Tempo-Bremse: Mindestabstand (mit leichter Zufallsstreuung) zwischen zwei Suchen und nach einem Kauf.
      // Ein zu früher Tastendruck wird NICHT verworfen, sondern genau einmal zum frühesten erlaubten Zeitpunkt ausgeführt.
      const wait = paceWait();
      if (wait > 0 && settings.snPace !== 'fast') {   // Sicher/Normal: Knopf ist während der Pause gesperrt – Tastendruck wird ignoriert
        st.msg = `⏳ Pause – Suchen in ${(wait / 1000).toFixed(1).replace('.', ',')} s wieder frei`; render();
        return;
      }
      if (wait > 0) {
        if (!st.pending) {
          st.pendingAt = Date.now() + wait;
          st.pending = setTimeout(() => { st.pending = null; st.pendingAt = 0; search(); }, wait);
        }
        st.msg = `⏳ Tempo-Bremse: nächste Suche in ${(Math.max(0, st.pendingAt - Date.now()) / 1000).toFixed(1).replace('.', ',')} s`; render();
        return;
      }
      if (typeof GUARD !== 'undefined' && GUARD.blocked()) { st.msg = `🛑 ${GUARD.level().text} – Pause empfohlen. Nochmal tippen = trotzdem suchen.`; render(); return; }
      if (findConfirmButton()) { st.msg = 'In der Web App ist noch ein Kauf-Dialog offen – dort erst bestätigen oder abbrechen.'; render(); return; }
      st.busy = true; st.msg = 'Suche …'; st.arm = null; render();
      const t0 = Date.now(); st.lastSearch = t0; st.gap = nextGap();
      try {
        const why = applySimple();
        if (why) { st.msg = why; return; }
        if (rotOn() && (!ROT.list.length || ROT.key !== `${settings.rfMin}-${settings.rfMax || 99}`)) { st.busy = false; await loadRotation(); return; }
        if (settings.snipeTurbo && TC.crit && W.services.Item.bid) {
          const multi = settings.snDouble && settings.snPace !== 'safe' && ((settings.snMode === 'list' && lstActive().length > 1) || (rotOn() && rotActive().length > 1));
          let offers = [], passNames = [];
          for (let pass = 0; pass < (multi ? 2 : 1); pass++) {
            if (pass) { await sleep(PACE[settings.snPace || 'normal'].pass + Math.random() * 400); if (settings.snMode === 'list') applySimple(); }
            st.stats.n++;
            offers = await directSearch();
            st.t = Date.now(); st.stats.ms += st.lastMs;
            const ck = st.lastKey; if (ck && ck.name) passNames.push(ck.name.replace(/^\d+ /, ''));
            if (offers.length) break;
          }
          if (offers.length) { const mbH = critMaxBuy(); if (!mbH || offers.some((o) => (o.p.buyNow || Infinity) <= mbH)) stat(st.lastKey, (e) => { e.hit++; }); }
          if (passNames.length > 1 && !offers.length) st.multiNote = `${passNames.join(' + ')}: `; else st.multiNote = '';
          saveSettings();
          const fullHint = st.pageFull ? ' ⚠ Seite voll: EA zeigt nur die ersten ~20 Angebote (die bald endenden). Neue, günstige Angebote stehen weiter hinten – Preisfenster kleiner machen, Liga/Nation filtern oder 2 Seiten laden.' : '';
          if (!offers.length) { st.rows = []; st.msg = st.multiNote ? `${st.multiNote}nichts (${st.lastMs} ms).` : settings.snMode === 'list' && LST.cur ? `${LST.cur.name} bis ${fmt(LST.cur.max)}: nichts${st.lstSkipped ? ` (${st.lstSkipped} andere Version${st.lstSkipped > 1 ? 'en' : ''})` : ''} – ${st.lastMs} ms.` : (rotOn() && ROT.cur ? `${ROT.cur.name}: ` : '') + (st.rfSkipped ? `${st.rfSkipped} Angebote, aber keins mit Rating ${settings.rfMin}${settings.rfMax ? `–${settings.rfMax}` : '+'} (${st.lastMs} ms).` : `Nichts gefunden (${st.lastMs} ms) – nochmal.`) + fullHint; return; }
          if (st.pageFull && rfOn()) st.msg = fullHint.trim();
          st.rows = offers.map(mk).sort((a, b) => a.bin - b.bin);
          if (bidMode()) {
            const all = st.rows.length, maxEnd = Date.now() + (settings.bdMaxMin || 10) * 60000;
            st.rows = st.rows.filter((r) => r.nb < r.bin && r.endAt <= maxEnd && r.endAt > Date.now() + 2000 && (!st.bidLimit || r.nb <= st.bidLimit)).sort((a, b) => a.endAt - b.endAt);
            if (!st.rows.length) { st.msg = `${settings.snMode === 'list' && LST.cur ? `${LST.cur.name}: ` : ''}keine Auktion${st.bidLimit ? ` mit nächstem Gebot bis ${fmt(st.bidLimit)}` : ''}, die in ${settings.bdMaxMin} Min. endet (${all} Angebote geprüft, ${st.lastMs} ms).`; return; }
          }
          if (settings.snMode === 'list' && LST.cur && !LST.cur.rid && LST.cur.rating) { const m0 = st.rows.find((r) => r.p.rating === LST.cur.rating); if (m0 && m0.p.resourceId) { LST.cur.rid = m0.p.resourceId; saveSettings(); } }
          const names = [...new Set(st.rows.map((r) => r.p.name))];
          st.label = (bidMode() ? '🔨 ' : '') + (names.length === 1 ? `${st.rows[0].p.rating ?? ''} ${names[0]}` : `${names.length} verschiedene Karten`);
          st.msg = '';
          { let bi = 0, bv = -Infinity; st.rows.forEach((r, i) => { if (r.profBin != null && r.profBin > bv) { bv = r.profBin; bi = i; } }); st.sel = bi; }
          st.hitAt = performance.now();
          // Sofort-Kauf (nur wenn eingeschaltet UND eigener Max.-Sofortkauf gesetzt): günstigster Treffer im Limit, max. 1 Kauf pro Tipp
          const mbI = critMaxBuy();
          if (settings.snipeInstant && mbI > 0 && !bidMode()) {
            const bi = st.rows.findIndex((r) => r.bin <= mbI);
            if (bi >= 0) { st.sel = bi; st.msg = ''; act(bi, 'buy', true); beep(); return; }
          }
          autoArm();
          if (!st.arm && settings.snipeOneKey) {
            const b0 = st.rows[0];
            st.msg = critMaxBuy() ? '' : (b0 && b0.profBin != null ? `Treffer, aber Gewinn ${b0.profBin >= 0 ? '+' : '−'}${fmt(Math.abs(b0.profBin))} liegt unter deinem Minimum (+${fmt(settings.snipeMinProfit)}) – K kauft trotzdem (2×). Tipp: Max. Sofortkauf setzen.` : 'Treffer – Futbin-Preis lädt noch. Tipp: Max. Sofortkauf setzen, dann ist jeder Treffer sofort mit der Leertaste kaufbar.');
          }
          st.rows.filter((r) => r.p.isPlayer && !r.market).slice(0, 2).forEach((r) => {
            getPrice('futbin', r.p, 'futbin:snipe').then(() => { const n = mk({ raw: r.raw, p: r.p }); Object.assign(r, { market: n.market, maxBid: n.maxBid, profBin: n.profBin, profBid: n.profBid }); autoArm(); render(); }).catch(() => {});
          });
          return;
        }
        let s = findSearchButton();
        if (!s) {
          const back = findBackButton();
          if (back) { pressButton(back); s = await waitFor(findSearchButton, 1500, 40); }
          if (!s) { st.msg = 'Öffne einmal in der Web App „Transfers → Transfermarkt durchsuchen“ und stelle die Suche ein (Spieler, Qualität …). Danach suchst du nur noch hier.'; return; }
        }
        for (const [tid, r] of marketRows) if (!r.root.isConnected) marketRows.delete(tid);
        const before = new Set(marketRows.keys());
        if (settings.bumpMinBin) bumpMinBin();
        pressButton(s);
        st.stats.n++; noteSearch();
        const got = await waitFor(() => (noResults() ? 'none' : marketOffers().some((o) => !before.has(o.p.tradeId)) ? 'rows' : null), 4000, 50);
        st.t = Date.now();
        st.stats.ms += st.t - t0;
        if (got !== 'rows') { st.rows = []; st.msg = got === 'none' ? 'Nichts gefunden – nochmal tippen.' : 'Keine Ergebnisse erkannt – nochmal tippen.'; return; }
        await sleep(150);
        st.rows = marketOffers().filter((o) => !before.has(o.p.tradeId)).map((o) => mk({ p: o.p, raw: (marketRows.get(o.p.tradeId) || {}).raw })).filter((r) => r.raw).sort((a, b) => a.bin - b.bin);
        const names = [...new Set(st.rows.map((r) => r.p.name))];
        st.label = names.length === 1 ? `${st.rows[0].p.rating ?? ''} ${names[0]}` : `${names.length} verschiedene Karten`;
        st.msg = '';
        { let bi = 0, bv = -Infinity; st.rows.forEach((r, i) => { if (r.profBin != null && r.profBin > bv) { bv = r.profBin; bi = i; } }); st.sel = bi; }
        autoArm();
        // fehlende Futbin-Preise nachladen
        st.rows.filter((r) => r.p.isPlayer && !r.market).slice(0, 4).forEach((r) => {
          getPrice('futbin', r.p, 'futbin:snipe').then(() => { const n = mk({ raw: r.raw, p: r.p }); Object.assign(r, { market: n.market, maxBid: n.maxBid, profBin: n.profBin, profBid: n.profBid }); autoArm(); render(); }).catch(() => {});
        });
      } catch (e) { st.msg = 'Fehler: ' + e.message; } finally { st.busy = false; render(); }
    }

    async function act(i, kind, force, amt) {
      const r = st.rows[i];
      if (!r || r.busy || (r.done && !r.done.bad && kind === 'buy')) return;
      if (kind === 'bid' && r.lead && !amt) { r.done = { t: 'Du bist schon Höchstbietender' }; render(); return; }
      const amount = kind === 'buy' ? r.bin : (amt && amt >= r.nb ? amt : r.nb);
      const key = `${kind}:${i}`;
      const needConfirm = kind === 'buy' ? settings.buyConfirm : settings.bidConfirm;
      if (!force && needConfirm && (st.arm !== key || Date.now() - st.armT > st.armMs)) {
        st.arm = key; st.armT = Date.now(); st.armMs = 4000; render();
        setTimeout(() => { if (st.arm === key) { st.arm = null; render(); } }, 4000);
        return;
      }
      st.arm = null;
      const S = W.services && W.services.Item;
      if (!S || typeof S.bid !== 'function') { r.done = { bad: true, t: 'EA-Funktion zum Bieten nicht gefunden' }; render(); return; }
      if ((SBCUI.userCoins() ?? Infinity) < amount) { r.done = { bad: true, t: 'nicht genug Münzen' }; render(); return; }
      r.busy = true;
      const tb = performance.now();
      if (kind === 'buy') st.lastBuyAt = Date.now();
      const pr = obs(S.bid(r.raw, amount));   // Anfrage sofort raus, erst danach zeichnen
      render();
      try {
        const ev = await pr;
        st.lastBuyMs = Math.round(performance.now() - tb);
        if (st.hitAt) st.hitToBuy = Math.round(tb - st.hitAt);
        if (ev && ev.success === false) {
          const why = ERR[ev.status] || `Code ${ev.status || '?'}`;
          const whyShort = `${ERR_SHORT[ev.status] || 'abgelehnt'} (${ev.status || '?'})`;
          cooldown(ev.status);
          r.done = { bad: true, t: `${kind === 'buy' ? '✗ Nicht bekommen' : 'Gebot abgelehnt'}: ${why}` };
          if (kind === 'buy') result(r, false, whyShort);
        } else if (kind === 'buy') { r.done = { t: `✓ gekauft für ${fmt(amount)} – liegt in „Nicht zugewiesen“` }; showToast(`💰 ${r.p.name} für ${fmt(amount)} gekauft`); result(r, true); }
        else { r.lead = true; r.done = { t: `✓ Höchstbietender mit ${fmt(amount)} – Überboten-Alarm ist an` }; try { if (typeof TARGETS !== 'undefined' && TARGETS.track) TARGETS.track(r.tid, rowLimit(r)); } catch (e) { /* */ } r.cur = amount; r.nb = amount + stepFor(amount); if (r.market) r.profBid = afterTax(r.market) - r.nb; }
      } catch (e) { r.done = { bad: true, t: e.message }; if (kind === 'buy') result(r, false, /Zeitüberschreitung/.test(e.message) ? 'EA antwortet nicht' : e.message); }
      r.busy = false; render();
    }

    const sign = (v) => (v == null ? '' : `${v >= 0 ? '+' : '−'}${fmt(Math.abs(v))}`);
    function rowHtml(r, i, best) {
      const armB = st.arm === `buy:${i}`, armD = st.arm === `bid:${i}`;
      const bidOk = r.nb < r.bin;
      const worthBid = rowLimit(r) == null || r.nb <= rowLimit(r);
      const bought = r.done && !r.done.bad && /gekauft/.test(r.done.t);
      const sel = pc() && i === st.sel;
      return `<div class="by-r ${bought ? 'won' : ''} ${i === best ? 'best' : ''} ${sel ? 'sel' : ''}" data-row="${i}">
        <div class="by-c"><b>${esc(r.p.isCons ? '🧪' : r.p.rating ?? '')}</b><small>${esc(r.p.position || '')}</small></div>
        <div class="by-n"><div class="nm">${esc(r.p.name)}${i === best ? ' <span class="by-best">Bester Deal</span>' : ''}</div>
          <small><span class="by-cd ${r.endAt - Date.now() < 60000 ? 'hot' : ''}" data-end="${r.endAt}">${fmtTime(Math.max(0, Math.round((r.endAt - Date.now()) / 1000)))}</span> · Gebot ${r.cur ? fmt(r.cur) : '–'} · Markt ${r.market ? fmt(r.market) : '…'}${bidMode() && rowLimit(r) ? ` · Limit ${fmt(rowLimit(r))}` : ''}</small>
          ${r.done ? `<small class="${r.done.bad ? 'neg' : 'pos'}">${esc(r.done.t)}</small>` : r.lead ? '<small class="pos">✓ Du führst</small>' : ''}</div>
        ${bought ? '' : `<div class="by-a">
          <button data-by="buy" data-i="${i}" class="b ${armB ? 'arm' : ''}" ${r.busy ? 'disabled' : ''}><span class="l">${armB ? 'Sicher?' : 'Kaufen'}${sel ? kb('K') : ''}</span><b>${fmt(r.bin)}</b><small class="${r.profBin == null ? '' : r.profBin >= 0 ? 'pos' : 'neg'}">${r.profBin == null ? '&nbsp;' : sign(r.profBin)}</small></button>
          ${bidOk ? `<button data-by="bid" data-i="${i}" class="d ${armD ? 'arm' : ''} ${worthBid ? '' : 'no'}" ${r.busy ? 'disabled' : ''}><span class="l">${armD ? 'Sicher?' : 'Bieten'}${sel ? kb('B') : ''}</span><b>${fmt(r.nb)}</b><small class="${r.profBid == null ? '' : r.profBid >= 0 ? 'pos' : 'neg'}">${r.profBid == null ? '&nbsp;' : worthBid ? sign(r.profBid) : 'lohnt nicht'}</small></button>` : ''}
          ${bidMode() && bidOk && !r.lead && rowJump(r) ? `<button data-by="bidmax" data-i="${i}" class="d j" ${r.busy ? 'disabled' : ''} title="Sprung-Gebot: direkt dein Limit bieten – viele Mitbieter steigen dann aus"><span class="l">Limit</span><b>${fmt(rowJump(r))}</b><small class="${r.market ? (afterTax(r.market) - rowJump(r) >= 0 ? 'pos' : 'neg') : ''}">${r.market ? sign(afterTax(r.market) - rowJump(r)) : '&nbsp;'}</small></button>` : ''}
        </div>`}
      </div>`;
    }
    function rowJump(r) { const L = rowLimit(r); if (!L || L <= r.nb || L >= r.bin) return null; const s0 = stepFor(L); const v = Math.floor(L / s0) * s0; return v > r.nb ? v : null; }

    // ---------- Handy: ein großer Snipe-Knopf unten (auch bei geschlossenem Tool) ----------
    if (settings.snipeBtn === undefined) settings.snipeBtn = 'auto';   // 'auto' = Touch-Geräte · 'on' · 'off'
    const fb = document.createElement('div');
    fb.id = 'fcpt-snipebtn';
    fb.innerHTML = '<div style="position:relative"><span class="sb-grip" title="Ziehen zum Verschieben">⋮</span><button type="button" data-sb="go"></button></div><button type="button" data-sb="rb" class="rb"></button><div class="sb-st"></div>';
    document.body.appendChild(fb);
    GM_addStyle(`
      #fcpt-snipebtn{position:fixed;right:var(--fcpt-sbr, 12px);bottom:calc(env(safe-area-inset-bottom, 0px) + var(--fcpt-sbb, 90px));z-index:100001;display:none;flex-direction:column;align-items:flex-end;gap:4px;max-width:min(240px,70vw)}
      #fcpt-snipebtn.typing{display:none !important}
      #fcpt-snipebtn.show{display:flex}
      #fcpt-snipebtn button{min-width:96px;height:48px;padding:0 16px;border:0;border-radius:24px;background:#f2c14e;color:#15120a;font:800 16px system-ui,-apple-system,sans-serif;white-space:nowrap;box-shadow:0 8px 24px rgba(0,0,0,.5);touch-action:manipulation;-webkit-tap-highlight-color:transparent;-webkit-user-select:none;user-select:none}
      #fcpt-snipebtn button small{font-size:12px;font-weight:700;opacity:.9}
      #fcpt-snipebtn .sb-grip{position:absolute;left:-14px;top:50%;width:12px;height:28px;margin-top:-14px;border-radius:6px;background:rgba(11,15,23,.7);color:#a3aec2;font:700 10px/28px system-ui;text-align:center;touch-action:none}
      #fcpt-snipebtn button.buy{background:#f97316;color:#fff;animation:fcptArm 1s infinite}
      #fcpt-snipebtn button.wait{background:#3a3f4d;color:#c7cedb;cursor:not-allowed}
      #fcpt-snipebtn button.busy{opacity:.75}
      #fcpt-snipebtn button.ok{background:#16a34a;color:#fff}
      #fcpt-snipebtn button.fail{background:#dc2626;color:#fff;animation:fcptShake .35s}
      @keyframes fcptShake{0%,100%{transform:translateX(0)}25%{transform:translateX(-6px)}75%{transform:translateX(6px)}}
      #fcpt-snipebtn button:active{transform:scale(.97)}
      #fcpt-snipebtn .sb-st{max-width:100%;background:rgba(11,15,23,.92);color:#e9edf5;border:1px solid #263049;border-radius:10px;padding:3px 8px;font:600 11px system-ui,sans-serif;text-align:right}
      #fcpt-snipebtn .sb-st:empty{display:none}
      #fcpt-snipebtn button.rb{display:none;min-width:0;height:38px;font-size:13px;background:#7c3aed;color:#fff;animation:fcptArm 1s infinite}#fcpt-snipebtn button.rb.on{display:block}#fcpt-snipebtn button.rb.no{background:#475069;animation:none}
      @keyframes fcptArm{50%{filter:brightness(1.25)}}`);
    const touch = () => !!(W.matchMedia && W.matchMedia('(pointer: coarse)').matches) || 'ontouchstart' in W;
    function armedRow() { return st.arm && /^(buy|bid):/.test(st.arm) && st.armMs > 4000 ? st.rows[+st.arm.split(':')[1]] : null; }
    function updateFloat() {
      const want = settings.snipeBtn === 'on' || (settings.snipeBtn === 'auto' && touch());
      const show = want && settings.snipeTurbo && (!!TC.crit || settings.snMode === 'rating' || settings.snMode === 'list' || settings.snMode === 'custom') && !panel.classList.contains('open');
      fb.classList.toggle('show', show);
      if (!show) return;
      const pos = settings.sbPos || {};
      fb.style.setProperty('--fcpt-sbb', `${pos.b != null ? pos.b : (settings.iosBottom || 80) + 12}px`);
      fb.style.setProperty('--fcpt-sbr', `${pos.r != null ? pos.r : 12}px`);
      const b = fb.querySelector('[data-sb="go"]');
      const ob = obAlert(), rb = fb.querySelector('[data-sb="rb"]');
      rb.className = `rb ${ob ? 'on' : ''} ${ob && !ob.worth ? 'no' : ''}`;
      if (ob) rb.textContent = ob.worth ? `🔔 Überboten: ${ob.p.name} – nachbieten ${fmt(ob.nb)}` : `🔔 ${ob.p.name}: über Limit (✕)`;
      const ar = armedRow();
      const fl = st.flash && Date.now() < st.flash.until ? st.flash : null;
      b.className = fl ? (fl.ok ? 'ok' : 'fail') : ar ? 'buy' : st.busy ? 'busy' : paceLocked() ? 'wait' : '';
      b.disabled = !fl && !ar && !!paceLocked();
      if (coolLeft() && !fl) { b.className = 'fail'; b.innerHTML = `⛔ ${coolLeft()} s`; fb.querySelector('.sb-st').textContent = `EA-Code ${st.coolCode} – Pause`; return; }
      b.innerHTML = fl ? `${esc(fl.text)}${fl.sub ? ` <small>· ${esc(fl.sub)}</small>` : ''}` : ar ? (st.arm.startsWith('bid:') ? `BIETEN ${fmt(ar.nb)}` : `KAUFEN ${fmt(ar.bin)}${ar.profBin != null ? ` <small>(${sign(ar.profBin)})</small>` : ''}`) : st.busy ? 'Sucht …' : paceLocked() ? `⏳ ${(paceLocked() / 1000).toFixed(1).replace('.', ',')} s` : st.pending ? `⏳ ${(Math.max(0, st.pendingAt - Date.now()) / 1000).toFixed(1).replace('.', ',')} s` : `⚡ ${rfOn() ? `${settings.rfMin}${settings.rfMax ? `–${settings.rfMax}` : '+'}` : settings.snMode === 'list' ? 'Liste' : 'Snipe'}${bidMode() ? ' 🔨' : ''}${(settings.snipeInstant || rfOn()) && critMaxBuy() ? ` <small>≤ ${fmt(critMaxBuy())}</small>` : ''}`;
      const done = st.rows.find((r) => r.done);
      const rr = rate();
      if (rr.lvl === 'red' && !ar && !fl) { fb.querySelector('.sb-st').textContent = `🔴 Pause · ${rr.m}/${rr.lim} pro Min${rr.wait ? ` · grün in ${rr.wait} s` : ''}`; return; }
      fb.querySelector('.sb-st').textContent = (rr.lvl === 'warn' && !ar ? `🟡 ${rr.m}/${rr.lim} · ` : '') + (st.msg && !ar ? st.msg.replace(/^🎯 /, '').slice(0, 120)
        : ar ? 'Nochmal tippen = kaufen'
          : rotOn() && ROT.cur && !st.rows.length ? `zuletzt: ${ROT.cur.name}`
          : settings.snMode === 'list' && LST.cur && !st.rows.length ? `zuletzt: ${LST.cur.name} ≤ ${fmt(LST.cur.max)}`
          : done ? done.done.t.replace(/ – .*/, '')
            : st.rows.length ? `${st.rows.length} Treffer, keiner im Max.-Preis` : '');
    }
    fb.querySelector('[data-sb="go"]').addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); mainAction(); });
    fb.querySelector('[data-sb="rb"]').addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); const a = obAlert(); if (a && a.worth) TARGETS.rebid(); else if (typeof TARGETS !== 'undefined') TARGETS.dismiss(); setTimeout(updateFloat, 50); });
    // Verschieben: am Griff ⋮ ziehen (Position wird gemerkt)
    const grip = fb.querySelector('.sb-grip');
    grip.addEventListener('pointerdown', (e) => {
      e.preventDefault(); e.stopPropagation();
      try { grip.setPointerCapture(e.pointerId); } catch (er) { /* */ }
      const r0 = fb.getBoundingClientRect(), sx = e.clientX, sy = e.clientY;
      const R0 = W.innerWidth - r0.right, B0 = W.innerHeight - r0.bottom;
      const mv = (ev) => {
        const r = Math.max(0, Math.min(W.innerWidth - 80, R0 - (ev.clientX - sx)));
        const b = Math.max(0, Math.min(W.innerHeight - 60, B0 - (ev.clientY - sy)));
        settings.sbPos = { r: Math.round(r), b: Math.round(b) };
        fb.style.setProperty('--fcpt-sbr', `${settings.sbPos.r}px`);
        fb.style.setProperty('--fcpt-sbb', `${settings.sbPos.b}px`);
      };
      const up = () => { grip.removeEventListener('pointermove', mv); grip.removeEventListener('pointerup', up); grip.removeEventListener('pointercancel', up); saveSettings(); };
      grip.addEventListener('pointermove', mv); grip.addEventListener('pointerup', up); grip.addEventListener('pointercancel', up);
    });
    // Beim Eintippen in EAs Felder (Preise usw.) ausblenden – die Tastatur braucht Platz
    document.addEventListener('focusin', (e) => { const t = e.target; if (t && /^(INPUT|SELECT|TEXTAREA)$/.test(t.tagName) && !t.closest('#fcpt-panel')) fb.classList.add('typing'); }, true);
    document.addEventListener('focusout', () => setTimeout(() => { const a = document.activeElement; if (!a || !/^(INPUT|SELECT|TEXTAREA)$/.test(a.tagName)) fb.classList.remove('typing'); }, 150), true);
    setInterval(updateFloat, 1000);

    // ---------- EINFACH: Was snipen? + Max. Preis – der Rest passiert automatisch ----------
    if (settings.snMode === undefined) settings.snMode = settings.rfMin > 0 ? 'rating' : 'ea';
    if (settings.snRating === undefined) settings.snRating = settings.rfMin || 88;
    if (settings.snRatingUp === undefined) settings.snRatingUp = false;
    if (settings.snMax === undefined) settings.snMax = 0;
    function ensureCrit() {
      if (TC.crit) return true;
      try { const VM = W.UTBucketedItemSearchViewModel; if (VM) { TC.crit = new VM().searchCriteria; } } catch (e) { /* */ }
      if (!TC.crit && typeof W.UTSearchCriteriaDTO === 'function') { try { TC.crit = new W.UTSearchCriteriaDTO(); } catch (e) { /* */ } }
      if (TC.crit) { try { if (W.SearchType && W.SearchType.PLAYER) TC.crit.type = W.SearchType.PLAYER; } catch (e) { /* */ } TC.keys = Object.keys(TC.crit); TC.own = true; }
      return !!TC.crit;
    }
    function applySimple() {
      const why = applySimple0();
      if (why || !TC.crit) return why;
      if (settings.snMode === 'custom') { st.bidLimit = bidMode() ? (settings.cs.maxBid || settings.cs.maxBuy || 0) : 0; st.bidMoved = false; return ''; }
      const km = fld(/^max_?(buy|bin|buynow)$/i) || 'maxBuy', kd = fld(/^max_?bid$/i) || 'maxBid';
      if (bidMode()) {
        const lim = toNum(TC.crit[km]) || (st.bidMoved ? toNum(TC.crit[kd]) : 0) || 0;
        st.bidLimit = lim; st.bidMoved = true;
        TC.crit[kd] = lim || 0; TC.crit[km] = 0;
      } else if (st.bidMoved) {
        if (!toNum(TC.crit[km]) && toNum(TC.crit[kd])) TC.crit[km] = TC.crit[kd];
        TC.crit[kd] = 0; st.bidMoved = false; st.bidLimit = 0;
      }
      return '';
    }
    // ---------- Eigene Transfermarkt-Suche (Filter direkt im Tool) ----------
    if (!settings.cs || typeof settings.cs !== 'object') settings.cs = { lvl: 'any', rar: 'any', pos: 'any', lg: 0, nat: 0, minBid: 0, maxBid: 0, minBuy: 0, maxBuy: 0, pl: null };
    const CS = { crit: null, prev: null, found: [], q: '', busy: false, page: 1 };
    const CS_POS = ['GK', 'RB', 'CB', 'LB', 'CDM', 'CM', 'CAM', 'RM', 'LM', 'RW', 'LW', 'ST'];
    const CS_LG = [[13, 'Premier League'], [53, 'LALIGA'], [19, 'Bundesliga'], [31, 'Serie A'], [16, 'Ligue 1'], [10, 'Eredivisie'], [308, 'Liga Portugal'], [68, 'Süper Lig'], [350, 'Saudi Pro League'], [39, 'MLS'], [14, 'Championship'], [20, '2. Bundesliga'], [2118, 'Icons']];
    const CS_NAT = [[21, 'Deutschland'], [14, 'England'], [18, 'Frankreich'], [45, 'Spanien'], [27, 'Italien'], [38, 'Portugal'], [34, 'Niederlande'], [7, 'Belgien'], [54, 'Brasilien'], [52, 'Argentinien'], [4, 'Österreich'], [47, 'Schweiz'], [10, 'Kroatien'], [46, 'Schweden'], [13, 'Dänemark'], [37, 'Polen'], [48, 'Türkei'], [95, 'USA'], [129, 'Marokko'], [136, 'Nigeria']];
    function leaveCus() { if (TC.crit && TC.crit === CS.crit) { TC.crit = CS.prev; TC.own = !CS.prev; } }
    function cusApply() {
      if (!CS.crit) { const prev = TC.crit, own = TC.own; TC.crit = null; ensureCrit(); CS.crit = TC.crit; TC.crit = prev; TC.own = own; }
      if (!CS.crit) return 'EA-Suche nicht verfügbar – Web App neu laden.';
      if (TC.crit !== CS.crit) { if (TC.crit && !TC.own && TC.crit !== LST.crit) CS.prev = TC.crit; TC.crit = CS.crit; TC.own = true; }
      const c = CS.crit, f = settings.cs;
      const set = (re, def, v) => { const k = Object.keys(c).find((x) => re.test(x)) || def; c[k] = v; };
      set(/^masked_?def_?id$/i, 'maskedDefId', f.pl ? f.pl.asset : 0);
      set(/^level$/i, 'level', f.lvl || 'any');
      set(/^position$/i, 'position', f.pos && f.pos !== 'any' ? f.pos : 'any');
      set(/^league$/i, 'league', f.lg || -1);
      set(/^nation$/i, 'nation', f.nat || -1);
      set(/^rarit(y|ies)$/i, 'rarities', f.rar === 'rare' ? [1] : f.rar === 'common' ? [0] : []);
      set(/^min_?bid$/i, 'minBid', f.minBid || 0);
      set(/^max_?bid$/i, 'maxBid', f.maxBid || 0);
      set(/^min_?(buy|bin|buynow)$/i, 'minBuy', f.minBuy || 0);
      set(/^max_?(buy|bin|buynow)$/i, 'maxBuy', f.maxBuy || 0);
      TC.keys = Object.keys(c);
      return '';
    }
    async function csFind(q) {
      CS.busy = true; render();
      try { await lstFind(q); CS.found = LST.found.slice(); LST.found = []; CS.q = LST.q; } finally { CS.busy = false; render(); }
    }
    function cusHtml() {
      const f = settings.cs;
      const opt = (arr, v) => arr.map(([k, l]) => `<option value="${k}" ${String(v) === String(k) ? 'selected' : ''}>${esc(l)}</option>`).join('');
      return `<div class="cs">
        <div class="cs-r"><label class="cs-w">Spieler${f.pl ? `<span class="cs-pl"><b>${f.pl.rating || ''}</b> ${esc(f.pl.name)} <button data-cs="clrpl" title="Spieler entfernen">✕</button></span>` : `<span class="cs-q"><input type="text" data-csq placeholder="Name (leer = alle Spieler)" value="${esc(CS.q)}"><button class="fcpt-smallbtn" data-cs="find" ${CS.busy ? 'disabled' : ''}>🔍</button></span>`}</label></div>
        ${!f.pl && CS.found.length ? `<div class="cs-found">${CS.found.map((o, i) => `<button data-csp="${i}">${o.rating ? `<b>${o.rating}</b> ` : ''}${esc(o.name)}</button>`).join('')}</div>` : ''}
        <div class="cs-g">
          <label>Qualität<select data-csf="lvl">${opt([['any', 'Alle'], ['bronze', 'Bronze'], ['silver', 'Silber'], ['gold', 'Gold']], f.lvl)}</select></label>
          <label>Seltenheit<select data-csf="rar">${opt([['any', 'Alle'], ['rare', 'Selten'], ['common', 'Gewöhnlich']], f.rar)}</select></label>
          <label>Position<select data-csf="pos">${opt([['any', 'Alle']].concat(CS_POS.map((x) => [x, x])), f.pos)}</select></label>
          <label>Liga<select data-csf="lg">${opt([[0, 'Alle']].concat(CS_LG), f.lg)}</select></label>
          <label>Nation<select data-csf="nat">${opt([[0, 'Alle']].concat(CS_NAT), f.nat)}</select></label>
        </div>
        <div class="cs-g cs-p">
          <label>Gebot min.<input type="number" min="0" step="50" data-csn="minBid" value="${f.minBid || ''}" placeholder="–"></label>
          <label>Gebot max.<input type="number" min="0" step="50" data-csn="maxBid" value="${f.maxBid || ''}" placeholder="–"></label>
          <label>Sofortkauf min.<input type="number" min="0" step="50" data-csn="minBuy" value="${f.minBuy || ''}" placeholder="–"></label>
          <label>Sofortkauf max.<input type="number" min="0" step="50" data-csn="maxBuy" value="${f.maxBuy || ''}" placeholder="–"></label>
        </div>
        <div class="cs-a"><button class="fcpt-smallbtn" data-cs="reset">Filter zurücksetzen</button>${st.rows.length || CS.page > 1 ? `<span class="by-keys">Seite ${CS.page}</span>${CS.page > 1 ? '<button class="fcpt-smallbtn" data-cs="prev">◀ Vorige</button>' : ''}${st.pageFull ? '<button class="fcpt-smallbtn" data-cs="next">Nächste Seite ▶</button>' : ''}` : ''}</div>
      </div>`;
    }
    function applySimple0() {
      if (settings.snMode !== 'custom') leaveCus();
      if (settings.snMode === 'custom') {
        if (settings.rfMin) { settings.rfMin = 0; settings.rfMax = 0; rotRestore(); }
        leaveList();
        return cusApply();
      }
      if (settings.snMode === 'list') {
        if (settings.rfMin) { settings.rfMin = 0; settings.rfMax = 0; rotRestore(); }
        const act = lstActive();
        if (!act.length) return 'Trag erst Spieler mit Max.-Preis in deine Liste ein (📋 Liste).';
        if (!LST.crit) { const prev = TC.crit, own = TC.own; TC.crit = null; ensureCrit(); LST.crit = TC.crit; TC.crit = prev; TC.own = own; }
        if (!LST.crit) return 'EA-Suche nicht verfügbar – Web App neu laden.';
        if (TC.crit !== LST.crit) { if (TC.crit && !TC.own) LST.prev = TC.crit; TC.crit = LST.crit; TC.own = true; TC.keys = Object.keys(TC.crit); }
        const e = act[LST.i % act.length]; LST.i++; LST.cur = e;
        TC.crit[fld(/^masked_?def_?id$/i) || 'maskedDefId'] = e.asset;
        TC.crit[fld(/^max_?(buy|bin|buynow)$/i) || 'maxBuy'] = e.max;
        return '';
      }
      leaveList();
      if (settings.snMode === 'rating') {
        if (!ensureCrit()) return 'EA-Suche nicht verfügbar – Web App neu laden.';
        settings.rfMin = settings.snRating; settings.rfMax = settings.snRatingUp ? 0 : settings.snRating; settings.rfMode = 'rot';
      } else {
        if (settings.rfMin) { settings.rfMin = 0; settings.rfMax = 0; rotRestore(); }
        if (!TC.crit || TC.own) return 'Such in der Web App einmal nach dem Spieler (Transfermarkt → Spielername → Suchen). Danach reicht hier die Leertaste.';
      }
      if (settings.snMax > 0) { const k = fld(/^max_?(buy|bin|buynow)$/i) || 'maxBuy'; TC.crit[k] = settings.snMax; }
      return '';
    }
    // ---------- MEINE LISTE: eigene Spieler mit eigenem Max.-Preis, reihum gesnipt ----------
    if (!Array.isArray(settings.snList)) settings.snList = [];   // {asset, name, rating, max, off}
    const LST = { i: 0, cur: null, crit: null, prev: null, found: [], q: '', busy: false };
    const lstActive = () => settings.snList.filter((e) => !e.off && e.max > 0 && e.asset);
    const lstOk = (p) => settings.snMode !== 'list' || !LST.cur || !LST.cur.rating || p.rating === LST.cur.rating;
    function lstAdd(o) {
      if (!o || !o.asset) return false;
      const ex = settings.snList.find((e) => String(e.asset) === String(o.asset) && (e.rating || 0) === (o.rating || 0));
      if (ex) { st.msg = `${ex.name} steht schon in deiner Liste.`; return false; }
      settings.snList.push({ asset: o.asset, rid: o.rid || null, name: o.name || `#${o.asset}`, rating: o.rating || 0, max: o.max || 0, off: false, fb: o.fb || null });
      if (settings.snList.length > 40) settings.snList.shift();
      st.msg = `${o.name} hinzugefügt${o.max ? '' : ' – jetzt noch den Max.-Preis eintragen'}.`; saveSettings(); return true;
    }
    // Spieler, nach dem du zuletzt in der Web App gesucht hast
    function lstFromEA() {
      const c = (TC.crit && !TC.own) ? TC.crit : LST.prev;
      const kd = c && Object.keys(c).find((k) => /^masked_?def_?id$/i.test(k));
      const asset = kd && toNum(c[kd]);
      if (!asset) { st.msg = 'Such zuerst in der Web App nach dem Spieler (Transfermarkt → Name → Suchen), dann hier nochmal tippen.'; return; }
      const rs = st.rows.filter((r) => { try { return toNum(r.raw.assetId ?? r.raw._assetId) === asset; } catch (e) { return false; } });
      const rr = rs.length ? rs : st.rows;
      const ratings = [...new Set(rr.map((r) => r.p.rating))];
      const kmx = Object.keys(c).find((k) => /^max_?(buy|bin|buynow)$/i.test(k));
      lstAdd({ asset, rid: ratings.length === 1 && rr.length ? rr[0].p.resourceId : null, name: rr.length ? rr[0].p.name : `Spieler #${asset}`, rating: ratings.length === 1 ? ratings[0] : 0, max: (kmx && toNum(c[kmx])) || settings.snMax || 0 });
    }
    // Namenssuche: EAs Spielerdatenbank (falls vorhanden) + geladene Rating-Liste
    async function lstFind(q) {
      q = String(q || '').trim().toLowerCase();
      LST.q = q; LST.found = [];
      if (q.length < 3) { st.msg = 'Mindestens 3 Buchstaben eingeben.'; return; }
      const seen = new Set();
      const add = (o) => { const k = `${o.asset}-${o.rating || 0}`; if (!o.asset || seen.has(k)) return; seen.add(k); LST.found.push(o); };
      const nm = (m) => m.commonName || m.c || [m.firstName || m.f, m.lastName || m.l].filter(Boolean).join(' ') || m.name || '';
      try {
        const R = W.repositories && (W.repositories.PlayerMeta || W.repositories.PlayerMetaData);
        if (R && typeof R.search === 'function') {
          let res = R.search({ name: q });
          if (res && typeof res.then === 'function') res = await res;
          if (res && !Array.isArray(res) && Array.isArray(res.items)) res = res.items;
          (Array.isArray(res) ? res : []).slice(0, 20).forEach((m) => add({ asset: toNum(m.id), rid: toNum(m.id), name: nm(m), rating: toNum(m.rating || m.r) || 0 }));
        }
      } catch (e) { /* */ }
      ROT.list.forEach((x) => { if (String(x.name).toLowerCase().includes(q)) add({ asset: x.asset, rid: x.rid || null, name: x.name, rating: x.rating, price: x.fb || x.price }); });
      LST.found = LST.found.slice(0, 15);
      st.msg = LST.found.length ? '' : `„${q}“ nicht gefunden. Alternative: In der Web App nach dem Spieler suchen, dann „＋ aus EA-Suche“.`;
    }
    // Futbin-Preis je Listenspieler + Vorschlag „lohnt bis“ (Weiterverkauf nach 5 % Steuer mit deinem Mindestgewinn)
    const lstRid = (e) => e.rid || (!e.rating ? e.asset : null);
    const lohntBis = (fbp) => { if (!fbp) return 0; const st0 = stepFor(fbp); return Math.max(0, Math.floor((afterTax(fbp) - (settings.snipeMinProfit || 0)) / st0) * st0); };
    function lstCached() { settings.snList.forEach((e) => { const r = lstRid(e); const c = r && cacheGet(`futbin:${settings.platform}:${r}`); if (c) e.fb = c; }); }
    const LCHK = { run: false, done: 0, total: 0 };
    async function lstPriceCheck() {
      if (LCHK.run) { LCHK.run = false; return; }
      const todo = settings.snList.filter((e) => lstRid(e));
      LCHK.run = true; LCHK.done = 0; LCHK.total = todo.length; render();
      for (const e of todo) {
        if (!LCHK.run) break;
        try { const v = await getPrice('futbin', { resourceId: lstRid(e), name: e.name, fullName: e.name, rating: e.rating, isPlayer: true }, 'futbin:lst'); if (v) { e.fb = v; e.fbErr = 0; } else e.fbErr = 1; }
        catch (er) { e.fbErr = 1; if (/Schutzseite/.test(er.message)) { st.msg = er.message; break; } }
        LCHK.done++; saveSettings(); render();
      }
      LCHK.run = false; saveSettings(); render();
    }
    function lstFbHtml(e, i) {
      const sx = settings.snStats[`${e.asset}-${e.rating || 0}`];
      const sl = sx && sx.n ? `<div class="by-lst-fb mut">📊 ${sx.n} Suchen · ${sx.hit} Treffer · ${sx.buy} gekauft${sx.miss ? ` · ${sx.miss} verpasst` : ''}${sx.n >= 30 && !sx.hit ? ' · <b>bisher nie getroffen – Preis zu niedrig?</b>' : ''}</div>` : '';
      return lstFbHtml0(e, i) + sl;
    }
    function lstFbHtml0(e, i) {
      if (!lstRid(e)) return '<div class="by-lst-fb mut">Futbin: Version noch unbekannt – wird beim ersten Treffer erkannt</div>';
      if (!e.fb) return `<div class="by-lst-fb mut">Futbin: ${e.fbErr ? 'nicht gefunden' : '– (💰 Preise holen)'}</div>`;
      const lb = lohntBis(e.fb), over = e.max && e.max > e.fb;
      return `<div class="by-lst-fb ${over ? 'warn' : ''}">Futbin <b>${fmt(e.fb)}</b> · lohnt bis <b>${fmt(lb)}</b>${e.max && !over ? ` · Gewinn ab deinem Preis: ${sign(afterTax(e.fb) - e.max)}` : ''}${over ? ' · ⚠ dein Preis liegt über dem Marktpreis' : ''}
        ${lb && lb !== e.max ? `<button class="fcpt-smallbtn" data-lu="${i}" title="„lohnt bis“ als Max.-Preis übernehmen">↧ übernehmen</button>` : ''}</div>`;
    }
    function lstHtml() {
      lstCached();
      const L = settings.snList, act = lstActive().length;
      return `<div class="by-lst">
        ${L.length ? `<div class="by-lst-rows">${L.map((e, i) => `<div class="by-lst-r ${e.off ? 'off' : ''} ${LST.cur === e ? 'cur' : ''}">
            <label class="ck" title="an/aus"><input type="checkbox" data-lo="${i}" ${e.off ? '' : 'checked'}></label>
            <span class="nm">${esc(e.name)}</span>
            <label title="Welche Version (Rating). Leer = jede Version dieses Spielers">⭐<input type="number" min="0" max="99" data-lr="${i}" value="${e.rating || ''}" placeholder="alle"></label>
            <label title="Höchstens so viel zahlst du für diesen Spieler">bis<input type="number" min="0" step="50" data-lm="${i}" value="${e.max || ''}" placeholder="Preis"></label>
            <button class="by-rx" data-ld="${i}" title="aus der Liste löschen">✕</button>${lstFbHtml(e, i)}</div>`).join('')}</div>
          <div class="by-rot-tools"><button class="fcpt-smallbtn" data-lx="1" title="Liste als Code kopieren – z. B. vom PC aufs Handy übertragen">⤴ Liste exportieren</button></div>
          <div class="by-rot-tools"><button class="fcpt-smallbtn" data-lp="1">${LCHK.run ? `⏹ Stopp (${LCHK.done}/${LCHK.total})` : '💰 Futbin-Preise holen'}</button><span>„lohnt bis“ = Futbin-Preis − 5 % Steuer − ${fmt(settings.snipeMinProfit || 0)} Mindestgewinn</span></div>` : '<div class="by-keys">Noch leer – unten Spieler suchen und hinzufügen.</div>'}
        <div class="by-lst-add"><input type="text" data-lq="1" placeholder="Spielername, z. B. Mbappé" value="${esc(LST.q)}"><button class="fcpt-smallbtn" data-lf="1" ${LST.busy ? 'disabled' : ''}>🔍</button><button class="fcpt-smallbtn" data-le="1" title="Spieler aus deiner letzten Suche in der Web App übernehmen">＋ aus EA-Suche</button><button class="fcpt-smallbtn" data-li="1" title="Liste von einem anderen Gerät übernehmen (Code einfügen)">⤵</button></div>
        ${LST.found.length ? `<div class="by-lst-found">${LST.found.map((o, i) => `<div class="pt-r"><span>${o.rating ? `<b>${o.rating}</b> ` : ''}${esc(o.name)}${o.price ? ` · ≈ ${fmt(o.price)}` : ''}</span><button class="fcpt-smallbtn" data-la="${i}">＋</button></div>`).join('')}</div>` : ''}
        ${syncHtml()}
        <div class="by-keys">${act ? `🔄 ${act} Spieler aktiv – jeder Tipp prüft den nächsten mit seinem eigenen Max.-Preis${LST.cur ? ` · zuletzt: <b>${esc(LST.cur.name)}</b> bis ${fmt(LST.cur.max)}` : ''}` : 'Spieler ohne Preis werden nicht gesucht.'}</div></div>`;
    }
    // ---------- Sync PC ↔ Handy über einen privaten GitHub-Gist (nur Listen/Ziele/Festpreise) ----------
    if (settings.syncOn === undefined) settings.syncOn = false;
    const SYNC = { busy: false, msg: '', at: 0, hash: null };
    const GIST_DESC = 'fc27-preis-tool-sync', GIST_FILE = 'fc27-sync.json';
    const syncData = () => ({ snList: settings.snList || [], snipeTargets: settings.snipeTargets || [], listPresets: settings.listPresets || {}, rotExcl: settings.rotExcl || {}, protAssets: settings.protAssets || [], sbcLocked: settings.sbcLocked || [] });
    const syncHash = () => JSON.stringify(syncData());
    function gh(method, url, body) {
      return new Promise((resolve, reject) => GM_xmlhttpRequest({
        method, url: 'https://api.github.com' + url, timeout: 15000,
        headers: { Authorization: `Bearer ${settings.syncToken}`, Accept: 'application/vnd.github+json', 'Content-Type': 'application/json' },
        data: body ? JSON.stringify(body) : undefined,
        onload: (r) => {
          if (r.status >= 200 && r.status < 300) { try { resolve(JSON.parse(r.responseText || '{}')); } catch (e) { resolve({}); } return; }
          reject(new Error(r.status === 401 ? 'Token ungültig oder abgelaufen' : r.status === 403 || r.status === 404 ? 'Token hat keine Gist-Berechtigung' : `GitHub-Fehler ${r.status}`));
        },
        onerror: () => reject(new Error('GitHub nicht erreichbar')), ontimeout: () => reject(new Error('GitHub antwortet nicht')),
      }));
    }
    async function syncFindGist() {
      if (settings.syncGist) return settings.syncGist;
      const list = await gh('GET', '/gists?per_page=100');
      const g = (list || []).find((x) => x.description === GIST_DESC && x.files && x.files[GIST_FILE]);
      if (g) { settings.syncGist = g.id; saveSettings(); }
      return settings.syncGist || null;
    }
    // Neuerer Stand gewinnt (ganzer Datensatz)
    async function syncNow(why) {
      if (!settings.syncOn || !settings.syncToken || SYNC.busy) return;
      SYNC.busy = true;
      try {
        const id = await syncFindGist();
        let remote = null;
        if (id) {
          const g = await gh('GET', `/gists/${id}`);
          const f = g.files && g.files[GIST_FILE];
          if (f && f.content) { try { remote = JSON.parse(f.content); } catch (e) { /* */ } }
        }
        const localT = settings.syncT || 0, h = syncHash();
        const localChanged = SYNC.hash !== null && h !== SYNC.hash;
        if (remote && !localT && (settings.snList || []).length) {
          // erstes Mal auf diesem Gerät, hier gibt es schon eine Liste: zusammenführen statt überschreiben
          const keyOf = (x) => `${x.asset}-${x.rating || 0}`;
          const merged = (remote.data.snList || []).slice();
          for (const x of settings.snList) if (!merged.some((y) => keyOf(y) === keyOf(x))) merged.push(x);
          settings.snList = merged;
          settings.snipeTargets = (remote.data.snipeTargets || []).concat((settings.snipeTargets || []).filter((x) => !(remote.data.snipeTargets || []).some((y) => y.id === x.id))).slice(-12);
          settings.listPresets = Object.assign({}, remote.data.listPresets || {}, settings.listPresets || {});
          settings.syncT = Date.now();
          const content = JSON.stringify({ t: settings.syncT, data: syncData() });
          await gh('PATCH', `/gists/${id}`, { files: { [GIST_FILE]: { content } } });
          saveSettings(); SYNC.hash = syncHash(); SYNC.msg = '🔀 Listen von beiden Geräten zusammengeführt'; render();
        } else if (remote && remote.t > localT && !localChanged) {
          Object.assign(settings, { snList: remote.data.snList || [], snipeTargets: remote.data.snipeTargets || [], listPresets: remote.data.listPresets || {}, rotExcl: remote.data.rotExcl || {}, protAssets: remote.data.protAssets || settings.protAssets || [], sbcLocked: remote.data.sbcLocked || settings.sbcLocked || [] });
          settings.syncT = remote.t; saveSettings(); SYNC.hash = syncHash();
          SYNC.msg = `⬇ Vom anderen Gerät übernommen (${new Date(remote.t).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })})`;
          render();
        } else if (!remote || localChanged || localT > (remote.t || 0)) {
          if (localChanged || !localT) settings.syncT = Date.now();
          const content = JSON.stringify({ t: settings.syncT, data: syncData() });
          if (id) await gh('PATCH', `/gists/${id}`, { files: { [GIST_FILE]: { content } } });
          else { const g = await gh('POST', '/gists', { description: GIST_DESC, public: false, files: { [GIST_FILE]: { content } } }); settings.syncGist = g.id; }
          saveSettings(); SYNC.hash = syncHash();
          SYNC.msg = `⬆ Gespeichert (${new Date().toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })})`;
        } else { SYNC.hash = h; SYNC.msg = `✓ Aktuell (${new Date().toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })})`; }
        SYNC.at = Date.now();
      } catch (e) { SYNC.msg = '⚠ ' + e.message; } finally { SYNC.busy = false; if (box && settings.snMode === 'list') { const el = box.querySelector('[data-syst]'); if (el) el.textContent = SYNC.msg; } }
    }
    // Änderungen erkennen (alle 4 s) und hochladen; beim Start, Zurückkehren in den Tab und alle 2 Min. abgleichen
    setInterval(() => {
      if (!settings.syncOn || !settings.syncToken || SYNC.busy || document.visibilityState !== 'visible') return;
      if (SYNC.hash !== null && syncHash() !== SYNC.hash) { syncNow('change'); return; }
      if (Date.now() - SYNC.at > 120000) syncNow('poll');
    }, 4000);
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') setTimeout(() => syncNow('visible'), 800); });
    setTimeout(() => syncNow('start'), 2500);
    function syncHtml() {
      return `<details class="by-st by-sync"${SYNC.open ? ' open' : ''}><summary>🔄 Sync PC ↔ Handy ${settings.syncOn && settings.syncToken ? '<b class="pos">an</b>' : '(aus)'}</summary>
        <div class="by-keys">Hält „Meine Liste“, Snipe-Ziele und Festpreise auf allen Geräten gleich – über einen <b>privaten Gist</b> in deinem GitHub-Konto. Auf jedem Gerät einmal denselben Token eintragen.</div>
        <div class="by-lst-add"><input type="password" data-syt="1" placeholder="GitHub-Token (nur Recht „gist“)" value="${settings.syncToken ? '••••••••' : ''}" autocomplete="off"><button class="fcpt-smallbtn" data-sys="1">${settings.syncOn ? 'Jetzt abgleichen' : 'Sync einschalten'}</button>${settings.syncOn ? '<button class="fcpt-smallbtn" data-syx="1">Aus</button>' : ''}</div>
        <div class="by-keys" data-syst="1">${esc(SYNC.msg || '')}</div>
        <div class="by-keys">Token erstellen: github.com → Settings → Developer settings → Personal access tokens → Tokens (classic) → „Generate new token“ → nur Haken bei <b>gist</b>.</div></details>`;
    }
    function leaveList() { if (TC.crit && TC.crit === LST.crit) { TC.crit = LST.prev; TC.own = !LST.prev; LST.cur = null; } }
    // kurze Beschreibung der übernommenen EA-Suche
    function critSummary() {
      const c = TC.crit || {}, g = (re) => { const k = Object.keys(c).find((x) => re.test(x)); return k ? c[k] : null; };
      const parts = [];
      const def = toNum(g(/^masked_?def_?id$/i)); parts.push(def ? 'ein bestimmter Spieler' : 'nur Filter, kein Spieler');
      const lev = g(/^level$/i); if (lev && lev !== 'any') parts.push(String(lev));
      if (toNum(g(/^league$/i))) parts.push('Liga');
      if (toNum(g(/^nation$/i))) parts.push('Land');
      if (toNum(g(/^club$/i))) parts.push('Verein');
      const pos = g(/^position$/i); if (pos && pos !== 'any') parts.push(String(pos));
      const mx = critMaxBuy(); parts.push(mx ? `Sofortkauf bis ${fmt(mx)}` : 'ohne Max. Sofortkauf!');
      return parts.join(' · ');
    }
    function simpleHtml() {
      const rot = settings.snMode === 'rating', lst = settings.snMode === 'list', cus = settings.snMode === 'custom';
      const seg = `<div class="by-seg"><button data-sm="custom" class="${cus ? 'on' : ''}" title="Eigene Transfermarkt-Suche mit Filtern direkt im Tool">🧭 Filter</button><button data-sm="ea" class="${!rot && !lst && !cus ? 'on' : ''}" title="Genau deine Suche aus der Web App – ein Spieler oder Filter wie Gold + Liga">🔎 Meine Suche</button><button data-sm="rating" class="${rot ? 'on' : ''}">⭐ Rating</button><button data-sm="list" class="${lst ? 'on' : ''}">📋 Liste</button></div>`;
      const bd = bidMode();
      const P0 = PACE[settings.snPace] || PACE.normal;
      const pace = `<div class="by-kind by-pace" title="${esc(P0.note)}">${Object.entries(PACE).map(([k, v]) => `<button data-pace="${k}" class="${(settings.snPace || 'normal') === k ? 'on' : ''}">${v.label}</button>`).join('')}</div><div class="by-keys">Tempo: ${esc(P0.note)}${settings.snPace === 'safe' && settings.snDouble ? ' · „2 Spieler pro Druck“ ist im sicheren Tempo aus' : ''}</div>`;
      const kind = `<div class="by-kind"><button data-sk="bin" class="${bd ? '' : 'on'}">⚡ Sofortkauf</button><button data-sk="bid" class="${bd ? 'on' : ''}">🔨 Auktion bieten</button></div>`;
      const instOrEnd = bd ? `<label class="inl" title="Nur Auktionen, die bald enden">endet in max.<input type="number" min="1" max="60" data-sn="bdMaxMin" value="${settings.bdMaxMin}"> Min.</label>`
        : `<label class="ck"><input type="checkbox" data-bo="inst" ${settings.snipeInstant ? 'checked' : ''}> Sofort kaufen</label>`;
      const bdNote = bd ? `<div class="by-keys">🔨 Sucht Auktionen, deren nächstes Gebot unter deinem ${lst ? 'Preis pro Spieler' : 'Max. Gebot'} liegt – die bald endende steht oben. Leertaste = suchen, bei Treffer nochmal = bieten. Wirst du überboten, meldet sich das Tool.</div>` : '';
      if (cus) return `<div class="by-simple">${seg}${kind}${pace}<div class="by-sin">${instOrEnd}</div>${bdNote.replace('deinem Max. Gebot', 'deinem „Gebot max.“')}${cusHtml()}</div>`;
      if (lst) return `<div class="by-simple">${seg}${kind}${pace}<div class="by-sin">${instOrEnd}</div>${bdNote}${lstHtml()}</div>`;
      const ready = rot ? (ROT.list.length && ROT.key === `${settings.rfMin}-${settings.rfMax || 99}` ? `🔄 ${rotActive().length} Spieler mit Rating ${settings.snRating}${settings.snRatingUp ? '+' : ''} – jeder Tipp prüft einen gezielt${ROT.cur ? ` · zuletzt: ${esc(ROT.cur.name)}` : ''}` : 'Beim ersten Tipp lädt das Tool alle passenden Spieler (einmalig 1–2 Min.).')
        : (TC.crit && !TC.own ? `Deine Suche aus der Web App: ${esc(critSummary())}` : 'Stell in der Web App deine Suche ein (Spieler oder nur Filter wie Gold + Liga) und drück dort einmal „Suchen“ – dann hier nur noch Leertaste/Knopf.');
      return `<div class="by-simple">
        ${seg}${kind}${pace}
        <div class="by-sin">
          ${rot ? `<label>Rating<input type="number" min="45" max="99" data-sn="snRating" value="${settings.snRating}"></label><label class="ck"><input type="checkbox" data-sn="snRatingUp" ${settings.snRatingUp ? 'checked' : ''}> und höher</label>` : ''}
          <label>${bd ? 'Max. Gebot' : 'Max. Preis'}<input type="number" min="0" step="50" data-sn="snMax" value="${settings.snMax || ''}" placeholder="${critMaxBuy() ? fmt(critMaxBuy()) : bd && st.bidLimit ? fmt(st.bidLimit) : 'z. B. 12000'}"></label>
          ${instOrEnd}
        </div>${bdNote}
        <div class="by-keys">${ready}</div>${rot ? rotListHtml() : ''}</div>`;
    }

    // Überboten-Meldung (aus „Meine Gebote“): 1 Tipp / Taste N = nachbieten bis zu deinem Limit
    function obAlert() { return typeof TARGETS !== 'undefined' && TARGETS.alert ? TARGETS.alert() : null; }
    function outbidHtml() {
      if (typeof TARGETS === 'undefined' || !TARGETS.alerts) return '';
      const A = TARGETS.alerts();
      const sm = TARGETS.summary ? TARGETS.summary() : null;
      const strip = sm && sm.loaded && (sm.lead || sm.outbid || sm.won) ? `<div class="by-bids">🎯 Gebote: <b>${sm.lead}</b> führend${sm.outbid ? ` · <b class="neg">${sm.outbid}</b> überboten` : ''}${sm.won ? ` · <b class="pos">${sm.won}</b> gewonnen` : ''}${sm.tied ? ` · ${fmt(sm.tied)} gebunden` : ''}${sm.next ? ` · nächstes Ende <span class="by-cd" data-end="${sm.next.endAt}">${fmtTime(Math.max(0, Math.round((sm.next.endAt - Date.now()) / 1000)))}</span>` : ''}</div>` : '';
      return strip + A.map((a, n) => {
        const half = TARGETS.jumpOf(a, 'half'), lim = TARGETS.jumpOf(a, 'limit');
        return `<div class="by-ob ${a.worth ? '' : 'no'}"><div><b>🔔 Überboten: ${esc(a.p.rating ?? '')} ${esc(a.p.name)}</b><small>jetzt ${fmt(a.cur)} · <span class="by-cd" data-end="${a.endAt}">${fmtTime(Math.max(0, Math.round((a.endAt - Date.now()) / 1000)))}</span>${a.limit != null ? ` · Limit ${fmt(a.limit)}` : ''}</small></div>
        ${a.worth ? `<div class="by-obs"><button class="by-obb" data-ob="step" data-obt="${a.tid}">+ ${fmt(a.nb)}${n === 0 ? kb('N') : ''}</button>${half && half !== lim ? `<button class="by-obb alt" data-ob="half" data-obt="${a.tid}" title="Sprung-Gebot: Mitte bis zu deinem Limit">⤒ ${fmt(half)}</button>` : ''}${lim ? `<button class="by-obb alt" data-ob="limit" data-obt="${a.tid}" title="Direkt dein Limit bieten">Limit ${fmt(lim)}${n === 0 ? kb('⇧N') : ''}</button>` : ''}</div>` : '<span class="tg-no">über deinem Limit</span>'}<button class="by-rx" data-ob="x" data-obt="${a.tid}" title="ausblenden">✕</button></div>`;
      }).join('');
    }
    function render() {
      updateFloat();
      if (!box) return;
      const g = typeof GUARD !== 'undefined' ? GUARD.level() : { level: 'green', text: '' };
      let best = -1, bv = -Infinity;
      st.rows.forEach((r, i) => { if (!r.done && r.profBin != null && r.profBin > bv && r.profBin > 0) { bv = r.profBin; best = i; } });
      const coins = SBCUI.userCoins();
      // Scroll-Positionen merken (sonst springen Listen beim Neuzeichnen nach oben)
      const SCR = ['.by-lst-rows', '.by-lst-found', '.by-rot-list', '.by-list', '.by-colL', '.by-colR'];
      const keep = { box: box.scrollTop, par: box.parentElement ? box.parentElement.scrollTop : 0 };
      SCR.forEach((sel) => { const el = box.querySelector(sel); if (el) keep[sel] = el.scrollTop; });
      const restore = () => {
        box.scrollTop = keep.box; if (box.parentElement) box.parentElement.scrollTop = keep.par;
        SCR.forEach((sel) => { const el = box.querySelector(sel); if (el && keep[sel]) el.scrollTop = keep[sel]; });
      };
      setTimeout(restore, 0);
      box.innerHTML = `<div class="by-colL">${rateHtml(coins)}
        ${simpleHtml()}
        <details class="by-adv"><summary>⚙ Erweitert</summary>
        <div class="by-opts">
          <label title="Nach jeder Suche ist der beste lohnende Deal schon „Sicher?“ – dann reicht 1× K, Enter oder Klick"><input type="checkbox" data-bo="arm" ${settings.snipeArm ? 'checked' : ''}> Schnellkauf</label>
          <label title="Tipp/Leertaste = suchen UND bei Treffer bis zu deinem Max.-Sofortkauf sofort kaufen – ohne zweiten Tipp"><input type="checkbox" data-bo="inst" ${settings.snipeInstant ? 'checked' : ''}> Sofort kaufen</label>
          <label title="Leertaste sucht – ist ein Deal bereit, kauft dieselbe Taste ihn"><input type="checkbox" data-bo="one" ${settings.snipeOneKey ? 'checked' : ''}> 1-Tasten-Modus</label>
          <label title="Wie das Tool EAs Zwischenspeicher umgeht (für frische Ergebnisse)">Cache-Trick <select data-cm="1"><option value="maxbid" ${settings.cacheMode !== 'minbuy' ? 'selected' : ''}>Max. Gebot (empfohlen)</option><option value="minbuy" ${settings.cacheMode === 'minbuy' ? 'selected' : ''}>Min. Sofortkauf</option></select></label>
          <label title="Liste/Rating-Rotation: ein Tastendruck prüft 2 Spieler nacheinander (doppelte Abdeckung, aber doppelt so viele Anfragen)"><input type="checkbox" data-bo="dbl" ${settings.snDouble ? 'checked' : ''}> 2 Spieler pro Druck</label>
          <label title="Sucht direkt über EAs Schnittstelle statt über die Seite – deutlich schneller"><input type="checkbox" data-bo="turbo" ${settings.snipeTurbo ? 'checked' : ''}> Turbo</label>
          <label title="Großer Snipe-Knopf unten auf dem Handy – funktioniert auch bei geschlossenem Tool"><input type="checkbox" data-bo="sbtn" ${settings.snipeBtn !== 'off' ? 'checked' : ''}> Handy-Knopf</label>
          <label title="Kurzer Ton, wenn ein lohnender Deal gefunden wurde"><input type="checkbox" data-bo="snd" ${settings.snipeSound ? 'checked' : ''}> Ton</label>
          <label title="Ab diesem Gewinn (nach Steuer) gilt ein Angebot als lohnend">ab <input type="number" min="0" step="50" data-bo="min" value="${settings.snipeMinProfit}"> Gewinn</label>
        </div>
        <div class="by-mode ${settings.snipeTurbo && TC.crit ? 'on' : ''}">${settings.snipeTurbo ? (TC.crit ? `⚡ Turbo aktiv – sucht direkt bei EA, ohne Seitenwechsel${critMaxBuy() ? ` · Max. SK ${fmt(critMaxBuy())}` : ''}${st.lastMs ? ` · letzte Suche ${st.lastMs} ms` : ''}` : '⚡ Turbo: einmal in der Web App normal auf „Suchen“ klicken – danach übernimmt das Tool die Suche direkt.') : 'Normaler Modus (über die Web-App-Seite)'}</div>
        ${settings.snipeInstant ? `<div class="by-ready">⚡ Sofort kaufen ist an: Jede Suche kauft ohne Rückfrage das günstigste Angebot bis <b>${critMaxBuy() ? fmt(critMaxBuy()) : '– (Max. Sofortkauf fehlt, dann wird nichts sofort gekauft)'}</b>. Höchstens 1 Kauf pro Tipp.</div>` : ''}
        ${st.hitToBuy != null || st.lastBuyMs != null ? `<div class="by-stats">Treffer → Kauf-Anfrage: ${st.hitToBuy != null ? fmt(st.hitToBuy) + ' ms' : '–'} · EA-Antwort Kauf: ${st.lastBuyMs != null ? fmt(st.lastBuyMs) + ' ms' : '–'}</div>` : ''}
        <div class="by-rf ${rfOn() ? 'on' : ''}"><div class="by-tgts-h"><b>⭐ Rating-Snipe</b><span class="by-keys">${rfOn() ? `aktiv: ${settings.rfMin}${settings.rfMax ? `–${settings.rfMax}` : '+'}${critMaxBuy() ? (rotOn() ? ` · je Spieler bis ${fmt(critMaxBuy())}` : ` · Preise ${fmt(roundPrice(critMaxBuy() * (1 - settings.rfWin / 100)))}–${fmt(critMaxBuy())}`) : ' · Max. Sofortkauf fehlt!'}` : 'aus'}</span></div>
          <div class="by-rf-in"><label>Rating ab<input type="number" min="0" max="99" data-rf="rfMin" value="${settings.rfMin || ''}" placeholder="z. B. 88"></label>
            <label>bis<input type="number" min="0" max="99" data-rf="rfMax" value="${settings.rfMax || ''}" placeholder="egal"></label>
            <label>Methode<select data-rfm="1"><option value="rot" ${settings.rfMode === 'rot' ? 'selected' : ''}>Spieler-Rotation</option><option value="win" ${settings.rfMode === 'win' ? 'selected' : ''}>Preisfenster</option></select></label>
            ${settings.rfMode === 'win' ? `<label>Fenster %<input type="number" min="5" max="90" data-rf="rfWin" value="${settings.rfWin}"></label>
            <label>Seiten<select data-rfp="1">${[1, 2, 3].map((n) => `<option value="${n}" ${settings.rfPages === n ? 'selected' : ''}>${n}</option>`).join('')}</select></label>` : ''}
            ${rfOn() ? '<button class="fcpt-smallbtn" data-rf="off">Aus</button>' : ''}</div>
          ${rotOn() ? `<div class="by-keys">${ROT.list.length && ROT.key === `${settings.rfMin}-${settings.rfMax || 99}` ? `🔄 ${ROT.list.length} Spieler · jeder Tipp = 1 Spieler gezielt bis ${critMaxBuy() ? fmt(critMaxBuy()) : '– (Max. Sofortkauf fehlt!)'}${ROT.cur ? ` · zuletzt: <b>${esc(ROT.cur.name)}</b> (${ROT.i % ROT.list.length || ROT.list.length}/${ROT.list.length})` : ''}` : 'Spieler-Rotation: Das Tool sucht reihum jeden Spieler mit diesem Rating einzeln – so ist die Ergebnisliste klein und ein neues, günstiges Angebot steht sofort oben.'} <button class="fcpt-smallbtn" data-rfl="1" ${ROT.loading ? 'disabled' : ''}>${ROT.list.length ? '↻ Liste neu' : '📋 Spielerliste laden'}</button></div>` : ''}
          ${rfOn() && !rotOn() && settings.rfPages > 1 ? `<div class="by-keys">⚠ ${settings.rfPages} Seiten = ${settings.rfPages} Anfragen pro Tipp – langsamer tippen, sonst bremst EA.</div>` : ''}
          ${rfOn() && st.rfTotal != null ? `<div class="by-keys">Letzte Suche: ${st.rfTotal} Angebote im Fenster, davon ${st.rfTotal - (st.rfSkipped || 0)} mit passendem Rating${st.pageFull ? ' · Seite voll' : ''}</div>` : ''}
          ${rfOn() ? '' : '<div class="by-keys">Für „alle 88er bis 14.000“: In der Web App <b>ohne Spielernamen</b> suchen (z. B. Qualität Gold, Max. Sofortkauf 14.000), einmal Suchen drücken, hier „Rating ab 88“ eintragen. Das Tool sucht dann nur im Preisfenster knapp unter deinem Max.-Preis und nimmt nur Karten mit passendem Rating.</div>'}</div>
        ${targetsHtml()}
        ${statsHtml()}
        </details>
        ${st.log.length ? `<details class="by-log" ${st.log.length && !st.log[0].ok ? 'open' : ''}><summary>Letzte Snipes: ${st.stats.buys} ✓ · ${st.stats.miss} ✗</summary>${st.log.map((l) => `<div class="pt-r ${l.ok ? '' : 'miss'}"><span>${l.ok ? '✓' : '✗'} ${esc(l.name)} · ${fmt(l.price)}</span><span>${l.ok ? 'gekauft' : esc(l.why)} · ${new Date(l.t).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit', second: '2-digit' })}</span></div>`).join('')}</details>` : ''}
        ${st.stats.n ? `<div class="by-stats">${st.stats.n} Suchen · ${st.stats.hits} Treffer · ${st.stats.buys} gekauft · ${st.stats.miss} verpasst · Ø ${fmt(Math.round(st.stats.ms / st.stats.n))} ms</div>` : ''}
        </div><div class="by-colR">${outbidHtml()}
        ${st.flash && Date.now() < st.flash.until ? `<div class="by-flash ${st.flash.ok ? 'ok' : 'fail'}">${esc(st.flash.text)}${st.flash.sub ? ` – ${esc(st.flash.sub)}` : ''}</div>` : ''}
        ${(() => { const r0 = st.rows.find((r) => r.maxBid); const one = !bidMode() && st.rows.length && new Set(st.rows.map((r) => r.p.resourceId)).size === 1; return one && r0 ? `<button class="by-max" data-by="max" data-v="${r0.maxBid}" title="Setzt in der Web App „Max. Sofortkauf“ – dann zeigt EA nur noch lohnende Angebote">Max. Sofortkauf in EA auf <b>${fmt(r0.maxBid)}</b> setzen (lohnt bis)</button>` : ''; })()}
        ${st.arm && st.armMs > 4000 ? (st.arm.startsWith('bid:') ? `<div class="by-ready">Auktion bereit – ${settings.snipeOneKey ? '<b>Leertaste</b> (oder B)' : '<b>B</b> oder Klick'} bietet. <b>Esc</b> = nicht bieten.</div>` : `<div class="by-ready">Bester Deal bereit – ${settings.snipeOneKey ? '<b>Leertaste</b> (oder K)' : '<b>K</b>, <b>Enter</b> oder Klick'} kauft ihn. <b>Esc</b> = nicht kaufen.</div>`) : ''}
        ${st.rows.length ? `<div class="by-h"><b>${esc(st.label)}</b><span>${st.rows.length} Angebote · ${agoText(st.t)}</span></div>
          <div class="by-list">${st.rows.map((r, i) => rowHtml(r, i, best)).join('')}</div>
          <div class="by-note">Kaufen: ${settings.buyConfirm ? (settings.snipeArm ? `bester Deal ab +${fmt(settings.snipeMinProfit)} ist sofort bereit (1×), sonst zweimal tippen` : 'zweimal tippen (Sicherheit)') : 'ein Tipp'} · Bieten: ${settings.bidConfirm ? 'zweimal tippen' : 'ein Tipp, der Betrag steht auf dem Knopf'} · Gewinn = Marktpreis nach 5 % Steuer minus Preis</div>`
        : `<div class="by-empty">${st.busy ? '' : 'Oben wählen, was du snipen willst, Max. Preis eintragen – dann nur noch <b>Suchen</b> bzw. Leertaste.'}</div>`}
        <div class="by-tg" data-el="bytg"></div></div>
        <div class="by-bar">${st.msg ? `<div class="by-msg">${esc(st.msg)}</div>` : ''}
          ${(() => {
            const ar = settings.snipeOneKey && st.arm && /^(buy|bid):/.test(st.arm) && st.armMs > 4000 ? st.rows[+st.arm.split(':')[1]] : null;
            if (ar && st.arm.startsWith('bid:')) return `<button class="by-go buy" data-by="search">BIETEN ${fmt(ar.nb)}${ar.profBid != null ? ` <small>(${sign(ar.profBid)})</small>` : ''}${kb('Leertaste')}</button>`;
            return ar ? `<button class="by-go buy" data-by="search">KAUFEN ${fmt(ar.bin)}${ar.profBin != null ? ` <small>(${sign(ar.profBin)})</small>` : ''}${kb('Leertaste')}</button>`
              : (() => { const w = paceLocked(); return `<button class="by-go ${w ? 'wait' : ''}" data-by="search" ${st.busy || w ? 'disabled' : ''}>${st.busy ? 'Sucht …' : w ? `⏳ Pause ${(w / 1000).toFixed(1).replace('.', ',')} s` : 'Suchen'}${kb('Leertaste')}</button>`; })();
          })()}${pc() ? `<div class="by-keys">${settings.snipeOneKey ? '<b>Nur Leertaste:</b> suchen – bei Treffer nochmal = kaufen · ' : ''}<kbd>↑</kbd><kbd>↓</kbd> Angebot wählen · <kbd>K</kbd> Kaufen${settings.snipeArm ? ' (bester Deal: 1×)' : ' (2×)'} · <kbd>B</kbd> Bieten · <kbd>N</kbd> Nachbieten (<kbd>⇧N</kbd> bis Limit) · <kbd>Esc</kbd> Abbrechen</div>` : ''}</div>`;
      restore();
      box.querySelectorAll('input[data-rf]').forEach((inp) => inp.addEventListener('change', (e) => {
        e.stopPropagation();
        const k = inp.dataset.rf; const v = Math.max(0, parseInt(inp.value, 10) || 0);
        settings[k] = k === 'rfWin' ? Math.max(5, Math.min(90, v || 15)) : Math.min(99, v);
        if (k === 'rfMin' && !settings.rfMin) rotRestore();
        if (k === 'rfWin') settings.rfWinSet = true;
        saveSettings(); st.rows = []; st.arm = null; setTimeout(render, 0);
      }));
      const rc = box.querySelector('[data-rc]');
      if (rc) rc.addEventListener('click', (e) => { e.stopPropagation(); rotPriceCheck(); });
      const rf2 = box.querySelector('[data-rf2]');
      if (rf2) rf2.addEventListener('change', (e) => { e.stopPropagation(); settings.rotFactor = Math.max(0, parseFloat(String(rf2.value).replace(',', '.')) || 0); ROT.list.forEach(autoExclude); saveSettings(); setTimeout(render, 0); });
      const rall = box.querySelector('[data-rall]');
      if (rall) rall.addEventListener('click', (e) => { e.stopPropagation(); settings.rotExcl = {}; saveSettings(); render(); });
      box.querySelectorAll('[data-rx]').forEach((b2) => b2.addEventListener('click', (e) => {
        e.stopPropagation(); e.preventDefault();
        const a = b2.dataset.rx;
        if (settings.rotExcl[a]) delete settings.rotExcl[a]; else settings.rotExcl[a] = 1;
        ROT.open = true; saveSettings(); render();
      }));
      const rd = box.querySelector('.by-rot');
      if (rd) rd.addEventListener('toggle', () => { ROT.open = rd.open; });
      box.querySelectorAll('[data-ra]').forEach((b2) => b2.addEventListener('click', (e) => {
        e.stopPropagation(); e.preventDefault();
        const x = ROT.list.find((y) => String(y.asset) === b2.dataset.ra);
        if (x) lstAdd({ asset: x.asset, rid: x.rid || null, name: x.name, rating: x.rating, max: settings.snMax || 0, fb: x.fb || null });
        ROT.open = true; render();
      }));
      const lq = box.querySelector('[data-lq]');
      const doFind = async () => { if (!lq) return; LST.busy = true; render(); try { await lstFind(lq.value); } finally { LST.busy = false; render(); const n = box.querySelector('[data-lq]'); if (n && pc()) n.focus(); } };
      if (lq) {
        lq.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') { e.preventDefault(); doFind(); } });
        lq.addEventListener('keyup', (e) => e.stopPropagation()); lq.addEventListener('keypress', (e) => e.stopPropagation());
        lq.addEventListener('input', () => { LST.q = lq.value; });
      }
      const lf = box.querySelector('[data-lf]'); if (lf) lf.addEventListener('click', (e) => { e.stopPropagation(); doFind(); });
      const cm = box.querySelector('[data-cm]'); if (cm) cm.addEventListener('change', (e) => { e.stopPropagation(); settings.cacheMode = cm.value; BMP.bad = 0; saveSettings(); });
      const stx = box.querySelector('[data-stx]'); if (stx) stx.addEventListener('click', (e) => { e.stopPropagation(); settings.snStats = {}; saveSettings(); render(); });
      const lx = box.querySelector('[data-lx]');
      if (lx) lx.addEventListener('click', async (e) => {
        e.stopPropagation();
        const code = 'FCPT1:' + btoa(unescape(encodeURIComponent(JSON.stringify(settings.snList.map((x) => ({ a: x.asset, r: x.rid || 0, n: x.name, o: x.rating || 0, m: x.max || 0, f: x.off ? 1 : 0 }))))));
        let ok = false;
        try { await navigator.clipboard.writeText(code); ok = true; } catch (er) { /* */ }
        if (ok) showToast(`📋 Liste (${settings.snList.length} Spieler) kopiert – auf dem anderen Gerät bei „⤵ importieren“ einfügen`);
        else W.prompt('Diesen Code kopieren und auf dem anderen Gerät bei „importieren“ einfügen:', code);
      });
      const li = box.querySelector('[data-li]');
      if (li) li.addEventListener('click', (e) => {
        e.stopPropagation();
        const code = String(W.prompt('Code der Liste einfügen (beginnt mit FCPT1:):', '') || '').trim();
        if (!code) return;
        try {
          if (!code.startsWith('FCPT1:')) throw new Error('kein gültiger Code');
          const arr = JSON.parse(decodeURIComponent(escape(atob(code.slice(6)))));
          let n = 0;
          for (const x of arr) {
            if (!x || !x.a) continue;
            const ex = settings.snList.find((e2) => String(e2.asset) === String(x.a) && (e2.rating || 0) === (x.o || 0));
            if (ex) { ex.max = x.m || ex.max; ex.rid = ex.rid || x.r || null; continue; }
            settings.snList.push({ asset: x.a, rid: x.r || null, name: x.n || `#${x.a}`, rating: x.o || 0, max: x.m || 0, off: !!x.f, fb: null });
            n++;
          }
          saveSettings(); showToast(`✓ ${n} Spieler importiert (${arr.length - n} schon vorhanden/aktualisiert)`); render();
        } catch (er) { showToast('Import fehlgeschlagen: ' + er.message, true); }
      });
      const sys = box.querySelector('[data-sys]');
      if (sys) sys.addEventListener('click', (e) => {
        e.stopPropagation();
        const t = box.querySelector('[data-syt]');
        const v = t ? String(t.value || '').trim() : '';
        if (v && !/^•+$/.test(v)) { settings.syncToken = v; settings.syncGist = null; }
        if (!settings.syncToken) { SYNC.msg = 'Bitte zuerst den GitHub-Token eintragen.'; render(); return; }
        settings.syncOn = true; saveSettings(); SYNC.msg = 'Gleiche ab …'; render();
        SYNC.open = true;
        syncNow('manual').then(() => render());
      });
      const syd = box.querySelector('.by-sync'); if (syd) syd.addEventListener('toggle', () => { SYNC.open = syd.open; });
      const syx = box.querySelector('[data-syx]');
      if (syx) syx.addEventListener('click', (e) => { e.stopPropagation(); settings.syncOn = false; saveSettings(); SYNC.msg = 'Sync aus.'; render(); });
      const syt = box.querySelector('[data-syt]');
      if (syt) { ['keydown', 'keyup', 'keypress'].forEach((ev) => syt.addEventListener(ev, (e) => e.stopPropagation())); }
      const lp = box.querySelector('[data-lp]'); if (lp) lp.addEventListener('click', (e) => { e.stopPropagation(); lstPriceCheck(); });
      box.querySelectorAll('[data-lu]').forEach((b2) => b2.addEventListener('click', (e) => { e.stopPropagation(); const en = settings.snList[+b2.dataset.lu]; if (en && en.fb) { en.max = lohntBis(en.fb); saveSettings(); render(); } }));
      const le = box.querySelector('[data-le]'); if (le) le.addEventListener('click', (e) => { e.stopPropagation(); lstFromEA(); render(); });
      box.querySelectorAll('[data-la]').forEach((b2) => b2.addEventListener('click', (e) => {
        e.stopPropagation(); const o = LST.found[+b2.dataset.la];
        if (o && lstAdd({ ...o, max: 0 })) LST.found = LST.found.filter((y) => y !== o);
        render(); setTimeout(() => { const m = box.querySelectorAll('[data-lm]'); const last = m[m.length - 1]; if (last) last.focus(); }, 30);
      }));
      box.querySelectorAll('[data-lm],[data-lr]').forEach((inp) => {
        inp.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') inp.blur(); });
        inp.addEventListener('change', (e) => {
          e.stopPropagation();
          const en = settings.snList[+(inp.dataset.lm ?? inp.dataset.lr)]; if (!en) return;
          const v = Math.max(0, parseInt(String(inp.value).replace(/\./g, ''), 10) || 0);
          if (inp.dataset.lm != null) en.max = v; else en.rating = Math.min(99, v);
          saveSettings(); setTimeout(render, 0);
        });
      });
      box.querySelectorAll('[data-lo]').forEach((c) => c.addEventListener('change', (e) => { e.stopPropagation(); const en = settings.snList[+c.dataset.lo]; if (en) { en.off = !c.checked; saveSettings(); setTimeout(render, 0); } }));
      box.querySelectorAll('[data-ld]').forEach((b2) => b2.addEventListener('click', (e) => { e.stopPropagation(); const en = settings.snList[+b2.dataset.ld]; settings.snList.splice(+b2.dataset.ld, 1); if (LST.cur === en) LST.cur = null; saveSettings(); render(); }));
      box.querySelectorAll('[data-ob]').forEach((b2) => b2.addEventListener('click', (e) => { e.stopPropagation(); const k = b2.dataset.ob, t = b2.dataset.obt; if (k === 'x') TARGETS.dismiss(t); else TARGETS.rebid(t, k); render(); }));
      const csq = box.querySelector('[data-csq]');
      if (csq) ['keydown', 'keyup', 'keypress'].forEach((ev) => csq.addEventListener(ev, (e) => { e.stopPropagation(); if (ev === 'keydown' && e.key === 'Enter') { e.preventDefault(); csFind(csq.value); } }));
      box.querySelectorAll('[data-cs]').forEach((b2) => b2.addEventListener('click', (e) => {
        e.stopPropagation(); const a = b2.dataset.cs;
        if (a === 'find') csFind(csq ? csq.value : '');
        else if (a === 'clrpl') { settings.cs.pl = null; CS.page = 1; st.rows = []; saveSettings(); render(); }
        else if (a === 'reset') { settings.cs = { lvl: 'any', rar: 'any', pos: 'any', lg: 0, nat: 0, minBid: 0, maxBid: 0, minBuy: 0, maxBuy: 0, pl: null }; CS.page = 1; CS.found = []; CS.q = ''; st.rows = []; saveSettings(); render(); }
        else if (a === 'next') { CS.page++; search(); }
        else if (a === 'prev') { CS.page = Math.max(1, CS.page - 1); search(); }
      }));
      box.querySelectorAll('[data-csp]').forEach((b2) => b2.addEventListener('click', (e) => { e.stopPropagation(); const o = CS.found[+b2.dataset.csp]; if (o) { settings.cs.pl = { asset: o.asset, name: o.name, rating: o.rating || 0 }; CS.found = []; CS.page = 1; st.rows = []; saveSettings(); render(); } }));
      box.querySelectorAll('[data-csf]').forEach((sel) => sel.addEventListener('change', (e) => { e.stopPropagation(); const k = sel.dataset.csf; settings.cs[k] = /^(lg|nat)$/.test(k) ? +sel.value : sel.value; CS.page = 1; st.rows = []; saveSettings(); setTimeout(render, 0); }));
      box.querySelectorAll('[data-csn]').forEach((inp) => {
        inp.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') inp.blur(); });
        inp.addEventListener('change', (e) => { e.stopPropagation(); settings.cs[inp.dataset.csn] = Math.max(0, parseInt(String(inp.value).replace(/\./g, ''), 10) || 0); CS.page = 1; st.rows = []; saveSettings(); setTimeout(render, 0); });
      });
      box.querySelectorAll('[data-pace]').forEach((b2) => b2.addEventListener('click', (e) => { e.stopPropagation(); settings.snPace = b2.dataset.pace; saveSettings(); render(); }));
      box.querySelectorAll('[data-sk]').forEach((b2) => b2.addEventListener('click', (e) => { e.stopPropagation(); settings.snKind = b2.dataset.sk; st.rows = []; st.arm = null; st.msg = ''; saveSettings(); render(); }));
      box.querySelectorAll('[data-sm]').forEach((b2) => b2.addEventListener('click', (e) => { e.stopPropagation(); settings.snMode = b2.dataset.sm; if (settings.snMode !== 'rating') { settings.rfMin = 0; settings.rfMax = 0; rotRestore(); } if (settings.snMode !== 'list') leaveList(); st.rows = []; st.arm = null; st.msg = ''; saveSettings(); render(); }));
      box.querySelectorAll('[data-sn]').forEach((inp) => inp.addEventListener('change', (e) => {
        e.stopPropagation();
        const k = inp.dataset.sn;
        if (k === 'snRatingUp') settings.snRatingUp = inp.checked;
        else settings[k] = Math.max(0, parseInt(inp.value, 10) || 0);
        if (k === 'snRating') settings.snRating = Math.max(45, Math.min(99, settings.snRating || 88));
        saveSettings(); st.rows = []; st.arm = null; setTimeout(render, 0);
      }));
      const rfm = box.querySelector('[data-rfm]');
      if (rfm) rfm.addEventListener('change', (e) => { e.stopPropagation(); settings.rfMode = rfm.value; if (settings.rfMode !== 'rot') rotRestore(); saveSettings(); setTimeout(render, 0); });
      const rfl = box.querySelector('[data-rfl]');
      if (rfl) rfl.addEventListener('click', (e) => { e.stopPropagation(); loadRotation(); });
      const rfp = box.querySelector('[data-rfp]');
      if (rfp) rfp.addEventListener('change', (e) => { e.stopPropagation(); settings.rfPages = parseInt(rfp.value, 10) || 1; saveSettings(); setTimeout(render, 0); });
      const rfo = box.querySelector('[data-rf="off"]');
      if (rfo) rfo.addEventListener('click', (e) => { e.stopPropagation(); settings.rfMin = 0; settings.rfMax = 0; rotRestore(); saveSettings(); render(); });
      const ts = box.querySelector('[data-by="tsave"]');
      if (ts) ts.addEventListener('click', (e) => { e.stopPropagation(); saveTarget(); });
      box.querySelectorAll('[data-tu]').forEach((b) => {
        b.addEventListener('click', (e) => { e.stopPropagation(); useTarget(b.dataset.tu); });
        b.addEventListener('dblclick', (e) => {
          e.stopPropagation();
          const t = settings.snipeTargets.find((x) => x.id === b.dataset.tu);
          const n = t && W.prompt('Name für dieses Ziel:', t.label);
          if (t && n && n.trim()) { t.label = n.trim().slice(0, 40); saveSettings(); render(); }
        });
      });
      box.querySelectorAll('[data-tm]').forEach((inp) => inp.addEventListener('change', (e) => {
        e.stopPropagation();
        const t = settings.snipeTargets.find((x) => x.id === inp.dataset.tm);
        if (!t) return;
        t.maxBuy = Math.max(0, parseInt(inp.value, 10) || 0); saveSettings();
        if (activeTarget === t.id && TC.crit) { const k = fld(/^max_?(buy|bin|buynow)$/i); if (k) TC.crit[k] = t.maxBuy; }
        render();
      }));
      box.querySelectorAll('[data-tx]').forEach((b) => b.addEventListener('click', (e) => {
        e.stopPropagation();
        settings.snipeTargets = settings.snipeTargets.filter((x) => x.id !== b.dataset.tx);
        if (activeTarget === b.dataset.tx) activeTarget = null;
        saveSettings(); render();
      }));
      const mx = box.querySelector('[data-by="max"]');
      if (mx) mx.addEventListener('click', (e) => { e.stopPropagation(); setMaxBin(+mx.dataset.v); });
      box.querySelectorAll('[data-bo]').forEach((x) => x.addEventListener('change', (e) => {
        e.stopPropagation();
        if (x.dataset.bo === 'arm') settings.snipeArm = x.checked;
        if (x.dataset.bo === 'inst') { settings.snipeInstant = x.checked; saveSettings(); render(); }
        if (x.dataset.bo === 'dbl') { settings.snDouble = x.checked; saveSettings(); render(); }
        if (x.dataset.bo === 'sbtn') settings.snipeBtn = x.checked ? 'auto' : 'off';
        if (x.dataset.bo === 'one') { settings.snipeOneKey = x.checked; if (x.checked) settings.snipeArm = true; saveSettings(); render(); }
        if (x.dataset.bo === 'turbo') { settings.snipeTurbo = x.checked; saveSettings(); render(); }
        if (x.dataset.bo === 'snd') { settings.snipeSound = x.checked; if (x.checked) beep(); }
        if (x.dataset.bo === 'min') settings.snipeMinProfit = Math.max(0, parseInt(x.value, 10) || 0);
        saveSettings();
      }));
      box.querySelector('[data-by="search"]').addEventListener('click', (e) => { e.stopPropagation(); mainAction(); });
      box.querySelectorAll('[data-row]').forEach((rw) => rw.addEventListener('mouseenter', () => { if (pc() && st.sel !== +rw.dataset.row) { st.sel = +rw.dataset.row; box.querySelectorAll('.by-r.sel').forEach((x) => x.classList.remove('sel')); rw.classList.add('sel'); } }));
      box.querySelectorAll('[data-by="buy"],[data-by="bid"]').forEach((b) => b.addEventListener('click', (e) => { e.stopPropagation(); act(+b.dataset.i, b.dataset.by); }));
      box.querySelectorAll('[data-by="bidmax"]').forEach((b) => b.addEventListener('click', (e) => { e.stopPropagation(); const r = st.rows[+b.dataset.i]; if (r) act(+b.dataset.i, 'bid', true, rowJump(r)); }));
      if (typeof TARGETS !== 'undefined') TARGETS.mount(box.querySelector('[data-el="bytg"]'));
    }
    // Tastatur (PC): nur wenn das Tool offen ist und „Kaufen & Bieten“ angezeigt wird
    document.addEventListener('keydown', (ev) => {
      if (!box || !panel.classList.contains('open') || !panel.classList.contains('v-buy')) return;
      if (ev.ctrlKey || ev.metaKey || ev.altKey) return;
      const a = document.activeElement;
      const typing = a && (a.tagName === 'TEXTAREA' || a.isContentEditable || a.tagName === 'SELECT' || (a.tagName === 'INPUT' && !/^(checkbox|radio|button|submit)$/i.test(a.type)));
      if (typing) { if (ev.key === 'Escape') { a.blur(); ev.preventDefault(); } return; }
      // Fokus auf Häkchen/Knöpfen darf die Leertaste nicht „schlucken“
      if (a && a !== document.body && (a.tagName === 'INPUT' || a.tagName === 'BUTTON') && panel.contains(a)) { try { a.blur(); } catch (e) { /* */ } }
      const k = ev.key;
      let done = true;
      if (ev.shiftKey && /^Digit[1-9]$/.test(ev.code || '')) { const t = settings.snipeTargets[+ev.code.slice(5) - 1]; if (t && !ev.repeat) useTarget(t.id); }
      else if (k === 'q' || k === 'Q') { if (!ev.repeat) cycleTarget(-1); }
      else if (k === 'e' || k === 'E') { if (!ev.repeat) cycleTarget(1); }
      else if (k === ' ') { if (!ev.repeat) mainAction(); }
      else if (k === 's' || k === 'S') { if (!ev.repeat) search(); }
      else if (k === 'ArrowDown' || k === 'ArrowUp') { if (st.rows.length) { st.sel = (st.sel + (k === 'ArrowDown' ? 1 : -1) + st.rows.length) % st.rows.length; st.arm = null; render(); const el = box.querySelector('.by-r.sel'); if (el) el.scrollIntoView({ block: 'nearest' }); } }
      else if (k === 'k' || k === 'K' || k === 'Enter') { if (!ev.repeat) act(st.sel, 'buy'); }
      else if (k === 'b' || k === 'B') { if (!ev.repeat) act(st.sel, 'bid'); }
      else if (k === 'n' || k === 'N') { if (!ev.repeat && typeof TARGETS !== 'undefined' && TARGETS.rebid(null, ev.shiftKey ? 'limit' : 'step')) setTimeout(render, 50); }
      else if (k === 'Escape' && st.arm) { st.arm = null; render(); }
      else done = false;
      if (done) { ev.preventDefault(); ev.stopPropagation(); }
    }, true);
    function mount(el) { box = el; render(); }
    const diag = () => ({ hooked: TC.hooked, crit: !!TC.crit, keys: TC.keys, critVals: TC.crit ? Object.fromEntries(TC.keys.filter((k) => typeof TC.crit[k] !== 'object' && typeof TC.crit[k] !== 'function').slice(0, 30).map((k) => [k, TC.crit[k]])) : null, lastMs: st.lastMs, stats: st.stats });
    // ---------- Live-Preis direkt vom EA-Transfermarkt (nur auf Knopfdruck, 1–4 Suchen) ----------
    // Sucht genau diese Karte (gleiche Version) und tastet sich zum günstigsten Sofortkauf herunter.
    let liveBusy = false;
    async function livePrice(p, ref) {
      if (liveBusy) throw new Error('Läuft schon – kurz warten');
      const S = W.services && W.services.Item;
      if (!S || typeof S.searchTransferMarket !== 'function') throw new Error('EA-Suche nicht bereit – Web App neu laden');
      const w = paceLocked(); if (w > 0) throw new Error(`Such-Pause läuft noch ${Math.ceil(w / 1000)} s`);
      let C = null;
      try { C = new W.UTSearchCriteriaDTO(); } catch (e) { /* */ }
      if (!C) { try { const VM = W.UTBucketedItemSearchViewModel; if (VM) C = new VM().searchCriteria; } catch (e) { /* */ } }
      if (!C) throw new Error('EA-Suchkriterien nicht verfügbar');
      const keyOf = (re, def) => Object.keys(C).find((x) => re.test(x)) || def;
      try { if (W.SearchType && W.SearchType.PLAYER) C.type = W.SearchType.PLAYER; else C.type = 'player'; } catch (e) { C.type = 'player'; }
      const kDef = keyOf(/^masked_?def_?id$/i, 'maskedDefId'), kMax = keyOf(/^max_?(buy|bin|buynow)$/i, 'maxBuy'), kMin = keyOf(/^min_?(buy|bin|buynow)$/i, 'minBuy');
      C[kDef] = Number(p.resourceId) % 16777216;
      liveBusy = true;
      let hi = ref ? roundPrice(ref * 1.2) : 0, best = null, n = 0, searches = 0, full = false, seen = 0, other = 0;
      try {
        for (let i = 0; i < 4; i++) {
          C[kMax] = hi || 0; C[kMin] = 0;
          noteSearch(); searches++;
          const ev = await obs(S.searchTransferMarket(C, 1), 8000);
          if (ev && ev.success === false) { cooldown(ev.status); throw new Error(`${ERR[ev.status] || 'EA lehnt ab'} (Code ${ev.status || '?'})`); }
          const raw = ((ev && (ev.response || ev.data)) || {}).items || [];
          const mapped = raw.map((r) => mapItem(r)).filter(Boolean);
          seen += raw.length; other += mapped.filter((x) => String(x.resourceId) !== String(p.resourceId)).length;
          const got = mapped.filter((x) => String(x.resourceId) === String(p.resourceId) && x.active && x.buyNow);
          full = raw.length >= 20;
          if (got.length) {
            const m = Math.min(...got.map((x) => x.buyNow));
            best = best == null ? m : Math.min(best, m);
            n = Math.max(n, got.length);
            if (!full) break;                       // komplette Liste unter „hi“ gesehen -> Minimum stimmt
            const lower = best - stepFor(best);     // gibt es noch günstigere? darunter weitersuchen
            if (lower < 200) break;
            hi = lower;
          } else {
            if (best != null) break;                // darunter nichts mehr -> best ist der günstigste
            if (!hi) break;                          // ohne Grenze nichts gefunden -> kein Angebot
            hi = i >= 1 ? 0 : roundPrice(hi * 1.8);  // höher suchen, zuletzt ohne Grenze
          }
          await sleep(700 + Math.random() * 500);
        }
      } finally { liveBusy = false; }
      setLive(p.resourceId, best, n, searches, other);
      return { v: best, n, searches, seen, other };
    }
    return { mount, search, render, diag, livePrice, addList: (o) => { const ok = lstAdd(o); render(); return ok; } };
  })();

  // ==================================================================
  // GALERIE-PLANER (eigener Ersatz – die FUT-Galerie gibt es nicht in der Web App)
  // Du legst deine Sets an (Liga / Verein / Nation) und trägst aus dem Spiel ein:
  // aktuelle Punkte + Punkte für die nächste Note (+ Tokens). Das Tool rechnet:
  //  • welche eigenen Vereinskarten passen (kostenlos einsetzbar)
  //  • die günstigsten Marktkarten, um die Lücke zu schließen – und was sie dich nach
  //    dem Wiederverkauf wirklich kosten (Karten zählen in der Galerie weiter)
  //  • „Günstigste nächste Tokens“: alle Sets sortiert nach Münzen pro Token
  // Kauft und setzt nichts.
  // ==================================================================
  // eslint-disable-next-line no-var
  var GALLERY = (() => {
    if (!Array.isArray(settings.galSets)) settings.galSets = [];
    const st = { msg: '', busy: false, q: '', hits: null, res: {}, open: null, club: null };
    let box = null;
    const TYPES = { leagueId: 'Liga', clubId: 'Verein', nationId: 'Nation' };

    // Namen von Liga/Verein/Nation über EAs Übersetzungen (falls vorhanden)
    function nameOf(type, id) {
      try {
        const L = W.services && W.services.Localization;
        if (L && typeof L.localize === 'function') {
          const keys = type === 'leagueId' ? [`global.leagueFull.2027.league${id}`, `global.leagueFull.2026.league${id}`, `global.leagueabbr5.2027.league${id}`]
            : type === 'clubId' ? [`global.teamFull.2027.team${id}`, `global.teamFull.2026.team${id}`, `global.teamabbr15.2027.team${id}`]
              : [`search.nationName.nation${id}`, `global.nationFull.nation${id}`];
          for (const k of keys) { const v = L.localize(k); if (v && v !== k && !/^\*/.test(v) && !/\./.test(v)) return v; }
        }
      } catch (e) { /* */ }
      return null;
    }
    const scoreOf = (p) => { const r = SBCUI.CAP.raw.get(p.id) || {}; return typeof r.gradingScore === 'number' && r.gradingScore > 0 ? r.gradingScore : POINTS.baseScore(p.rating); };
    const fits = (s, p) => Number(p[s.type]) === Number(s.id);

    // ---------- Set anlegen: über einen Spieler aus deinem Verein ----------
    async function findPlayers() {
      const q = st.q.trim().toLowerCase();
      if (q.length < 2) return;
      st.busy = true; st.msg = 'Lade Verein …'; render();
      try {
        st.club = st.club || await SBCUI.loadClub((m) => { st.msg = m; render(); }, false);
        st.hits = st.club.players.filter((p) => String(p.name).toLowerCase().includes(q) || String(p.fullName || '').toLowerCase().includes(q)).slice(0, 8);
        st.msg = st.hits.length ? '' : 'Kein Spieler mit diesem Namen in deinem Verein.';
      } catch (e) { st.msg = 'Fehler: ' + e.message; } finally { st.busy = false; render(); }
    }
    function addSet(p, type) {
      const id = p[type];
      if (id == null) { showToast('Für diesen Spieler fehlt die Angabe', true); return; }
      if (settings.galSets.some((s) => s.type === type && Number(s.id) === Number(id))) { showToast('Dieses Set gibt es schon'); return; }
      const nm = nameOf(type, id);
      settings.galSets.push({ type, id: Number(id), label: nm || `${TYPES[type]} von ${p.name}`, score: 0, need: 0, tokens: 0 });
      saveSettings(); st.hits = null; st.q = ''; render();
    }

    // ---------- Rechnen ----------
    async function plan(s, quiet) {
      const gap = Math.max(0, (s.need || 0) - (s.score || 0));
      st.busy = true; if (!quiet) { st.msg = 'Lade Verein und Marktspieler (einmal pro Sitzung, ca. 1–2 Min.) …'; render(); }
      try {
        st.club = st.club || await SBCUI.loadClub(() => {}, false);
        const own = st.club.players.filter((p) => fits(s, p) && !(p.loans > 0)).map((p) => ({ p, sc: scoreOf(p) })).sort((a, b) => b.sc - a.sc);
        let res = { own: own.slice(0, 12), ownPts: own.reduce((a, x) => a + x.sc, 0), gap };
        if (gap > 0) {
          if (typeof RATINGS !== 'undefined' && !RATINGS.get()) { try { await RATINGS.load(); } catch (e) { /* */ } }
          const con = await SBCUI.loadConcepts((m) => { if (!quiet) { st.msg = m; render(); } });
          const pool = con.players.filter((p) => fits(s, p)).map((p) => { SBCUI.conceptPrice(p); const sc = scoreOf(p); return { p, sc, cost: p.value }; }).filter((x) => x.sc > 0 && x.cost > 0);
          // Kosten nach Wiederverkauf (Steuer) zählen – Karten bleiben in der Galerie
          const loss = (x) => Math.max(1, x.cost - afterTax(x.cost));
          pool.sort((a, b) => loss(a) / a.sc - loss(b) / b.sc);
          let g = gap; const pick = [];
          while (g > 0 && pick.length < 40) {
            const one = pool.filter((y) => y.sc >= g && !pick.includes(y)).sort((a, b) => loss(a) - loss(b))[0];
            const nxt = pool.find((y) => !pick.includes(y));
            if (!nxt && !one) break;
            if (one && (!nxt || loss(one) <= loss(nxt) * Math.ceil(g / nxt.sc))) { pick.push(one); g -= one.sc; break; }
            pick.push(nxt); g -= nxt.sc;
          }
          res = Object.assign(res, g > 0 ? { err: 'Mit Marktkarten dieses Sets nicht erreichbar (zu wenige Karten gefunden).' } : {
            pick, buy: pick.reduce((a, x) => a + x.cost, 0), net: pick.reduce((a, x) => a + loss(x), 0),
          });
        }
        st.res[s.id + s.type] = res;
        if (!quiet) st.msg = '';
      } catch (e) { st.res[s.id + s.type] = { err: e.message }; st.msg = ''; } finally { st.busy = false; render(); }
    }
    async function planAll() {
      const L = settings.galSets.filter((s) => s.need > s.score);
      if (!L.length) { st.msg = 'Bei keinem Set ist „nächste Note bei“ größer als „Punkte jetzt“ eingetragen.'; render(); return; }
      st.msg = 'Rechne alle Sets …'; render();
      for (const s of L) { await plan(s, true); }
      st.msg = ''; render();
    }

    // ---------- Oberfläche ----------
    function setHtml(s) {
      const k = s.id + s.type;
      const r = st.res[k];
      const open = st.open === k;
      const gap = Math.max(0, (s.need || 0) - (s.score || 0));
      const perTok = r && r.net != null && s.tokens ? Math.round(r.net / s.tokens) : null;
      return `<div class="ev ${open ? 'open' : ''}"><div class="ev-h" data-gl="${k}"><b>${esc(s.label)}</b><span>${s.need ? (gap ? `noch ${fmt(gap)} 💎` : '✓ erreicht') : 'Punkte eintragen'}${r && r.net != null ? ` · ≈ ${fmt(Math.round(r.net))} Münzen` : ''}${perTok ? ` · ${fmt(perTok)}/Token` : ''}</span></div>
        ${open ? `<div class="ev-b">
          <div class="gl-in">
            <label>Punkte jetzt<input type="number" min="0" step="100" data-gf="score" data-gk="${k}" value="${s.score || ''}" placeholder="aus dem Spiel"></label>
            <label>Nächste Note bei<input type="number" min="0" step="100" data-gf="need" data-gk="${k}" value="${s.need || ''}" placeholder="z. B. 60000"></label>
            <label>Tokens dafür<input type="number" min="0" step="1" data-gf="tokens" data-gk="${k}" value="${s.tokens || ''}" placeholder="optional"></label>
          </div>
          <div class="btns2"><button class="fcpt-smallbtn go" data-glp="${k}" ${st.busy ? 'disabled' : ''}>💰 Günstigsten Weg berechnen</button><button class="fcpt-smallbtn" data-glx="${k}">Set löschen</button></div>
          ${r && r.err ? `<div class="pt-note">${esc(r.err)}</div>` : ''}
          ${r && r.pick ? `<div class="pt-h">🛒 ${r.pick.length} Karte(n) kaufen ≈ ${fmt(Math.round(r.buy))} – nach Wiederverkauf nur ≈ <b>${fmt(Math.round(r.net))}</b> Verlust</div>
            ${r.pick.map((x) => `<div class="pt-r"><span><b>${esc(x.p.rating)}</b> ${esc(x.p.name)}</span><span>+${fmt(x.sc)} 💎 · ≈ ${fmt(Math.round(x.cost))}</span></div>`).join('')}
            <div class="pt-note">Kaufen → in der Galerie einsetzen → wieder verkaufen. Die Karte zählt weiter.</div>` : ''}
          ${r && r.own && r.own.length ? `<div class="pt-h">Aus deinem Verein (kostenlos, falls noch nicht eingesetzt) · zusammen ${fmt(r.ownPts)} 💎</div>
            ${r.own.map((x) => `<div class="pt-r"><span><b>${esc(x.p.rating)}</b> ${esc(x.p.name)}${x.p.untradeable ? ' <em>NH</em>' : ''}</span><span>${fmt(x.sc)} 💎</span></div>`).join('')}` : ''}
        </div>` : ''}</div>`;
    }
    function render() {
      if (!box) return;
      const L = settings.galSets;
      const ranked = L.map((s) => ({ s, r: st.res[s.id + s.type] })).filter((x) => x.r && x.r.net != null && x.s.tokens).sort((a, b) => a.r.net / a.s.tokens - b.r.net / b.s.tokens);
      box.innerHTML = `<div class="fcpt-sgroup"><h4>🖼️ Galerie-Planer</h4>
        <div class="note" style="font-size:12px;color:var(--ink2)">Die FUT-Galerie gibt es nicht in der Web App – darum hier selbst planen: Set anlegen, aus dem Spiel „Punkte jetzt“ und „nächste Note bei“ eintragen. Das Tool zeigt passende eigene Karten und die günstigsten Marktkarten. Gekaufte Karten zählen in der Galerie weiter, auch wenn du sie wieder verkaufst – echte Kosten sind meist nur die 5 % Steuer.</div>
        <div class="ntfy-row"><input type="text" data-gq="1" placeholder="Set anlegen: Spieler aus deinem Verein, z. B. Kane" value="${esc(st.q)}"><button class="fcpt-smallbtn go" data-gs="1" ${st.busy ? 'disabled' : ''}>🔎</button></div>
        ${st.hits && st.hits.length ? `<div class="wl-res">${st.hits.map((p, i) => `<div class="gl-hit"><span><b>${esc(p.rating)}</b> ${esc(p.name)}</span><span>${Object.keys(TYPES).map((t) => `<button class="fcpt-smallbtn" data-ga="${i}:${t}">+ ${TYPES[t]}</button>`).join('')}</span></div>`).join('')}</div>` : ''}
        ${st.msg ? `<div class="fcpt-stand">${esc(st.msg)}</div>` : ''}
        ${ranked.length ? `<div class="pt-h">💡 Günstigste nächste Tokens</div>${ranked.map((x) => `<div class="pt-r"><span>${esc(x.s.label)} · +${x.s.tokens} Tokens</span><span><b>${fmt(Math.round(x.r.net))}</b> · ${fmt(Math.round(x.r.net / x.s.tokens))}/Token</span></div>`).join('')}` : ''}
        ${L.length ? `<div>${L.map(setHtml).join('')}</div><button class="fcpt-smallbtn" data-gall="1" ${st.busy ? 'disabled' : ''}>💰 Alle Sets berechnen</button>` : '<div class="note" style="font-size:12px;color:#7d8aa0">Noch kein Set. Spieler suchen und „+ Liga“, „+ Verein“ oder „+ Nation“ wählen.</div>'}
      </div>`;
      const q = box.querySelector('[data-gq]');
      q.addEventListener('input', () => { st.q = q.value; });
      q.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); st.q = q.value; findPlayers(); } });
      box.querySelector('[data-gs]').addEventListener('click', (e) => { e.stopPropagation(); st.q = q.value; findPlayers(); });
      box.querySelectorAll('[data-ga]').forEach((b) => b.addEventListener('click', (e) => { e.stopPropagation(); const [i, t] = b.dataset.ga.split(':'); addSet(st.hits[+i], t); }));
      const byK = (k) => settings.galSets.find((s) => s.id + s.type === k);
      box.querySelectorAll('[data-gl]').forEach((h) => h.addEventListener('click', (e) => { e.stopPropagation(); st.open = st.open === h.dataset.gl ? null : h.dataset.gl; render(); }));
      box.querySelectorAll('[data-gf]').forEach((i) => i.addEventListener('change', (e) => { e.stopPropagation(); const s = byK(i.dataset.gk); if (!s) return; s[i.dataset.gf] = Math.max(0, parseInt(i.value, 10) || 0); delete st.res[i.dataset.gk]; saveSettings(); setTimeout(render, 0); }));
      box.querySelectorAll('[data-glp]').forEach((b) => b.addEventListener('click', (e) => { e.stopPropagation(); const s = byK(b.dataset.glp); if (s) plan(s); }));
      box.querySelectorAll('[data-glx]').forEach((b) => b.addEventListener('click', (e) => { e.stopPropagation(); settings.galSets = settings.galSets.filter((s) => s.id + s.type !== b.dataset.glx); saveSettings(); render(); }));
      const all = box.querySelector('[data-gall]');
      if (all) all.addEventListener('click', (e) => { e.stopPropagation(); planAll(); });
    }
    function mount(el) { box = el; render(); }
    const diag = () => ({ sets: settings.galSets.map((s) => ({ type: s.type, id: s.id, label: s.label })), names: settings.galSets.slice(0, 3).map((s) => nameOf(s.type, s.id)) });
    return { mount, diag };
  })();

  // ==================================================================
  // ICON/HERO-MARKT: alle Icons & Heroes aus EAs Katalog, Futbin-Preise, Trend seit dem letzten Abruf,
  // mit einem Tipp in „📋 Meine Liste“ zum Snipen übernehmen. Preise holt das Tool nur auf Knopfdruck.
  // ==================================================================
  // eslint-disable-next-line no-var
  var IHM = (() => {
    if (!settings.ihHist || typeof settings.ihHist !== 'object') settings.ihHist = {};   // assetId -> [[t, preis], …]
    if (settings.ihType === undefined) settings.ihType = 'all';     // all | icon | hero
    if (settings.ihMax === undefined) settings.ihMax = 0;           // max. Preis-Filter (0 = egal)
    if (settings.ihMin === undefined) settings.ihMin = 0;           // min. Rating
    if (settings.ihSort === undefined) settings.ihSort = 'rating';  // rating | price | trend
    const st = { list: null, msg: '', busy: false, run: false, done: 0, total: 0, q: '' };
    let box = null;
    const kindOf = (p) => (SBC.isIcon(p) ? 'icon' : SBC.isHero(p) ? 'hero' : null);
    const rid = (p) => p.resId || p.def;
    const priceOf = (p) => cacheGet(`futbin:${settings.platform}:${rid(p)}`) || null;

    async function loadList() {
      st.busy = true; st.msg = 'Lade Icons & Heroes aus EAs Katalog …'; render();
      try {
        const seen = new Set(), out = [];
        const add = (p) => { const k = kindOf(p); if (!k || seen.has(rid(p))) return; seen.add(rid(p)); out.push(Object.assign(p, { kind: k })); };
        // Icons: eigene Liga (2118) – mehrere Seiten
        try { (await SBCUI.conceptsByLeague(2118, (m) => { st.msg = m; render(); }, { pages: 14, specials: true })).forEach(add); } catch (e) { log('IHM icons', e); }
        // Heroes: spielen in echten Ligen -> Katalog (höchste Ratings zuerst) + die großen Ligen, jeweils inkl. Sonderkarten
        for (const lg of [null, 13, 53, 19, 31, 16, 14, 4, 10, 308, 39]) {
          try { (await SBCUI.conceptsByLeague(lg, (m) => { st.msg = `Heroes suchen – ${m}`; render(); }, { pages: lg == null ? 4 : 3, specials: true })).forEach(add); } catch (e) { log('IHM heroes', lg, e); }
          await sleep(250);
        }
        st.list = out;
        st.msg = out.length ? `${out.filter((x) => x.kind === 'icon').length} Icons · ${out.filter((x) => x.kind === 'hero').length} Heroes geladen. Preise: „💰 Preise holen“.` : 'Keine Icons/Heroes gefunden – Web App einmal neu laden und erneut versuchen.';
      } catch (e) { st.msg = 'Fehler: ' + e.message; } finally { st.busy = false; render(); }
    }

    function record(p, v) {
      if (!v) return;
      const h = settings.ihHist[p.assetId] || (settings.ihHist[p.assetId] = []);
      const last = h[h.length - 1];
      if (last && last[1] === v && Date.now() - last[0] < 6 * 3600000) return;
      h.push([Date.now(), v]);
      if (h.length > 10) h.splice(0, h.length - 10);
    }
    function trend(p) {
      const h = settings.ihHist[p.assetId];
      if (!h || h.length < 2) return null;
      const [t0, a] = h[h.length - 2], b = h[h.length - 1][1];
      return { d: b - a, pct: a ? ((b - a) / a) * 100 : 0, t0 };
    }
    async function fetchPrices(list) {
      if (st.run) { st.run = false; return; }
      st.run = true; st.done = 0; st.total = list.length; render();
      for (const p of list) {
        if (!st.run) break;
        try { const v = await getPrice('futbin', { resourceId: rid(p), name: p.name, fullName: p.fullName || p.name, rating: p.rating, isPlayer: true }, 'futbin:ih'); if (v) record(p, v); }
        catch (e) { if (/Schutzseite/.test(e.message)) { st.msg = e.message; break; } }
        st.done++; if (st.done % 3 === 0 || st.done === st.total) { saveSettings(); render(); }
      }
      st.run = false; saveSettings(); render();
    }
    function view() {
      let L = (st.list || []).filter((p) => (settings.ihType === 'all' || p.kind === settings.ihType) && p.rating >= (settings.ihMin || 0));
      if (st.q) L = L.filter((p) => String(p.name + ' ' + (p.fullName || '')).toLowerCase().includes(st.q));
      if (settings.ihMax) L = L.filter((p) => !priceOf(p) || priceOf(p) <= settings.ihMax);
      const pr = (p) => priceOf(p) || Infinity;
      const tr = (p) => { const t = trend(p); return t ? t.pct : 0; };
      L.sort(settings.ihSort === 'price' ? (a, b) => pr(a) - pr(b) : settings.ihSort === 'trend' ? (a, b) => tr(a) - tr(b) : (a, b) => b.rating - a.rating || pr(a) - pr(b));
      return L;
    }

    function render() {
      if (!box) return;
      const L = st.list ? view() : [];
      const noPrice = L.filter((p) => !priceOf(p));
      box.innerHTML = `<div class="fcpt-sgroup"><h4>👑 Icon/Hero-Markt</h4>
        <div class="note" style="font-size:12px;color:var(--ink2)">Alle Icons & Heroes aus EAs Katalog mit Futbin-Preis und Trend seit deinem letzten Abruf. „＋ Liste“ übernimmt den Spieler in „📋 Meine Liste“ (Kaufen & Bieten) – dort den Snipe-Preis eintragen.</div>
        <button class="fcpt-bigbtn" data-ih="load" ${st.busy ? 'disabled' : ''}>${st.list ? '↻ Liste neu laden' : '👑 Icons & Heroes laden'}</button>
        ${st.msg ? `<div class="fcpt-stand">${esc(st.msg)}</div>` : ''}
        ${st.list ? `<div class="ih-f">
            <select data-ih="type"><option value="all" ${settings.ihType === 'all' ? 'selected' : ''}>Icons + Heroes</option><option value="icon" ${settings.ihType === 'icon' ? 'selected' : ''}>nur Icons</option><option value="hero" ${settings.ihType === 'hero' ? 'selected' : ''}>nur Heroes</option></select>
            <select data-ih="sort"><option value="rating" ${settings.ihSort === 'rating' ? 'selected' : ''}>nach Rating</option><option value="price" ${settings.ihSort === 'price' ? 'selected' : ''}>günstigste zuerst</option><option value="trend" ${settings.ihSort === 'trend' ? 'selected' : ''}>größter Preisfall zuerst</option></select>
            <label>ab ⭐<input type="number" min="0" max="99" data-ih="min" value="${settings.ihMin || ''}" placeholder="–"></label>
            <label>bis<input type="number" min="0" step="1000" data-ih="max" value="${settings.ihMax || ''}" placeholder="Preis"></label>
            <input type="text" data-ih="q" placeholder="Name" value="${esc(st.q)}">
          </div>
          <div class="ih-b"><button class="fcpt-smallbtn" data-ih="prices">${st.run ? `⏹ Stopp (${st.done}/${st.total})` : `💰 Preise holen (${Math.min(40, noPrice.length || L.length)} von ${L.length})`}</button><span>${L.length} Spieler</span></div>
          <div class="ih-list">${L.slice(0, 120).map((p) => {
            const v = priceOf(p), t = trend(p);
            return `<div class="ih-r"><span class="ih-o ${p.kind}">${p.rating}</span><span class="ih-n">${esc(p.name)}<small>${p.kind === 'icon' ? 'Icon' : 'Hero'}</small></span>
              <span class="ih-p">${v ? fmt(v) : '–'}${t ? `<small class="${t.d < 0 ? 'neg' : t.d > 0 ? 'pos' : ''}" title="seit ${new Date(t.t0).toLocaleString('de-DE', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}">${t.d > 0 ? '▲' : t.d < 0 ? '▼' : '='} ${Math.abs(t.pct).toFixed(1).replace('.', ',')} %</small>` : ''}</span>
              <button class="fcpt-smallbtn" data-ih-add="${esc(String(rid(p)))}" title="In „📋 Meine Liste“ zum Snipen übernehmen">＋ Liste</button></div>`;
          }).join('')}</div>${L.length > 120 ? `<div class="pt-note">… ${L.length - 120} weitere – Filter enger stellen.</div>` : ''}` : ''}
      </div>`;
      const q = (s) => box.querySelector(s);
      const on = (el, ev, fn) => el && el.addEventListener(ev, (e) => { e.stopPropagation(); fn(e); });
      on(q('[data-ih="load"]'), 'click', () => loadList());
      on(q('[data-ih="type"]'), 'change', (e) => { settings.ihType = e.target.value; saveSettings(); render(); });
      on(q('[data-ih="sort"]'), 'change', (e) => { settings.ihSort = e.target.value; saveSettings(); render(); });
      on(q('[data-ih="min"]'), 'change', (e) => { settings.ihMin = Math.max(0, parseInt(e.target.value, 10) || 0); saveSettings(); render(); });
      on(q('[data-ih="max"]'), 'change', (e) => { settings.ihMax = Math.max(0, parseInt(String(e.target.value).replace(/\./g, ''), 10) || 0); saveSettings(); render(); });
      const qi = q('[data-ih="q"]');
      if (qi) {
        ['keydown', 'keyup', 'keypress'].forEach((ev) => qi.addEventListener(ev, (e) => e.stopPropagation()));
        qi.addEventListener('change', () => { st.q = String(qi.value || '').trim().toLowerCase(); render(); });
      }
      on(q('[data-ih="prices"]'), 'click', () => { const L2 = view(); const todo = L2.filter((p) => !priceOf(p)); fetchPrices((todo.length ? todo : L2).slice(0, 40)); });
      box.querySelectorAll('[data-ih-add]').forEach((b) => on(b, 'click', () => {
        const p = (st.list || []).find((x) => String(rid(x)) === b.dataset.ihAdd);
        if (!p || typeof BUY === 'undefined' || !BUY.addList) return;
        const v = priceOf(p);
        const max = v ? Math.floor((v * 0.9) / stepFor(v)) * stepFor(v) : 0;   // Vorschlag: 10 % unter Futbin
        if (BUY.addList({ asset: p.assetId, rid: rid(p), name: p.name, rating: p.rating, max, fb: v })) showToast(`＋ ${p.name} in „Meine Liste“${max ? ` – Snipe-Preis ${fmt(max)} (10 % unter Futbin), bei Bedarf anpassen` : ' – Snipe-Preis noch eintragen'}`);
        else showToast(`${p.name} steht schon in „Meine Liste“`);
      }));
    }
    GM_addStyle(`
      .ih-f{display:flex;flex-wrap:wrap;gap:6px;margin:8px 0;align-items:center;font-size:12px;color:var(--ink2)}
      .ih-f select,.ih-f input{height:30px;border-radius:8px;border:1px solid #2b3654;background:#0b1020;color:var(--ink);padding:0 6px;font:inherit;font-size:12px}
      .ih-f label{display:flex;align-items:center;gap:4px}.ih-f input[type=number]{width:78px}.ih-f input[type=text]{flex:1 1 90px;min-width:0}
      .ih-b{display:flex;justify-content:space-between;align-items:center;font-size:12px;color:var(--ink2);margin-bottom:6px}
      .ih-list{display:flex;flex-direction:column;gap:3px;max-height:420px;overflow:auto}
      .ih-r{display:grid;grid-template-columns:34px minmax(0,1fr) auto auto;gap:8px;align-items:center;background:#0f1526;border:1px solid #1d2638;border-radius:10px;padding:5px 8px;font-size:13px}
      .ih-o{font-weight:800;text-align:center;border-radius:6px;padding:2px 0}.ih-o.icon{background:#f3ead0;color:#3a2f12}.ih-o.hero{background:#3b2a6b;color:#e9ddff}
      .ih-n{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.ih-n small{margin-left:6px;color:var(--ink3);font-size:11px}
      .ih-p{text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap}.ih-p small{display:block;font-size:11px}.ih-p small.neg{color:#ff6b6b}.ih-p small.pos{color:#34D399}
    `);
    function mount(el) { box = el; render(); }
    return { mount };
  })();

  // ==================================================================
  // MARKTINDEX: Preise der beliebtesten Spieler (Futbin „Popular“) über die Zeit.
  // Kettenindex (Start 1.000): je Abruf zählt nur, wer in beiden Abrufen einen Preis hat.
  // Holt Preise nur bei geöffnetem Tool – auf Knopfdruck oder höchstens alle 60 Min.
  // ==================================================================
  // eslint-disable-next-line no-var
  var MX = (() => {
    if (!Array.isArray(settings.mxPl)) settings.mxPl = [];      // [{ rid, name, path }]
    if (!Array.isArray(settings.mxHist)) settings.mxHist = [];  // [{ t, px: { rid: preis } }]
    if (settings.mxAuto === undefined) settings.mxAuto = true;
    if (settings.mxN === undefined) settings.mxN = 25;
    const st = { busy: false, msg: '', done: 0, total: 0 };
    let box = null;
    const MAXH = 160;

    // Futbin „Popular“-Seite lesen: jeder Link zu einer Spielerseite mit Kartenbild = ein Spieler
    async function loadPopular() {
      const html = await gmGet('https://www.futbin.com/popular', 'text');
      if (isCfPage(html)) throw new Error('Futbin-Schutzseite – öffne futbin.com einmal in einem Tab, dann erneut versuchen');
      const doc = new DOMParser().parseFromString(html, 'text/html');
      const out = [], seen = new Set();
      for (const a of doc.querySelectorAll('a[href*="/player/"]')) {
        const box2 = a.querySelector('img[src*="/players/"]') ? a : a.closest('div, li, tr') || a;
        const img = box2.querySelector('img[src*="/players/"]');
        const m = img && (img.getAttribute('src') || '').match(/\/players\/p?(\d+)\./);
        if (!m || seen.has(m[1])) continue;
        let href = a.getAttribute('href') || '';
        try { href = new URL(href, 'https://www.futbin.com').pathname; } catch (e) { continue; }
        const name = (img.getAttribute('alt') || a.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 40) || `#${m[1]}`;
        seen.add(m[1]);
        out.push({ rid: m[1], name, path: href });
        if (out.length >= Math.max(10, settings.mxN)) break;
      }
      return out;
    }

    function index() {
      const H = settings.mxHist;
      const series = [];
      let I = 1000;
      for (let i = 0; i < H.length; i++) {
        if (i > 0) {
          const a = H[i - 1].px, b = H[i].px;
          let sa = 0, sb = 0;
          for (const k of Object.keys(b)) if (a[k] && b[k]) { sa += a[k]; sb += b[k]; }
          if (sa > 0 && sb > 0) I *= sb / sa;
        }
        series.push([H[i].t, I]);
      }
      return series;
    }
    function at(series, t) { let v = null; for (const [ts, x] of series) { if (ts <= t) v = x; else break; } return v; }
    function change(series, ms) {
      if (series.length < 2) return null;
      const now = series[series.length - 1];
      const then = at(series, now[0] - ms);
      return then ? (now[1] / then - 1) * 100 : null;
    }
    function priceAt(rid, ms) {
      const H = settings.mxHist; if (!H.length) return null;
      const t = H[H.length - 1].t - ms;
      let v = null; for (const h of H) { if (h.t <= t && h.px[rid]) v = h.px[rid]; } return v;
    }
    function summary() {
      const s = index();
      if (!s.length) return null;
      return { v: s[s.length - 1][1], d24: change(s, 24 * 3600000), d1: change(s, 3600000), t: s[s.length - 1][0] };
    }

    async function refresh(reloadList) {
      if (st.busy) return;
      st.busy = true; st.msg = ''; render();
      try {
        if (reloadList || !settings.mxPl.length) {
          st.msg = 'Lade beliebte Spieler von Futbin …'; render();
          const L = await loadPopular();
          if (L.length < 5) throw new Error(`Futbin-Seite „Popular“ nicht lesbar (${L.length} Spieler erkannt) – bitte Screenshot an Claude`);
          settings.mxPl = L;
          L.forEach((x) => { if (!futbinIds[x.rid]) futbinIds[x.rid] = x.path; });
          GM_setValue(FB_KEY, futbinIds);
        }
        const px = {};
        st.done = 0; st.total = settings.mxPl.length;
        for (const x of settings.mxPl) {
          try {
            // frisch holen (nicht aus dem 10-Min-Cache), damit der Index echte Bewegung zeigt
            delete cache[`futbin:${settings.platform}:${x.rid}`];
            const v = await getPrice('futbin', { resourceId: x.rid, name: x.name, fullName: x.name, isPlayer: true }, 'futbin:mx');
            if (v) px[x.rid] = v;
          } catch (e) { if (/Schutzseite/.test(e.message)) { st.msg = e.message; break; } }
          st.done++; if (st.done % 4 === 0) render();
        }
        if (Object.keys(px).length >= 3) {
          const H = settings.mxHist, last = H[H.length - 1];
          if (last && Date.now() - last.t < 15 * 60000) H[H.length - 1] = { t: Date.now(), px };
          else H.push({ t: Date.now(), px });
          // ältere Einträge ausdünnen: über 2 Tage alt -> höchstens einer pro 6 Std.
          for (let i = H.length - 2; i > 0; i--) if (Date.now() - H[i].t > 2 * 864e5 && H[i + 1].t - H[i - 1].t < 6 * 3600000) H.splice(i, 1);
          if (H.length > MAXH) H.splice(0, H.length - MAXH);
          saveSettings();
          if (!st.msg) st.msg = `${Object.keys(px).length} von ${settings.mxPl.length} Preisen aktualisiert.`;
        } else if (!st.msg) st.msg = 'Zu wenige Preise erhalten – später erneut versuchen.';
      } catch (e) { st.msg = 'Fehler: ' + e.message; } finally { st.busy = false; render(); }
    }

    const pct = (v) => (v == null ? '–' : `${v >= 0 ? '▲' : '▼'} ${Math.abs(v).toFixed(1).replace('.', ',')} %`);
    const pcls = (v) => (v == null ? '' : v >= 0 ? 'pos' : 'neg');
    function spark(series) {
      if (series.length < 2) return '<div class="mx-empty">Verlauf erscheint ab dem zweiten Abruf.</div>';
      const W2 = 560, H2 = 90, t0 = series[0][0], t1 = series[series.length - 1][0] || t0 + 1;
      const vs = series.map((x) => x[1]), lo = Math.min(...vs), hi = Math.max(...vs), span = hi - lo || 1;
      const pts = series.map(([t, v]) => `${((t - t0) / (t1 - t0 || 1) * W2).toFixed(1)},${(H2 - 6 - (v - lo) / span * (H2 - 12)).toFixed(1)}`).join(' ');
      const up = vs[vs.length - 1] >= vs[0];
      return `<svg class="mx-sp" viewBox="0 0 ${W2} ${H2}" preserveAspectRatio="none" aria-hidden="true"><polyline points="${pts}" fill="none" stroke="${up ? '#3dd68c' : '#ff6b6b'}" stroke-width="2.2" vector-effect="non-scaling-stroke"/></svg>`;
    }

    function render() {
      if (!box) return;
      const s = index(), sm = summary();
      const H = settings.mxHist, last = H[H.length - 1];
      const rows = settings.mxPl.map((x) => {
        const v = last && last.px[x.rid];
        const v24 = priceAt(x.rid, 24 * 3600000) || (H.length > 1 ? H[H.length - 2].px[x.rid] : null);
        return { ...x, v, d: v && v24 ? (v / v24 - 1) * 100 : null };
      });
      rows.sort((a, b) => Math.abs(b.d || 0) - Math.abs(a.d || 0) || (b.v || 0) - (a.v || 0));
      box.innerHTML = `<div class="fcpt-sgroup mx"><h4>📈 Marktindex – beliebte Spieler</h4>
        <div class="note" style="font-size:12px;color:var(--ink2)">Preise der ${settings.mxPl.length || settings.mxN} meistgesuchten Spieler auf Futbin. Start = 1.000 – steigt der Index, werden gefragte Spieler teurer (eher verkaufen), fällt er, wird der Markt billiger (eher kaufen).</div>
        <div class="mx-top">
          <div class="mx-v"><span>Index</span><b class="num">${sm ? fmt(Math.round(sm.v)) : '–'}</b></div>
          <div class="mx-d"><span>1 Std.</span><b class="${pcls(sm && sm.d1)}">${pct(sm && sm.d1)}</b></div>
          <div class="mx-d"><span>24 Std.</span><b class="${pcls(sm && sm.d24)}">${pct(sm && sm.d24)}</b></div>
          <div class="mx-d"><span>7 Tage</span><b class="${pcls(change(s, 7 * 864e5))}">${pct(change(s, 7 * 864e5))}</b></div>
        </div>
        ${spark(s)}
        <div class="mx-b"><button class="fcpt-bigbtn" data-mx="run" ${st.busy ? 'disabled' : ''}>${st.busy ? `Lade … ${st.done}/${st.total}` : '↻ Index aktualisieren'}</button>
          <button class="fcpt-smallbtn" data-mx="list" ${st.busy ? 'disabled' : ''}>Spielerliste neu von Futbin</button>
          <label class="mx-a"><input type="checkbox" data-mx="auto" ${settings.mxAuto ? 'checked' : ''}> stündlich automatisch (nur bei offenem Tool)</label></div>
        ${st.msg || last ? `<div class="fcpt-stand">${esc(st.msg || '')}${last ? `${st.msg ? ' · ' : ''}Stand ${new Date(last.t).toLocaleString('de-DE', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}` : ''}</div>` : ''}
        ${rows.length ? `<div class="mx-l">${rows.map((r) => `<div class="mx-r"><span class="mx-n">${esc(r.name)}</span><span class="num">${r.v ? fmt(r.v) : '…'}</span><span class="${pcls(r.d)}">${pct(r.d)}</span><button class="fcpt-smallbtn" data-mxadd="${esc(r.rid)}" title="In „📋 Meine Liste“ zum Snipen">＋</button></div>`).join('')}</div>` : ''}
      </div>`;
      box.querySelector('[data-mx="run"]').addEventListener('click', (e) => { e.stopPropagation(); refresh(false); });
      box.querySelector('[data-mx="list"]').addEventListener('click', (e) => { e.stopPropagation(); refresh(true); });
      box.querySelector('[data-mx="auto"]').addEventListener('change', (e) => { e.stopPropagation(); settings.mxAuto = e.target.checked; saveSettings(); });
      box.querySelectorAll('[data-mxadd]').forEach((b) => b.addEventListener('click', (e) => {
        e.stopPropagation();
        const r = rows.find((x) => x.rid === b.dataset.mxadd); if (!r) return;
        const max = r.v ? Math.floor((r.v * 0.9) / stepFor(r.v)) * stepFor(r.v) : 0;
        if (BUY.addList({ asset: Number(r.rid) % 16777216, rid: r.rid, name: r.name, rating: 0, max, fb: r.v || 0 })) showToast(`＋ ${r.name} in „Meine Liste“${max ? ` – Snipe-Preis ${fmt(max)} (10 % unter Futbin)` : ''}`);
        else showToast(`${r.name} steht schon in „Meine Liste“`);
      }));
    }
    GM_addStyle(`
      .mx-top{display:grid;grid-template-columns:1.4fr 1fr 1fr 1fr;gap:8px;margin:10px 0 6px}
      .mx-top>div{background:rgba(0,0,0,.25);border:1px solid var(--line);border-radius:10px;padding:8px 10px;display:flex;flex-direction:column;gap:2px}
      .mx-top span{font-size:10.5px;letter-spacing:.08em;text-transform:uppercase;color:var(--ink3)}
      .mx-top .mx-v b{font-size:26px;color:var(--gold)}.mx-top .mx-d b{font-size:14px}
      .mx .pos{color:#3dd68c}.mx .neg{color:#ff6b6b}
      .mx-sp{width:100%;height:90px;display:block;background:rgba(0,0,0,.18);border-radius:10px;margin:4px 0 8px}
      .mx-empty{font-size:12px;color:var(--ink3);padding:10px 0}
      .mx-b{display:flex;flex-wrap:wrap;gap:8px;align-items:center}.mx-a{font-size:12px;color:var(--ink2);display:flex;gap:6px;align-items:center}
      .mx-l{display:flex;flex-direction:column;gap:3px;margin-top:8px;max-height:420px;overflow:auto}
      .mx-r{display:grid;grid-template-columns:minmax(0,1fr) 84px 84px 30px;gap:8px;align-items:center;background:rgba(0,0,0,.2);border:1px solid var(--line);border-radius:8px;padding:4px 8px;font-size:13px}
      .mx-r>span:nth-child(2),.mx-r>span:nth-child(3){text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap}
      .mx-n{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
      @media (max-width:520px){.mx-top{grid-template-columns:1fr 1fr}}
    `);
    setInterval(() => {
      try {
        const H = settings.mxHist, last = H[H.length - 1];
        if (settings.mxAuto && !st.busy && panel.classList.contains('open') && (!last || Date.now() - last.t > 60 * 60000)) refresh(false);
      } catch (e) { /* */ }
    }, 5 * 60000);
    function mount(el) { box = el; render(); }
    return { mount, summary, refresh };
  })();

  // ==================================================================
  // OBERFLÄCHE „Variante B“: kompakte Symbolleiste rechts, dichte Transferliste,
  // Übersicht mit Alarmen. Baut das vorhandene Panel um (alle Funktionen bleiben).
  // ==================================================================
  // eslint-disable-next-line no-var
  var UIB = (() => {
    if (settings.uiMini === undefined) settings.uiMini = false;
    if (settings.ufm === undefined) settings.ufm = true;   // Design „Stadion“ (Schwarz/Gold, große Kacheln)
    if (settings.iosBottom === undefined) settings.iosBottom = 80;   // Platz für Safaris untere Leiste (iPhone)
    const isIOS = /iP(hone|od|ad)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    const I = {
      home: '<rect x="3" y="3" width="7" height="9" rx="1.5"/><rect x="14" y="3" width="7" height="5" rx="1.5"/><rect x="14" y="12" width="7" height="9" rx="1.5"/><rect x="3" y="16" width="7" height="5" rx="1.5"/>',
      list: '<path d="M8 6h13M8 12h13M8 18h13"/><circle cx="4" cy="6" r="1"/><circle cx="4" cy="12" r="1"/><circle cx="4" cy="18" r="1"/>',
      market: '<path d="M3 17l6-6 4 4 8-8"/><path d="M15 7h6v6"/>',
      club: '<path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z"/>',
      hist: '<path d="M3 3v18h18"/><path d="M7 14l3-3 3 3 5-6"/>',
      sbc: '<path d="M10 3h4v3a2 2 0 1 0 4 0V3h3v7h-3a2 2 0 1 0 0 4h3v7h-7v-3a2 2 0 1 0-4 0v3H3v-7h3a2 2 0 1 0 0-4H3V3z"/>',
      gear: '<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M4.9 19.1L7 17M17 7l2.1-2.1"/>',
      collapse: '<path d="M9 6l6 6-6 6"/>',
      expand: '<path d="M15 6l-6 6 6 6"/>',
      refresh: '<path d="M21 12a9 9 0 1 1-2.64-6.36"/><path d="M21 3v6h-6"/>',
      reload: '<path d="M12 3v12"/><path d="M7 10l5 5 5-5"/><path d="M5 21h14"/>',
      close: '<path d="M6 6l12 12M18 6L6 18"/>',
      star: '<path d="M12 3l2.8 5.7 6.2.9-4.5 4.4 1 6.2L12 17.3 6.5 20.2l1-6.2L3 9.6l6.2-.9z"/>',
      target: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/>',
      sand: '<path d="M6 2h12M6 22h12M7 2c0 6 10 6 10 10S7 16 7 22M17 2c0 6-10 6-10 10"/>',
      check: '<path d="M5 12l5 5 9-10"/>',
      chev: '<path d="M9 6l6 6-6 6"/>',
      buy: '<circle cx="11" cy="11" r="7"/><path d="M21 21l-4.5-4.5"/><path d="M11 8v6M8 11h6"/>',
    };
    const svg = (k, s = 20) => `<svg width="${s}" height="${s}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${I[k]}</svg>`;

    try {
      const l = document.createElement('link');
      l.rel = 'stylesheet';
      l.href = 'https://fonts.googleapis.com/css2?family=Barlow+Condensed:ital,wght@0,600;0,700;0,800;1,800&family=IBM+Plex+Sans:wght@400;500;600;700&family=JetBrains+Mono:wght@500;600&display=swap';
      document.head.appendChild(l);
    } catch (e) { /* ohne Webfonts */ }

    GM_addStyle(`
      #fcpt-panel{--bg:#0b0f17;--bg2:#121826;--bg3:#182033;--line:#1f2940;--ink:#e9edf5;--ink2:#a3aec2;--ink3:#7c889e;--gold:#f2c14e;--pos:#3dd68c;--neg:#ff6b6b;--warn:#ffae5c;--blue:#5b9cff;
        width:480px;flex-direction:row !important;font-family:'IBM Plex Sans',system-ui,-apple-system,'Segoe UI',sans-serif;border-left:1px solid var(--line);box-shadow:-24px 0 60px rgba(0,0,0,.45)}
      #fcpt-panel:not(.open){display:none !important}
      #fcpt-panel button svg,#fcpt-panel a svg{pointer-events:none}
      #fcpt-panel .num,#fcpt-panel .fcpt-profit,#fcpt-panel .c-stats b,#fcpt-panel .fcpt-overview .v{font-family:'JetBrains Mono',ui-monospace,SFMono-Regular,Menlo,monospace;font-variant-numeric:tabular-nums;letter-spacing:-.01em}
      .fcpt-body{flex:1;min-width:0;display:flex;flex-direction:column;border-right:1px solid #1a2236}
      .fcpt-rail{width:64px;flex:none;display:flex;flex-direction:column;align-items:center;gap:6px;padding:14px 0;background:#0e131e}
      .fcpt-rail .lg{width:40px;height:40px;border-radius:11px;background:var(--gold);color:#15120a;display:flex;align-items:center;justify-content:center;font:700 15px 'IBM Plex Sans',system-ui,sans-serif;margin-bottom:10px;letter-spacing:.02em}
      .fcpt-rail button{width:48px;height:48px;border-radius:12px;border:0;background:transparent;color:#8b96ab;display:flex;align-items:center;justify-content:center;position:relative;cursor:pointer;padding:0;transition:background .12s,color .12s}
      @media (hover:hover){.fcpt-rail button:hover{background:#151c2b;color:var(--ink)}}
      .fcpt-rail button.on{background:#1b2336;color:var(--gold)}
      .fcpt-rail button .bd{position:absolute;top:6px;right:5px;min-width:16px;height:16px;border-radius:8px;background:var(--neg);color:#fff;font:700 10px system-ui,sans-serif;display:none;align-items:center;justify-content:center;padding:0 4px;box-sizing:border-box;pointer-events:none}
      .fcpt-rail button .bd.show{display:flex}
      .fcpt-rail button .tip{position:absolute;right:56px;top:50%;transform:translateY(-50%);background:#0f1420;border:1px solid #243049;color:var(--ink);font:500 12px system-ui,sans-serif;padding:4px 8px;border-radius:6px;white-space:nowrap;opacity:0;pointer-events:none;transition:opacity .12s}
      .fcpt-rail button:hover .tip{opacity:1}
      .fcpt-rail .sp{flex:1}
      #fcpt-panel.mini{width:64px}
      #fcpt-panel.mini .fcpt-body{display:none}
      #fcpt-panel .fcpt-tabs{display:none}
      #fcpt-panel .fcpt-head{background:var(--bg);padding:14px 14px 10px;gap:8px;border-bottom:1px solid #161d2c}
      #fcpt-panel .fcpt-logo{display:none}
      #fcpt-panel .fcpt-brand .t{font-size:17px;font-weight:600;letter-spacing:0}
      #fcpt-panel .fcpt-icons .ic{width:34px;height:34px;border-radius:9px;background:#151c2b;border:1px solid #243049;color:var(--ink2)}
      #fcpt-panel .fcpt-icons .ic:hover{color:var(--gold);border-color:#3a4a6a}
      #fcpt-panel .fcpt-ver{background:#1f2940;color:var(--ink2);font-weight:600}
      .fcpt-qs{display:flex;gap:14px;font-size:12px;color:var(--ink3);flex-wrap:wrap}
      .fcpt-qs b{color:var(--ink);font-weight:600}.fcpt-qs .p{color:var(--pos)}
      .fcpt-qs .dot{display:inline-block;width:7px;height:7px;border-radius:50%;margin-right:5px;vertical-align:1px}
      #fcpt-panel .fcpt-overview{gap:6px}
      #fcpt-panel .fcpt-overview>div{background:var(--bg2);border-color:var(--line);padding:6px 9px;border-radius:9px}
      #fcpt-panel .fcpt-overview .v{font-size:14px}
      #fcpt-panel .fcpt-list{padding:0 0 90px;gap:0}
      .tr-h,.tr-row{display:grid;grid-template-columns:30px minmax(0,1fr) 70px 70px 66px;gap:8px;align-items:center;padding:0 14px}
      .tr-h{font-size:10.5px;font-weight:600;letter-spacing:.06em;text-transform:uppercase;color:var(--ink3);padding-top:10px;padding-bottom:6px;border-bottom:1px solid #161d2c;position:sticky;top:0;background:var(--bg);z-index:1}
      .tr-h span:nth-child(n+3),.tr-row .r{text-align:right}
      .tr{border-bottom:1px solid #161d2c}
      .tr-row{width:100%;min-height:40px;background:transparent;border:0;color:var(--ink);font:13px 'IBM Plex Sans',system-ui,sans-serif;cursor:pointer;text-align:left}
      .tr-row:hover{background:#111726}
      .tr.open>.tr-row{background:#131a29}
      .tr .ovr{color:var(--gold);font-weight:600}
      .tr .nm{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
      .tr .st{font-style:normal;font-size:11.5px;margin-left:6px;color:var(--ink3)}
      .tr.sold .st{color:var(--pos)}.tr.expired .st{color:var(--warn)}.tr.active .st{color:#7fb0ff}
      .tr .st.fx{color:var(--gold)}
      .tr.lieg>.tr-row{background:rgba(255,174,92,.06)}
      .tr .mk{color:var(--ink2)}
      .tr-det{display:none;padding:0 10px 10px}
      .tr.open>.tr-det{display:block}
      .tr-det .fcpt-card{border:1px solid var(--line);border-left-width:1px;background:var(--bg2);border-radius:12px}
      .tr-det .c-top{display:none}
      /* ===== Transferliste – überarbeitetes Design ===== */
      #fcpt-panel .fcpt-overview.lo{grid-template-columns:repeat(4,minmax(0,1fr));gap:10px}
      #fcpt-panel .fcpt-overview.lo>div{position:relative;background:linear-gradient(180deg,#161c2a,#11151f);border:1px solid #232b3d;border-radius:14px;padding:10px 12px 11px;overflow:hidden}
      #fcpt-panel .fcpt-overview.lo>div::before{content:'';position:absolute;left:0;top:0;bottom:0;width:3px;background:var(--lc,#f2c14e)}
      #fcpt-panel .fcpt-overview.lo .lo-a{--lc:#60a5fa}#fcpt-panel .fcpt-overview.lo .lo-b{--lc:#f2c14e}#fcpt-panel .fcpt-overview.lo .lo-c{--lc:#34d399}#fcpt-panel .fcpt-overview.lo .lo-d{--lc:#a78bfa}
      #fcpt-panel .fcpt-overview.lo .l{font-size:10.5px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;color:#8d98ad}
      #fcpt-panel .fcpt-overview.lo .v{font-size:19px;font-weight:700;margin-top:2px}#fcpt-panel .fcpt-overview.lo .v small{font-size:12px;color:var(--ink3);margin-left:2px}
      #fcpt-panel .fcpt-overview.lo .s{font-size:11px;color:var(--ink3);margin-top:2px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
      .lo .s i{display:inline-block;width:7px;height:7px;border-radius:2px;margin:0 3px 0 6px;vertical-align:0}.lo .s i:first-child{margin-left:0}
      .lo .b-a{background:#60a5fa}.lo .b-e{background:#fb923c}.lo .b-o{background:#64748b}.lo .b-s{background:#34d399}
      .lo-bar{display:flex;height:4px;border-radius:2px;background:#1b2232;margin-top:6px;overflow:hidden}.lo-bar i{display:block;height:100%}
      .lo-st{margin-top:6px !important;font-size:11.5px}
      @media (max-width:640px){#fcpt-panel .fcpt-overview.lo{grid-template-columns:repeat(2,minmax(0,1fr))}}
      .fcpt-toolbar{flex-wrap:wrap;row-gap:8px}
      .lf-chips{display:flex;gap:6px;flex-wrap:wrap;flex:1 1 100%}
      .lf-chips button{display:inline-flex;align-items:center;gap:6px;height:30px;padding:0 12px;border-radius:999px;border:1px solid #263049;background:#10151f;color:var(--ink2);font:600 12.5px 'IBM Plex Sans',system-ui,sans-serif;cursor:pointer}
      .lf-chips button span{min-width:18px;height:18px;padding:0 5px;border-radius:9px;background:#1c2436;color:var(--ink);font-size:11px;display:inline-flex;align-items:center;justify-content:center}
      .lf-chips button.on{background:#2a2412;border-color:var(--gold);color:var(--gold)}.lf-chips button.on span{background:var(--gold);color:#15120a}
      .lf-chips button:disabled{opacity:.4;cursor:default}
      @media (max-width:640px){
        .lf-chips{flex-wrap:nowrap;overflow-x:auto;scrollbar-width:none;padding-bottom:2px}.lf-chips::-webkit-scrollbar{display:none}
        .lf-chips button{flex:none;height:28px;padding:0 10px}
        .tr .nm{white-space:normal;line-height:1.25;display:flex;flex-wrap:wrap;align-items:center;column-gap:4px}
        .tr .nm .st{margin-left:0 !important;flex-basis:auto}
        .tr .ovr{width:28px;height:22px;font-size:12px}
        .tr-row{padding-top:6px;padding-bottom:6px}
      }
      .lv-sw{display:inline-flex;border:1px solid #263049;border-radius:10px;overflow:hidden}.lv-sw button{height:32px;padding:0 12px;border:0;background:#10151f;color:var(--ink2);font:600 12.5px 'IBM Plex Sans',system-ui,sans-serif;cursor:pointer}.lv-sw button.on{background:#2a2412;color:var(--gold)}
      .kan{display:grid;grid-template-columns:1fr;gap:12px;padding:10px 12px 20px}
      .kan-c{background:#0d121b;border:1px solid #1d2536;border-radius:16px;padding:12px;min-width:0}
      .kan-c h3{margin:0;display:flex;justify-content:space-between;align-items:center;font:700 12.5px 'IBM Plex Sans',system-ui,sans-serif;letter-spacing:.08em;text-transform:uppercase;color:var(--kc)}
      .kan-c h3 em{font-style:normal;background:#1c2436;color:var(--ink);border-radius:8px;padding:1px 9px;font-size:12px;letter-spacing:0}
      .kan-s{font-size:11.5px;color:var(--ink3);margin:4px 0 10px}.kan-s b{font-family:'JetBrains Mono',monospace}
      .kan-l{display:flex;flex-direction:column;gap:8px}.kan-e{color:var(--ink3);text-align:center;padding:14px 0}
      .kan .tr.kc{border:1px solid #20283a;border-radius:12px;background:#141a27;overflow:hidden}
      .kan .tr.kc>.kc-b{display:flex !important;align-items:center;gap:10px;padding:9px 10px;min-height:0;grid-template-columns:none}
      .kan .tr.kc>.kc-b .ovr{flex:none;width:32px;height:38px;font-size:13.5px}
      .kan .kc-x{flex:1;min-width:0;display:flex;flex-direction:column;gap:2px}.kan .kc-x .nm{font-size:13.5px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.kan .kc-x small{font-size:12px;color:var(--ink3);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.kan .kc-x .fx{font-style:normal;color:var(--gold)}
      .kan .kc-r{display:flex;flex-direction:column;align-items:flex-end;gap:2px;font-size:13px}.kan .kc-r [data-pf]{font-size:12.5px;font-weight:700}
      .kan .tr.kc.lieg{border-color:rgba(255,174,92,.35)}.kan .tr.kc.open{border-color:var(--gold)}.kan .tr.kc.open>.kc-b{box-shadow:none;background:#18202f}
      .kan .tr.kc>.tr-det{padding:0 8px 8px}
      .kan .tr-det .tr-row,html.fcpt-fill .kan .tr-det .tr-row{grid-template-columns:26px minmax(0,1fr) 64px 0 64px;gap:6px;padding:0 6px;font-size:13px;min-height:40px}
      .kan .tr-det .tr-row .mk{display:none}
      .kan .tr-det .tr-row,html.fcpt-fill .kan .tr-det .tr-row{grid-template-columns:24px minmax(0,1fr) 62px 0 66px}
      .kan .tr-det .tr-row .ovr,html.fcpt-fill .kan .tr-det .tr-row .ovr{width:24px;height:20px;font-size:11px}.kan .tr-det .tr-row .nm{font-weight:500;font-size:12.5px}
      html.fcpt-fill #fcpt-panel .fcpt-toolbar{justify-content:flex-start;column-gap:12px}
      .kan .tr-det .tr{border-bottom:1px solid #1a2132}
      @media (min-width:1100px){html.fcpt-fill .kan.k4{grid-template-columns:repeat(4,minmax(0,1fr))}html.fcpt-fill .kan.k1{grid-template-columns:minmax(0,560px)}html.fcpt-fill .kan{padding:14px 0 30px;align-items:start}}
      @media (min-width:700px) and (max-width:1099px){html.fcpt-fill .kan.k4{grid-template-columns:repeat(2,minmax(0,1fr))}}
      .cs{display:flex;flex-direction:column;gap:10px;margin-top:10px}
      .cs-w{display:flex;flex-direction:column;gap:4px;font-size:12px;color:var(--ink2)}
      .cs-q{display:flex;gap:6px}.cs-q input{flex:1;min-width:0;height:34px;border-radius:9px;border:1px solid #2b3654;background:#0b1020;color:var(--ink);padding:0 10px;font:inherit;font-size:13px}
      .cs-pl{display:inline-flex;align-items:center;gap:8px;height:34px;padding:0 6px 0 12px;border-radius:9px;background:#2a2412;border:1px solid var(--gold);color:var(--ink);font-size:13.5px;width:fit-content}.cs-pl b{color:var(--gold)}.cs-pl button{border:0;background:transparent;color:var(--ink2);cursor:pointer;font-size:14px}
      .cs-found{display:flex;flex-wrap:wrap;gap:6px}.cs-found button{height:30px;padding:0 10px;border-radius:999px;border:1px solid #2b3654;background:#10151f;color:var(--ink);font:600 12.5px inherit;cursor:pointer}.cs-found button b{color:var(--gold)}
      .cs-g{display:grid;grid-template-columns:repeat(auto-fill,minmax(130px,1fr));gap:8px}
      .cs-g label{display:flex;flex-direction:column;gap:4px;font-size:11.5px;color:var(--ink2);font-weight:600}
      .cs-g select,.cs-g input{height:34px;border-radius:9px;border:1px solid #2b3654;background:#0b1020;color:var(--ink);padding:0 8px;font:inherit;font-size:13px;width:100%;box-sizing:border-box}
      .cs-a{display:flex;gap:8px;align-items:center;flex-wrap:wrap}
      .lf-empty{padding:40px 16px;text-align:center;color:var(--ink3);font-size:14px}
      .tr-h{background:#0d121c}
      .tr .ovr{display:inline-flex;align-items:center;justify-content:center;width:30px;height:24px;border-radius:6px;background:linear-gradient(160deg,#f6e08a,#c9a227);color:#241a00 !important;font-weight:700;font-size:12.5px}
      .tr .nm{font-weight:600}
      .tr .st{display:inline-block;font-weight:600;font-size:11px !important;padding:2px 8px;border-radius:999px;background:#1a2131;vertical-align:1px}
      .tr.sold .st{background:rgba(61,214,140,.12)}.tr.expired .st{background:rgba(255,174,92,.12)}.tr.active .st{background:rgba(91,156,255,.12)}
      .tr .st.fx{background:rgba(242,193,78,.12)}
      .tr-row [data-pf]{font-weight:700}
      .tr-row{transition:background .1s}.tr.open>.tr-row{box-shadow:inset 3px 0 0 var(--gold)}
      .tr.grp>.tr-row .nm{font-weight:700}
      @media (min-width:900px){
        html.fcpt-fill #fcpt-panel .fcpt-list{padding:14px 36px 90px}
        html.fcpt-fill #fcpt-panel .fcpt-list .tr-h{border:1px solid #1d2536;border-bottom:0;border-radius:14px 14px 0 0;position:sticky;top:0}
        html.fcpt-fill #fcpt-panel .fcpt-list>.tr{border-left:1px solid #1d2536;border-right:1px solid #1d2536;background:#0d121b}
        html.fcpt-fill #fcpt-panel .fcpt-list>.tr:last-child{border-radius:0 0 14px 14px;border-bottom:1px solid #1d2536}
        html.fcpt-fill #fcpt-panel .fcpt-list>.tr>.tr-row:hover,html.fcpt-fill .kan .kc-b:hover{background:#121a28}
        html.fcpt-fill .tr .ovr{width:36px;height:28px;font-size:14px}
        html.fcpt-fill #fcpt-panel .fcpt-sum{padding-top:18px}
        html.fcpt-fill #fcpt-panel .fcpt-sum>*,html.fcpt-fill #fcpt-panel .fcpt-toolbar>*{max-width:1500px}
        html.fcpt-fill #fcpt-panel .fcpt-overview.lo .v{font-size:24px}
        html.fcpt-fill #fcpt-panel .fcpt-toolbar{padding-top:12px;padding-bottom:4px}
      }
      .tr.grp>.tr-det.grp-det{padding:0 0 4px 16px;border-left:2px solid #2b3654;margin-left:14px}.grp-det .tr{border-bottom:1px solid #141b29}.grp-det .tr-row{padding-left:4px}
      .tr .gc{display:inline-block;min-width:22px;margin-right:6px;padding:0 5px;border-radius:6px;background:#1b2336;color:var(--gold);font-size:11.5px;font-weight:700;text-align:center}
      .tr-row .r small{font-size:10.5px;color:var(--ink3);margin-left:1px}
      .fcpt-grpt{display:inline-flex;align-items:center;gap:5px;font-size:12px;color:var(--ink2);margin-left:8px;white-space:nowrap;cursor:pointer}
      .tr-det .c-stats{margin-top:0}
      .by-r.sel{outline:2px solid var(--blue);outline-offset:1px}
      #fcpt-panel kbd{display:inline-block;min-width:16px;padding:0 4px;margin-left:5px;border-radius:4px;border:1px solid currentColor;font:600 10px ui-monospace,monospace;opacity:.7;vertical-align:1px}
      .by-keys{font-size:11px;color:var(--ink3)}
      .by-opts{display:flex;flex-wrap:wrap;gap:6px 14px;font-size:12px;color:var(--ink2);align-items:center}
      .by-opts label{display:flex;align-items:center;gap:5px;cursor:pointer}.by-opts input[type=number]{width:70px;padding:3px 6px;border-radius:6px;border:1px solid #2b3654;background:#0f1526;color:var(--ink)}
      .gl-in{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:6px;margin-bottom:8px}.gl-in label{display:flex;flex-direction:column;gap:3px;font-size:11px;color:var(--ink2)}.gl-in input{height:32px;border-radius:8px;border:1px solid #2b3654;background:#0f1526;color:var(--ink);padding:0 8px;min-width:0}
      .gl-hit{display:flex;justify-content:space-between;align-items:center;gap:6px;border:1px solid #2b3654;background:#0f1526;border-radius:10px;padding:6px 8px;font-size:13px}.gl-hit span:last-child{display:flex;gap:4px}
      #fcpt-panel .btns2{display:flex;gap:6px;flex-wrap:wrap;margin-bottom:6px}
      .gl-rest summary{cursor:pointer;font-size:13px;color:var(--ink2);margin:6px 0}
      .wl-list{display:flex;flex-direction:column;gap:6px;margin:8px 0}
      .wl-row{display:flex;flex-wrap:wrap;gap:8px;align-items:center;justify-content:space-between;background:#121a2a;border:1px solid #223049;border-radius:12px;padding:9px 10px}
      .wl-row.hit{border-color:#16a34a;background:#0d2a1b}.wl-row.paused{opacity:.6}
      .wl-name{display:flex;flex-direction:column;gap:2px;min-width:150px;flex:1}.wl-name small{font-size:11px;color:var(--ink2)}.wl-name small b{color:var(--ink)}
      .wl-name small b,.wl-h b{display:inline !important}.wl-h{font-size:14px}.wl-ver{font-size:11px}
      .wl-row.hit .wl-st{color:#4ade80;font-weight:700}.wl-ver{color:var(--ink3)}
      .wl-up{color:#4ade80}.wl-dn{color:#f87171}
      .wl-ctl{display:flex;gap:4px;align-items:center}.wl-ctl select,.wl-ctl input{height:32px;border-radius:8px;border:1px solid #2b3654;background:#0f1526;color:var(--ink);font-size:12px;padding:0 6px}.wl-ctl input{width:84px}
      .wl-b{width:32px;height:32px;border-radius:8px;border:1px solid #2b3654;background:#0f1526;color:var(--ink);cursor:pointer}
      .wl-res{display:flex;flex-direction:column;gap:4px;margin:6px 0}
      .wl-pick{display:flex;justify-content:space-between;gap:8px;align-items:center;text-align:left;border:1px solid #2b3654;background:#0f1526;color:var(--ink);border-radius:10px;padding:8px 10px;cursor:pointer;font-size:13px}
      .wl-pick span{color:var(--gold);font-size:12px;white-space:nowrap}.wl-pick:disabled{opacity:.5}
      .pt-open{display:flex;flex-direction:column;gap:4px;background:#2a2412;border:1px solid #a16207;color:#fde68a;border-radius:12px;padding:10px 12px;margin-top:8px;font-size:13px}.pt-open span{color:var(--ink2);font-size:12px}
      .by-rot summary{cursor:pointer;font-size:13px;color:var(--ink);margin-top:2px}.by-rot-tools{display:flex;flex-wrap:wrap;gap:6px;align-items:center;margin:6px 0;font-size:12px;color:var(--ink2)}.by-rot-tools input{width:56px;height:28px;margin:0 4px;border-radius:7px;border:1px solid #2b3654;background:#0b1020;color:var(--ink);padding:0 6px}
      .by-rot-list{max-height:260px;overflow:auto;display:flex;flex-direction:column;gap:2px}.by-rot-list .pt-r{font-size:12px;align-items:center}.by-rot-list .pt-r.ex{opacity:.45;text-decoration:line-through}.by-rot-list .pt-r.ex .by-rx{text-decoration:none}
      .by-seg{display:flex}.by-seg button{flex:1 1 0;min-width:0;white-space:nowrap}
      .by-lst{display:flex;flex-direction:column;gap:6px;margin-top:6px}.by-lst-rows{display:flex;flex-direction:column;gap:4px;max-height:300px;overflow:auto}
      .by-lst-r{display:flex;align-items:center;gap:6px;background:#0f1526;border:1px solid #232c45;border-radius:10px;padding:4px 6px;font-size:12px}.by-lst-r.cur{border-color:#F2C14E}.by-lst-r.off{opacity:.45}
      .by-lst-r .nm{flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-weight:700;color:var(--ink)}
      .by-lst-r label{display:flex;align-items:center;gap:3px;color:var(--ink2);white-space:nowrap}.by-lst-r input[type=number]{height:28px;border-radius:7px;border:1px solid #2b3654;background:#0b1020;color:var(--ink);padding:0 6px;font:inherit}
      .by-lst-r input[data-lr]{width:44px}.by-lst-r input[data-lm]{width:78px}
      .by-lst-add{display:flex;gap:6px;align-items:center}.by-lst-add input{flex:1 1 auto;min-width:0;height:32px;border-radius:8px;border:1px solid #2b3654;background:#0b1020;color:var(--ink);padding:0 8px;font:inherit;font-size:13px}
      .by-lst-found{display:flex;flex-direction:column;gap:2px;max-height:200px;overflow:auto}.by-lst-found .pt-r{font-size:12px;align-items:center}
      .by-rate{background:#0f1526;border:1px solid #232c45;border-radius:12px;padding:8px 10px;display:flex;flex-direction:column;gap:5px}
      .by-rate-t{display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;font-size:12px;color:var(--ink2)}.by-rate-t b{font-size:13px;color:#34D399}
      .by-rate.warn .by-rate-t b{color:#F2C14E}.by-rate.red .by-rate-t b{color:#ff6b6b}.by-rate.red{border-color:#ff6b6b}.by-rate.warn{border-color:#8a6d1f}
      .by-rate-bar{height:6px;border-radius:3px;background:#1b2336;overflow:hidden}.by-rate-bar i{display:block;height:100%;background:#34D399;transition:width .4s}
      .by-rate.warn .by-rate-bar i{background:#F2C14E}.by-rate.red .by-rate-bar i{background:#ff6b6b}.by-rate-w{font-size:12px;color:var(--ink)}
      .by-lst-r{flex-wrap:wrap}.by-lst-fb{flex:1 1 100%;font-size:11.5px;color:var(--ink2);display:flex;align-items:center;gap:6px;flex-wrap:wrap;padding-left:26px}.by-lst-fb b{color:var(--ink)}
      .by-lst-fb.mut{opacity:.7}.by-lst-fb.warn{color:#ffae5c}.by-lst-fb .fcpt-smallbtn{padding:2px 8px;font-size:11px}
      .by-kind{display:flex;gap:6px;margin-top:6px}.by-kind button{flex:1 1 0;min-width:0;height:34px;border-radius:10px;border:1px solid #2b3654;background:#0f1526;color:var(--ink2);font:700 13px inherit;cursor:pointer;white-space:nowrap}.by-kind button.on{background:#1b2336;color:var(--gold);border-color:var(--gold)}
      .by-sin label.inl{flex-direction:row;align-items:center;gap:6px;white-space:nowrap}.by-sin label.inl input{width:64px;flex:none}
      .by-kind button{font-family:inherit;font-weight:700;font-size:13px}.by-obb{font-family:inherit}
      .by-cd{font-variant-numeric:tabular-nums}.by-cd.hot{color:#ff6b6b;font-weight:700}
      .by-ob{display:flex;align-items:center;gap:8px;background:#2a1640;border:2px solid #a78bfa;border-radius:14px;padding:8px 10px;animation:fcptArm 1.2s infinite}.by-ob.no{background:#1b2336;border-color:#475069;animation:none}
      .by-ob>div{flex:1 1 auto;min-width:0;display:flex;flex-direction:column;gap:2px}.by-ob b{font-size:13px;color:var(--ink)}.by-ob small{font-size:12px;color:var(--ink2)}
      .by-obs{display:flex;gap:6px;flex-wrap:wrap;justify-content:flex-end}.by-obb.alt{background:#2a1f45;color:#ddd6fe;border:1px solid #a78bfa}
      .by-bids{font-size:12px;color:var(--ink2);background:#0f1526;border:1px solid #232c45;border-radius:10px;padding:6px 10px}.by-bids b{color:var(--ink)}.by-bids b.neg{color:#ff6b6b}.by-bids b.pos{color:#34D399}
      .by-ob{flex-wrap:wrap;position:relative;padding-right:40px}.by-ob>.by-rx{position:absolute;top:8px;right:8px;margin:0}.by-ob>div:first-child{flex:1 1 100%}.by-ob>div.by-obs{flex:1 1 100%;flex-direction:row;justify-content:flex-start}.by-obs .by-obb{flex:1 1 0;min-width:0}.by-obs .by-obb{height:36px;padding:0 12px}
      .by-r:has(.by-a button.j){flex-wrap:wrap}.by-r:has(.by-a button.j) .by-a{flex:1 1 100%;flex-direction:row}.by-r:has(.by-a button.j) .by-a button{flex:1 1 0;min-width:0}.by-obb{height:40px;padding:0 14px;border:0;border-radius:12px;background:#a78bfa;color:#140b24;font:800 14px inherit;cursor:pointer;white-space:nowrap}
      .by-st summary{cursor:pointer;font-size:13px;color:var(--ink);margin:6px 0}.by-st-h,.by-st-r{display:grid;grid-template-columns:minmax(0,2.4fr) repeat(5,minmax(0,1fr));gap:6px;font-size:12px;padding:3px 0;align-items:center}
      .by-st-h{color:var(--ink2);font-weight:700;border-bottom:1px solid #232c45}.by-st-r span:first-child{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--ink)}.by-st-r small{color:var(--ink2)}.by-st-r.dead{opacity:.5}
      .by-rx{width:26px;height:26px;border-radius:7px;border:1px solid #2b3654;background:#0f1526;color:var(--ink);cursor:pointer;margin-left:4px}
      .by-simple{display:flex;flex-direction:column;gap:8px;background:#121a2a;border:1px solid var(--gold);border-radius:14px;padding:10px 12px}
      .by-seg{display:flex;gap:6px}.by-seg button{flex:1;height:38px;border-radius:10px;border:1px solid #2b3654;background:#0f1526;color:var(--ink);font:700 14px system-ui,sans-serif;cursor:pointer}.by-seg button.on{background:var(--gold);color:#15120a;border-color:var(--gold)}
      .by-sin{display:flex;gap:8px;align-items:flex-end;flex-wrap:wrap}.by-sin label{display:flex;flex-direction:column;gap:3px;font-size:12px;color:var(--ink2)}.by-sin label.ck{flex-direction:row;align-items:center;gap:5px;height:34px;color:var(--ink);font-size:13px}
      .by-sin input[type=number]{width:110px;height:34px;border-radius:8px;border:1px solid #2b3654;background:#0b1020;color:var(--ink);padding:0 8px;font-size:15px}
      .by-adv > summary{cursor:pointer;font-size:13px;color:var(--ink2);padding:4px 2px}.by-adv[open]{display:flex;flex-direction:column;gap:10px}
      .by-flash{border-radius:12px;padding:12px;text-align:center;font:800 17px system-ui,sans-serif}.by-flash.ok{background:#14532d;color:#bbf7d0;border:1px solid #16a34a}.by-flash.fail{background:#450a0a;color:#fecaca;border:1px solid #dc2626}
      .by-log summary{cursor:pointer;font-size:13px;color:var(--ink2);margin:2px 0}.by-log .pt-r{font-size:12px;font-family:inherit;display:flex;justify-content:space-between;gap:8px;align-items:baseline}.by-log .pt-r span:first-child{flex:1 1 auto;min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.by-log .pt-r span:last-child{flex:none;white-space:nowrap;text-align:right}.by-log .pt-r.miss{color:#fca5a5}
      .by-rf{display:flex;flex-direction:column;gap:6px;background:#121a2a;border:1px solid #223049;border-radius:12px;padding:8px 10px}.by-rf.on{border-color:var(--gold)}
      .by-rf-in{display:flex;gap:6px;align-items:flex-end;flex-wrap:wrap}.by-rf-in label{display:flex;flex-direction:column;gap:2px;font-size:11px;color:var(--ink2)}.by-rf-in select{height:30px;border-radius:7px;border:1px solid #2b3654;background:#0b1020;color:var(--ink)}.by-rf-in input{width:76px;height:30px;border-radius:7px;border:1px solid #2b3654;background:#0b1020;color:var(--ink);padding:0 6px}
      .by-tgts{display:flex;flex-direction:column;gap:6px;background:#121a2a;border:1px solid #223049;border-radius:12px;padding:8px 10px}
      .by-tgts-h{display:flex;justify-content:space-between;align-items:center;gap:8px;font-size:13px}
      .by-tsave{border:1px dashed #3a4562;background:transparent;color:var(--gold);border-radius:8px;padding:5px 9px;font:600 12px system-ui,sans-serif;cursor:pointer}.by-tsave:disabled{opacity:.5;cursor:default}
      .by-tlist{display:flex;flex-direction:column;gap:4px}
      .by-t{display:flex;align-items:center;gap:6px;border:1px solid #2b3654;border-radius:10px;padding:3px 4px 3px 3px;background:#0f1526}
      .by-t.on{border-color:var(--gold);background:#2a2412}
      .by-tn{flex:1;min-width:0;text-align:left;border:0;background:transparent;color:var(--ink);font:600 13px system-ui,sans-serif;padding:6px;cursor:pointer;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
      .by-tn kbd{margin:0 6px 0 0 !important}
      .by-t label{display:flex;align-items:center;gap:3px;font-size:12px;color:var(--ink2)}.by-t input{width:80px;height:28px;border-radius:7px;border:1px solid #2b3654;background:#0b1020;color:var(--ink);padding:0 6px}
      .by-tx{width:28px;height:28px;border:0;border-radius:7px;background:transparent;color:var(--ink3);cursor:pointer}
      .by-mode{font-size:12px;color:var(--ink2);background:#151c2e;border:1px solid #263049;border-radius:10px;padding:7px 10px}.by-mode.on{color:#fde68a;border-color:#a16207;background:#2a2412}
      .by-stats{font-size:11px;color:var(--ink3);font-variant-numeric:tabular-nums}
      .by-max{border:1px dashed #3a4562;background:transparent;color:var(--ink);border-radius:10px;padding:8px 10px;font:600 12px system-ui,sans-serif;cursor:pointer;text-align:left}
      .by-max b{color:var(--gold)}
      .by-ready{background:#3a2a12;border:1px solid #f97316;color:#fed7aa;border-radius:10px;padding:8px 10px;font-size:13px}
      .by-a .l{white-space:nowrap}.by-keys kbd{margin:0 1px}
      .fcpt-resize{position:absolute;left:-4px;top:0;bottom:0;width:8px;cursor:ew-resize;z-index:3}
      .fcpt-resize:hover,.fcpt-resize.on{background:linear-gradient(90deg,transparent 3px,var(--gold) 3px,var(--gold) 5px,transparent 5px)}
      html.fcpt-dock body{width:calc(100vw - var(--fcpt-w, 520px)) !important;min-width:0 !important;transform:translateZ(0);overflow:hidden}
      html.fcpt-dock #fcpt-panel{box-shadow:none}
      .fcpt-open #fcpt-bidbar{display:none !important}
      .fcpt-buy{display:none;overflow:auto;flex:1;flex-direction:column;gap:10px;padding:12px 14px 0}
      #fcpt-panel.v-buy .fcpt-buy{display:flex}
      #fcpt-panel.v-buy .fcpt-list,#fcpt-panel.v-buy .fcpt-trade,#fcpt-panel.v-buy .fcpt-settings,#fcpt-panel.v-buy .fcpt-sum,#fcpt-panel.v-buy .fcpt-toolbar,#fcpt-panel.v-buy .fcpt-home{display:none !important}
      .by-top{display:flex;justify-content:space-between;align-items:center}
      .by-g{font:700 12px system-ui,sans-serif;padding:5px 10px;border-radius:14px;background:#10342a;color:#34d399}
      .by-g.yellow{background:#3a2a12;color:#fb923c}.by-g.red{background:#3b1518;color:#f87171}
      .by-coins{font-size:13px;color:var(--ink2);font-variant-numeric:tabular-nums}
      .by-h{display:flex;justify-content:space-between;align-items:baseline;gap:8px}.by-h b{font-size:16px}.by-h span{font-size:12px;color:var(--ink2)}
      .by-list{display:flex;flex-direction:column;gap:8px}
      .by-r{display:flex;align-items:center;gap:10px;background:#151c2e;border:1px solid #263049;border-radius:14px;padding:10px;font-variant-numeric:tabular-nums}
      .by-r.best{border-color:var(--gold)}.by-r.won{opacity:.7}
      .by-c{width:40px;height:48px;border-radius:9px;background:#3b3115;color:var(--gold);display:flex;flex-direction:column;align-items:center;justify-content:center;flex:none}
      .by-c b{font-size:16px}.by-c small{font-size:10px;font-weight:700}
      .by-n{flex:1;min-width:0;display:flex;flex-direction:column;gap:2px}.by-n .nm{font-weight:700;font-size:14px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
      .by-n small{font-size:11px;color:var(--ink2)}.by-n small.pos{color:#34d399}.by-n small.neg{color:#f87171}
      .by-best{font-size:10px;font-weight:800;color:#15120a;background:var(--gold);padding:1px 6px;border-radius:8px;vertical-align:middle}
      .by-a{display:flex;flex-direction:column;gap:6px;flex:none}
      .by-a button{min-width:104px;min-height:44px;border-radius:12px;border:1px solid #2b3654;background:#0f1526;color:var(--ink);font:600 12px system-ui,sans-serif;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:1px;padding:4px 8px;cursor:pointer}
      .by-a button b{font-size:15px}.by-a button small{font-size:11px;font-weight:700}.by-a small.pos{color:#34d399}.by-a small.neg{color:#f87171}
      .by-a button.b{background:var(--gold);color:#15120a;border-color:var(--gold)}.by-a button.b small.pos{color:#0b5d3b}.by-a button.b small.neg{color:#8a1c1c}
      .by-a button.arm{background:#f97316;border-color:#f97316;color:#fff;animation:fcptArm 1s infinite}.by-a button.arm small{color:#fff !important}
      .by-a button.no{opacity:.6}
      .by-note,.by-empty{font-size:12px;color:var(--ink2);line-height:1.45}.by-empty{padding:18px 4px;text-align:center;font-size:14px}
      .by-bar{position:sticky;bottom:0;margin:auto -14px 0;padding:10px 14px calc(12px + env(safe-area-inset-bottom));background:linear-gradient(transparent,#0b0f18 30%);display:flex;flex-direction:column;align-items:center;gap:8px}
      .by-msg{font-size:13px;color:var(--ink);background:#151c2e;border:1px solid #263049;border-radius:12px;padding:8px 12px;text-align:center}
      .by-go.wait,.by-go:disabled.wait{background:#2b3140;color:#9aa4b6;cursor:not-allowed}
      .by-go{width:100%;height:60px;border-radius:18px;border:0;background:var(--gold);color:#15120a;font:800 19px system-ui,sans-serif;cursor:pointer}
      .by-go:disabled{opacity:.6}
      .by-go.buy{background:#f97316;color:#fff;animation:fcptArm 1s infinite}.by-go.buy small{font-size:14px;opacity:.9}
      @keyframes fcptArm{50%{filter:brightness(1.25)}}
      @media (min-width:701px){.by-a{flex-direction:row}.by-a button{min-width:112px}.by-r{padding:8px 10px}}
      .fcpt-home{display:none;overflow:auto;padding:12px 14px 90px;flex:1;flex-direction:column;gap:12px}
      #fcpt-panel.v-home .fcpt-home{display:flex}
      #fcpt-panel.v-home .fcpt-list,#fcpt-panel.v-home .fcpt-trade,#fcpt-panel.v-home .fcpt-settings,#fcpt-panel.v-home .fcpt-sum,#fcpt-panel.v-home .fcpt-toolbar{display:none !important}
      #fcpt-panel.v-trade .fcpt-subtabs{display:none}
      #fcpt-panel[data-sub="verein"] .fcpt-subpane[data-pane="futter"]{display:block !important}
.d-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px}
      .d-t{position:relative;background:linear-gradient(180deg,#1a1f2c,#12161f);border:1px solid #262d3d;border-radius:12px;padding:10px 12px 12px;display:flex;flex-direction:column;align-items:center;gap:2px;overflow:hidden;cursor:default}
      .d-t[data-dgo]{cursor:pointer}.d-t[data-dgo]:hover{border-color:#3a4562}
      .d-t::before{content:'';position:absolute;left:0;right:0;top:0;height:3px;background:var(--dc,#f2c14e)}
      .d-t .l{align-self:stretch;font-size:10.5px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;color:#c9a24a;border-bottom:1px solid #262d3d;padding-bottom:6px;margin-bottom:4px}
      .d-t .v{font-size:26px;font-weight:800;color:var(--dc,#f2c14e);line-height:1.15}.d-t .s{font-size:11px;color:var(--ink3);text-align:center}
      .d-t.gold{--dc:#f2c14e}.d-t.pink{--dc:#f472b6}.d-t.violet{--dc:#c084fc}.d-t.teal{--dc:#2dd4bf}.d-t.orange{--dc:#fb923c}.d-t.purple{--dc:#a78bfa}.d-t.blue{--dc:#60a5fa}.d-t.green{--dc:#34d399}
      .d-charts{display:grid;grid-template-columns:repeat(1,minmax(0,1fr));gap:8px}
      .d-c{background:linear-gradient(180deg,#1a1f2c,#12161f);border:1px solid #262d3d;border-radius:12px;padding:10px 12px}
      .d-ch{font-size:10.5px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;color:#c9a24a;margin-bottom:8px}
      .d-bars{display:flex;align-items:flex-end;gap:8px;height:120px}
      .d-bar{flex:1;display:flex;flex-direction:column;align-items:center;justify-content:flex-end;height:100%;gap:3px;min-width:0}
      .d-bar i{display:block;width:70%;max-width:36px;min-height:2px;border-radius:4px 4px 0 0;background:linear-gradient(180deg,#f2c14e,#b8860b)}.d-bar i.neg{background:#ef4444}
      .d-bar .bv{font-size:10px;color:var(--ink2);white-space:nowrap}.d-bar .bv.neg{color:#ff6b6b}.d-bar .bl{font-size:10px;color:var(--ink3)}
      html.fcpt-fill .d-grid{grid-template-columns:repeat(4,minmax(0,1fr))}html.fcpt-fill .d-charts{grid-template-columns:repeat(2,minmax(0,1fr))}
      @media (max-width:520px){html.fcpt-fill .d-grid{grid-template-columns:repeat(2,minmax(0,1fr))}html.fcpt-fill .d-charts{grid-template-columns:1fr}}
      @media (min-width:900px){.d-charts{grid-template-columns:repeat(2,minmax(0,1fr))}}
      html.fcpt-fill #fcpt-panel{position:fixed !important;left:var(--fcpt-fl,0px) !important;right:0 !important;top:0 !important;bottom:var(--fcpt-fb,0px) !important;width:auto !important;max-width:none !important;height:auto !important;max-height:none !important;border-radius:0 !important;transform:none !important;z-index:99990 !important}
      html.fcpt-fill .fcpt-resize{display:none}
      /* ===== Design „Stadion“ (Schwarz/Gold, wie Manager-Spiele) ===== */
      #fcpt-panel.ufm{--bg:#060708;--bg2:#0e0f12;--bg3:#16171b;--line:#2a2618;--gold:#f0bf2e;--ink:#f4f1e8;--ink2:#b7b2a3;--ink3:#857f6f;background:#060708}
      #fcpt-panel.ufm .fcpt-body{background:radial-gradient(1200px 500px at 70% -10%,rgba(240,191,46,.07),transparent 60%),#060708}
      #fcpt-panel.ufm .fcpt-head{background:linear-gradient(180deg,#121212,#060708);border-bottom:1px solid #2a2618}
      #fcpt-panel.ufm .fcpt-brand .t,#fcpt-panel.ufm .fcpt-vtitle{font-family:'Barlow Condensed','IBM Plex Sans',sans-serif;font-weight:800;text-transform:uppercase;letter-spacing:.04em}
      #fcpt-panel .u-shield{display:none;width:34px;height:40px;flex:none}
      #fcpt-panel.ufm .u-shield{display:block}#fcpt-panel.ufm .fcpt-logo{display:none}
      #fcpt-panel .u-prog,#fcpt-panel .u-bdg{display:none}
      #fcpt-panel.ufm .u-prog{display:flex;align-items:center;gap:8px;margin-top:4px;font:700 11px 'Barlow Condensed',sans-serif;letter-spacing:.08em;color:#cfc8b2;text-transform:uppercase}
      #fcpt-panel.ufm .u-prog i{display:block;width:150px;height:7px;border-radius:4px;background:#25221a;overflow:hidden;box-shadow:inset 0 0 0 1px #3a3420}
      #fcpt-panel.ufm .u-prog i b{display:block;height:100%;background:linear-gradient(90deg,#b8860b,#f0bf2e,#ffe58a);border-radius:4px}
      #fcpt-panel.ufm .u-prog i b.full{background:linear-gradient(90deg,#c0392b,#ff6b6b)}
      #fcpt-panel.ufm .u-prog em{font-style:normal;color:#f4f1e8}
      #fcpt-panel.ufm .u-bdg{display:flex;gap:6px;align-items:center}
      #fcpt-panel.ufm .u-bdg button{position:relative;width:36px;height:36px;border-radius:10px;border:1px solid #2f2a1b;background:#121212;color:#f4f1e8;display:flex;align-items:center;justify-content:center;cursor:pointer;padding:0}
      #fcpt-panel.ufm .u-bdg button b{position:absolute;top:-6px;right:-6px;min-width:18px;height:18px;padding:0 4px;box-sizing:border-box;border-radius:9px;background:#f0bf2e;color:#111;font:800 11px/18px 'Barlow Condensed',sans-serif;text-align:center}
      #fcpt-panel.ufm .u-bdg button b.z{display:none}
      #fcpt-panel.ufm .fcpt-icons .ic{background:#121212;border:1px solid #2f2a1b;color:#f4f1e8}
      #fcpt-panel.ufm .fcpt-qs>*{background:#111 !important;border-color:#2f2a1b !important}
      /* Leiste: kräftige weiße Symbole, Großbuchstaben, aktiver Punkt in Gold mit Pfeilen */
      #fcpt-panel.ufm .fcpt-rail{background:linear-gradient(180deg,#0b0b0c,#000);border-color:#211e15}
      #fcpt-panel.ufm .fcpt-rail button{color:#f4f1e8}
      #fcpt-panel.ufm .fcpt-rail button svg{stroke-width:2.1}
      #fcpt-panel.ufm .fcpt-rail .lb{font-family:'Barlow Condensed',sans-serif !important;font-weight:800 !important;text-transform:uppercase;letter-spacing:.06em}
      #fcpt-panel.ufm .fcpt-rail button.on{background:linear-gradient(90deg,rgba(240,191,46,.18),rgba(240,191,46,0));color:#f0bf2e;box-shadow:none}
      #fcpt-panel.ufm .fcpt-rail .lg{background:transparent}
      .u-hero{display:none}
      #fcpt-panel.ufm .u-hero{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px}
      .u-tile{position:relative;overflow:hidden;min-height:150px;border-radius:6px;border:1px solid #2c2717;background:#0d0d0f;color:#f4f1e8;text-align:left;padding:14px 16px;cursor:pointer;display:flex;flex-direction:column;justify-content:flex-end;font:inherit;transition:transform .12s,border-color .12s,box-shadow .12s;isolation:isolate}
      .u-tile::before{content:'';position:absolute;inset:0;z-index:-2;background:var(--ub,linear-gradient(135deg,#1d2a1a,#0b0d0b 70%))}
      .u-tile::after{content:'';position:absolute;inset:0;z-index:-1;background:linear-gradient(115deg,transparent 35%,rgba(255,255,255,.07) 45%,transparent 55%),linear-gradient(0deg,rgba(0,0,0,.85) 0%,rgba(0,0,0,.15) 55%,transparent 100%)}
      .u-tile .art{position:absolute;right:-18px;top:-6px;z-index:-1;color:rgba(255,255,255,.11);transform:rotate(-8deg)}
      .u-tile .art svg{width:150px;height:150px;stroke-width:1.4}
      .u-tile .u-t{font:italic 800 26px/0.95 'Barlow Condensed','IBM Plex Sans',sans-serif;text-transform:uppercase;letter-spacing:.01em;text-shadow:0 2px 10px rgba(0,0,0,.6)}
      .u-tile .u-s{margin-top:6px;font:600 12px 'IBM Plex Sans',system-ui,sans-serif;color:#cfc8b2}
      .u-tile .u-c{position:absolute;top:10px;right:10px;display:flex;gap:6px}
      .u-tile .u-c span{min-width:34px;height:28px;padding:0 9px;box-sizing:border-box;display:flex;align-items:center;justify-content:center;border-radius:4px;background:rgba(0,0,0,.65);border:1px solid rgba(240,191,46,.55);font:800 15px 'Barlow Condensed',sans-serif;color:#f4f1e8}
      .u-tile .u-c span.g{background:#f0bf2e;color:#141006;border-color:#f0bf2e;font-size:12px;letter-spacing:.08em}
      .u-tile .u-c span.r{border-color:#ff6b6b;color:#ffb3b3}
      .u-tile::marker{content:''}
      .u-tile .bar{position:absolute;left:0;right:0;bottom:0;height:3px;background:linear-gradient(90deg,#b8860b,#f0bf2e,transparent)}
      @media (hover:hover){.u-tile:hover{transform:translateY(-2px);border-color:#f0bf2e;box-shadow:0 10px 30px rgba(240,191,46,.12)}}
      .u-tile.buy{--ub:linear-gradient(135deg,#25401f 0%,#0f1a0d 55%,#060806 100%)}
      .u-tile.sell{--ub:linear-gradient(135deg,#1f2c45 0%,#0c1220 55%,#05070b 100%)}
      .u-tile.club{--ub:linear-gradient(135deg,#40241f 0%,#1a0d0b 55%,#080505 100%)}
      .u-tile.mkt{--ub:linear-gradient(135deg,#3d3214 0%,#18130a 55%,#070605 100%)}
      .u-tile.sbc{--ub:linear-gradient(135deg,#2e1f40 0%,#130d1a 55%,#060508 100%)}
      .u-tile.hist{--ub:linear-gradient(135deg,#143a38 0%,#0a1817 55%,#050807 100%)}
      #fcpt-panel.ufm .u-tile:nth-child(-n+2){grid-column:span 2}
      @media (max-width:600px){#fcpt-panel.ufm .u-bdg{display:none}#fcpt-panel.ufm .u-prog i{width:90px}.u-tile{min-height:118px;padding:12px}.u-tile .u-t{font-size:21px}#fcpt-panel.ufm .u-tile:nth-child(-n+2) .u-t{font-size:30px}.u-tile .art svg{width:110px;height:110px}.u-tile .u-s{font-size:11px}}
      html.fcpt-fill #fcpt-panel.ufm .fcpt-head{background:linear-gradient(180deg,#141414,#060708)}
      #fcpt-panel.ufm .fcpt-ver{background:#1e1a10;color:#d9b54a}
      #fcpt-panel.ufm .d-t,#fcpt-panel.ufm .d-c{background:linear-gradient(180deg,#141414,#0b0b0c);border-color:#2a2618;border-radius:6px}
      #fcpt-panel.ufm .d-t .l,#fcpt-panel.ufm .d-ch{font-family:'Barlow Condensed',sans-serif;font-size:12.5px;letter-spacing:.1em;color:#d9b54a;border-color:#2a2618}
      #fcpt-panel.ufm .h-sec{font-family:'Barlow Condensed',sans-serif;font-weight:800;text-transform:uppercase;letter-spacing:.08em}
      #fcpt-panel.ufm .h-btns .pri{background:linear-gradient(180deg,#ffd75e,#e0a800);color:#141006;border:0;font-family:'Barlow Condensed',sans-serif;font-weight:800;text-transform:uppercase;letter-spacing:.06em;font-size:15px}
      @media (min-width:900px){
        html.fcpt-fill #fcpt-panel.ufm .u-hero{grid-template-columns:repeat(4,minmax(0,1fr));gap:16px}
        html.fcpt-fill #fcpt-panel.ufm .u-tile{min-height:250px;padding:20px 22px}
        html.fcpt-fill #fcpt-panel.ufm .u-tile:nth-child(-n+2){grid-column:span 2;min-height:290px}
        html.fcpt-fill #fcpt-panel.ufm .u-tile .u-t{font-size:clamp(26px,2.5vw,44px);overflow-wrap:anywhere}
        html.fcpt-fill #fcpt-panel.ufm .u-tile:nth-child(-n+2) .u-t{font-size:56px}
        html.fcpt-fill #fcpt-panel.ufm .u-tile .art svg{width:260px;height:260px}
        html.fcpt-fill #fcpt-panel.ufm .u-tile .u-s{font-size:14px}
        html.fcpt-fill #fcpt-panel.ufm .u-tile .u-c span{height:36px;min-width:44px;font-size:20px}
        html.fcpt-fill #fcpt-panel.ufm .fcpt-rail{width:250px;padding:18px 0;gap:2px;background:linear-gradient(180deg,#0b0b0c,#000);border-right:1px solid #211e15}
        html.fcpt-fill #fcpt-panel.ufm .fcpt-rail .lg{margin:0 20px 22px}
        html.fcpt-fill #fcpt-panel.ufm .fcpt-rail .lg::before{background:linear-gradient(160deg,#ffe58a,#f0bf2e 45%,#a87600);clip-path:polygon(50% 0,100% 14%,100% 60%,50% 100%,0 60%,0 14%);border-radius:0;width:38px;height:44px}
        html.fcpt-fill #fcpt-panel.ufm .fcpt-rail .lg::after{content:'FC27 TOOL';font:italic 800 24px 'Barlow Condensed',sans-serif;letter-spacing:.03em;color:#f4f1e8}
        html.fcpt-fill #fcpt-panel.ufm .fcpt-rail button{height:62px;padding:0 26px;gap:16px;border-radius:0;color:#f4f1e8}
        html.fcpt-fill #fcpt-panel.ufm .fcpt-rail button svg{width:30px;height:30px}
        html.fcpt-fill #fcpt-panel.ufm .fcpt-rail button .lb{font-size:21px;letter-spacing:.07em}
        html.fcpt-fill #fcpt-panel.ufm .fcpt-rail button.on{color:#f0bf2e;background:linear-gradient(90deg,rgba(240,191,46,.2),rgba(240,191,46,0) 85%);box-shadow:inset 4px 0 0 #f0bf2e}
        html.fcpt-fill #fcpt-panel.ufm .fcpt-rail button.on .lb::before{content:'‹‹';margin-right:8px;color:#f0bf2e}
        html.fcpt-fill #fcpt-panel.ufm .fcpt-rail button.on .lb::after{content:'››';margin-left:8px;color:#f0bf2e}
        html.fcpt-fill #fcpt-panel.ufm .fcpt-rail button .bd{top:18px;right:18px;background:#f0bf2e;color:#141006}
        html.fcpt-fill #fcpt-panel.ufm .fcpt-head{padding:16px 36px 12px}
        html.fcpt-fill #fcpt-panel.ufm .fcpt-brand .t{font-size:30px}
        html.fcpt-fill #fcpt-panel.ufm .u-shield{width:42px;height:50px}
        html.fcpt-fill #fcpt-panel.ufm .u-prog{font-size:13px}html.fcpt-fill #fcpt-panel.ufm .u-prog i{width:240px;height:9px}
        html.fcpt-fill #fcpt-panel.ufm .u-bdg button{width:42px;height:42px}
      }
      /* ===== Großansicht (Web-App-Modus) – großflächiges Layout ===== */
      .by-colL,.by-colR{display:contents}
      html.fcpt-fill #fcpt-panel{font-size:15px;box-shadow:none;border-left:0;background:#0a0e15}
      @media (min-width:900px){
        html.fcpt-fill #fcpt-panel .fcpt-rail{order:-1;width:228px;align-items:stretch;padding:18px 14px;gap:4px;background:linear-gradient(180deg,#0f1420,#0a0e15);border-right:1px solid #1a2236}
        html.fcpt-fill #fcpt-panel .fcpt-rail .lg{width:auto;height:auto;background:transparent;color:var(--ink);justify-content:flex-start;gap:10px;font:800 17px 'IBM Plex Sans',system-ui,sans-serif;margin:0 6px 18px}
        html.fcpt-fill #fcpt-panel .fcpt-rail .lg::before{content:'FC';display:flex;align-items:center;justify-content:center;width:38px;height:38px;border-radius:11px;background:linear-gradient(135deg,#f9d85a,#d99a00);color:#15120a;font-size:15px}
        html.fcpt-fill #fcpt-panel .fcpt-rail .lg{font-size:0}
        html.fcpt-fill #fcpt-panel .fcpt-rail .lg::after{content:'FC27 Tool';font:800 17px 'IBM Plex Sans',system-ui,sans-serif;color:var(--ink)}
        html.fcpt-fill #fcpt-panel .fcpt-rail button{width:100%;height:46px;flex-direction:row;justify-content:flex-start;gap:12px;padding:0 14px;border-radius:12px;color:#9aa5b9}
        html.fcpt-fill #fcpt-panel .fcpt-rail button .lb{display:block;font:600 14px 'IBM Plex Sans',system-ui,sans-serif}
        html.fcpt-fill #fcpt-panel .fcpt-rail button .tip{display:none}
        html.fcpt-fill #fcpt-panel .fcpt-rail button.on{background:linear-gradient(90deg,rgba(242,193,78,.16),rgba(242,193,78,.02));color:var(--gold);box-shadow:inset 3px 0 0 var(--gold)}
        html.fcpt-fill #fcpt-panel .fcpt-rail button .bd{top:13px;right:12px;left:auto}
        html.fcpt-fill #fcpt-panel .fcpt-rail [data-rail="mini"]{display:none}
        html.fcpt-fill #fcpt-panel .fcpt-body{border-right:0}
        html.fcpt-fill #fcpt-panel .fcpt-head{padding:20px 36px 14px;background:linear-gradient(180deg,#121a2a,#0a0e15)}
        html.fcpt-fill #fcpt-panel .fcpt-brand .t{font-size:24px;font-weight:700}
        html.fcpt-fill #fcpt-panel .fcpt-qs{font-size:13px;gap:10px}
        html.fcpt-fill #fcpt-panel .fcpt-qs>*{background:#121a29;border:1px solid #1f2a40;border-radius:999px;padding:4px 12px}
        html.fcpt-fill #fcpt-panel .fcpt-home,html.fcpt-fill #fcpt-panel .fcpt-settings,html.fcpt-fill #fcpt-panel .fcpt-trade{padding:24px 36px 60px}
        html.fcpt-fill #fcpt-panel .fcpt-home>*,html.fcpt-fill #fcpt-panel .fcpt-settings>*{max-width:1500px;width:100%;margin-left:auto;margin-right:auto}
        html.fcpt-fill #fcpt-panel .fcpt-home{gap:18px}
        html.fcpt-fill .d-grid{gap:16px}.d-t{transition:transform .12s,border-color .12s}
        html.fcpt-fill .d-t{padding:16px 18px 18px;border-radius:16px}html.fcpt-fill .d-t[data-dgo]:hover{transform:translateY(-2px)}
        html.fcpt-fill .d-t .l{font-size:12px}html.fcpt-fill .d-t .v{font-size:38px}html.fcpt-fill .d-t .s{font-size:12.5px}
        html.fcpt-fill .d-charts{gap:16px}html.fcpt-fill .d-c{padding:16px 18px;border-radius:16px}html.fcpt-fill .d-bars{height:200px}html.fcpt-fill .d-bar .bv,html.fcpt-fill .d-bar .bl{font-size:12px}
        html.fcpt-fill #fcpt-panel .fcpt-sgroup{padding:18px 20px;border-radius:16px;gap:14px}
        html.fcpt-fill #fcpt-panel .fcpt-sgroup h4{font-size:16px}
        /* Transferliste: breite Tabelle */
        html.fcpt-fill #fcpt-panel .fcpt-list{padding:0 36px 90px}
        html.fcpt-fill #fcpt-panel .fcpt-list>*{max-width:1500px;width:100%;margin-left:auto;margin-right:auto}
        html.fcpt-fill .tr-h,html.fcpt-fill .tr-row{grid-template-columns:44px minmax(0,1fr) 130px 130px 130px;gap:14px;padding:0 18px}
        html.fcpt-fill .tr-row{min-height:52px;font-size:15px}html.fcpt-fill .tr-h{font-size:11.5px;padding-top:14px;padding-bottom:10px}
        html.fcpt-fill #fcpt-panel .fcpt-sum,html.fcpt-fill #fcpt-panel .fcpt-toolbar{padding-left:36px;padding-right:36px}
        /* Kaufen & Bieten: links Einstellungen, rechts Treffer */
        html.fcpt-fill #fcpt-panel.v-buy .fcpt-buy{padding:24px 36px 0;gap:0}
        html.fcpt-fill .by-r{padding:12px 16px}html.fcpt-fill .by-n .nm{font-size:16px}
      }
      @media (min-width:1150px){
        html.fcpt-fill #fcpt-panel.v-buy .fcpt-buy{display:grid !important;grid-template-columns:minmax(400px,540px) minmax(0,1fr);grid-template-rows:1fr auto;column-gap:28px;align-items:start}
        html.fcpt-fill .by-colL,html.fcpt-fill .by-colR{display:flex;flex-direction:column;gap:14px;min-width:0;padding-bottom:20px}
        html.fcpt-fill .by-colR:empty{display:none}
        html.fcpt-fill .fcpt-buy>.by-bar{grid-column:1 / -1}
        html.fcpt-fill .by-colR .by-list{max-height:none}
        html.fcpt-fill #fcpt-panel .fcpt-subpane{column-count:2;column-gap:22px}
        html.fcpt-fill #fcpt-panel .fcpt-subpane>*{break-inside:avoid;margin-bottom:18px;display:block}
      }
      @media (min-width:1700px){html.fcpt-fill #fcpt-panel .fcpt-subpane{column-count:3}}
      .fcpt-navbtn{position:relative}.fcpt-navbtn .fcpt-navic{display:inline-flex;align-items:center;justify-content:center;width:26px;height:26px;border-radius:8px;background:linear-gradient(135deg,#f9d85a,#e0a800);color:#1a1300;font:800 11px system-ui,sans-serif}
      .fcpt-navbtn .fcpt-navl{display:block;font-size:11px;margin-top:3px}
      .fcpt-navbtn.fcpt-on .fcpt-navic{box-shadow:0 0 0 2px #fff}
      .h-kpi{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px}
      .h-kpi>div{background:var(--bg2);border:1px solid var(--line);border-radius:12px;padding:10px 12px;display:flex;flex-direction:column;gap:3px}
      .h-kpi .l{font-size:10.5px;font-weight:600;letter-spacing:.08em;text-transform:uppercase;color:var(--ink3)}
      .h-kpi .v{font-size:19px;font-weight:600}
      .h-kpi .s{font-size:11.5px;color:var(--ink3)}
      .h-sec{display:flex;justify-content:space-between;align-items:center;font-size:10.5px;font-weight:600;letter-spacing:.08em;text-transform:uppercase;color:var(--ink3)}
      .h-al{background:var(--bg2);border:1px solid var(--line);border-radius:12px;display:flex;flex-direction:column;overflow:hidden}
      .h-al button{display:flex;align-items:center;gap:12px;padding:10px 12px;border:0;border-bottom:1px solid var(--line);background:transparent;color:var(--ink);text-align:left;cursor:pointer;font:inherit}
      .h-al button:last-child{border-bottom:0}
      .h-al button:hover{background:#151c2b}
      .h-al .ic{width:32px;height:32px;border-radius:9px;display:flex;align-items:center;justify-content:center;flex:none}
      .h-al .ic.g{background:rgba(242,193,78,.14);color:var(--gold)}.h-al .ic.p{background:rgba(61,214,140,.14);color:var(--pos)}.h-al .ic.o{background:rgba(255,174,92,.14);color:var(--warn)}
      .h-al .tx{flex:1;min-width:0;display:flex;flex-direction:column;gap:1px}
      .h-al .tx b{font-size:13.5px;font-weight:600}.h-al .tx span{font-size:12px;color:var(--ink2)}
      .h-al .cv{color:var(--ink3)}
      .h-empty{font-size:12.5px;color:var(--ink3);padding:12px;background:var(--bg2);border:1px dashed var(--line);border-radius:12px}
      .h-btns{display:flex;gap:8px}
      .h-btns button{flex:1;height:42px;border-radius:10px;border:1px solid #2a3652;background:var(--bg3);color:var(--ink);font:600 13.5px 'IBM Plex Sans',system-ui,sans-serif;cursor:pointer}
      .h-btns button.pri{background:var(--gold);border-color:var(--gold);color:#15120a}
      #fcpt-panel .fcpt-bigbtn{background:var(--gold);color:#15120a;border-radius:10px;font-weight:600}
      #fcpt-panel .fcpt-sgroup{border-radius:12px;background:var(--bg2);border-color:var(--line)}
      #fcpt-panel .fcpt-sgroup h4{font-size:10.5px;letter-spacing:.08em;color:var(--ink3)}
      #fcpt-panel .fcpt-overview .l{font-size:10.5px;text-transform:uppercase;letter-spacing:.06em;color:var(--ink3)}
      .ev{border:1px solid var(--line,#334);border-radius:10px;margin:6px 0;overflow:hidden}.ev-h{display:flex;justify-content:space-between;gap:8px;padding:8px 10px;cursor:pointer}.ev-h small{color:var(--ink2)}.ev.open .ev-h{background:rgba(255,255,255,.04)}.ev-b{padding:6px 10px 10px}.ev-req,.ev-ups{display:flex;flex-wrap:wrap;gap:4px;margin:4px 0 8px}.ev-req span,.ev-ups span{font-size:11px;padding:2px 6px;border-radius:6px;background:rgba(255,255,255,.06)}.ev-ups span{color:#4ade80}.rl-box{display:flex;flex-direction:column;gap:4px;width:100%}.rl-r{display:flex;justify-content:space-between;gap:8px;font-size:12px}.rl-r small{color:var(--ink2)}.fcpt-listall button.rl{background:transparent;border:1px solid var(--line,#445);color:inherit}.tr-cons{margin:6px 0;font-size:12px;color:var(--ink2)}.tr-cons button{margin-left:6px;padding:4px 8px;border-radius:8px;border:1px solid var(--line,#334);background:transparent;color:inherit}.tr-fix{display:flex;flex-wrap:wrap;align-items:center;gap:6px;margin-top:8px;padding:8px 10px;border-radius:10px;background:#0f1420;border:1px solid var(--line)}
      .tr-lad input[type=text]{width:220px;max-width:100%;text-align:left}
      .tr-fix .lb{font-size:10.5px;font-weight:600;letter-spacing:.06em;text-transform:uppercase;color:var(--ink3)}
      .tr-fix input{width:96px;background:var(--bg3);color:var(--ink);border:1px solid #2a3652;border-radius:8px;padding:6px 8px;font:13px 'JetBrains Mono',ui-monospace,monospace;text-align:right}
      .tr-fix button{height:32px;padding:0 10px;border-radius:8px;border:1px solid #2a3652;background:var(--bg3);color:var(--ink);font:600 12.5px 'IBM Plex Sans',system-ui,sans-serif;cursor:pointer}
      .tr-fix small{flex-basis:100%;font-size:11.5px;color:var(--ink3)}
      .fcpt-toolbar{flex-wrap:wrap}
      .fcpt-listall{display:flex;align-items:center;gap:6px;flex-wrap:wrap}
      .fcpt-listall button{height:34px;padding:0 12px;border-radius:9px;border:1px solid #2a3652;background:var(--bg3);color:var(--ink);font:600 12.5px 'IBM Plex Sans',system-ui,sans-serif;cursor:pointer}
      .fcpt-listall select{max-width:220px;height:34px}
      .tr-fix button.go{background:var(--gold);border-color:var(--gold);color:#15120a}
      .fcpt-listall button.go{background:var(--gold);border-color:var(--gold);color:#15120a}
      .fcpt-listall button.stop{background:#3a1515;border-color:#7f1d1d;color:#fecaca}
      .fcpt-listall button[disabled]{opacity:.45;cursor:default}
      .fcpt-listall .st{font-size:12px;color:var(--ink2)}
      #fcpt-sbc .pts-in-sbc{--bg2:#121826;--bg3:#182033;--line:#1f2940;--ink:#e9edf5;--ink2:#a3aec2;--ink3:#7c889e;--gold:#f2c14e;margin-bottom:10px}
      #fcpt-sbc .pts-in-sbc .fcpt-sgroup{background:var(--bg2);border:1px solid var(--line);border-radius:12px}
      #fcpt-sbc .pts-in-sbc input[type=number]{width:96px;background:var(--bg3);color:var(--ink);border:1px solid var(--line);border-radius:8px;padding:6px 8px;font:inherit;text-align:right}
      #fcpt-sbc .pts-in-sbc .fcpt-bigbtn{width:100%;background:var(--gold);color:#15120a;border:0;border-radius:10px;padding:10px 12px;font-weight:700;cursor:pointer}
      .pt-det>summary{cursor:pointer;list-style:none}.pt-det>summary::-webkit-details-marker{display:none}
      .pt-det:not([open])>summary::after{content:' ▸ aufklappen';font-size:11px;color:var(--ink3,#7c889e)}
      .pt-det[open]{display:flex;flex-direction:column;gap:10px}
      /* Schwebende Knöpfe an den rechten Rand (Mitte) – sie lagen über EAs „Einreichen“-Knöpfen */
      #fcpt-btn{right:0 !important;left:auto !important;bottom:auto !important;top:calc(50% - 60px) !important;width:46px !important;height:52px !important;border-radius:14px 0 0 14px !important;font-size:15px !important}
      #fcpt-sbcbtn{right:0 !important;left:auto !important;bottom:auto !important;top:calc(50% + 2px) !important;border-radius:14px 0 0 14px !important;padding:10px 8px !important;font-size:12px !important;line-height:1.15;max-width:52px;white-space:normal;text-align:center}
      .ni-sum{display:flex;flex-wrap:wrap;gap:6px}.ni-sum span{font-size:12px;padding:3px 8px;border-radius:999px;background:var(--bg3,#182033);color:var(--ink2,#a3aec2)}
      .ni-list{display:flex;flex-direction:column;max-height:360px;overflow:auto;border:1px solid var(--line,#1f2940);border-radius:10px}
      .ni-r{display:flex;align-items:center;gap:8px;padding:7px 10px;border-bottom:1px solid var(--line,#1f2940)}
      .ni-r:last-child{border-bottom:0}
      .ni-n{flex:1;min-width:0;font-size:13px}.ni-n small{display:block;font-size:11.5px;color:var(--ink3,#7c889e)}
      .ni-n em{font-style:normal;font-size:10.5px;color:#86efac;margin-left:3px}.ni-n em.d{color:#fde68a}
      .ni-r select{max-width:140px;font-size:12.5px}
      .so-v{border:1px solid var(--line,#1f2940);border-radius:10px;overflow:hidden}
      .so-h{display:flex;justify-content:space-between;gap:8px;padding:7px 10px;background:var(--bg3,#182033);font-size:12.5px}
      .so-r{display:flex;align-items:center;gap:8px;padding:5px 10px;border-top:1px solid var(--line,#1f2940);font-size:13px}
      .so-p{width:34px;font-size:11px;color:var(--ink3,#7c889e)}.so-n{flex:1;min-width:0}.so-n em{font-style:normal;font-size:10.5px;color:#86efac;margin-left:3px}
      #fcpt-panel .ch{display:inline-block;min-width:20px;text-align:center;border-radius:5px;font:600 11.5px 'JetBrains Mono',monospace;padding:1px 4px;background:#3a1515;color:#fecaca}
      #fcpt-panel .ch1,#fcpt-panel .ch2{background:#3a2a0e;color:#fde68a}#fcpt-panel .ch3{background:#10301f;color:#86efac}
      .tg-no{font-size:11.5px;color:var(--ink3,#7c889e);white-space:nowrap}
      .ni-r.tg-outbid{background:rgba(255,107,107,.06)}.ni-n .trel{margin-left:4px}
      .fav-b{border:0;background:transparent;cursor:pointer;font-size:15px;padding:0 4px;line-height:1;color:#7c889e;vertical-align:middle}
      .fav-b.on{color:#f2c14e}
      .gd{display:flex;flex-direction:column;gap:2px;padding:9px 11px;border-radius:10px;font-size:12.5px;background:rgba(61,214,140,.08);border:1px solid rgba(61,214,140,.3)}
      .gd span{color:var(--ink2,#a3aec2)}.gd.warn{background:rgba(255,174,92,.08);border-color:rgba(255,174,92,.35)}.gd.red{background:rgba(255,107,107,.1);border-color:rgba(255,107,107,.4)}
      .pt-confirm{display:flex;flex-direction:column;gap:6px;padding:10px;border-radius:10px;background:rgba(255,107,107,.08);border:1px solid rgba(255,107,107,.35);font-size:12.5px}
      .pt-confirm span{color:var(--ink2,#a3aec2)}.pt-confirm .btns2{display:flex;gap:8px}
      .fcpt-smallbtn.go{background:var(--gold,#f2c14e);color:#15120a;border-color:var(--gold,#f2c14e)}
      .pt-res{display:flex;flex-direction:column;gap:6px;margin-top:4px}
      .pt-sum{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:6px}
      .pt-sum>div{background:var(--bg3,#182033);border-radius:9px;padding:6px 9px;display:flex;flex-direction:column;gap:2px}
      .pt-sum span{font-size:10.5px;text-transform:uppercase;letter-spacing:.06em;color:var(--ink3,#7c889e)}
      .pt-sum b{font:600 14px 'JetBrains Mono',ui-monospace,monospace}
      .pt-h{font-size:10.5px;font-weight:600;letter-spacing:.08em;text-transform:uppercase;color:var(--ink3,#7c889e);margin-top:6px}
      .pt-r{display:flex;justify-content:space-between;gap:8px;font-size:12.5px;padding:3px 0;border-bottom:1px dashed rgba(255,255,255,.07)}
      .pt-r span:last-child{font-family:'JetBrains Mono',ui-monospace,monospace;font-size:12px;color:var(--ink2,#a3aec2);white-space:nowrap}
      .pt-r em{font-style:normal;font-size:10.5px;color:#86efac;margin-left:3px}
      .pt-list{max-height:260px;overflow:auto}
      .pt-note{font-size:11.5px;color:var(--ink3,#7c889e);line-height:1.4}
      #fcpt-btn{width:52px;height:52px;padding:0;border-radius:15px;background:#f2c14e;color:#15120a;font:700 16px 'IBM Plex Sans',system-ui,sans-serif;box-shadow:0 8px 24px rgba(0,0,0,.45)}
      /* ---------- PC-Design: größere Schrift, ruhigere Karten, beschriftete Leiste ---------- */
      .fcpt-rail .lb{display:none}
      @media (min-width: 701px){
        #fcpt-panel{font-size:14.5px}
        .fcpt-rail{width:76px}
        .fcpt-rail button{width:64px;height:58px;flex-direction:column;gap:4px;border-radius:14px}
        .fcpt-rail .lb{display:block;font:600 10.5px/1 system-ui,-apple-system,'Segoe UI',sans-serif;letter-spacing:.01em}
        .fcpt-rail button .tip{display:none}
        #fcpt-panel .fcpt-sgroup{border-radius:16px;padding:14px 16px;gap:12px;background:#121a29;border-color:#1f2a40}
        #fcpt-panel .fcpt-sgroup > h4,#fcpt-panel .fcpt-sgroup > summary h4{font-size:15px;letter-spacing:0;text-transform:none;color:var(--ink);font-weight:700}
        #fcpt-panel .fcpt-bigbtn{min-height:44px;border-radius:12px;font-size:15px;font-weight:700}
        #fcpt-panel .fcpt-smallbtn{min-height:34px;border-radius:9px}
        #fcpt-panel .fcpt-set{min-height:40px}
        #fcpt-panel .fcpt-set > span{font-size:14px}
        #fcpt-panel .fcpt-set small{font-size:12px}
        #fcpt-panel .fcpt-stand{font-size:12.5px}
        .tr-row{min-height:46px}
      }
      /* Aufklappbare Bereiche + Erklärtexte hinter ⓘ */
      #fcpt-panel .fcpt-sgroup.sg-on > h4{cursor:pointer;display:flex;align-items:center;gap:8px;user-select:none}
      #fcpt-panel .fcpt-sgroup.sg-on > h4 .sg-chev{margin-left:auto;transition:transform .15s;color:var(--ink3);font-size:12px}
      #fcpt-panel .fcpt-sgroup.sg-c > h4 .sg-chev{transform:rotate(-90deg)}
      #fcpt-panel .fcpt-sgroup.sg-c > :not(h4){display:none !important}
      #fcpt-panel .fcpt-sgroup.sg-c{padding-bottom:12px}
      #fcpt-panel .fcpt-sgroup .sg-i{width:22px;height:22px;border-radius:11px;border:1px solid #33405e;background:transparent;color:var(--ink3);font:700 12px/1 system-ui,sans-serif;cursor:pointer;padding:0;display:inline-flex;align-items:center;justify-content:center}
      #fcpt-panel .fcpt-sgroup .sg-i.on{background:#24314d;color:var(--ink)}
      #fcpt-panel:not(.help-all) .fcpt-sgroup.sg-on:not(.sg-help) > .note{display:none}
      #fcpt-panel .sg-sum{font-size:12px;font-weight:600;color:var(--ink2)}
      @media (max-width: 700px){
        #fcpt-panel{width:100vw;flex-direction:column !important;height:100vh;height:100dvh}
        #fcpt-panel.fcpt-ios .fcpt-rail{padding-bottom:calc(env(safe-area-inset-bottom, 0px) + var(--fcpt-iosb, 80px))}
        #fcpt-panel.mini{width:100vw}
        #fcpt-panel.mini .fcpt-body{display:flex}
        .fcpt-body{border-right:0;min-height:0}
        .fcpt-rail{width:100%;flex-direction:row;justify-content:space-around;padding:6px 6px calc(8px + env(safe-area-inset-bottom));gap:0;border-top:1px solid #1c2538}
        .fcpt-rail .lg,.fcpt-rail .sp,.fcpt-rail [data-rail="mini"],.fcpt-rail button .tip{display:none}
        .fcpt-rail button{width:44px}
        .tr-h,.tr-row{grid-template-columns:28px minmax(0,1fr) 62px 62px 58px;gap:6px;padding:0 10px}
        #fcpt-btn{width:48px;height:48px;right:12px;bottom:88px}
        /* Handy: ganze Seite scrollt als Einheit, statt Kopf fest + winziger Listenbereich */
        #fcpt-panel .fcpt-body{overflow-y:auto;-webkit-overflow-scrolling:touch}
        #fcpt-panel .fcpt-list{flex:none !important;overflow:visible !important;max-height:none !important}
        #fcpt-panel .fcpt-brand{min-width:0;overflow:hidden}
        #fcpt-panel .fcpt-brand .t{font-size:19px !important;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
        #fcpt-panel .fcpt-brand .fcpt-ver{display:none}
        #fcpt-panel .fcpt-icons{flex:none}
        #fcpt-panel .fcpt-top{flex-wrap:nowrap;gap:8px}
        html.fcpt-fill #fcpt-panel.fcpt-ios .fcpt-rail{padding-bottom:6px}
        #fcpt-panel .fcpt-rail{position:relative;z-index:2;background:linear-gradient(180deg,var(--t1,#0b0b0c),var(--t0,#000)) !important}
      }
    `);

    // ---------- Panel umbauen ----------
    const body = document.createElement('div');
    body.className = 'fcpt-body';
    while (panel.firstChild) body.appendChild(panel.firstChild);
    const home = document.createElement('div');
    home.className = 'fcpt-home';
    body.appendChild(home);
    const buyEl = document.createElement('div');
    buyEl.className = 'fcpt-buy';
    body.appendChild(buyEl);
    BUY.mount(buyEl);
    const rail = document.createElement('nav');
    rail.className = 'fcpt-rail';
    rail.setAttribute('aria-label', 'Bereiche');
    const R = [
      ['home', 'home', 'Übersicht'], ['list', 'list', 'Transferliste'], ['buy', 'buy', 'Kaufen & Bieten'], ['trade:markt', 'market', 'Markt & Prognose'],
      ['trade:verein', 'club', 'Verein & Futter'], ['hist', 'hist', 'Historie & Statistik'], ['sbc', 'sbc', 'SBC-Solver'],
    ];
    const SHORT = { home: 'Start', list: 'Liste', buy: 'Kaufen', 'trade:markt': 'Markt', 'trade:verein': 'Verein', hist: 'Historie', sbc: 'SBC' };
    rail.innerHTML = `<div class="lg" aria-hidden="true">FC</div>` +
      R.map(([k, ic, t]) => `<button data-rail="${k}" aria-label="${t}">${svg(ic)}<span class="bd"></span><span class="lb">${SHORT[k] || t}</span><span class="tip">${t}</span></button>`).join('') +
      `<div class="sp"></div>
       <button data-rail="settings" aria-label="Einstellungen">${svg('gear')}<span class="lb">Optionen</span><span class="tip">Einstellungen</span></button>
       <button data-rail="mini" aria-label="Einklappen">${svg('collapse')}<span class="tip">Einklappen</span></button>`;
    panel.appendChild(body);
    panel.appendChild(rail);
    btn.textContent = 'FC';
    btn.setAttribute('aria-label', 'FC27 Tool öffnen');

    // Kopfzeile: Symbole statt Zeichen, Titel je Bereich, Kurzinfo-Zeile
    const icMap = { refresh: ['refresh', 'Transferliste neu laden'], reload: ['reload', 'Alle Preise frisch von Futbin holen'], close: ['close', 'Schließen'] };
    panel.querySelectorAll('.fcpt-icons .ic').forEach((b) => { const m = icMap[b.dataset.act]; if (m) { b.innerHTML = svg(m[0], 17); b.setAttribute('aria-label', m[1]); } });
    const tEl = panel.querySelector('.fcpt-brand .t');
    const verEl = tEl && tEl.querySelector('.fcpt-ver');
    if (tEl) { tEl.innerHTML = '<span class="fcpt-vtitle">Transferliste</span> '; if (verEl) tEl.appendChild(verEl); }
    // Design „Stadion“: Wappen, goldener Belegungsbalken, Zähler-Abzeichen
    panel.classList.toggle('ufm', settings.ufm !== false);
    const logoEl = panel.querySelector('.fcpt-logo');
    if (logoEl) logoEl.insertAdjacentHTML('afterend', '<svg class="u-shield" viewBox="0 0 34 40" aria-hidden="true"><defs><linearGradient id="fcptSg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#ffe58a"/><stop offset=".5" stop-color="#f0bf2e"/><stop offset="1" stop-color="#9a6a00"/></linearGradient></defs><path d="M17 1l15 5v13c0 10-7 17-15 20C9 36 2 29 2 19V6z" fill="url(#fcptSg)" stroke="#2a2006" stroke-width="1.5"/><path d="M17 5l11 3.6V19c0 7.6-5 13-11 15.6C11 32 6 26.6 6 19V8.6z" fill="#0b0b0c"/><text x="17" y="24" text-anchor="middle" font-family="Barlow Condensed,sans-serif" font-weight="800" font-style="italic" font-size="13" fill="#f0bf2e">27</text></svg>');
    if (tEl) tEl.insertAdjacentHTML('afterend', '<div class="u-prog" title="Belegung der Transferliste"><span>Transferliste</span><i><b></b></i><em class="num">0/100</em></div>');
    const icons = panel.querySelector('.fcpt-icons');
    if (icons) icons.insertAdjacentHTML('afterbegin', `<div class="u-bdg"><button data-ub="home" aria-label="Alarme">${svg('star', 18)}<b class="z">0</b></button><button data-ub="trade:verein" aria-label="Nicht zugewiesene Items">${svg('list', 18)}<b class="z">0</b></button></div>`);
    panel.addEventListener('click', (e) => { const b = e.target.closest && e.target.closest('.u-bdg [data-ub]'); if (!b) return; e.stopPropagation(); const g = b.dataset.ub; if (g.startsWith('trade:')) { settings.tradeSub = g.slice(6); saveSettings(); go('trade:markt'); setTimeout(() => { const t = panel.querySelector(`[data-sub="${g.slice(6)}"]`); if (t) t.click(); }, 50); } else go(g); }, true);
    const qs = document.createElement('div');
    qs.className = 'fcpt-qs';
    const head = panel.querySelector('.fcpt-head');
    head.insertBefore(qs, head.querySelector('.fcpt-tabs'));
    const TITLES = { buy: 'Kaufen & Bieten', home: 'Übersicht', list: 'Transferliste', 'trade:markt': 'Markt', 'trade:verein': 'Verein', hist: 'Historie', settings: 'Einstellungen' };

    let cur = 'list';
    function markRail(k) {
      rail.querySelectorAll('[data-rail]').forEach((b) => b.classList.toggle('on', b.dataset.rail === k));
      const vt = panel.querySelector('.fcpt-vtitle');
      if (vt && TITLES[k]) vt.textContent = TITLES[k];
    }
    function setMini(on) {
      settings.uiMini = !!on; saveSettings();
      panel.classList.toggle('mini', settings.uiMini);
      const m = rail.querySelector('[data-rail="mini"]');
      m.innerHTML = svg(settings.uiMini ? 'expand' : 'collapse') + `<span class="tip">${settings.uiMini ? 'Ausklappen' : 'Einklappen'}</span>`;
    }
    const tabBtn = (t) => panel.querySelector(`.fcpt-tabs [data-tab="${t}"]`);

    function go(k) {
      if (k === 'mini') { setMini(!settings.uiMini); return; }
      if (settings.uiMini) setMini(false);
      if (k === 'sbc') {
        const sb = document.getElementById('fcpt-sbcbtn');
        if (sb && sb.classList.contains('show')) sb.click();
        else showToast('Öffne zuerst eine SBC-Aufgabe in der Web App – dann startet der Solver hier.', true);
        return;
      }
      cur = k;
      panel.classList.remove('v-buy');
      if (k === 'buy') {
        panel.classList.remove('v-settings', 'v-hist', 'v-trade', 'v-home');
        panel.classList.add('v-buy');
        view = 'buy';
        markRail(k); BUY.render();
        return;
      }
      if (k === 'home') {
        panel.classList.remove('v-settings', 'v-hist', 'v-trade');
        panel.classList.add('v-home');
        view = 'home';
        markRail(k); renderHome();
        return;
      }
      panel.classList.remove('v-home');
      if (k.startsWith('trade:')) {
        const sub = k.split(':')[1];
        settings.tradeSub = sub; saveSettings();
        panel.dataset.sub = sub;
        const tb = tabBtn('trade');
        if (tb) tb.click();
        const sbtn = panel.querySelector(`.fcpt-subtabs [data-sub="${sub}"]`);
        if (sbtn) sbtn.click();
      } else {
        delete panel.dataset.sub;
        const tb = tabBtn(k);
        if (tb) tb.click();
      }
      markRail(k);
    }
    rail.addEventListener('click', (e) => {
      const b = e.target.closest('[data-rail]');
      if (!b) return;
      e.stopPropagation();
      go(b.dataset.rail);
    });

    // ---------- Übersicht ----------
    function alarms() {
      const A = [];
      for (const w of settings.watch || []) {
        if (!w.paused && WATCH.hit(w)) A.push({ k: 'g', ic: 'star', t: `${w.rating ?? ''} ${w.name}: Ziel erreicht`, s: `Futbin ${fmt(w.last)} · Ziel ${w.dir === 'above' ? '≥' : '≤'} ${fmt(w.target)}`, go: 'trade:markt' });
      }
      for (const t of settings.sellTargets || []) {
        if (t.last != null && t.last >= t.target) A.push({ k: 'p', ic: 'target', t: `Verkaufsziel erreicht: ${t.name}`, s: `Futbin ${fmt(t.last)} · Ziel ${fmt(t.target)}`, go: 'list' });
      }
      const exp = items.filter((p) => p.expired && p.isPlayer);
      const lieg = exp.filter((p) => expiredCount(p.itemId) >= 2);
      lieg.forEach((p) => { const m = marketPrice(p.resourceId); A.push({ k: 'o', ic: 'sand', t: `${p.name} liegt: ${expiredCount(p.itemId)}× abgelaufen`, s: m ? `Vorschlag neu einstellen: ${fmt(listSuggest(p, m).bin)}` : 'Günstiger neu einstellen', go: 'list' }); });
      if (exp.length > lieg.length) A.push({ k: 'o', ic: 'sand', t: `${exp.length - lieg.length} Karte(n) abgelaufen`, s: 'Neu einstellen – „Futbin-Preis übernehmen“ hilft', go: 'list' });
      const gl = GUARD.level();
      if (gl.level === 'red') A.unshift({ k: 'o', ic: 'sand', t: 'Sperren-Schutz: Pause empfohlen', s: gl.text, go: 'trade:markt' });
      const nNew = NEWITEMS.count();
      if (nNew) A.push({ k: 'g', ic: 'list', t: `${nNew} neue Item(s) unsortiert`, s: 'Mit einem Klick verteilen: Verkaufen, SBC-Lager, Verein', go: 'trade:verein' });
      const sold = items.filter((p) => p.sold);
      if (sold.length) A.push({ k: 'p', ic: 'check', t: `${sold.length} Karte(n) verkauft`, s: `+${fmt(sold.reduce((a, p) => a + (p.profit || 0), 0))} Profit – in der Web App abholen`, go: 'list' });
      return A;
    }
    function badge() {
      const n = alarms().length;
      const b = rail.querySelector('[data-rail="home"] .bd');
      if (b) { b.textContent = n > 9 ? '9+' : String(n); b.classList.toggle('show', n > 0); }
    }
    function quick() {
      let coins = null;
      try { coins = SBCUI.userCoins(); } catch (e) { /* */ }
      const d0 = new Date(); d0.setHours(0, 0, 0, 0);
      const today = sumSince(d0.getTime()).profit;
      const t = TIMING.info();
      const col = t.cls === 'sell' ? '#ff6b6b' : t.cls === 'buy' ? '#3dd68c' : t.cls === 'warn' ? '#ffae5c' : '#7c889e';
      const g = GUARD.level();
      try {
        const n = items.length, pb = panel.querySelector('.u-prog b'), pe = panel.querySelector('.u-prog em');
        if (pb) { pb.style.width = Math.min(100, n) + '%'; pb.classList.toggle('full', n >= 95); }
        if (pe) pe.textContent = `${n}/100`;
        const setB = (k, v) => { const b = panel.querySelector(`.u-bdg [data-ub="${k}"] b`); if (b) { b.textContent = v > 99 ? '99+' : String(v || 0); b.classList.toggle('z', !v); } };
        setB('home', alarms().length);
        setB('trade:verein', NEWITEMS.count() || 0);
      } catch (e) { /* */ }
      qs.innerHTML = `${coins != null ? `<span><b class="num">${fmt(coins)}</b> Münzen</span>` : ''}${g.s.sMin || g.level !== 'ok' ? `<span title="Sperren-Schutz"><i class="dot" style="background:${g.level === 'red' ? '#ff6b6b' : g.level === 'warn' ? '#ffae5c' : '#3dd68c'}"></i>${g.s.sMin} Suchen/Min</span>` : ''}<span>Heute <b class="num ${today >= 0 ? 'p' : ''}">${signed(today)}</b></span><span title="${esc(t.text)}"><i class="dot" style="background:${col}"></i>${esc(t.title)}</span>`;
    }
    function renderHome() {
      quick();
      const d0 = new Date(); d0.setHours(0, 0, 0, 0);
      const wk = sumSince(Date.now() - 7 * 864e5).profit;
      const open = items.filter((p) => !p.sold);
      let listVal = 0, possible = 0;
      for (const p of open) {
        const m = p.isPlayer ? marketPrice(p.resourceId) : null;
        if (m) listVal += m;
        const v = profitValue(p, m);
        if (v != null) possible += v;
      }
      const sold = items.filter((p) => p.sold);
      const soldP = sold.reduce((a, p) => a + (p.profit || 0), 0);
      const A = alarms();
      // ---- Übersicht im Kachel-Stil ----
      const today = sumSince(d0.getTime());
      const dl = settings.dayLog[dayKey()] || { s: 0, b: 0, sp: 0 };
      const tg = typeof TARGETS !== 'undefined' && TARGETS.summary ? TARGETS.summary() : null;
      const coins = SBCUI.userCoins();
      const un = NEWITEMS.count();
      const tile = (cls, l, v, s, go2) => `<div class="d-t ${cls}"${go2 ? ` data-dgo="${go2}" role="button" tabindex="0"` : ''}><span class="l">${l}</span><span class="v num">${v}</span><span class="s">${s || '&nbsp;'}</span></div>`;
      // Profit pro Tag (7 Tage) und pro Monat (3 Monate) aus der Historie
      const days = [];
      for (let i = 6; i >= 0; i--) { const f = d0.getTime() - i * 864e5; const rows = history.filter((h) => h.t >= f && h.t < f + 864e5); days.push({ l: new Date(f).toLocaleDateString('de-DE', { weekday: 'short' }), v: rows.reduce((a, h) => a + (h.profit || 0), 0) }); }
      const months = [];
      for (let i = 2; i >= 0; i--) { const m = new Date(d0.getFullYear(), d0.getMonth() - i, 1), m2 = new Date(d0.getFullYear(), d0.getMonth() - i + 1, 1); const rows = history.filter((h) => h.t >= m.getTime() && h.t < m2.getTime()); months.push({ l: m.toLocaleDateString('de-DE', { month: 'short' }), v: rows.reduce((a, h) => a + (h.profit || 0), 0) }); }
      const bars = (arr) => {
        const max = Math.max(1, ...arr.map((x) => Math.abs(x.v)));
        return `<div class="d-bars">${arr.map((x) => `<div class="d-bar" title="${esc(x.l)}: ${signed(x.v)}"><span class="bv ${x.v < 0 ? 'neg' : ''}">${x.v ? (Math.abs(x.v) >= 1e6 ? (x.v / 1e6).toFixed(1).replace('.', ',') + ' M' : Math.abs(x.v) >= 1000 ? Math.round(x.v / 1000) + ' k' : x.v) : ''}</span><i class="${x.v < 0 ? 'neg' : ''}" style="height:${Math.round((Math.abs(x.v) / max) * 100)}%"></i><span class="bl">${esc(x.l)}</span></div>`).join('')}</div>`;
      };
      const nAct = items.filter((p) => p.active).length, nExp = items.filter((p) => p.expired).length;
      const hero = (cls, go2, ic, title, sub, cnt) => `<button class="u-tile ${cls}" data-dgo="${go2}"><span class="art">${svg(ic, 150)}</span><span class="u-c">${cnt}</span><span class="u-t">${title}</span><span class="u-s">${sub}</span><i class="bar"></i></button>`;
      const heroHtml = `<div class="u-hero">
          ${hero('buy', 'buy', 'buy', 'Spieler<br>kaufen', `${fmt(dl.s || 0)} Suchen heute${dl.sp ? ` · ${fmt(dl.sp)} ausgegeben` : ''}`, `<span title="heute gekauft">${fmt(dl.b || 0)}</span>${tg && tg.loaded && tg.outbid ? `<span class="r" title="überboten">${tg.outbid}</span>` : ''}`)}
          ${hero('sell', 'list', 'list', 'Spieler<br>verkaufen', `${nExp} abgelaufen · ${sold.length} verkauft${sold.length ? ` (${signed(soldP)})` : ''}`, `<span title="Belegung">${items.length}/100</span>${nAct ? `<span class="g">${nAct} AKTIV</span>` : ''}`)}
          ${hero('club', 'trade:verein', 'club', 'Verein &amp;<br>Futter', un ? 'Neue Items jetzt sortieren' : 'Alles sortiert', un ? `<span>${fmt(un)}</span>` : '')}
          ${hero('mkt', 'trade:markt', 'market', 'Markt &amp;<br>Index', (() => { const m = typeof MX !== 'undefined' ? MX.summary() : null; return m ? `Index ${fmt(Math.round(m.v))}${m.d24 != null ? ` · 24 Std. ${m.d24 >= 0 ? '▲' : '▼'} ${Math.abs(m.d24).toFixed(1).replace('.', ',')} %` : ''}` : esc(TIMING.info().title || 'Marktlage'); })(), '')}
          ${hero('sbc', 'sbc', 'sbc', 'SBC<br>lösen', 'SBC in der Web App öffnen – Solver startet hier', '')}
          ${hero('hist', 'hist', 'hist', 'Historie &amp;<br>Statistik', `Heute ${signed(today.profit)} · 7 Tage ${signed(wk)}`, '')}
        </div>`;
      home.innerHTML = `${heroHtml}
        <div class="d-grid">
          ${tile('gold', 'Profit heute', `<span class="${today.profit >= 0 ? 'fcpt-pos-v' : 'fcpt-neg-v'}">${signed(today.profit)}</span>`, `${today.n} verkauft`, 'hist')}
          ${tile('pink', 'Gekauft heute', fmt(dl.b || 0), dl.sp ? `${fmt(dl.sp)} Münzen ausgegeben` : 'per Snipe', 'buy')}
          ${tile('violet', 'Transferziele', tg && tg.loaded ? fmt(tg.lead + tg.outbid) : '–', tg && tg.loaded ? `${tg.lead} führend · ${tg.outbid} überboten` : 'in „Meine Gebote“ laden', 'buy')}
          ${tile('teal', 'Münzen', coins != null ? fmt(coins) : '–', tg && tg.tied ? `${fmt(tg.tied)} in Geboten` : '')}
          ${tile('orange', 'Suchen heute', fmt(dl.s || 0), (() => { try { const r = GUARD.stats(); return `${r.sMin}/Min · ${r.sHour}/Std`; } catch (e) { return ''; } })(), 'buy')}
          ${tile('purple', 'Nicht zugewiesen', un != null ? fmt(un) : '–', un ? 'jetzt sortieren' : 'alles sortiert', 'trade:verein')}
          ${tile('blue', 'Transferliste', fmt(items.length), `${open.length} offen${listVal ? ` · ${fmt(listVal)}` : ''}`, 'list')}
          ${tile('green', 'Verkauft (Liste)', sold.length ? signed(soldP) : '–', `${sold.length} Karten · 7 Tage ${signed(wk)}`, 'list')}
        </div>
        <div class="d-charts">
          <div class="d-c"><div class="d-ch">Profit – letzte 7 Tage</div>${bars(days)}</div>
          <div class="d-c"><div class="d-ch">Profit – letzte 3 Monate</div>${bars(months)}</div>
        </div>
        ${TIMING.html()}
        <div class="h-sec"><span>Alarme</span><span>${A.length}</span></div>
        ${A.length ? `<div class="h-al">${A.map((a, i) => `<button data-al="${i}"><span class="ic ${a.k}">${svg(a.ic, 16)}</span><span class="tx"><b>${esc(a.t)}</b><span>${esc(a.s)}</span></span><span class="cv">${svg('chev', 16)}</span></button>`).join('')}</div>`
          : `<div class="h-empty">${items.length ? 'Keine Alarme. Watchlist und Verkaufsziele findest du unter Markt und in der Transferliste.' : 'Noch keine Daten – lade deine Transferliste.'}</div>`}
        <div class="h-btns"><button class="pri" data-act="refresh">Transferliste laden</button><button data-act="reload">Preise neu holen</button></div>`;
      home.querySelectorAll('[data-al]').forEach((b) => b.addEventListener('click', (e) => { e.stopPropagation(); go(A[+b.dataset.al].go); }));
      home.querySelectorAll('[data-dgo]').forEach((b) => b.addEventListener('click', (e) => { e.stopPropagation(); const g = b.dataset.dgo; if (g.startsWith('trade:')) { settings.tradeSub = g.slice(6); saveSettings(); go('trade:markt'); setTimeout(() => { const t = panel.querySelector(`[data-sub="${g.slice(6)}"]`); if (t) t.click(); }, 50); } else go(g); }));
      badge();
    }

    // ---------- Dichte Transferliste ----------
    const openRows = new Set();
    function rowCells(p) {
      const m = p.isPlayer ? marketPrice(p.resourceId) : CONS.price(p);
      const v = profitValue(p, m);
      return {
        mk: m ? fmt(m) : p.isPlayer ? '…' : '–',
        pf: v == null ? '<span class="fcpt-muted">–</span>' : `<span class="${profitCls(v)}">${signed(v)}</span>`,
      };
    }
    function rowHtml(p) {
      const cls = p.sold ? 'sold' : p.expired ? 'expired' : p.active ? 'active' : '';
      const n = p.expired ? expiredCount(p.itemId) : 0;
      const st = p.sold ? 'verkauft' : p.expired ? (n >= 2 ? `${n}× abgel.` : 'abgelaufen') : p.active ? fmtTime(p.expires) : 'offen';
      const key = String(p.itemId ?? p.resourceId);
      const c = rowCells(p);
      return `<div class="tr ${cls}${n >= 2 ? ' lieg' : ''}${openRows.has(key) ? ' open' : ''}" data-row="${esc(key)}" data-rid="${p.resourceId}">
        <button class="tr-row" data-trow="${esc(key)}" aria-expanded="${openRows.has(key)}">
          <span class="num ovr">${p.isCons ? '🧪' : esc(p.rating ?? '')}</span>
          <span class="nm">${esc(p.name)}<em class="st">${esc(st)}</em>${!p.sold && !p.active && settings.listPresets && settings.listPresets[p.resourceId] ? `<em class="st fx">fest ${fmt(settings.listPresets[p.resourceId].bin)}</em>` : ''}</span>
          <span class="num r">${fmt(p.sold ? p.soldFor : p.buyNow)}</span>
          <span class="num r mk" data-mk>${c.mk}</span>
          <span class="num r" data-pf>${c.pf}</span>
        </button>
        <div class="tr-det">${cardHtml(p)}${LIST.fixHtml(p)}</div>
      </div>`;
    }
    // Gleiche Spieler (gleiche Karte) in einer Leiste zusammenfassen – aufklappen zeigt die einzelnen Karten
    if (settings.groupSame === undefined) settings.groupSame = true;
    const grpKey = (p) => (p.sold ? null : `${p.isCons ? 'c' : 'p'}${p.resourceId}`);
    if (settings.listFilter === undefined) settings.listFilter = 'all';
    const LF = { all: ['Alle', () => true], active: ['Aktiv', (p) => p.active], expired: ['Abgelaufen', (p) => p.expired], open: ['Nicht gelistet', (p) => !p.sold && !p.active && !p.expired], sold: ['Verkauft', (p) => p.sold] };
    function filterChips() {
      return Object.entries(LF).map(([k, [l, f]]) => { const n = items.filter(f).length; return `<button data-lf2="${k}" class="${settings.listFilter === k ? 'on' : ''}" ${n || k === 'all' ? '' : 'disabled'}>${l}<span>${n}</span></button>`; }).join('');
    }
    // ---------- Spalten-Ansicht (Aktiv · Abgelaufen · Nicht gelistet · Verkauft) ----------
    if (settings.listView === undefined) settings.listView = 'kanban';
    const KCOLS = [['active', 'Aktiv', '#5b9cff'], ['expired', 'Abgelaufen', '#ffae5c'], ['open', 'Nicht gelistet', '#94a3b8'], ['sold', 'Verkauft', '#3dd68c']];
    function kCard(g, k) {
      const p = g[0], key = g.length > 1 ? `g:${k}` : String(p.itemId ?? p.resourceId);
      const m = p.isPlayer ? marketPrice(p.resourceId) : CONS.price(p);
      const pfs = g.map((x) => profitValue(x, m)).filter((v) => v != null);
      const pf = pfs.length ? pfs.reduce((a, b) => a + b, 0) : null;
      const bins = g.map((x) => (x.sold ? x.soldFor : x.buyNow)).filter(Boolean);
      const lo = bins.length ? Math.min(...bins) : null;
      const nExp = p.expired ? Math.max(...g.map((x) => expiredCount(x.itemId) || 0)) : 0;
      const sub = p.sold ? `gekauft ${p.bought ? fmt(p.bought) : 'gezogen'}` : p.active ? `endet in ${fmtTime(Math.min(...g.map((x) => x.expires || 0)))}` : `Markt ${m ? fmt(m) : '…'}${nExp >= 2 ? ` · ${nExp}× abgel.` : ''}`;
      const fx = !p.sold && !p.active && settings.listPresets && settings.listPresets[p.resourceId];
      const open = openRows.has(key);
      return `<div class="tr kc ${p.sold ? 'sold' : p.expired ? 'expired' : p.active ? 'active' : ''}${nExp >= 2 ? ' lieg' : ''}${open ? ' open' : ''}" data-row="${esc(key)}" data-rid="${p.resourceId}"${g.length > 1 ? ` data-grp="${esc(grpKey(p))}"` : ''}>
        <button class="tr-row kc-b" data-trow="${esc(key)}" aria-expanded="${open}">
          <span class="num ovr">${p.isCons ? '🧪' : esc(p.rating ?? '')}</span>
          <span class="kc-x"><b class="nm">${esc(p.name)}${g.length > 1 ? ` <span class="gc">${g.length}×</span>` : ''}</b><small>${esc(sub)}${fx ? ` · <em class="fx">fest ${fmt(fx.bin)}</em>` : ''}</small></span>
          <span class="kc-r"><b class="num">${lo == null ? '–' : fmt(lo)}</b><span class="num" data-pf>${pf == null ? '<span class="fcpt-muted">–</span>' : `<span class="${profitCls(pf)}">${signed(pf)}</span>`}</span><span class="num mk" data-mk hidden>${m ? fmt(m) : ''}</span></span>
        </button>
        <div class="tr-det">${g.length > 1 ? g.map(rowHtml).join('') : cardHtml(p) + LIST.fixHtml(p)}</div>
      </div>`;
    }
    function kanbanHtml(sorted) {
      const show = settings.listFilter === 'all' ? KCOLS : KCOLS.filter((c) => c[0] === settings.listFilter);
      return `<div class="kan k${show.length}">${show.map(([k, t, col]) => {
        const L = sorted.filter(LF[k][1]);
        const groups = new Map(), order = [];
        for (const p of L) {
          const gk = settings.groupSame && !p.sold ? grpKey(p) : `i${p.itemId}`;
          if (!groups.has(gk)) { groups.set(gk, []); order.push(gk); }
          groups.get(gk).push(p);
        }
        const sum = L.reduce((a, p) => { const v = profitValue(p, p.isPlayer ? marketPrice(p.resourceId) : CONS.price(p)); return a + (v || 0); }, 0);
        return `<section class="kan-c" style="--kc:${col}"><h3><span>${t}</span><em>${L.length}</em></h3>${L.length ? `<div class="kan-s">${k === 'sold' ? 'Gewinn' : 'Profit'} <b class="${profitCls(sum)}">${signed(sum)}</b></div>` : ''}
          <div class="kan-l">${order.map((gk) => kCard(groups.get(gk), gk)).join('') || '<div class="kan-e">–</div>'}</div></section>`;
      }).join('')}</div>`;
    }
    function listHtml(sorted) {
      const chips = panel.querySelector('.lf-chips'); if (chips) chips.innerHTML = filterChips();
      if (settings.listView === 'kanban' && items.length) return kanbanHtml(sorted);
      const lf = (LF[settings.listFilter] || LF.all)[1];
      sorted = sorted.filter(lf);
      if (!sorted.length) return `<div class="lf-empty">${items.length ? `Keine Karten im Filter „${(LF[settings.listFilter] || LF.all)[0]}“.` : 'Transferliste ist leer – oben ↻ zum Laden.'}</div>`;
      if (!settings.groupSame) return sorted.map(rowHtml).join('');
      const groups = new Map(), order = [];
      for (const p of sorted) {
        const k = grpKey(p) || `i${p.itemId}`;
        if (!groups.has(k)) { groups.set(k, []); order.push(k); }
        groups.get(k).push(p);
      }
      return order.map((k) => { const g = groups.get(k); return g.length === 1 ? rowHtml(g[0]) : groupHtml(k, g); }).join('');
    }
    function grpCells(g) {
      const p = g[0];
      const m = p.isPlayer ? marketPrice(p.resourceId) : CONS.price(p);
      const pfs = g.map((x) => profitValue(x, m)).filter((v) => v != null);
      const pf = pfs.length ? pfs.reduce((a, b) => a + b, 0) : null;
      return {
        mk: m ? fmt(m) : p.isPlayer ? '…' : '–',
        pf: pf == null ? '<span class="fcpt-muted">–</span>' : `<span class="${profitCls(pf)}">${signed(pf)}</span>`,
      };
    }
    function groupHtml(k, g) {
      const p = g[0], key = `g:${k}`;
      const bins = g.map((x) => x.buyNow).filter(Boolean);
      const lo = bins.length ? Math.min(...bins) : null, hi = bins.length ? Math.max(...bins) : null;
      const nAct = g.filter((x) => x.active).length, nExp = g.filter((x) => x.expired).length, nOpen = g.length - nAct - nExp;
      const st = [nAct ? `${nAct} aktiv` : '', nExp ? `${nExp} abgel.` : '', nOpen ? `${nOpen} offen` : ''].filter(Boolean).join(' · ');
      const lieg = g.some((x) => x.expired && expiredCount(x.itemId) >= 2);
      const cls = nExp && !nAct ? 'expired' : nAct && !nExp ? 'active' : '';
      const c = grpCells(g);
      const fx = settings.listPresets && settings.listPresets[p.resourceId];
      return `<div class="tr grp ${cls}${lieg ? ' lieg' : ''}${openRows.has(key) ? ' open' : ''}" data-row="${esc(key)}" data-rid="${p.resourceId}" data-grp="${esc(k)}">
        <button class="tr-row" data-trow="${esc(key)}" aria-expanded="${openRows.has(key)}" title="${g.length} gleiche Karten – antippen zum Aufklappen">
          <span class="num ovr">${p.isCons ? '🧪' : esc(p.rating ?? '')}</span>
          <span class="nm"><span class="gc">${g.length}×</span>${esc(p.name)}<em class="st">${esc(st)}</em>${fx && nOpen + nExp ? `<em class="st fx">fest ${fmt(fx.bin)}</em>` : ''}</span>
          <span class="num r" title="${lo != null && lo !== hi ? `${fmt(lo)} bis ${fmt(hi)}` : ''}">${lo == null ? '–' : lo === hi ? fmt(lo) : `<small>ab </small>${fmt(lo)}`}</span>
          <span class="num r mk" data-mk>${c.mk}</span>
          <span class="num r" data-pf>${c.pf}</span>
        </button>
        <div class="tr-det grp-det">${g.map(rowHtml).join('')}</div>
      </div>`;
    }
    const headHtml = () => (settings.listView === 'kanban' && items.length ? '' : headHtml0());
    const headHtml0 = () => '<div class="tr-h"><span>OVR</span><span>Spieler</span><span>Sofortk.</span><span>Markt</span><span>Profit</span></div>';
    function updateRow(rid) {
      panel.querySelectorAll(`.tr[data-rid="${rid}"]`).forEach((r) => {
        if (r.dataset.grp) {
          const g = items.filter((x) => grpKey(x) === r.dataset.grp);
          if (!g.length) return;
          const c = grpCells(g);
          const mk = r.querySelector(':scope>.tr-row [data-mk]'), pf = r.querySelector(':scope>.tr-row [data-pf]');
          if (mk) mk.textContent = c.mk;
          if (pf) pf.innerHTML = c.pf;
          return;
        }
        const p = items.find((x) => String(x.itemId ?? x.resourceId) === r.dataset.row);
        if (!p) return;
        const c = rowCells(p);
        const mk = r.querySelector('[data-mk]'), pf = r.querySelector('[data-pf]');
        if (mk) mk.textContent = c.mk;
        if (pf) pf.innerHTML = c.pf;
      });
    }
    panel.addEventListener('click', (e) => {
      const b = e.target.closest && e.target.closest('[data-trow]');
      if (!b) return;
      const r = b.parentElement, k = b.dataset.trow;
      const on = !r.classList.contains('open');
      r.classList.toggle('open', on);
      b.setAttribute('aria-expanded', String(on));
      if (on) openRows.add(k); else openRows.delete(k);
    });

    let aT = null;
    function after() { clearTimeout(aT); aT = setTimeout(() => { quick(); badge(); if (cur === 'home') renderHome(); }, 250); }
    // Tabs, die vom alten Code umgeschaltet werden, im Menü nachziehen
    panel.addEventListener('click', (e) => {
      const t = e.target.dataset && e.target.dataset.tab;
      if (t && !e.target.closest('.fcpt-rail') && t !== 'trade') { cur = t; markRail(t); }
    });
    btn.addEventListener('click', () => {
      if (!panel.classList.contains('open')) return;
      quick(); badge(); if (cur === 'home') renderHome();
      NEWITEMS.peek().then(() => { badge(); if (cur === 'home') renderHome(); });
    });
    setInterval(() => { if (panel.classList.contains('open')) { quick(); badge(); } }, 30000);

    // iPhone: Menüleiste über Safaris untere Leiste heben (Abstand einstellbar)
    const applyIos = () => { panel.classList.toggle('fcpt-ios', isIOS); panel.style.setProperty('--fcpt-iosb', `${settings.iosBottom}px`); };
    applyIos();
    const setG = panel.querySelector('[data-opt="inline"]');
    const grp = setG && setG.closest('.fcpt-sgroup');
    if (grp) {
      const row = document.createElement('div');
      row.className = 'fcpt-set';
      row.innerHTML = '<span>Abstand unten (iPhone)<small>Falls die Menüleiste unten von Safari verdeckt wird: größer machen</small></span><input type="number" min="0" max="200" step="10" data-uib="iosb">';
      grp.appendChild(row);
      const inp = row.querySelector('input');
      inp.value = settings.iosBottom;
      inp.addEventListener('change', (e) => { e.stopPropagation(); settings.iosBottom = Math.max(0, Math.min(200, parseInt(inp.value, 10) || 0)); saveSettings(); applyIos(); });
      const pcRow = document.createElement('div');
      pcRow.className = 'fcpt-set';
      pcRow.innerHTML = '<span>Neben der Web App andocken (PC)<small>Tool rechts, Web App daneben – nichts wird verdeckt. Breite mit dem Rand links am Tool ziehen.</small></span><select data-uib="dock"><option value="auto">Automatisch (großer Bildschirm)</option><option value="on">Immer</option><option value="off">Aus (Tool liegt über der Web App)</option></select>';
      grp.appendChild(pcRow);
      const hRow = document.createElement('div');
      hRow.className = 'fcpt-set';
      hRow.innerHTML = '<span>Erklärtexte immer anzeigen<small>Aus = nur über das kleine „i“ neben der Überschrift</small></span><input type="checkbox" class="fcpt-sw" data-uib="help">';
      grp.appendChild(hRow);
      const hc = hRow.querySelector('input');
      hc.checked = !!settings.helpAll;
      hc.addEventListener('change', (e) => { e.stopPropagation(); settings.helpAll = hc.checked; saveSettings(); panel.classList.toggle('help-all', settings.helpAll); });
      const eRow = document.createElement('div');
      eRow.className = 'fcpt-set';
      eRow.innerHTML = '<span>Menüpunkt „FC27 Tool“ in der Web App<small>Eigener Eintrag in EAs Navigation – das Tool öffnet sich dann direkt in der Inhaltsfläche der Web App</small></span><input type="checkbox" class="fcpt-sw" data-uib="embed">';
      grp.appendChild(eRow);
      const uRow = document.createElement('div');
      uRow.className = 'fcpt-set';
      uRow.innerHTML = '<span>Design „Stadion“<small>Schwarz/Gold mit großen Kacheln und kräftiger Menüleiste. Aus = bisheriges blaues Design</small></span><input type="checkbox" class="fcpt-sw" data-uib="ufm">';
      grp.appendChild(uRow);
      const uc = uRow.querySelector('input');
      uc.checked = settings.ufm !== false;
      uc.addEventListener('change', (e) => { e.stopPropagation(); settings.ufm = uc.checked; saveSettings(); panel.classList.toggle('ufm', settings.ufm); try { applyEaSkin(); } catch (x) { /* */ } quick(); if (cur === 'home') renderHome(); });
      const lRow = document.createElement('div');
      lRow.className = 'fcpt-set';
      lRow.innerHTML = '<span>EA-Layout „Manager“<small>Wie Manager-Spiele: Menü links mit großen Symbolen (auch am Handy), goldene Rahmen, Wappen und Transferlisten-Balken in der Kopfzeile</small></span><input type="checkbox" class="fcpt-sw" data-uib="ealay">';
      grp.appendChild(lRow);
      const lc = lRow.querySelector('input');
      lc.checked = settings.eaLayout !== false;
      lc.addEventListener('change', (e) => { e.stopPropagation(); settings.eaLayout = lc.checked; saveSettings(); try { layoutEa(); } catch (x) { /* */ } });
      const mRow = document.createElement('div');
      mRow.className = 'fcpt-set';
      mRow.innerHTML = '<span>Handy: EA-Menü links<small>Aus = EAs Menü bleibt unten (mehr Platz für den Inhalt)</small></span><input type="checkbox" class="fcpt-sw" data-uib="earail">';
      grp.appendChild(mRow);
      const mc = mRow.querySelector('input');
      mc.checked = settings.eaRailMobile !== false;
      mc.addEventListener('change', (e) => { e.stopPropagation(); settings.eaRailMobile = mc.checked; saveSettings(); try { unshift(); document.documentElement.classList.remove('fcpt-vrail'); layoutEa(); } catch (x) { /* */ } });
      const sRow = document.createElement('div');
      sRow.className = 'fcpt-set';
      sRow.innerHTML = '<span>„Stadion“ auch für EAs Web App<small>Färbt EAs Menü, Kopfzeile, Kacheln, Listen und Hauptknöpfe schwarz/gold. Nur Optik – Bedienung bleibt gleich</small></span><input type="checkbox" class="fcpt-sw" data-uib="easkin">';
      grp.appendChild(sRow);
      const sc = sRow.querySelector('input');
      sc.checked = settings.eaSkin !== false;
      sc.addEventListener('change', (e) => { e.stopPropagation(); settings.eaSkin = sc.checked; saveSettings(); try { applyEaSkin(); } catch (x) { /* */ } });
      const qRow = document.createElement('div');
      qRow.className = 'fcpt-set';
      qRow.innerHTML = '<span>Kompakte SBC-Übersicht<small>SBC-Kacheln kleiner, am PC mehrere nebeneinander</small></span><select data-uib="sbcsz" style="margin-right:8px"><option value="m">Kompakt</option><option value="s">Klein</option><option value="xs">Sehr klein</option></select><input type="checkbox" class="fcpt-sw" data-uib="sbcc">';
      grp.appendChild(qRow);
      const qc = qRow.querySelector('input');
      qc.checked = settings.sbcCompact !== false;
      qc.addEventListener('change', (e) => { e.stopPropagation(); settings.sbcCompact = qc.checked; saveSettings(); try { markSbc(); } catch (x) { /* */ } });
      const qs2 = qRow.querySelector('select');
      qs2.value = settings.sbcSize;
      qs2.addEventListener('change', (e) => { e.stopPropagation(); settings.sbcSize = qs2.value; saveSettings(); try { markSbc(); } catch (x) { /* */ } });
      const kRow = document.createElement('div');
      kRow.className = 'fcpt-set';
      kRow.innerHTML = '<span>Kleine Knöpfe<small>FC-Knopf, Snipe-Knopf und Tool-Knöpfe kleiner – mehr Platz auf dem Bildschirm</small></span><input type="checkbox" class="fcpt-sw" data-uib="btnsm">';
      grp.appendChild(kRow);
      const kc = kRow.querySelector('input');
      kc.checked = settings.btnSmall !== false;
      kc.addEventListener('change', (e) => { e.stopPropagation(); settings.btnSmall = kc.checked; saveSettings(); applyBtn(); });
      const tRow = document.createElement('div');
      tRow.className = 'fcpt-set';
      tRow.innerHTML = '<span>Helligkeit des Designs<small>Für Tool und EAs Web App. Dunkel = Schwarz, Mittel = Graphit, Hell = helles Grau</small></span><select data-uib="tone"><option value="dark">Dunkel</option><option value="mid">Mittel</option><option value="light">Hell</option></select>';
      grp.appendChild(tRow);
      const ts = tRow.querySelector('select');
      ts.value = settings.uiTone;
      ts.addEventListener('change', (e) => { e.stopPropagation(); settings.uiTone = ts.value; saveSettings(); applyTone(); try { applyEaSkin(); } catch (x) { /* */ } });
      const fRow = document.createElement('div');
      fRow.className = 'fcpt-set';
      fRow.innerHTML = '<span>Schriftgröße in EAs Web App<small>Kleiner = mehr auf einen Blick. Gilt nur, wenn „Stadion“ für EA an ist</small></span><select data-uib="eafont"><option value="1">Normal (100 %)</option><option value="0.95">Etwas kleiner (95 %)</option><option value="0.9">Kompakt (90 %)</option><option value="0.85">Sehr kompakt (85 %)</option></select>';
      grp.appendChild(fRow);
      const fs = fRow.querySelector('select');
      fs.value = String(settings.eaFont);
      fs.addEventListener('change', (e) => { e.stopPropagation(); settings.eaFont = parseFloat(fs.value) || 1; saveSettings(); try { applyEaSkin(); } catch (x) { /* */ } });
      const cRow = document.createElement('div');
      cRow.className = 'fcpt-set';
      cRow.innerHTML = '<span>Kompakte Spielerliste im Verein<small>Verein → Spieler: kleinere Zeilen und mehrere Spalten nebeneinander, damit mehr Spieler auf einmal sichtbar sind</small></span><input type="checkbox" class="fcpt-sw" data-uib="clubc">';
      grp.appendChild(cRow);
      const cc = cRow.querySelector('input');
      cc.checked = settings.clubCompact !== false;
      cc.addEventListener('change', (e) => { e.stopPropagation(); settings.clubCompact = cc.checked; saveSettings(); try { markClubList(); } catch (x) { /* */ } });
      const bRow = document.createElement('div');
      bRow.className = 'fcpt-set';
      bRow.innerHTML = '<span>Großansicht<small>Tool füllt die ganze Inhaltsfläche der Web App (Menü links/unten bleibt sichtbar). Aus = schmales Seitenfenster wie früher</small></span><input type="checkbox" class="fcpt-sw" data-uib="big">';
      grp.appendChild(bRow);
      const bc = bRow.querySelector('input');
      bc.checked = settings.bigView !== false;
      bc.addEventListener('change', (e) => { e.stopPropagation(); settings.bigView = bc.checked; saveSettings(); setFill(bc.checked, { keepOpen: true }); });
      const ec = eRow.querySelector('input');
      ec.checked = settings.embed !== false;
      ec.addEventListener('change', (e) => { e.stopPropagation(); settings.embed = ec.checked; saveSettings(); injectNav(); });
      const ds = pcRow.querySelector('select');
      ds.value = settings.dock;
      ds.addEventListener('change', (e) => { e.stopPropagation(); settings.dock = ds.value; saveSettings(); applyDock(); });
    }

    // ---------- Bereiche aufklappbar machen (Zustand wird gemerkt) ----------
    if (!settings.sgCollapsed || typeof settings.sgCollapsed !== 'object') settings.sgCollapsed = {};
    if (settings.helpAll === undefined) settings.helpAll = false;
    const sgKey = (h) => (h.textContent || '').replace(/[\d.,()·]+/g, '').replace(/[^\p{L}\s-]/gu, '').replace(/\s+/g, ' ').trim().toLowerCase();
    function enhanceGroups(root) {
      root.querySelectorAll('.fcpt-sgroup').forEach((g) => {
        if (g.tagName === 'DETAILS') return;
        const h = g.querySelector(':scope > h4');
        if (!h || h.querySelector('.sg-chev')) return;
        const key = sgKey(h);
        if (!key) return;
        g.classList.add('sg-on');
        g.classList.toggle('sg-c', !!settings.sgCollapsed[key]);
        if (g.querySelector(':scope > .note')) {
          const i = document.createElement('button');
          i.className = 'sg-i'; i.textContent = 'i'; i.title = 'Erklärung anzeigen'; i.setAttribute('aria-label', 'Erklärung anzeigen');
          h.appendChild(i);
          i.addEventListener('click', (e) => { e.stopPropagation(); g.classList.toggle('sg-help'); i.classList.toggle('on', g.classList.contains('sg-help')); });
        }
        const c = document.createElement('span');
        c.className = 'sg-chev'; c.textContent = '▾'; c.setAttribute('aria-hidden', 'true');
        h.appendChild(c);
        h.setAttribute('role', 'button'); h.tabIndex = 0;
        const tog = (e) => { e.stopPropagation(); const now = !g.classList.contains('sg-c'); g.classList.toggle('sg-c', now); if (now) settings.sgCollapsed[key] = 1; else delete settings.sgCollapsed[key]; saveSettings(); };
        h.addEventListener('click', tog);
        h.addEventListener('keydown', (e) => { if (e.key === 'Enter') tog(e); });
      });
    }
    let sgPending = false;
    new MutationObserver(() => { if (sgPending) return; sgPending = true; requestAnimationFrame(() => { sgPending = false; enhanceGroups(panel); }); }).observe(panel, { childList: true, subtree: true });
    enhanceGroups(panel);
    panel.classList.toggle('help-all', !!settings.helpAll);

    // ---------- PC: Breite verstellen + neben der Web App andocken ----------
    if (settings.panelW === undefined) settings.panelW = 560;
    if (settings.dock === undefined) settings.dock = 'auto';   // 'auto' | 'on' | 'off'
    const isWide = () => W.innerWidth > 700;
    const isPC = () => !!(W.matchMedia && W.matchMedia('(hover: hover) and (pointer: fine)').matches);
    function applyWidth() {
      const w = Math.max(380, Math.min(settings.panelW, W.innerWidth - 480));
      if (isWide()) panel.style.width = w + 'px'; else panel.style.width = '';
      document.documentElement.style.setProperty('--fcpt-w', w + 'px');
    }
    function applyDock() {
      if (document.documentElement.classList.contains('fcpt-fill')) { document.documentElement.classList.remove('fcpt-dock'); if (panel.parentNode !== document.body) document.body.appendChild(panel); return; }
      const want = settings.dock === 'on' || (settings.dock === 'auto' && isPC() && W.innerWidth >= 1200);
      const on = want && isWide() && panel.classList.contains('open');
      if (on && panel.parentNode !== document.documentElement) document.documentElement.appendChild(panel);
      if (!on && panel.parentNode !== document.body) document.body.appendChild(panel);
      document.documentElement.classList.toggle('fcpt-dock', on);
      applyWidth();
      if (on !== applyDock.last) { applyDock.last = on; try { W.dispatchEvent(new Event('resize')); } catch (e) { /* */ } }
    }
    // ---------- Web-App-Modus: eigener Menüpunkt in EAs Navigation, das Tool füllt die Inhaltsfläche ----------
    if (settings.embed === undefined) settings.embed = true;

    // ---------- Design „Stadion“ auch für EAs Web App (nur Farben/Schrift – Bedienung bleibt unverändert) ----------
    if (settings.eaSkin === undefined) settings.eaSkin = true;
    GM_addStyle(`
      html.fcpt-easkin,html.fcpt-easkin body{background-color:#060708 !important}
      html.fcpt-easkin .ut-root-view,html.fcpt-easkin .ut-content,html.fcpt-easkin .ut-content-container,html.fcpt-easkin .ut-navigation-container-view,html.fcpt-easkin .ut-split-view{background-color:#060708 !important}
      /* Menüleiste */
      html.fcpt-easkin .ut-tab-bar,html.fcpt-easkin nav[class*="tab-bar"]{background:linear-gradient(180deg,#0b0b0c,#000) !important;border-color:#211e15 !important}
      html.fcpt-easkin .ut-tab-bar-item{color:#f4f1e8 !important;font-family:'Barlow Condensed','IBM Plex Sans',sans-serif !important;font-weight:800 !important;text-transform:uppercase !important;letter-spacing:.06em !important;background:transparent !important;transition:background .12s,color .12s}
      html.fcpt-easkin .ut-tab-bar-item:hover{color:#ffe58a !important}
      html.fcpt-easkin .ut-tab-bar-item.selected,html.fcpt-easkin .ut-tab-bar-item.fcpt-on{color:#f0bf2e !important;background:linear-gradient(90deg,rgba(240,191,46,.22),rgba(240,191,46,0) 90%) !important;box-shadow:inset 4px 0 0 #f0bf2e}
      @media (max-width:1023px){html.fcpt-easkin .ut-tab-bar-item.selected,html.fcpt-easkin .ut-tab-bar-item.fcpt-on{background:linear-gradient(0deg,rgba(240,191,46,.22),rgba(240,191,46,0)) !important;box-shadow:inset 0 -3px 0 #f0bf2e}}
      html.fcpt-easkin .ut-tab-bar-item::before,html.fcpt-easkin .ut-tab-bar-item *{color:inherit !important}
      /* Kopfzeile */
      html.fcpt-easkin .ut-navigation-bar-view,html.fcpt-easkin header.ut-navigation-bar-view{background:linear-gradient(180deg,#141414,#060708) !important;border-bottom:1px solid #2a2618 !important}
      html.fcpt-easkin .ut-navigation-bar-view h1,html.fcpt-easkin .ut-navigation-bar-view .title{font-family:'Barlow Condensed','IBM Plex Sans',sans-serif !important;font-weight:800 !important;font-style:italic;text-transform:uppercase;letter-spacing:.04em;color:#f4f1e8 !important}
      html.fcpt-easkin .view-navbar-currency-coins,html.fcpt-easkin .view-navbar-currency-coins *{color:#f0bf2e !important}
      html.fcpt-easkin .ut-navigation-button-control{color:#f0bf2e !important}
      /* Kacheln (Startseite, Transfers, Verein …) */
      html.fcpt-easkin .tile,html.fcpt-easkin .ut-tile-view{border:1px solid #2c2717 !important;border-radius:6px !important;box-shadow:inset 0 -3px 0 #c99a1c,0 8px 24px rgba(0,0,0,.45) !important;transition:transform .12s,border-color .12s}
      html.fcpt-easkin .tile:hover,html.fcpt-easkin .ut-tile-view:hover{border-color:#f0bf2e !important}
      html.fcpt-easkin .tile .tileHeader,html.fcpt-easkin .tile header h1,html.fcpt-easkin .ut-tile-view h1{font-family:'Barlow Condensed','IBM Plex Sans',sans-serif !important;font-weight:800 !important;font-style:italic;text-transform:uppercase;letter-spacing:.02em;color:#f4f1e8 !important;text-shadow:0 2px 10px rgba(0,0,0,.7)}
      /* Abschnitte, Listen, Filter */
      html.fcpt-easkin .ut-section-header-view,html.fcpt-easkin .section-header{background:#111 !important;color:#d9b54a !important;font-family:'Barlow Condensed','IBM Plex Sans',sans-serif !important;font-weight:800 !important;text-transform:uppercase;letter-spacing:.08em;border-color:#2a2618 !important}
      html.fcpt-easkin .listFUTItem{background-color:#0e0f12 !important;border-color:#2a2618 !important}
      html.fcpt-easkin .listFUTItem.selected{background-color:#16140c !important;box-shadow:inset 3px 0 0 #f0bf2e !important}
      html.fcpt-easkin .ut-pinned-list-container,html.fcpt-easkin .ut-pinned-list,html.fcpt-easkin .ut-quick-list-panel-view,html.fcpt-easkin .ut-item-search-view,html.fcpt-easkin .ut-club-search-filters-view,html.fcpt-easkin .ut-search-filter-control,html.fcpt-easkin .ut-navigation-container-view--content,html.fcpt-easkin .ut-no-results-view{background-color:#0b0b0d !important;border-color:#2a2618 !important}
      html.fcpt-easkin .ea-dialog-view{background:#0e0f12 !important;border:1px solid #3a3420 !important}
      /* Knöpfe: Hauptaktion in Gold */
      html.fcpt-easkin .btn-standard.call-to-action,html.fcpt-easkin .btn-standard.primary{background:linear-gradient(180deg,#ffd75e,#e0a800) !important;color:#141006 !important;border-color:#e0a800 !important;font-family:'Barlow Condensed','IBM Plex Sans',sans-serif !important;font-weight:800 !important;text-transform:uppercase;letter-spacing:.06em}
      html.fcpt-easkin .btn-standard.call-to-action:disabled,html.fcpt-easkin .btn-standard.call-to-action.disabled{opacity:.45}
      html.fcpt-easkin body{-webkit-font-smoothing:antialiased}
      html.fcpt-easkin .ut-root-view ::-webkit-scrollbar{width:8px;height:8px}html.fcpt-easkin .ut-root-view ::-webkit-scrollbar-thumb{background:#3a3420;border-radius:4px}html.fcpt-easkin .ut-root-view ::-webkit-scrollbar-track{background:transparent}
      html.fcpt-easkin .listFUTItem .name{font-weight:700 !important;letter-spacing:.01em}
      html.fcpt-easkin .ut-navigation-bar-view h1,html.fcpt-easkin .ut-navigation-bar-view .title{font-size:1.15em !important}
      html.fcpt-easkin .ea-dialog-view--title,html.fcpt-easkin .ea-dialog-view h1{font-family:'Barlow Condensed','IBM Plex Sans',sans-serif !important;font-weight:800 !important;text-transform:uppercase;letter-spacing:.04em;color:#f0bf2e !important}
      html.fcpt-easkin input,html.fcpt-easkin select{accent-color:#f0bf2e}
      /* Kacheln: Graphit mit goldenem Schimmer, Symbole leuchten leicht */
      html.fcpt-easkin .tile,html.fcpt-easkin .ut-tile-view{background-color:#24262c !important;border-color:#3b3828 !important;box-shadow:inset 0 1px 0 rgba(255,255,255,.07),inset 0 -3px 0 #d4a521,0 10px 26px rgba(0,0,0,.4) !important;border-radius:10px !important;overflow:hidden}
      html.fcpt-easkin .tile::after,html.fcpt-easkin .ut-tile-view::after{content:'';position:absolute;inset:0;pointer-events:none;border-radius:inherit;background:radial-gradient(120% 70% at 85% 0%,rgba(240,191,46,.13),transparent 55%),linear-gradient(180deg,rgba(255,255,255,.04),transparent 40%)}
      html.fcpt-easkin .tile,html.fcpt-easkin .ut-tile-view{position:relative}
      html.fcpt-easkin .tile img,html.fcpt-easkin .ut-tile-view img,html.fcpt-easkin .tile svg{filter:drop-shadow(0 6px 16px rgba(240,191,46,.22))}
      html.fcpt-easkin .tile .tileHeader,html.fcpt-easkin .tile header h1,html.fcpt-easkin .ut-tile-view h1{color:#f6d46a !important}
      html.fcpt-tone-mid.fcpt-easkin .tile,html.fcpt-tone-mid.fcpt-easkin .ut-tile-view{background-color:#2a2c33 !important}
      html.fcpt-tone-light.fcpt-easkin .tile,html.fcpt-tone-light.fcpt-easkin .ut-tile-view{background-color:#3a3d45 !important}
      /* Untere Menüleiste am Handy: gleich breite Punkte, kleinere Schrift, nichts abgeschnitten */
      @media (max-width:1023px){
        html.fcpt-easkin .ut-tab-bar{display:flex !important;justify-content:stretch !important}
        html.fcpt-easkin .ut-tab-bar-item{flex:1 1 0 !important;min-width:0 !important;padding-left:2px !important;padding-right:2px !important;font-size:9px !important;letter-spacing:0 !important;white-space:nowrap;overflow:hidden;text-overflow:clip}
        html.fcpt-easkin .ut-tab-bar-item *{font-size:inherit !important;max-width:100%;overflow:hidden;text-overflow:ellipsis}
        html.fcpt-easkin .ut-tab-bar-item::before{font-size:24px !important}
        html.fcpt-easkin .fcpt-navbtn .fcpt-nl-l{display:none}
        html.fcpt-easkin .fcpt-navbtn .fcpt-navl{margin-top:4px}
        html.fcpt-easkin .ut-tab-bar-item.selected,html.fcpt-easkin .ut-tab-bar-item.fcpt-on{border-radius:10px 10px 0 0}
      }
      /* Suchergebnisse & Vereinsliste: eigene, abgesetzte Fläche (dunkler eingelassen, goldene Oberkante) */
      html.fcpt-easkin .paginated-item-list,html.fcpt-easkin .fcpt-clubl:not(.paginated-item-list .fcpt-clubl){background:linear-gradient(180deg,rgba(0,0,0,.42),rgba(0,0,0,.28)) !important;border:1px solid var(--tb,#3a3420) !important;border-top:2px solid #b8963a !important;border-radius:14px !important;padding:10px !important;box-shadow:inset 0 3px 14px rgba(0,0,0,.45) !important}
      html.fcpt-easkin .paginated-item-list ul,html.fcpt-easkin .paginated-item-list .itemList{background:transparent !important}
      /* Transfermarkt / Listen: Karte + Preiszeile als EIN Kasten, ruhiger und kompakter */
      html.fcpt-easkin .listFUTItem.fcpt-has-inline{background:var(--t2,#202226) !important;border:1px solid var(--tb,#3a3420) !important;border-radius:10px !important;padding:0 !important;margin:0 0 8px !important;box-shadow:0 4px 14px rgba(0,0,0,.25) !important;transition:border-color .12s}
      html.fcpt-easkin .listFUTItem.fcpt-has-inline:hover{border-color:#7a6424 !important}
      html.fcpt-easkin .listFUTItem.fcpt-has-inline.selected{border-color:#f0bf2e !important;box-shadow:0 0 0 1px #f0bf2e,0 6px 18px rgba(0,0,0,.35) !important}
      html.fcpt-easkin .listFUTItem.fcpt-has-inline > :not(.fcpt-inline):not(.fcpt-buybadge){background:transparent !important;border-color:transparent !important;box-shadow:none !important}
      html.fcpt-easkin .listFUTItem.fcpt-has-inline > .fcpt-inline{margin:0 !important;border:0 !important;border-top:1px solid rgba(255,255,255,.06) !important;border-radius:0 0 9px 9px !important;background:rgba(0,0,0,.22) !important;padding:5px 14px !important;font-size:11.5px !important;gap:2px 18px !important;font-family:'IBM Plex Sans',system-ui,sans-serif !important}
      html.fcpt-easkin .listFUTItem.fcpt-has-inline > .fcpt-inline .fcpt-chip{color:#a9a69c !important;font-weight:500 !important}
      html.fcpt-easkin .listFUTItem.fcpt-has-inline > .fcpt-inline .fcpt-chip b{color:#f4f1e8 !important;font-weight:700 !important}
      html.fcpt-easkin .listFUTItem.fcpt-has-inline > .fcpt-inline .fcpt-chip.profit b{color:#4ade80 !important}
      html.fcpt-easkin .listFUTItem.fcpt-has-inline > .fcpt-inline .fcpt-chip.loss,html.fcpt-easkin .listFUTItem.fcpt-has-inline > .fcpt-inline .fcpt-chip.loss b{color:#f8a3a3 !important}
      html.fcpt-easkin .SearchResults .listFUTItem,html.fcpt-easkin .ut-market-search-results-view .listFUTItem,html.fcpt-easkin .ut-search-results-view .listFUTItem{zoom:.84}
      /* Farbiger Streifen links: grün = lohnt sich, rot = zu teuer */
      html.fcpt-easkin .listFUTItem.fcpt-has-inline.fcpt-bargain,html.fcpt-easkin .listFUTItem.fcpt-has-inline.fcpt-good{box-shadow:inset 4px 0 0 #3dd68c,0 4px 14px rgba(0,0,0,.25) !important}
      html.fcpt-easkin .listFUTItem.fcpt-has-inline.fcpt-bad{box-shadow:inset 4px 0 0 #e05252,0 4px 14px rgba(0,0,0,.25) !important}
      html.fcpt-easkin .listFUTItem.fcpt-has-inline.fcpt-meh{box-shadow:inset 4px 0 0 #8a8678,0 4px 14px rgba(0,0,0,.25) !important}
      html.fcpt-easkin .listFUTItem.fcpt-has-inline.fcpt-watchhit{box-shadow:inset 4px 0 0 #f0bf2e,0 4px 14px rgba(0,0,0,.25) !important}
      html.fcpt-easkin .listFUTItem.fcpt-has-inline:hover{transform:translateX(2px)}
      html:root.fcpt-easkin .listFUTItem.fcpt-has-inline.selected{background:linear-gradient(90deg,rgba(240,191,46,.13),rgba(240,191,46,.04)),var(--t2,#202226) !important}
      /* EAs Preisangaben in der Zeile: kleine graue Beschriftung, kräftige Zahl */
      html.fcpt-easkin .listFUTItem .auction .label,html.fcpt-easkin .listFUTItem .auctionValue .label,html.fcpt-easkin .listFUTItem .auctionStartPrice .label{font-size:10.5px !important;text-transform:uppercase;letter-spacing:.06em;color:#8f8b80 !important}
      html.fcpt-easkin .listFUTItem .auction .value,html.fcpt-easkin .listFUTItem .auctionValue .value,html.fcpt-easkin .listFUTItem .auctionStartPrice .value{font-weight:700 !important;color:#f4f1e8 !important}
      html.fcpt-easkin .listFUTItem .name{font-size:1.05em !important}
      /* Detail-Bereich rechts und „Nächste“-Leiste */
      html.fcpt-easkin .DetailPanel,html.fcpt-easkin .ut-navigation-container-view--content .DetailView,html.fcpt-easkin .ut-item-details-view{background:var(--t1,#18191c) !important;border:1px solid var(--tb,#3a3420) !important;border-radius:12px !important}
      html.fcpt-easkin .pagingContainer,html.fcpt-easkin .ut-pagination-control,html.fcpt-easkin .pagination{background:var(--t1,#18191c) !important;border:1px solid var(--tb,#3a3420) !important;border-radius:10px !important;box-shadow:0 -6px 18px rgba(0,0,0,.35)}
      html.fcpt-easkin .pagingContainer button,html.fcpt-easkin .pagination button{color:#f0bf2e !important;font-weight:700 !important}
      @media (max-width:700px){html.fcpt-easkin .SearchResults .listFUTItem,html.fcpt-easkin .ut-market-search-results-view .listFUTItem,html.fcpt-easkin .ut-search-results-view .listFUTItem{zoom:.92}}
      html.fcpt-easkin .fcpt-navbtn .fcpt-navic{clip-path:polygon(50% 0,100% 14%,100% 60%,50% 100%,0 60%,0 14%);border-radius:0;height:30px}
    `);

    // ---------- Verein → Spieler: kompakte Liste, mehrere Spalten (nur Optik) ----------
    if (settings.clubCompact === undefined) settings.clubCompact = true;
    GM_addStyle(`
      html.fcpt-clubc .fcpt-clubl{display:grid !important;grid-template-columns:repeat(auto-fill,minmax(310px,1fr));gap:6px;padding:8px !important;align-content:start}
      html.fcpt-clubc .fcpt-clubl>.listFUTItem{zoom:.8;margin:0 !important;border:1px solid #23262e !important;border-radius:8px !important;overflow:hidden;background-color:#0e0f12 !important;transition:border-color .12s,background-color .12s}
      html.fcpt-clubc .fcpt-clubl>.listFUTItem:nth-child(even){background-color:#121317 !important}
      html.fcpt-clubc .fcpt-clubl>.listFUTItem:hover{border-color:#8a6d1c !important}
      html.fcpt-clubc .fcpt-clubl>.listFUTItem.selected{border-color:#f0bf2e !important;background-color:#17150d !important;box-shadow:inset 3px 0 0 #f0bf2e !important}
      html.fcpt-clubc .fcpt-clubl>.listFUTItem .rowContent{padding-top:4px !important;padding-bottom:4px !important;min-height:0 !important}
      html.fcpt-clubc .fcpt-clubl>.listFUTItem .name{font-weight:700 !important}
      html.fcpt-clubc .fcpt-clubl>.listFUTItem .rating{color:#f0bf2e !important;font-weight:800 !important}
      @media (max-width:700px){
        html.fcpt-clubc .fcpt-clubl{grid-template-columns:repeat(2,minmax(0,1fr));gap:5px;padding:5px !important}
        html.fcpt-clubc .fcpt-clubl>.listFUTItem{zoom:.56;border-radius:12px !important}
        html.fcpt-clubc .fcpt-clubl>.listFUTItem .fcpt-inline{font-size:15px !important;flex-wrap:wrap}
      }
      html.fcpt-easkin .ut-fifa-header-view,html.fcpt-easkin .ut-app-header{background:linear-gradient(180deg,#141414,#060708) !important}
    `);
    const CLUB_RX = /(spieler|players|profis|verein|club)/i, NOT_CLUB = /(transfer|sbc|markt|market|aufgabe|challenge)/i;
    function markClubList() {
      const de = document.documentElement;
      de.classList.toggle('fcpt-clubc', settings.clubCompact !== false);
      if (settings.clubCompact === false) return;
      let lists = [...document.querySelectorAll('.ut-club-search-results-view ul, .ut-club-items-view ul, [class*="club-search-results"] ul')];
      if (!lists.length) {
        const t = document.querySelector('.ut-navigation-bar-view h1, .ut-navigation-bar-view .title, h1.title');
        const tt = t ? (t.textContent || '').trim() : '';
        if (CLUB_RX.test(tt) && !NOT_CLUB.test(tt)) lists = [...new Set([...document.querySelectorAll('.listFUTItem')].map((li) => li.parentElement).filter((u) => u && !u.closest('#fcpt-panel')))];
      }
      document.querySelectorAll('.fcpt-clubl').forEach((u) => { if (!lists.includes(u)) u.classList.remove('fcpt-clubl'); });
      lists.forEach((u) => { if (u.querySelector(':scope > .listFUTItem')) u.classList.add('fcpt-clubl'); });
    }
    setInterval(() => { try { markClubList(); } catch (e) { /* */ } }, 800);
    // ---------- SBC-Übersicht kompakt: kleinere Kacheln, am PC mehrere Spalten (nur Optik) ----------
    if (settings.sbcCompact === undefined) settings.sbcCompact = true;
    if (settings.sbcSize === undefined) settings.sbcSize = 'xs';   // m | s | xs
    const SBCZ = { m: [0.78, 0.66], s: [0.68, 0.56], xs: [0.58, 0.47] };
    GM_addStyle(`
      html.fcpt-sbcc .fcpt-sbcg{display:grid !important;grid-template-columns:repeat(auto-fill,minmax(var(--fcpt-sbcw,330px),1fr));gap:10px !important;align-items:start;align-content:start}
      html.fcpt-sbcc .fcpt-sbct{zoom:var(--fcpt-sbcz,.78);margin:0 !important;width:auto !important;max-width:none !important}
      @media (max-width:700px){
        html.fcpt-sbcc .fcpt-sbcg{grid-template-columns:1fr;gap:6px !important}
        html.fcpt-sbcc .fcpt-sbct{zoom:var(--fcpt-sbczm,.66)}
      }
    `);
    function markSbc() {
      const de = document.documentElement;
      de.classList.toggle('fcpt-sbcc', settings.sbcCompact !== false);
      const z = SBCZ[settings.sbcSize] || SBCZ.s;
      de.style.setProperty('--fcpt-sbcz', z[0]); de.style.setProperty('--fcpt-sbczm', z[1]); de.style.setProperty('--fcpt-sbcw', Math.round(420 * z[0]) + 'px');
      const old = [...document.querySelectorAll('.fcpt-sbct')];
      if (settings.sbcCompact === false) return;
      let tiles = [...document.querySelectorAll('[class*="sbc-set-tile"],[class*="sbc-challenge-tile"],[class*="SBCSet"],[class*="sbcSet"]')].filter((el) => !el.closest('#fcpt-panel'));
      tiles = tiles.filter((el) => !tiles.some((o) => o !== el && o.contains(el)));
      if (tiles.length < 2) {
        // Rückfall: Kacheln an „Ablauf in“ / „wiederholbar“ erkennen
        const t = document.querySelector('.ut-navigation-bar-view h1, .ut-navigation-bar-view .title, h1.title');
        if (!t || !/sbc|aufgaben|challenge/i.test(t.textContent || '')) { old.forEach((x) => x.classList.remove('fcpt-sbct')); return; }
        const marks = [...document.querySelectorAll('.ut-root-view *')].filter((el) => !el.children.length && /Ablauf in|wiederholbar|Expires in|repeatable/i.test(el.textContent || ''));
        const cnt = new Map();
        for (const m of marks) {
          let a = m;
          while (a && a.parentElement && a.parentElement !== document.body) {
            const par = a.parentElement;
            const sib = [...par.children].filter((c) => marks.some((x) => c.contains(x)));
            if (sib.length >= 3) { cnt.set(a, par); break; }
            a = par;
          }
        }
        tiles = [...cnt.keys()];
      }
      old.forEach((x) => { if (!tiles.includes(x)) x.classList.remove('fcpt-sbct'); });
      document.querySelectorAll('.fcpt-sbcg').forEach((g) => { if (!tiles.some((x) => x.parentElement === g)) g.classList.remove('fcpt-sbcg'); });
      tiles.forEach((x) => { x.classList.add('fcpt-sbct'); if (x.parentElement) x.parentElement.classList.add('fcpt-sbcg'); });
    }
    setInterval(() => { try { markSbc(); } catch (e) { /* */ } }, 1000);

    // ---------- EA-Layout „Manager“: wie Manager-Spiele – Menü links mit großen Symbolen, goldene Rahmen,
    // Wappen + Belegungsbalken in der Kopfzeile, Hintergrund mit Goldschlieren. Nur Optik/Anordnung.
    if (settings.eaLayout === undefined) settings.eaLayout = true;
    const RAILW = 66;
    if (settings.eaRailMobile === undefined) settings.eaRailMobile = true;
    GM_addStyle(`
      html:root.fcpt-ufmx.fcpt-easkin,html:root.fcpt-ufmx.fcpt-easkin body{background:linear-gradient(118deg,transparent 0 34%,rgba(212,165,33,.10) 36%,transparent 41%,transparent 63%,rgba(212,165,33,.07) 65%,transparent 69%),radial-gradient(1100px 600px at 25% -5%,rgba(255,255,255,.07),transparent 60%),linear-gradient(180deg,#1d1e21,#0a0a0b) fixed !important}
      html:root.fcpt-ufmx.fcpt-easkin .ut-root-view,html:root.fcpt-ufmx.fcpt-easkin .ut-content,html:root.fcpt-ufmx.fcpt-easkin .ut-content-container,html:root.fcpt-ufmx.fcpt-easkin .ut-navigation-container-view,html:root.fcpt-ufmx.fcpt-easkin .ut-split-view{background:transparent !important}
      /* Menü: große helle Symbole, schmale Großschrift, aktiver Punkt dunkel abgesetzt + gold */
      html:root.fcpt-ufmx.fcpt-easkin .ut-tab-bar{background:linear-gradient(90deg,#0b0b0c,#161618) !important;border:0 !important;border-right:2px solid #2d2a20 !important;box-shadow:6px 0 24px rgba(0,0,0,.45)}
      html:root.fcpt-ufmx.fcpt-easkin .ut-tab-bar-item{font-family:'Barlow Condensed','Arial Narrow',sans-serif !important;font-weight:700 !important;font-style:normal !important;letter-spacing:.05em !important;color:#dcd8cc !important;text-shadow:0 2px 0 rgba(0,0,0,.6)}
      html:root.fcpt-ufmx.fcpt-easkin .ut-tab-bar-item::before{color:#f3f1ea !important;filter:drop-shadow(0 3px 0 rgba(0,0,0,.55))}
      html:root.fcpt-ufmx.fcpt-easkin .ut-tab-bar-item.selected,html:root.fcpt-ufmx.fcpt-easkin .ut-tab-bar-item.fcpt-on{background:linear-gradient(180deg,#24221b,#17160f) !important;color:#f0bf2e !important;box-shadow:inset 0 1px 0 #4a4128,inset 0 -1px 0 #4a4128 !important;border-radius:0 !important}
      html:root.fcpt-ufmx.fcpt-easkin .ut-tab-bar-item.selected::before,html:root.fcpt-ufmx.fcpt-easkin .ut-tab-bar-item.fcpt-on::before{color:#f0bf2e !important;filter:drop-shadow(0 0 10px rgba(240,191,46,.45)) drop-shadow(0 3px 0 rgba(0,0,0,.55))}
      /* Menü links am Handy */
      html.fcpt-vrail .ut-tab-bar{position:fixed !important;left:0 !important;right:auto !important;top:var(--fcpt-rt,0px) !important;bottom:0 !important;width:${RAILW}px !important;height:auto !important;flex-direction:column !important;justify-content:flex-start !important;align-items:stretch !important;overflow-y:auto !important;overflow-x:hidden !important;z-index:60 !important;padding:6px 0 calc(env(safe-area-inset-bottom,0px) + 6px) !important}
      html.fcpt-vrail .ut-tab-bar-item{flex:none !important;width:100% !important;max-width:none !important;min-width:0 !important;min-height:66px !important;display:flex !important;flex-direction:column !important;align-items:center !important;justify-content:center !important;gap:4px;font-size:8.5px !important;letter-spacing:0 !important;padding:6px 2px !important;white-space:nowrap !important;overflow:hidden !important;text-overflow:ellipsis !important;text-align:center;border-bottom:1px solid rgba(255,255,255,.04) !important}
      html.fcpt-vrail .ut-tab-bar-item::before{font-size:25px !important;line-height:1 !important;margin:0 !important}
      html.fcpt-vrail .ut-tab-bar-item *{font-size:inherit !important;max-width:100% !important;overflow:hidden !important;text-overflow:ellipsis !important;white-space:nowrap !important}
      html.fcpt-vrail .ut-tab-bar-item svg,html.fcpt-vrail .ut-tab-bar-item img{width:26px !important;height:26px !important}
      html.fcpt-vrail .fcpt-navbtn .fcpt-navic{width:28px;height:33px;font-size:10px}
      html.fcpt-vrail .fcpt-navbtn .fcpt-nl-l{display:none}
      /* Kopfzeile: Wappen vor dem Titel, Münzen als Kästen, Belegungsbalken */
      html:root.fcpt-ufmx.fcpt-easkin .ut-navigation-bar-view{background:linear-gradient(180deg,rgba(40,40,44,.92),rgba(14,14,16,.92)) !important;border-bottom:1px solid #3a3420 !important;position:relative;padding-bottom:12px !important;box-sizing:content-box}
      html:root.fcpt-ufmx.fcpt-easkin .ut-navigation-bar-view h1,html:root.fcpt-ufmx.fcpt-easkin .ut-navigation-bar-view .title{font-family:'Barlow Condensed','Arial Narrow',sans-serif !important;font-style:normal !important;font-weight:800 !important;letter-spacing:.04em !important;color:#f6f4ee !important;display:inline-flex !important;align-items:center;gap:10px}
      html:root.fcpt-ufmx.fcpt-easkin .ut-navigation-bar-view h1::before,html:root.fcpt-ufmx.fcpt-easkin .ut-navigation-bar-view .title::before{content:'';flex:none;width:30px;height:36px;background:url("__SHIELD__") center/contain no-repeat;filter:drop-shadow(0 2px 4px rgba(0,0,0,.6))}
      html:root.fcpt-ufmx.fcpt-easkin .fcpt-hud{position:absolute;left:50%;bottom:3px;transform:translateX(-50%);display:flex;align-items:center;gap:6px;font:700 10px 'Barlow Condensed','Arial Narrow',sans-serif;letter-spacing:.08em;color:#cfc8b2;pointer-events:none;white-space:nowrap}
      html:root.fcpt-ufmx.fcpt-easkin .fcpt-hud i{display:block;width:110px;height:5px;border-radius:3px;background:#2a271d;overflow:hidden;box-shadow:inset 0 0 0 1px #3a3420}
      html:root.fcpt-ufmx.fcpt-easkin .fcpt-hud i b{display:block;height:100%;background:linear-gradient(90deg,#b8860b,#f0bf2e,#ffe58a)}
      html:root.fcpt-ufmx.fcpt-easkin .view-navbar-currency>*,html:root.fcpt-ufmx.fcpt-easkin .view-navbar-currency-coins,html:root.fcpt-ufmx.fcpt-easkin .view-navbar-currency-points{background:linear-gradient(180deg,#1c1c1f,#0d0d0e) !important;border:1px solid #3a3420 !important;border-radius:6px !important;padding:2px 8px !important;box-shadow:0 3px 8px rgba(0,0,0,.4);font-family:'Barlow Condensed','Arial Narrow',sans-serif !important;font-weight:700 !important}
      /* Kacheln: dünner Goldrahmen, eckig, Lichtschlieren, große schmale Großschrift */
      html:root.fcpt-ufmx.fcpt-easkin .tile,html:root.fcpt-ufmx.fcpt-easkin .ut-tile-view{background-color:#141416 !important;border:2px solid #a8873a !important;border-radius:3px !important;box-shadow:inset 0 0 0 1px rgba(0,0,0,.7),0 0 0 1px #2c2717,0 14px 30px rgba(0,0,0,.55) !important}
      html:root.fcpt-ufmx.fcpt-easkin .tile::after,html:root.fcpt-ufmx.fcpt-easkin .ut-tile-view::after{border-radius:0;background:linear-gradient(118deg,transparent 30%,rgba(255,240,200,.10) 38%,transparent 46%),radial-gradient(90% 60% at 80% 10%,rgba(212,165,33,.20),transparent 60%),linear-gradient(0deg,rgba(0,0,0,.55),transparent 45%)}
      html:root.fcpt-ufmx.fcpt-easkin .tile header,html:root.fcpt-ufmx.fcpt-easkin .tile .tileHeader,html:root.fcpt-ufmx.fcpt-easkin .ut-tile-view h1{position:relative;z-index:2}
      html:root.fcpt-ufmx.fcpt-easkin .tile .tileHeader,html:root.fcpt-ufmx.fcpt-easkin .tile header h1,html:root.fcpt-ufmx.fcpt-easkin .ut-tile-view h1{font-family:'Barlow Condensed','Arial Narrow',sans-serif !important;font-style:normal !important;font-weight:800 !important;letter-spacing:.01em !important;color:#f6f4ee !important;font-size:1.35em !important;line-height:1.08 !important;overflow-wrap:normal !important;word-break:normal !important;hyphens:none !important;text-shadow:0 3px 0 rgba(0,0,0,.55),0 0 18px rgba(0,0,0,.6) !important}
      html:root.fcpt-ufmx.fcpt-easkin .tile img,html:root.fcpt-ufmx.fcpt-easkin .ut-tile-view img,html:root.fcpt-ufmx.fcpt-easkin .tile svg{filter:drop-shadow(0 8px 0 rgba(0,0,0,.35)) drop-shadow(0 0 22px rgba(240,191,46,.25))}
      html:root.fcpt-ufmx.fcpt-easkin .listFUTItem{border-radius:3px !important}
      /* Handy: Platz sparen – kein Balken unter dem Titel, kleineres Wappen, Kacheltitel kleiner */
      @media (max-width:700px){
        html:root.fcpt-ufmx.fcpt-easkin .fcpt-hud{display:none !important}
        html:root.fcpt-ufmx.fcpt-easkin .ut-navigation-bar-view{padding-bottom:0 !important}
        html:root.fcpt-ufmx.fcpt-easkin .ut-navigation-bar-view h1::before,html:root.fcpt-ufmx.fcpt-easkin .ut-navigation-bar-view .title::before{width:22px;height:26px}
        html:root.fcpt-ufmx.fcpt-easkin .ut-navigation-bar-view h1,html:root.fcpt-ufmx.fcpt-easkin .ut-navigation-bar-view .title{gap:6px;font-size:1em !important;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
        html:root.fcpt-ufmx.fcpt-easkin .tile .tileHeader,html:root.fcpt-ufmx.fcpt-easkin .tile header h1,html:root.fcpt-ufmx.fcpt-easkin .ut-tile-view h1{font-size:1.05em !important;line-height:1.1 !important}
        html:root.fcpt-ufmx.fcpt-easkin .tile,html:root.fcpt-ufmx.fcpt-easkin .ut-tile-view{border-width:1px !important}
        html:root.fcpt-ufmx.fcpt-easkin .view-navbar-currency>*,html:root.fcpt-ufmx.fcpt-easkin .view-navbar-currency-coins,html:root.fcpt-ufmx.fcpt-easkin .view-navbar-currency-points{padding:1px 6px !important}
      }
      html:root.fcpt-ufmx.fcpt-easkin .ut-section-header-view,html:root.fcpt-ufmx.fcpt-easkin .section-header{font-family:'Barlow Condensed','Arial Narrow',sans-serif !important;font-style:normal !important;background:linear-gradient(90deg,rgba(212,165,33,.16),transparent 70%) !important;border-left:3px solid #f0bf2e !important}
    `.replace('__SHIELD__', "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 34 40'%3E%3Cdefs%3E%3ClinearGradient id='g' x1='0' y1='0' x2='1' y2='1'%3E%3Cstop offset='0' stop-color='%23ffe58a'/%3E%3Cstop offset='.5' stop-color='%23f0bf2e'/%3E%3Cstop offset='1' stop-color='%239a6a00'/%3E%3C/linearGradient%3E%3C/defs%3E%3Cpath d='M17 1l15 5v13c0 10-7 17-15 20C9 36 2 29 2 19V6z' fill='url(%23g)'/%3E%3Cpath d='M17 5l11 3.6V19c0 7.6-5 13-11 15.6C11 32 6 26.6 6 19V8.6z' fill='%230b0b0c'/%3E%3Ctext x='17' y='24' text-anchor='middle' font-family='Arial' font-weight='800' font-style='italic' font-size='13' fill='%23f0bf2e'%3E27%3C/text%3E%3C/svg%3E"));
    const shifted = new Map();   // Element -> ursprüngliche Inline-Styles
    function unshift() { shifted.forEach((v, el) => { el.style.marginLeft = v.ml; el.style.width = v.w; el.style.left = v.l; }); shifted.clear(); }
    function layoutEa() {
      const de = document.documentElement;
      const on = de.classList.contains('fcpt-easkin') && settings.eaLayout !== false;
      de.classList.toggle('fcpt-ufmx', on);
      const n = eaNav && eaNav();
      const mobile = W.innerWidth < 1024;
      let wantRail = on && mobile && !!n && settings.eaRailMobile !== false;
      if (wantRail && !de.classList.contains('fcpt-vrail')) {
        // nur wenn die Leiste wirklich unten liegt (sonst ist sie schon links)
        const r = n.getBoundingClientRect();
        if (!(r.top > W.innerHeight / 2 && r.width > r.height)) wantRail = false;
      }
      de.classList.toggle('fcpt-vrail', wantRail);
      if (!wantRail) { if (shifted.size) unshift(); }
      else {
        const nbv = document.querySelector('.ut-navigation-bar-view');
        const hd = document.querySelector('.ut-fifa-header-view');
        const rt = nbv ? Math.max(0, Math.round(nbv.getBoundingClientRect().top)) : hd ? Math.max(0, Math.round(hd.getBoundingClientRect().bottom)) : 0;
        de.style.setProperty('--fcpt-rt', rt + 'px');
        const host = n.parentElement;
        if (host) for (const el of host.children) {
          if (el === n || el.id === 'fcpt-panel' || el.id === 'fcpt-btn' || shifted.has(el)) continue;
          const cs = getComputedStyle(el);
          if (cs.display === 'none') continue;
          const r = el.getBoundingClientRect();
          if (r.bottom <= rt + 2) continue;   // EA-Banner oben bleibt volle Breite
          shifted.set(el, { ml: el.style.marginLeft, w: el.style.width, l: el.style.left });
          if (cs.position === 'absolute' || cs.position === 'fixed') el.style.left = (parseFloat(cs.left) || 0) + RAILW + 'px';
          else { el.style.marginLeft = RAILW + 'px'; el.style.width = `calc(100% - ${RAILW}px)`; }
        }
      }
      // Belegungsbalken in EAs Kopfzeile
      const nb = document.querySelector('.ut-navigation-bar-view');
      if (on && nb) {
        let h = nb.querySelector('.fcpt-hud');
        if (!h) { h = document.createElement('div'); h.className = 'fcpt-hud'; h.innerHTML = '<span>TRANSFERLISTE</span><i><b></b></i><em></em>'; nb.appendChild(h); }
        const c = items.length;
        h.style.display = c ? 'flex' : 'none';
        h.querySelector('b').style.width = Math.min(100, c) + '%';
        h.querySelector('em').textContent = `${c}/100`;
      } else document.querySelectorAll('.fcpt-hud').forEach((x) => x.remove());
      try { if (typeof placeFill === 'function' && document.documentElement.classList.contains('fcpt-fill')) placeFill(); } catch (e) { /* */ }
    }
    setInterval(() => { try { layoutEa(); } catch (e) { /* */ } }, 1000);
    W.addEventListener('resize', () => { try { unshift(); document.documentElement.classList.remove('fcpt-vrail'); layoutEa(); } catch (e) { /* */ } });
    // ---------- EA-Farben umschreiben: liest EAs eigene Stylesheets und ersetzt Blautöne durch Schwarz/Gold,
    // verkleinert Schriftgrößen. Zustände (Hover, Ausgewählt) bleiben erhalten, weil die Regeln selbst angepasst werden.
    if (settings.eaFont === undefined) settings.eaFont = 0.9;
    const EASK = (() => {
      const changed = [];            // [style, prop, alterWert, Priorität]
      let done = new WeakSet();
      const SKIP = /rare|rarity|item-?view|ut-item|\.item\b|card|pack|player-?pic|playeroverview|special|badge|crest|flag|fcpt|evolution|chemistry/i;
      const CRX = /#[0-9a-f]{3,8}\b|rgba?\([^)]*\)|hsla?\([^)]*\)/gi;
      const COLP = /^(background|background-color|background-image|border(-top|-right|-bottom|-left)?-color|outline-color|box-shadow|color|--.*)$/;
      function rgba(c) {
        c = c.trim().toLowerCase();
        if (c[0] === '#') {
          let h = c.slice(1);
          if (h.length === 3 || h.length === 4) h = h.split('').map((x) => x + x).join('');
          if (h.length !== 6 && h.length !== 8) return null;
          return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16), h.length === 8 ? parseInt(h.slice(6, 8), 16) / 255 : 1];
        }
        const n = c.match(/[\d.]+%?/g);
        if (!n || n.length < 3) return null;
        const v = n.map((x) => parseFloat(x));
        if (c.startsWith('hsl')) {
          const h = v[0] / 360, sat = v[1] / 100, l = v[2] / 100;
          const q = l < 0.5 ? l * (1 + sat) : l + sat - l * sat, pp = 2 * l - q;
          const f = (t) => { t = (t + 1) % 1; return t < 1 / 6 ? pp + (q - pp) * 6 * t : t < 0.5 ? q : t < 2 / 3 ? pp + (q - pp) * (2 / 3 - t) * 6 : pp; };
          return [f(h + 1 / 3) * 255, f(h) * 255, f(h - 1 / 3) * 255, n[3] != null ? (n[3].endsWith('%') ? v[3] / 100 : v[3]) : 1];
        }
        return [v[0], v[1], v[2], n[3] != null ? (n[3].endsWith('%') ? v[3] / 100 : v[3]) : 1];
      }
      function hsl(r, g, b) {
        r /= 255; g /= 255; b /= 255;
        const mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2, d = mx - mn;
        if (!d) return [0, 0, l];
        const sat = l > 0.5 ? d / (2 - mx - mn) : d / (mx + mn);
        let h = mx === r ? (g - b) / d + (g < b ? 6 : 0) : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
        return [h * 60, sat, l];
      }
      const out = (h, sat, l, a) => `hsla(${Math.round(h)}, ${Math.round(sat * 100)}%, ${Math.round(l * 1000) / 10}%, ${Math.round(a * 1000) / 1000})`;
      const toneL = (l) => (settings.uiTone === 'light' ? 0.17 + l * 0.55 : settings.uiTone === 'mid' ? 0.1 + l * 0.55 : l * 0.6);
      // Tool-eigene Styles: nur dunkle Blau-Flächen/Rahmen -> Graphit (Akzentfarben mit Bedeutung bleiben)
      function mapTool(c, textProp) {
        if (textProp) return null;
        const v = rgba(c); if (!v) return null;
        const [h, sat, l] = hsl(v[0], v[1], v[2]);
        if (!(h >= 195 && h <= 260 && sat >= 0.1 && l < 0.36)) return null;
        return out(225, 0.06, Math.min(0.42, toneL(l) + (l > 0.16 ? 0.04 : 0)), v[3]);
      }
      function mapColor(c, textProp) {
        const v = rgba(c); if (!v) return null;
        const [h, sat, l] = hsl(v[0], v[1], v[2]);
        const blue = h >= 185 && h <= 268 && sat >= 0.12, teal = h >= 140 && h < 185 && sat >= 0.35 && l >= 0.3;
        if (!blue && !teal) return null;
        const accent = sat >= 0.5 && l >= 0.4 && l <= 0.8;
        if (textProp) return sat >= 0.6 && l >= 0.4 && l <= 0.7 ? out(44, 0.86, 0.56, v[3]) : blue && l >= 0.55 ? out(220, 0.08, Math.max(l, 0.72), v[3]) : null;
        if (accent) return out(44, 0.86, 0.56, v[3]);
        if (!blue) return null;
        if (l < 0.6) return out(225, 0.07, toneL(l), v[3]);
        return out(220, 0.08, l, v[3]);
      }
      const TOOL_SKIP = /ovr|c-badge|\.ih-o|rare|gold|silver|bronze|kc-r|fcpt-tone|ufm|easkin|fcpt-fill \.d-t\.|\.d-t\.(gold|pink|violet|teal|orange|purple|blue|green)/i;
      let toolMode = false;
      function fixRule(rule) {
        const st = rule.style; if (!st) return;
        const sel = rule.selectorText || '';
        if (toolMode ? TOOL_SKIP.test(sel) : SKIP.test(sel)) return;
        for (let i = 0; i < st.length; i++) {
          const prop = st[i];
          const val = st.getPropertyValue(prop); if (!val) continue;
          const prio = st.getPropertyPriority(prop);
          let nv = null;
          if (COLP.test(prop)) {
            let hit = false;
            const r = val.replace(CRX, (m) => { const x = (toolMode ? mapTool : mapColor)(m, prop === 'color'); if (x) { hit = true; return x; } return m; });
            if (hit) nv = r;
          } else if (!toolMode && prop === 'font-size' && settings.eaFont !== 1) {
            const m = val.trim().match(/^([\d.]+)(px|rem)$/);
            if (m) nv = `${Math.round(parseFloat(m[1]) * settings.eaFont * 100) / 100}${m[2]}`;
          }
          if (nv && nv !== val) { changed.push([st, prop, val, prio]); st.setProperty(prop, nv, prio); }
        }
      }
      function walk(list) {
        for (const rule of list) {
          try {
            if (rule.cssRules && !rule.style) walk(rule.cssRules);     // @media / @supports
            else if (rule.style && rule.type !== 7) fixRule(rule);       // keine @keyframes
          } catch (e) { /* */ }
        }
      }
      function scan() {
        const eaOn = document.documentElement.classList.contains('fcpt-easkin'), toolOn = settings.ufm !== false;
        for (const sh of document.styleSheets) {
          if (done.has(sh)) continue;
          done.add(sh);
          try {
            const own = sh.ownerNode;
            const mine = !!(own && (((own.id || '').startsWith('fcpt')) || (own.textContent && own.textContent.includes('fcpt-'))));
            if (mine ? !toolOn : !eaOn) continue;
            toolMode = mine;
            walk(sh.cssRules);
          } catch (e) { /* fremde Domain – nicht lesbar */ } finally { toolMode = false; }
        }
      }
      function reset() {
        for (let i = changed.length - 1; i >= 0; i--) { const [st, p, v, pr] = changed[i]; try { st.setProperty(p, v, pr); } catch (e) { /* */ } }
        changed.length = 0; done = new WeakSet();
      }
      setInterval(() => { try { scan(); } catch (e) { /* */ } }, 2000);
      return { scan, reset, count: () => changed.length };
    })();

    // ---------- Helligkeit des Stadion-Designs (Dunkel / Mittel / Hell) ----------
    if (settings.uiTone === undefined) settings.uiTone = 'mid';
    GM_addStyle(`
      html.fcpt-tone-mid{--t0:#1b1c20;--t1:#222328;--t2:#2a2b31;--t3:#33353b;--tb:#3f3b2c;--tx:#f4f1e8;--tx2:#c9c4b6}
      html.fcpt-tone-light{--t0:#2c2e34;--t1:#35373e;--t2:#3e4048;--t3:#484b53;--tb:#5a5440;--tx:#fbf9f3;--tx2:#dcd7ca}
      html[class*="fcpt-tone-"] #fcpt-panel.ufm,html[class*="fcpt-tone-"] #fcpt-panel.ufm .fcpt-body{background:var(--t0) !important}
      html[class*="fcpt-tone-"] #fcpt-panel.ufm{--bg:var(--t0);--bg2:var(--t1);--bg3:var(--t2);--line:var(--tb);--ink2:var(--tx2)}
      html[class*="fcpt-tone-"] #fcpt-panel.ufm .fcpt-head{background:linear-gradient(180deg,var(--t2),var(--t0)) !important;border-color:var(--tb) !important}
      html[class*="fcpt-tone-"] #fcpt-panel.ufm .fcpt-rail{background:linear-gradient(180deg,var(--t1),var(--t0)) !important;border-color:var(--tb) !important}
      html[class*="fcpt-tone-"] #fcpt-panel.ufm .d-t,html[class*="fcpt-tone-"] #fcpt-panel.ufm .d-c,html[class*="fcpt-tone-"] #fcpt-panel.ufm .fcpt-sgroup{background:linear-gradient(180deg,var(--t2),var(--t1)) !important;border-color:var(--tb) !important}
      html[class*="fcpt-tone-"] #fcpt-panel.ufm .u-bdg button,html[class*="fcpt-tone-"] #fcpt-panel.ufm .fcpt-icons .ic,html[class*="fcpt-tone-"] #fcpt-panel.ufm .fcpt-qs>*{background:var(--t2) !important;border-color:var(--tb) !important}
      html[class*="fcpt-tone-"] #fcpt-panel.ufm .u-tile{border-color:var(--tb)}
      html[class*="fcpt-tone-"] #fcpt-panel.ufm .u-tile::after{background:linear-gradient(115deg,transparent 35%,rgba(255,255,255,.09) 45%,transparent 55%),linear-gradient(0deg,rgba(0,0,0,.55) 0%,rgba(0,0,0,.05) 60%,transparent 100%)}
      html[class*="fcpt-tone-"].fcpt-easkin,html[class*="fcpt-tone-"].fcpt-easkin body,html[class*="fcpt-tone-"].fcpt-easkin .ut-root-view,html[class*="fcpt-tone-"].fcpt-easkin .ut-content,html[class*="fcpt-tone-"].fcpt-easkin .ut-content-container,html[class*="fcpt-tone-"].fcpt-easkin .ut-navigation-container-view,html[class*="fcpt-tone-"].fcpt-easkin .ut-split-view{background-color:var(--t0) !important}
      html[class*="fcpt-tone-"].fcpt-easkin .ut-tab-bar,html[class*="fcpt-tone-"].fcpt-easkin nav[class*="tab-bar"]{background:linear-gradient(180deg,var(--t1),var(--t0)) !important;border-color:var(--tb) !important}
      html[class*="fcpt-tone-"].fcpt-easkin .ut-navigation-bar-view,html[class*="fcpt-tone-"].fcpt-easkin .ut-fifa-header-view,html[class*="fcpt-tone-"].fcpt-easkin .ut-app-header{background:linear-gradient(180deg,var(--t3),var(--t1)) !important;border-color:var(--tb) !important}
      html[class*="fcpt-tone-"].fcpt-easkin .listFUTItem{background-color:var(--t2) !important;border-color:var(--tb) !important}
      html[class*="fcpt-tone-"].fcpt-easkin .listFUTItem.selected{background-color:#4a4330 !important}
      html[class*="fcpt-tone-"].fcpt-easkin .ut-section-header-view,html[class*="fcpt-tone-"].fcpt-easkin .section-header{background:var(--t1) !important;border-color:var(--tb) !important}
      html[class*="fcpt-tone-"].fcpt-easkin .ut-pinned-list-container,html[class*="fcpt-tone-"].fcpt-easkin .ut-pinned-list,html[class*="fcpt-tone-"].fcpt-easkin .ut-quick-list-panel-view,html[class*="fcpt-tone-"].fcpt-easkin .ut-item-search-view,html[class*="fcpt-tone-"].fcpt-easkin .ut-club-search-filters-view,html[class*="fcpt-tone-"].fcpt-easkin .ut-search-filter-control,html[class*="fcpt-tone-"].fcpt-easkin .ut-navigation-container-view--content,html[class*="fcpt-tone-"].fcpt-easkin .ut-no-results-view,html[class*="fcpt-tone-"].fcpt-easkin .ea-dialog-view{background-color:var(--t1) !important;border-color:var(--tb) !important}
      html[class*="fcpt-tone-"].fcpt-easkin .tile,html[class*="fcpt-tone-"].fcpt-easkin .ut-tile-view{border-color:var(--tb) !important}
      html[class*="fcpt-tone-"].fcpt-clubc .fcpt-clubl>.listFUTItem{background-color:var(--t2) !important;border-color:var(--tb) !important}
      html[class*="fcpt-tone-"].fcpt-clubc .fcpt-clubl>.listFUTItem:nth-child(even){background-color:var(--t3) !important}
      html[class*="fcpt-tone-"].fcpt-clubc .fcpt-clubl>.listFUTItem.selected{background-color:#4a4330 !important}
    `);
    if (settings.btnSmall === undefined) settings.btnSmall = true;
    GM_addStyle(`
      html.fcpt-btnsm #fcpt-btn{width:30px !important;height:40px !important;font-size:10px !important;border-radius:10px 0 0 10px !important;opacity:.88;padding:0 !important}
      html.fcpt-btnsm #fcpt-snipebtn button{height:36px !important;min-width:64px !important;padding:0 12px !important;font-size:13px !important;border-radius:18px !important}
      html.fcpt-btnsm #fcpt-snipebtn button small{font-size:10.5px !important}
      html.fcpt-btnsm #fcpt-snipebtn .rb,html.fcpt-btnsm #fcpt-snipebtn .sb-st{font-size:11px !important}
      html.fcpt-btnsm #fcpt-panel .fcpt-bigbtn{min-height:36px !important;font-size:13.5px !important;padding:6px 14px !important;border-radius:9px !important}
      html.fcpt-btnsm #fcpt-panel .fcpt-smallbtn{font-size:11.5px !important;padding:3px 8px !important}
      html.fcpt-btnsm #fcpt-panel .h-btns button{min-height:36px !important;font-size:13.5px !important}
      html.fcpt-btnsm #fcpt-panel .by-a button{min-height:34px !important;font-size:13px !important;padding:4px 10px !important}
      html.fcpt-btnsm #fcpt-panel .fcpt-buy>.by-bar button,html.fcpt-btnsm #fcpt-panel .by-bar button{min-height:40px !important;font-size:15px !important}
      html.fcpt-btnsm.fcpt-easkin .btn-standard{min-height:0 !important}
      html.fcpt-btnsm.fcpt-easkin .btn-standard.call-to-action{font-size:.92em !important}
    `);
    function applyBtn() { document.documentElement.classList.toggle('fcpt-btnsm', settings.btnSmall !== false); }
    applyBtn();
    function applyTone() { const de = document.documentElement; de.classList.remove('fcpt-tone-mid', 'fcpt-tone-light'); if (settings.uiTone === 'mid' || settings.uiTone === 'light') de.classList.add('fcpt-tone-' + settings.uiTone); }
    applyTone();
    function applyEaSkin() { document.documentElement.classList.toggle('fcpt-easkin', settings.ufm !== false && settings.eaSkin !== false); try { EASK.reset(); EASK.scan(); } catch (e) { /* */ } }
    applyEaSkin();
    let fill = false, navBtn = null;
    const eaNav = () => document.querySelector('.ut-tab-bar') || document.querySelector('nav[class*="tab-bar"]');
    function placeFill() {
      const n = eaNav(); const r = n ? n.getBoundingClientRect() : null;
      let l = 0, b = 0;
      if (r && r.width && r.height) {
        if (r.height > r.width && r.left < 40) l = Math.round(r.right);              // Navigation links (PC)
        else if (r.top > W.innerHeight / 2) b = Math.round(W.innerHeight - r.top);   // Navigation unten (Handy)
      }
      document.documentElement.style.setProperty('--fcpt-fl', l + 'px');
      document.documentElement.style.setProperty('--fcpt-fb', b + 'px');
    }
    function setFill(on, o2 = {}) {
      fill = on;
      document.documentElement.classList.toggle('fcpt-fill', on);
      if (navBtn) navBtn.classList.toggle('fcpt-on', on);
      if (on) {
        placeFill();
        if (!panel.classList.contains('open')) { panel.classList.add('open'); if (!items.length) { try { refresh(); } catch (e) { /* */ } } }
        if (o2.home) go('home');
      } else if (!o2.keepOpen && panel.classList.contains('open')) panel.classList.remove('open');
      applyDock();
    }
    function injectNav() {
      const n = eaNav();
      if (!settings.embed) { if (navBtn) { navBtn.remove(); navBtn = null; } if (fill) setFill(false); return; }
      if (!n || (navBtn && n.contains(navBtn))) return;
      const ref = n.querySelector('.ut-tab-bar-item') || n.querySelector('button');
      navBtn = document.createElement('button');
      navBtn.type = 'button';
      navBtn.className = (ref ? ref.className.split(/\s+/).filter((c) => c && !/^icon-|selected|active/.test(c)).join(' ') : 'ut-tab-bar-item') + ' fcpt-navbtn';
      navBtn.innerHTML = '<span class="fcpt-navic">FC</span><span class="fcpt-navl"><span class="fcpt-nl-l">FC27 </span>Tool</span>';
      navBtn.title = 'FC27 Preis-Tool öffnen';
      navBtn.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); setFill(!fill, { home: true }); }, true);
      n.appendChild(navBtn);
      if (!n.__fcptNav) {
        n.__fcptNav = true;
        // anderer Menüpunkt von EA angetippt -> Tool schließen, EA-Seite zeigen
        n.addEventListener('click', (e) => { if (fill && navBtn && !navBtn.contains(e.target)) setFill(false); }, true);
      }
    }
    setInterval(injectNav, 1500); injectNav();
    W.addEventListener('resize', () => { if (fill) placeFill(); });
    // Panel über ✕ geschlossen -> Web-App-Modus beenden · Großansicht: Tool öffnet sich immer großflächig
    if (settings.bigView === undefined) settings.bigView = true;
    new MutationObserver(() => {
      const o = panel.classList.contains('open');
      if (fill && !o) setFill(false);
      else if (!fill && o && settings.bigView) setFill(true);
    }).observe(panel, { attributes: true, attributeFilter: ['class'] });
    const grip = document.createElement('div');
    grip.className = 'fcpt-resize';
    grip.title = 'Breite ziehen';
    panel.appendChild(grip);
    grip.addEventListener('mousedown', (e) => {
      e.preventDefault(); e.stopPropagation(); grip.classList.add('on');
      const mv = (ev) => { settings.panelW = Math.round(W.innerWidth - ev.clientX); applyWidth(); };
      const up = () => { grip.classList.remove('on'); W.removeEventListener('mousemove', mv); W.removeEventListener('mouseup', up); saveSettings(); try { W.dispatchEvent(new Event('resize')); } catch (er) { /* */ } };
      W.addEventListener('mousemove', mv); W.addEventListener('mouseup', up);
    });
    W.addEventListener('resize', () => { if (!applyDock.inner) { applyDock.inner = true; applyWidth(); applyDock.inner = false; } });
    applyWidth();

    // Schwebende Knöpfe ausblenden, solange das Panel offen ist (sie lagen über der Leiste)
    const syncBtns = () => {
      const o = panel.classList.contains('open');
      btn.style.display = o ? 'none' : '';
      document.documentElement.classList.toggle('fcpt-open', o);
      applyDock();
      const sb = document.getElementById('fcpt-sbcbtn');
      if (sb) sb.style.visibility = o ? 'hidden' : '';
    };
    new MutationObserver(syncBtns).observe(panel, { attributes: true, attributeFilter: ['class'] });
    setMini(settings.uiMini);
    markRail('list');
    quick();
    // ---------- Festpreise + „Alle einstellen“ (ein Klick von dir, dann nacheinander) ----------
    const LIST = (() => {
      if (!settings.listPresets || typeof settings.listPresets !== 'object') settings.listPresets = {};
      if (settings.listDuration === undefined) settings.listDuration = 3600;
      if (settings.listFallback === undefined) settings.listFallback = false;
      if (settings.listAllowLoss === undefined) settings.listAllowLoss = false;
      // Festpreis unter „ohne Verlust“: 'be' = zum Ohne-Verlust-Preis einstellen, 'skip' = überspringen, 'allow' = trotzdem Festpreis
      if (settings.listLossMode === undefined) settings.listLossMode = settings.listAllowLoss ? 'allow' : 'be';
      if (settings.relistMode === undefined) settings.relistMode = 'market';   // 'market' | 'cut' | 'same'
      if (settings.relistCut === undefined) settings.relistCut = 1;            // Preisstufen günstiger
      if (settings.relistFloor === undefined) settings.relistFloor = true;     // nie unter „ohne Verlust“
      if (settings.relistUsePreset === undefined) settings.relistUsePreset = true;
      // Preisstaffel: mehrere gleiche Karten zu unterschiedlichen Preisen einstellen
      if (settings.ladderMode === undefined) settings.ladderMode = 'auto';   // 'auto' | 'off'
      if (!Array.isArray(settings.ladderTiers)) settings.ladderTiers = [[10, 30], [25, 20]];   // [+%, Anteil %]
      function parseTiers(txt) {
        const out = [];
        for (const tok of String(txt || '').split(/[;\n]|,(?=\s*\d+\s*[x×*])/)) {
          const m = tok.trim().match(/^(\d+)\s*[x×*]\s*([\d.,]+)\s*(k)?$/i);
          if (!m) continue;
          const price = m[3] ? parseFloat(m[2].replace(',', '.')) * 1000 : parseInt(m[2].replace(/[.,]/g, ''), 10);
          if (+m[1] > 0 && price >= 200) out.push([+m[1], roundPrice(price)]);
        }
        return out;
      }
      const tiersText = (t) => (t || []).map(([n, v]) => `${n}×${v}`).join(', ');
      // Preise für n gleiche Karten ab Grundpreis „base“ – günstigste zuerst
      function ladder(rid, n, base) {
        const ps = settings.listPresets[rid];
        if (ps && Array.isArray(ps.tiers) && ps.tiers.length) {
          const L = [];
          [...ps.tiers].sort((a, b) => a[1] - b[1]).forEach(([c, v]) => { for (let i = 0; i < c && L.length < n; i++) L.push(v); });
          while (L.length < n) L.push(L.length ? L[L.length - 1] : base);
          return L;
        }
        if (settings.ladderMode !== 'auto' || n < 2 || !base) return Array(n).fill(base);
        const T = settings.ladderTiers.filter(([u, sh]) => u > 0 && sh > 0);
        const cnt = T.map(([, sh]) => Math.round((n * sh) / 100));
        // jede Stufe mindestens 1 Karte, solange genug Karten da sind; Grundpreis behält den Rest (mind. 1)
        for (let i = 0; i < cnt.length; i++) if (!cnt[i] && n - cnt.reduce((a, b) => a + b, 0) > 1) cnt[i] = 1;
        while (cnt.reduce((a, b) => a + b, 0) > n - 1) { const i = cnt.lastIndexOf(Math.max(...cnt)); cnt[i]--; }
        const L = Array(n - cnt.reduce((a, b) => a + b, 0)).fill(base);
        let prev = base;
        T.forEach(([u], i) => { let v = roundPrice(base * (1 + u / 100)); if (v <= prev) v = prev + stepFor(prev); prev = v; for (let k = 0; k < cnt[i]; k++) L.push(v); });
        return L;
      }
      const ladderSummary = (L) => { const m = new Map(); L.forEach((v) => m.set(v, (m.get(v) || 0) + 1)); return [...m.entries()].map(([v, c]) => `${c}× ${fmt(v)}`).join(' · '); };
      function applyLadder(out) {
        const byRid = new Map();
        out.forEach((c) => { const k = String(c.p.resourceId); if (!byRid.has(k)) byRid.set(k, []); byRid.get(k).push(c); });
        for (const [k, arr] of byRid) {
          if (arr.length < 2) continue;
          const base = Math.min(...arr.map((c) => c.pr.bin));
          const L = ladder(k, arr.length, base);
          if (L.every((v) => v === base)) continue;
          // Karten mit höherem Mindestpreis (ohne Verlust) bekommen die teureren Plätze
          arr.sort((a, b) => (a.minBin || 0) - (b.minBin || 0));
          arr.forEach((c, i) => { const v = Math.max(L[i], c.minBin || 0); if (v !== c.pr.bin) { c.pr = { ...c.pr, bin: v, start: lowerStep(v), src: `${c.pr.src} · Staffel` }; c.lad = true; } });
        }
        return out;
      }
      const DUR = [[3600, '1 Std.'], [10800, '3 Std.'], [21600, '6 Std.'], [43200, '12 Std.'], [86400, '1 Tag'], [259200, '3 Tage']];
      let running = false, stop = false, confirmN = 0;
      let group = null;   // resourceId der gewählten Kartenversion (nur gleiche Karten einstellen) oder 'all'
      const preset = (p) => settings.listPresets[p.resourceId] || null;
      function priceFor(p) {
        const ps = preset(p);
        if (ps) return { bin: ps.bin, start: ps.start || lowerStep(ps.bin), src: 'Festpreis' };
        if (!settings.listFallback) return null;
        const m = p.isPlayer ? marketPrice(p.resourceId) : CONS.price(p);
        if (!m) return null;
        const bin = listSuggest(p, m).bin;
        return { bin, start: lowerStep(bin), src: 'Futbin-Vorschlag' };
      }
      // Karten, die gerade eingestellt werden können: in der Transferliste, nicht aktiv, nicht verkauft
      function candidates(only) {
        const out = [], skipped = [];
        for (const p of items) {
          if (p.sold || p.active || !p.__raw) continue;
          if (FAV.has(p.itemId, p.resourceId)) continue;   // geschützt -> nicht einstellen
          if (only != null && only !== 'all' && String(p.resourceId) !== String(only)) continue;
          const pr = priceFor(p);
          if (!pr) continue;
          if (p.bought && pr.bin < breakEven(p.bought)) {
            if (settings.listLossMode === 'skip') { skipped.push(p); continue; }
            if (settings.listLossMode === 'be') { const be = breakEven(p.bought); out.push({ p, pr: { bin: be, start: lowerStep(be), src: 'ohne Verlust' }, raised: true, minBin: be }); continue; }
          }
          out.push({ p, pr, minBin: settings.listLossMode === 'be' && p.bought ? breakEven(p.bought) : 0 });
        }
        return { out: applyLadder(out), skipped };
      }
      // ---------- Abgelaufene neu einstellen (mit Preisanpassung) ----------
      let relistAsk = false;
      const stepsDown = (v, n) => { let x = v; for (let i = 0; i < n; i++) x = Math.max(200, x - stepFor(x - 1)); return x; };
      function relistPrice(p) {
        const old = p.buyNow || null;
        const ps = settings.relistUsePreset ? preset(p) : null;
        let bin = null, src = '';
        if (ps) { bin = ps.bin; src = 'Festpreis'; }
        else if (settings.relistMode === 'market') {
          const m = p.isPlayer ? marketPrice(p.resourceId) : CONS.price(p);
          if (m) { bin = listSuggest(p, m).bin; src = 'Marktpreis'; }
          else if (old) { bin = stepsDown(old, settings.relistCut); src = 'kein Marktpreis → günstiger'; }
        } else if (settings.relistMode === 'cut' && old) { bin = stepsDown(old, settings.relistCut); src = `${settings.relistCut} Stufe(n) günstiger`; }
        else if (old) { bin = old; src = 'gleicher Preis'; }
        if (!bin) return null;
        bin = roundPrice(bin);
        let floored = false;
        if (settings.relistFloor && p.bought && bin < breakEven(p.bought)) { bin = roundPrice(breakEven(p.bought)); if (bin < breakEven(p.bought)) bin += stepFor(bin); floored = true; }
        return { bin, start: lowerStep(bin), src: floored ? 'ohne Verlust' : src, old, floored };
      }
      function relistCandidates() {
        const out = [], none = [];
        for (const p of items) {
          if (!p.expired || p.sold || !p.__raw || FAV.has(p.itemId, p.resourceId)) continue;
          const pr = relistPrice(p);
          if (pr) out.push({ p, pr, minBin: settings.relistFloor && p.bought ? breakEven(p.bought) : 0 }); else none.push(p);
        }
        return { out: applyLadder(out), none };
      }

      function fixHtml(p) {
        if (p.sold) return '';
        const ps = preset(p);
        const m = p.isPlayer ? marketPrice(p.resourceId) : CONS.price(p);
        const sug = m ? listSuggest(p, m).bin : null;
        const consNote = !p.isPlayer && !m ? `<div class="tr-cons">${esc(CONS.status() || 'Kein Futbin-Preis gefunden.')} <button data-consload="1">🧪 Futbin-Preise laden</button> <small>Du kannst den Festpreis auch einfach selbst eintippen.</small></div>` : '';
        return `${consNote}<div class="tr-fix"><span class="lb">Festpreis</span>${FAV.btn({ id: p.itemId, name: p.name, rating: p.rating })}
          <input type="number" min="200" step="50" inputmode="numeric" data-fixin="${p.resourceId}" value="${ps ? ps.bin : ''}" placeholder="${sug ? fmt(sug) : 'Sofortkauf'}" aria-label="Festpreis Sofortkauf">
          <button data-fixsave="${p.resourceId}">${ps ? 'Ändern' : 'Festlegen'}</button>
          ${ps ? `<button data-fixdel="${p.resourceId}" aria-label="Festpreis entfernen">✕</button>` : ''}
          ${ps && candidates(p.resourceId).out.length ? `<button data-fixlist="${p.resourceId}" class="go">▶ Alle gleichen einstellen (${candidates(p.resourceId).out.length})</button>` : ''}
          <small>${ps ? `Start ${fmt(ps.start)} · gilt für alle Karten dieser Version` : 'Wird bei „Einstellen“ verwendet'}</small></div>${ladHtml(p)}`;
      }
      function ladHtml(p) {
        const same = items.filter((x) => String(x.resourceId) === String(p.resourceId) && !x.sold && !x.active);
        if (same.length < 2) return '';
        const ps = preset(p);
        const c = [...candidates(p.resourceId).out, ...relistCandidates().out.filter((x) => String(x.p.resourceId) === String(p.resourceId))];
        const prev = c.length >= 2 ? ladderSummary(c.map((x) => x.pr.bin).sort((a, b) => a - b)) : '';
        const own = ps && ps.tiers && ps.tiers.length;
        return `<div class="tr-fix tr-lad"><span class="lb">Staffel</span>
          <input type="text" data-ladin="${p.resourceId}" value="${own ? esc(tiersText(ps.tiers)) : ''}" placeholder="${settings.ladderMode === 'auto' ? 'leer = automatisch' : 'z. B. 5×10000, 2×11000, 3×12500'}" aria-label="Eigene Preisstaffel">
          <button data-ladsave="${p.resourceId}">Speichern</button>${own ? `<button data-laddel="${p.resourceId}" aria-label="Eigene Staffel löschen">✕</button>` : ''}
          <small>${same.length} gleiche Karten${prev ? ` → ${esc(prev)}` : ps || settings.listFallback ? '' : ' · erst Festpreis festlegen'}${own ? ' (eigene Staffel)' : settings.ladderMode === 'auto' ? ' (automatisch)' : ''}</small></div>`;
      }
      const bar = document.createElement('div');
      bar.className = 'fcpt-listall';
      const tb = panel.querySelector('.fcpt-toolbar');
      if (tb) tb.appendChild(bar);
      // Gruppen = gleiche Karten (gleiche Spielerversion)
      function groups() {
        const G = new Map();
        for (const c of candidates('all').out) {
          const k = String(c.p.resourceId);
          const ps = preset(c.p);
          const g = G.get(k) || { k, name: c.p.name, rating: c.p.rating, bin: ps ? ps.bin : c.pr.bin, n: 0, raised: 0, lo: Infinity, hi: 0 };
          g.n++; if (c.raised) g.raised++; g.lo = Math.min(g.lo, c.pr.bin); g.hi = Math.max(g.hi, c.pr.bin); G.set(k, g);
        }
        return [...G.values()].sort((a, b) => b.n - a.n || String(a.name).localeCompare(String(b.name), 'de'));
      }
      function drawBar(msg) {
        const G = groups();
        if (group !== 'all' && !G.some((g) => g.k === String(group))) group = G.length ? G[0].k : null;
        const { out, skipped } = candidates(group);
        const gName = group === 'all' ? 'alle Karten mit Festpreis' : (() => { const g = G.find((x) => x.k === String(group)); return g ? `${g.rating ?? ''} ${g.name}` : ''; })();
        if (running) { bar.innerHTML = `<span class="st">${esc(msg || 'Stelle ein …')}</span><button data-la="stop" class="stop">Stopp</button>`; return; }
        const RL = relistCandidates();
        if (relistAsk) {
          if (!RL.out.length) { relistAsk = false; } else {
            const prev = RL.out.slice(0, 6).map(({ p, pr }) => `<div class="rl-r"><span>${esc(p.rating ?? (p.isCons ? '🧪' : ''))} ${esc(p.name)}</span><span>${pr.old ? fmt(pr.old) + ' → ' : ''}<b>${fmt(pr.bin)}</b> <small>${esc(pr.src)}</small></span></div>`).join('');
            const sumOld = RL.out.reduce((a, c) => a + (c.pr.old || 0), 0), sumNew = RL.out.reduce((a, c) => a + c.pr.bin, 0);
            bar.innerHTML = `<div class="rl-box"><span class="st">${RL.out.length} abgelaufene Karte(n) für ${esc(DUR.find((d) => d[0] === settings.listDuration)?.[1] || '')} neu einstellen?${sumOld ? ` Summe ${fmt(sumOld)} → <b>${fmt(sumNew)}</b>` : ''}</span>${prev}${RL.out.length > 6 ? `<div class="rl-r"><small>… und ${RL.out.length - 6} weitere</small></div>` : ''}${RL.none.length ? `<div class="rl-r"><small>${RL.none.length} ohne Preis übersprungen</small></div>` : ''}<div><button data-la="rlyes" class="go">Ja, neu einstellen</button><button data-la="rlno">Nein</button></div></div>`;
            return;
          }
        }
        if (confirmN) {
          const nr = out.filter((c) => c.raised).length;
          const ls = out.some((c) => c.lad) ? ` Preise: ${ladderSummary(out.map((c) => c.pr.bin).sort((a, b) => a - b))}.` : '';
          bar.innerHTML = `<span class="st">${confirmN}× ${esc(gName)} für ${esc(DUR.find((d) => d[0] === settings.listDuration)?.[1] || '')} einstellen?${ls}${nr ? ` (${nr}× zum Ohne-Verlust-Preis, weil teurer gekauft)` : ''}</span><button data-la="yes" class="go">Ja, einstellen</button><button data-la="no">Nein</button>`;
          return;
        }
        const sel = G.length ? `<select data-la="grp" aria-label="Welche Karten einstellen">${G.map((g) => `<option value="${g.k}" ${String(group) === g.k ? 'selected' : ''}>${g.n}× ${esc(g.rating ?? '')} ${esc(g.name)} · ${g.hi > g.lo ? `${fmt(g.lo)}–${fmt(g.hi)}` : fmt(g.bin)}${g.raised ? ` (${g.raised}× höher, ohne Verlust)` : ''}</option>`).join('')}${G.length > 1 ? `<option value="all" ${group === 'all' ? 'selected' : ''}>Alle mit Festpreis (${G.reduce((a, g) => a + g.n, 0)})</option>` : ''}</select>` : '';
        const rlBtn = RL.out.length ? `<button data-la="rl" class="rl" title="Abgelaufene Karten mit angepasstem Preis neu einstellen">↻ Abgelaufene (${RL.out.length})</button>` : '';
        bar.innerHTML = `${sel}${rlBtn}<button data-la="ask" class="go" ${out.length ? '' : 'disabled'} title="${skipped.length ? `${skipped.length} Karte(n) übersprungen: Festpreis unter „ohne Verlust“` : 'Stellt die gewählten gleichen Karten nacheinander ein'}">▶ Einstellen (${out.length})</button>${msg ? `<span class="st">${esc(msg)}</span>` : skipped.length ? `<span class="st">${skipped.length} Karte(n) übersprungen: Festpreis unter „ohne Verlust“ – in den Einstellungen änderbar</span>` : (G.length ? '' : '<span class="st">Festpreis in einer Zeile festlegen, dann hier einstellen</span>')}`;
      }
      async function runAll(list) {
        const out = list || candidates(group).out;
        const S = W.services && W.services.Item;
        if (!S || typeof S.list !== 'function') { drawBar('EA-Funktion zum Einstellen nicht gefunden'); return; }
        running = true; stop = false;
        let ok = 0, fail = 0;
        for (let i = 0; i < out.length && !stop; i++) {
          const { p, pr } = out[i];
          drawBar(`${i + 1}/${out.length}: ${p.name} für ${fmt(pr.bin)} …`);
          try {
            const ev = await new Promise((resolve, reject) => {
              const t = setTimeout(() => reject(new Error('Zeitüberschreitung')), 12000);
              S.list(p.__raw, pr.start, pr.bin, settings.listDuration).observe(panel, (obs, res) => {
                clearTimeout(t); try { obs.unobserve(panel); } catch (e) { /* */ } resolve(res);
              });
            });
            if (ev && ev.success !== false) ok++; else { fail++; log('Einstellen', p.name, ev && ev.status); }
          } catch (e) { fail++; log('Einstellen', e); }
          await sleep(1300 + Math.random() * 1200);   // menschliches Tempo, schont EA
        }
        running = false;
        showToast(`${ok} eingestellt${fail ? ` · ${fail} fehlgeschlagen` : ''}${stop ? ' · gestoppt' : ''}`, fail > 0);
        drawBar(`${ok} eingestellt${fail ? `, ${fail} Fehler` : ''}`);
        refresh();
      }
      bar.addEventListener('change', (e) => {
        if (e.target.dataset.la === 'grp') { e.stopPropagation(); group = e.target.value; confirmN = 0; drawBar(); }
      });
      bar.addEventListener('click', (e) => {
        const b = e.target.closest('[data-la]');
        if (!b) return;
        e.stopPropagation();
        const a = b.dataset.la;
        if (a === 'ask') { confirmN = candidates(group).out.length; drawBar(); }
        if (a === 'no') { confirmN = 0; drawBar(); }
        if (a === 'yes') { confirmN = 0; runAll(); }
        if (a === 'rl') { relistAsk = true; confirmN = 0; drawBar(); }
        if (a === 'rlno') { relistAsk = false; drawBar(); }
        if (a === 'rlyes') { relistAsk = false; runAll(relistCandidates().out); }
        if (a === 'stop') { stop = true; drawBar('Stoppe nach dieser Karte …'); }
      });
      panel.addEventListener('click', (e) => {
        const fl = e.target.closest && e.target.closest('[data-fixlist]');
        if (fl) {
          e.stopPropagation();
          group = fl.dataset.fixlist; confirmN = candidates(group).out.length; drawBar();
          const lst = panel.querySelector('.fcpt-list'); if (lst) lst.scrollTop = 0;
          bar.scrollIntoView({ block: 'nearest' });
          return;
        }
        const cl = e.target.closest && e.target.closest('[data-consload]');
        if (cl) {
          e.stopPropagation(); cl.disabled = true; cl.textContent = 'Lädt …';
          CONS.load(true).then(() => { showToast('🧪 Futbin-Preise geladen'); render(); })
            .catch((er) => { showToast('Futbin: ' + er.message, true); render(); });
          return;
        }
        const ls = e.target.closest && e.target.closest('[data-ladsave]');
        const ld = e.target.closest && e.target.closest('[data-laddel]');
        if (ls || ld) {
          e.stopPropagation();
          const rid = (ls || ld).dataset[ls ? 'ladsave' : 'laddel'];
          const ps = settings.listPresets[rid];
          if (ld) { if (ps) delete ps.tiers; saveSettings(); showToast('Eigene Staffel gelöscht'); render(); return; }
          const inp = (ls.closest('.tr-lad') || panel).querySelector('[data-ladin]');
          const T = parseTiers(inp && inp.value);
          if (!inp || !inp.value.trim()) { if (ps) delete ps.tiers; saveSettings(); showToast(settings.ladderMode === 'auto' ? 'Staffel: automatisch' : 'Staffel aus'); render(); return; }
          if (!T.length) { showToast('Format: Anzahl×Preis, z. B. 5×10000, 2×11000, 3×12500', true); return; }
          const lo = Math.min(...T.map((t) => t[1]));
          settings.listPresets[rid] = Object.assign({ bin: lo, start: lowerStep(lo) }, ps || {}, { tiers: T });
          saveSettings(); showToast(`📊 Staffel gespeichert: ${T.map(([n, v]) => `${n}× ${fmt(v)}`).join(' · ')}`); render(); return;
        }
        const sv = e.target.closest && e.target.closest('[data-fixsave]');
        const dl = e.target.closest && e.target.closest('[data-fixdel]');
        if (!sv && !dl) return;
        e.stopPropagation();
        const rid = (sv || dl).dataset[sv ? 'fixsave' : 'fixdel'];
        if (dl) { delete settings.listPresets[rid]; saveSettings(); showToast('Festpreis entfernt'); render(); return; }
        // Mehrere gleiche Karten = mehrere Felder mit derselben ID -> das Feld neben DIESEM Knopf nehmen
        const inp = (sv.closest('.tr-fix') || panel).querySelector('[data-fixin]');
        let v = parseInt(inp && (inp.value || inp.placeholder.replace(/\D/g, '')), 10) || 0;
        if (v < 200) { showToast('Bitte einen Preis ab 200 eingeben', true); return; }
        v = roundPrice(v);
        settings.listPresets[rid] = Object.assign({}, settings.listPresets[rid] || {}, { bin: v, start: lowerStep(v) });
        saveSettings(); showToast(`📌 Festpreis ${fmt(v)} gespeichert`); render();
      });
      // Eingabe im Festpreis-Feld darf nicht den allgemeinen „Einstellung geändert → neu laden“-Code auslösen
      panel.addEventListener('change', (e) => { if (e.target.dataset && (e.target.dataset.fixin || e.target.dataset.ladin)) e.stopPropagation(); }, true);
      panel.addEventListener('keydown', (e) => {
        if (e.target.dataset && e.target.dataset.ladin && e.key === 'Enter') { e.stopPropagation(); const b3 = e.target.closest('.tr-lad') && e.target.closest('.tr-lad').querySelector('[data-ladsave]'); if (b3) b3.click(); return; }
        if (e.target.dataset && e.target.dataset.fixin && e.key === 'Enter') { e.stopPropagation(); const b2 = e.target.closest('.tr-fix') && e.target.closest('.tr-fix').querySelector('[data-fixsave]'); if (b2) b2.click(); }
      });
      // Einstellungen: Dauer, Fallback, Verlustschutz
      const g = panel.querySelector('[data-opt="inline"]');
      const grp = g && g.closest('.fcpt-settings');
      if (grp) {
        const box = document.createElement('div');
        box.className = 'fcpt-sgroup';
        box.innerHTML = `<h4>Alle einstellen</h4>
          <div class="fcpt-set"><span>Angebotsdauer</span><select data-lo="dur">${DUR.map(([v, l]) => `<option value="${v}">${l}</option>`).join('')}</select></div>
          <div class="fcpt-set"><span>Ohne Festpreis: Futbin-Vorschlag nehmen<small>Aus = nur Karten mit Festpreis werden eingestellt</small></span><input type="checkbox" class="fcpt-sw" data-lo="fb"></div>
          <div class="fcpt-set"><span>Festpreis unter „ohne Verlust“<small>Wenn eine Karte teurer gekauft wurde als der Festpreis zurückbringt</small></span><select data-lo="loss"><option value="be">zum Ohne-Verlust-Preis einstellen</option><option value="skip">überspringen</option><option value="allow">trotzdem zum Festpreis</option></select></div>
          <div class="fcpt-set"><span>Preisstaffel bei mehreren gleichen Karten<small>Automatisch = ein Teil zum Grundpreis, ein Teil etwas teurer (unten einstellbar). Eigene Staffel je Karte unter dem Festpreis</small></span><select data-lo="lad"><option value="auto">automatisch</option><option value="off">aus (alle gleicher Preis)</option></select></div>
          <div class="fcpt-set"><span>Stufe 2<small>Aufschlag % · Anteil der Karten %</small></span><span><input type="number" min="1" max="200" data-lo="l1u" style="width:60px"> % · <input type="number" min="0" max="90" data-lo="l1s" style="width:60px"> %</span></div>
          <div class="fcpt-set"><span>Stufe 3<small>Aufschlag % · Anteil der Karten % (0 = keine 3. Stufe)</small></span><span><input type="number" min="1" max="300" data-lo="l2u" style="width:60px"> % · <input type="number" min="0" max="90" data-lo="l2s" style="width:60px"> %</span></div>
          <h4>↻ Abgelaufene neu einstellen</h4>
          <div class="fcpt-set"><span>Neuer Preis<small>Für Karten ohne Festpreis</small></span><select data-lo="rlm"><option value="market">aktueller Marktpreis (Futbin)</option><option value="cut">letzter Preis, etwas günstiger</option><option value="same">letzter Preis</option></select></div>
          <div class="fcpt-set"><span>Wie viel günstiger<small>In Preisstufen (z. B. 1 = 2.600 → 2.500)</small></span><input type="number" min="1" max="10" data-lo="rlc"></div>
          <div class="fcpt-set"><span>Festpreis hat Vorrang</span><input type="checkbox" class="fcpt-sw" data-lo="rlp"></div>
          <div class="fcpt-set"><span>Nie unter „ohne Verlust“<small>Teurer gekaufte Karten nicht mit Verlust einstellen</small></span><input type="checkbox" class="fcpt-sw" data-lo="rlf"></div>`;
        grp.appendChild(box);
        const d = box.querySelector('[data-lo="dur"]'), f = box.querySelector('[data-lo="fb"]'), l = box.querySelector('[data-lo="loss"]');
        d.value = String(settings.listDuration); f.checked = !!settings.listFallback; l.value = settings.listLossMode;
        const rm = box.querySelector('[data-lo="rlm"]'), rc = box.querySelector('[data-lo="rlc"]'), rp = box.querySelector('[data-lo="rlp"]'), rf = box.querySelector('[data-lo="rlf"]');
        rm.value = settings.relistMode; rc.value = settings.relistCut; rp.checked = !!settings.relistUsePreset; rf.checked = !!settings.relistFloor;
        const lm = box.querySelector('[data-lo="lad"]'), lu1 = box.querySelector('[data-lo="l1u"]'), ls1 = box.querySelector('[data-lo="l1s"]'), lu2 = box.querySelector('[data-lo="l2u"]'), ls2 = box.querySelector('[data-lo="l2s"]');
        lm.value = settings.ladderMode;
        [lu1.value, ls1.value] = settings.ladderTiers[0] || [10, 30]; [lu2.value, ls2.value] = settings.ladderTiers[1] || [25, 0];
        box.addEventListener('change', (e) => {
          e.stopPropagation();
          settings.listDuration = parseInt(d.value, 10) || 3600; settings.listFallback = f.checked; settings.listLossMode = l.value;
          settings.relistMode = rm.value; settings.relistCut = Math.max(1, Math.min(10, parseInt(rc.value, 10) || 1)); settings.relistUsePreset = rp.checked; settings.relistFloor = rf.checked;
          settings.ladderMode = lm.value;
          const n0 = (x, lo, hi) => Math.max(lo, Math.min(hi, parseInt(x.value, 10) || 0));
          settings.ladderTiers = [[n0(lu1, 1, 200), n0(ls1, 0, 90)], [n0(lu2, 1, 300), n0(ls2, 0, 90)]];
          if (settings.ladderTiers[0][1] + settings.ladderTiers[1][1] > 90) settings.ladderTiers[1][1] = Math.max(0, 90 - settings.ladderTiers[0][1]);
          saveSettings(); drawBar();
        });
      }
      drawBar();
      return { fixHtml, drawBar };
    })();

    // Schalter neben „Sortieren“
    try {
      const sel = panel.querySelector('[data-set="sort"]');
      if (sel && !panel.querySelector('[data-grpt]')) {
        sel.insertAdjacentHTML('beforebegin', `<div class="lv-sw" role="group" aria-label="Ansicht"><button data-lv="kanban" class="${settings.listView === 'kanban' ? 'on' : ''}" title="Spalten nach Status">▦ Spalten</button><button data-lv="table" class="${settings.listView !== 'kanban' ? 'on' : ''}" title="Tabelle">☰ Tabelle</button></div>`);
        sel.insertAdjacentHTML('afterend', `<label class="fcpt-grpt" title="Gleiche Spieler in einer Leiste zusammenfassen"><input type="checkbox" data-grpt ${settings.groupSame ? 'checked' : ''}> Gleiche zusammen</label>`);
        const tb0 = sel.closest('.fcpt-toolbar') || sel.parentElement;
        tb0.insertAdjacentHTML('afterbegin', `<div class="lf-chips" role="tablist" aria-label="Filter">${filterChips()}</div>`);
        tb0.addEventListener('click', (e) => {
          const v = e.target.closest && e.target.closest('[data-lv]');
          if (v) { e.stopPropagation(); settings.listView = v.dataset.lv; saveSettings(); tb0.querySelectorAll('[data-lv]').forEach((b) => b.classList.toggle('on', b === v)); try { render(); } catch (er) { /* */ } return; }
          const c = e.target.closest && e.target.closest('[data-lf2]');
          if (!c) return;
          e.stopPropagation(); settings.listFilter = c.dataset.lf2; saveSettings(); try { render(); } catch (er) { /* */ }
        });
        const cb = panel.querySelector('[data-grpt]');
        cb.addEventListener('change', (e) => { e.stopPropagation(); settings.groupSame = cb.checked; saveSettings(); try { if (items.length) render(); } catch (er) { /* */ } });
        cb.addEventListener('click', (e) => e.stopPropagation());
      }
    } catch (e) { /* */ }
    return { rowHtml, listHtml, headHtml, updateRow, after: () => { after(); LIST.drawBar(); }, go, renderHome };
  })();

  function installHook() {
    const V = W.UTItemTableCellView;
    if (!V || !V.prototype || typeof V.prototype.render !== 'function') return false;
    if (V.prototype.__fcpt) return true;
    const orig = V.prototype.render;
    V.prototype.render = function () {
      const r = orig.apply(this, arguments);
      try {
        if (settings.inline) {
          const item = arguments[0] || this.data || this._data;
          const root = typeof this.getRootElement === 'function' ? this.getRootElement() : this.__root;
          decorateRow(root, item);
        }
      } catch (e) { log('Anzeige in der Liste fehlgeschlagen', e); }
      return r;
    };
    V.prototype.__fcpt = true;
    log('Listen-Anzeige aktiv');
    return true;
  }

  let hookTries = 0;
  const hookTimer = setInterval(() => {
    if (installHook()) return clearInterval(hookTimer);
    if (++hookTries > 120) {
      clearInterval(hookTimer);
      log('UTItemTableCellView nicht gefunden – Anzeige in der Liste nicht möglich, Seitenleiste funktioniert trotzdem.');
    }
  }, 1000);
})();

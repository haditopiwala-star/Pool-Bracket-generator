import React, { useEffect, useMemo, useRef, useState } from "react";

/**
 * Pool Tournament Bracket Builder
 * - Solo or Duo (teams of 2)
 * - Formats: Single Elimination, Double Elimination (basic for 4/8/16), Round Robin, Swiss
 * - Saves prior tournaments to localStorage
 *
 * Swiss basics:
 * - Everyone plays X rounds (no elimination)
 * - Pairings each round are based on current standings
 * - Next round pairings appear after all matches in the current round are scored
 */

const LS_KEY = "pool_brackets_tournaments_v2";

const uid = () => Math.random().toString(16).slice(2) + "_" + Date.now().toString(16);
const nowISO = () => new Date().toISOString();

function safeParse(json, fallback) {
  try {
    const v = JSON.parse(json);
    return v ?? fallback;
  } catch {
    return fallback;
  }
}

function nextPow2(n) {
  let p = 1;
  while (p < n) p *= 2;
  return p;
}

function shuffle(arr) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function download(filename, text) {
  const el = document.createElement("a");
  el.setAttribute("href", "data:application/json;charset=utf-8," + encodeURIComponent(text));
  el.setAttribute("download", filename);
  el.style.display = "none";
  document.body.appendChild(el);
  el.click();
  document.body.removeChild(el);
}

function prettyDate(iso) {
  try {
    return new Date(iso).toLocaleString();
  } catch {
    return iso;
  }
}

function classNames(...xs) {
  return xs.filter(Boolean).join(" ");
}

// Entry helpers
function formatEntry(entry, mode) {
  if (!entry) return "—";
  if (mode === "duo") {
    if (entry.teamName?.trim()) return entry.teamName.trim();
    const a = entry.member1?.trim() || "";
    const b = entry.member2?.trim() || "";
    return [a, b].filter(Boolean).join(" / ") || "(Unnamed Team)";
  }
  return entry.name?.trim() || "(Unnamed Player)";
}

function makeEntryFromText(text, mode) {
  const t = (text || "").trim();
  if (!t) return null;
  if (mode === "duo") {
    // Accept: "Team Name" OR "A / B" OR "A,B" OR "A - B"
    if (t.includes("/") || t.includes(",") || t.includes(" - ") || t.includes("—")) {
      const parts = t
        .split(/[\/,—-]/)
        .map((s) => s.trim())
        .filter(Boolean);
      return {
        id: uid(),
        teamName: parts.length > 2 ? parts.join(" ") : "",
        member1: parts[0] || "",
        member2: parts[1] || "",
      };
    }
    return { id: uid(), teamName: t, member1: "", member2: "" };
  }
  return { id: uid(), name: t };
}

function ensureInt(v) {
  if (v === "" || v === null || v === undefined) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function computeWinner(match) {
  const sa = match.scoreA;
  const sb = match.scoreB;
  if (sa === null || sb === null) return null;
  if (sa === sb) return null; // no ties by default
  return sa > sb ? match.aEntryId : match.bEntryId;
}

function autoWinIfBye(match) {
  const a = match.aEntryId;
  const b = match.bEntryId;
  if (a && !b) return a;
  if (b && !a) return b;
  return null;
}

// -----------------
// Generators
// -----------------
function generateSingleElim(entries) {
  const shuffled = shuffle(entries);
  const size = nextPow2(shuffled.length);
  const padded = [...shuffled];
  while (padded.length < size) padded.push(null); // BYEs

  const rounds = Math.log2(size);
  const matches = [];

  let prevRoundIds = [];
  for (let i = 0; i < size / 2; i++) {
    const a = padded[i * 2]?.id ?? null;
    const b = padded[i * 2 + 1]?.id ?? null;
    const m = {
      id: uid(),
      kind: "SE",
      round: 1,
      index: i,
      aEntryId: a,
      bEntryId: b,
      scoreA: null,
      scoreB: null,
      winnerEntryId: null,
      meta: {},
    };
    matches.push(m);
    prevRoundIds.push(m.id);
  }

  for (let r = 2; r <= rounds; r++) {
    const numMatches = size / Math.pow(2, r);
    const thisRoundIds = [];
    for (let i = 0; i < numMatches; i++) {
      const m = {
        id: uid(),
        kind: "SE",
        round: r,
        index: i,
        aEntryId: null,
        bEntryId: null,
        scoreA: null,
        scoreB: null,
        winnerEntryId: null,
        meta: {},
      };
      matches.push(m);
      thisRoundIds.push(m.id);
    }

    for (let i = 0; i < prevRoundIds.length; i++) {
      const fromId = prevRoundIds[i];
      const toId = thisRoundIds[Math.floor(i / 2)];
      const slot = i % 2 === 0 ? "A" : "B";
      const from = matches.find((x) => x.id === fromId);
      from.meta.next = { matchId: toId, slot };
    }

    prevRoundIds = thisRoundIds;
  }

  return { matches };
}

function generateRoundRobin(entries) {
  const list = shuffle(entries);
  const isOdd = list.length % 2 === 1;
  const dummy = { id: "__BYE__" };
  const players = isOdd ? [...list, dummy] : [...list];

  const n = players.length;
  const rounds = n - 1;
  const half = n / 2;

  let arr = [...players];
  const matches = [];

  for (let r = 1; r <= rounds; r++) {
    for (let i = 0; i < half; i++) {
      const p1 = arr[i];
      const p2 = arr[n - 1 - i];
      if (p1.id === "__BYE__" || p2.id === "__BYE__") continue;
      matches.push({
        id: uid(),
        kind: "RR",
        round: r,
        index: i,
        aEntryId: p1.id,
        bEntryId: p2.id,
        scoreA: null,
        scoreB: null,
        winnerEntryId: null,
        meta: {},
      });
    }

    const fixed = arr[0];
    const rest = arr.slice(1);
    rest.unshift(rest.pop());
    arr = [fixed, ...rest];
  }

  return { matches };
}

// Double elim: winners + losers for 4/8/16, winners only otherwise.
function generateDoubleElim(entries) {
  const shuffled = shuffle(entries);
  const size = nextPow2(shuffled.length);
  const padded = [...shuffled];
  while (padded.length < size) padded.push(null);

  const maxMapped = 16;
  const canMap = size <= maxMapped;

  const wb = generateSingleElim(padded.filter(Boolean));
  const wbMatches = wb.matches.map((m) => ({ ...m, kind: "DE-W" }));

  if (!canMap) {
    return {
      matches: wbMatches,
      warnings: [
        `Double elimination mapping is currently supported up to ${maxMapped} entrants. Winners bracket is generated; losers bracket is not generated for ${size}.`,
      ],
    };
  }

  const mapBySize = {
    4: {
      lbRounds: [{ count: 1 }, { count: 1 }],
      wbLoserToLb: {
        "1-0": { r: 1, i: 0, slot: "A" },
        "1-1": { r: 1, i: 0, slot: "B" },
        "2-0": { r: 2, i: 0, slot: "B" },
      },
      lbAdvance: { "1-0": { r: 2, i: 0, slot: "A" } },
    },
    8: {
      lbRounds: [{ count: 2 }, { count: 2 }, { count: 1 }, { count: 1 }],
      wbLoserToLb: {
        "1-0": { r: 1, i: 0, slot: "A" },
        "1-1": { r: 1, i: 0, slot: "B" },
        "1-2": { r: 1, i: 1, slot: "A" },
        "1-3": { r: 1, i: 1, slot: "B" },
        "2-0": { r: 2, i: 0, slot: "B" },
        "2-1": { r: 2, i: 1, slot: "B" },
        "3-0": { r: 4, i: 0, slot: "B" },
      },
      lbAdvance: {
        "1-0": { r: 2, i: 0, slot: "A" },
        "1-1": { r: 2, i: 1, slot: "A" },
        "2-0": { r: 3, i: 0, slot: "A" },
        "2-1": { r: 3, i: 0, slot: "B" },
        "3-0": { r: 4, i: 0, slot: "A" },
      },
    },
    16: {
      lbRounds: [{ count: 4 }, { count: 4 }, { count: 2 }, { count: 2 }, { count: 1 }, { count: 1 }],
      wbLoserToLb: {
        "1-0": { r: 1, i: 0, slot: "A" },
        "1-1": { r: 1, i: 0, slot: "B" },
        "1-2": { r: 1, i: 1, slot: "A" },
        "1-3": { r: 1, i: 1, slot: "B" },
        "1-4": { r: 1, i: 2, slot: "A" },
        "1-5": { r: 1, i: 2, slot: "B" },
        "1-6": { r: 1, i: 3, slot: "A" },
        "1-7": { r: 1, i: 3, slot: "B" },
        "2-0": { r: 2, i: 0, slot: "B" },
        "2-1": { r: 2, i: 1, slot: "B" },
        "2-2": { r: 2, i: 2, slot: "B" },
        "2-3": { r: 2, i: 3, slot: "B" },
        "3-0": { r: 4, i: 0, slot: "B" },
        "3-1": { r: 4, i: 1, slot: "B" },
        "4-0": { r: 6, i: 0, slot: "B" },
      },
      lbAdvance: {
        "1-0": { r: 2, i: 0, slot: "A" },
        "1-1": { r: 2, i: 1, slot: "A" },
        "1-2": { r: 2, i: 2, slot: "A" },
        "1-3": { r: 2, i: 3, slot: "A" },
        "2-0": { r: 3, i: 0, slot: "A" },
        "2-1": { r: 3, i: 0, slot: "B" },
        "2-2": { r: 3, i: 1, slot: "A" },
        "2-3": { r: 3, i: 1, slot: "B" },
        "3-0": { r: 4, i: 0, slot: "A" },
        "3-1": { r: 4, i: 1, slot: "A" },
        "4-0": { r: 5, i: 0, slot: "A" },
        "4-1": { r: 5, i: 0, slot: "B" },
        "5-0": { r: 6, i: 0, slot: "A" },
      },
    },
  };

  const map = mapBySize[size];

  const lbMatches = [];
  for (let r = 1; r <= map.lbRounds.length; r++) {
    const count = map.lbRounds[r - 1].count;
    for (let i = 0; i < count; i++) {
      lbMatches.push({
        id: uid(),
        kind: "DE-L",
        round: r,
        index: i,
        aEntryId: null,
        bEntryId: null,
        scoreA: null,
        scoreB: null,
        winnerEntryId: null,
        meta: {},
      });
    }
  }

  const grand1 = {
    id: uid(),
    kind: "DE-GF",
    round: 1,
    index: 0,
    aEntryId: null,
    bEntryId: null,
    scoreA: null,
    scoreB: null,
    winnerEntryId: null,
    meta: { label: "Grand Final" },
  };

  const wbFinal = wbMatches.reduce((acc, m) => (m.round > acc.round ? m : acc), wbMatches[0]);
  wbFinal.meta.next = { matchId: grand1.id, slot: "A" };

  const lbFinal = lbMatches.reduce((acc, m) => (m.round > acc.round ? m : acc), lbMatches[0]);
  lbFinal.meta.next = { matchId: grand1.id, slot: "B" };

  const wbByKey = new Map();
  for (const m of wbMatches) wbByKey.set(`${m.round}-${m.index}`, m);

  const lbByRI = (r, i) => lbMatches.find((m) => m.round === r && m.index === i);

  Object.entries(map.wbLoserToLb).forEach(([k, dest]) => {
    const from = wbByKey.get(k);
    const to = lbByRI(dest.r, dest.i);
    if (!from || !to) return;
    from.meta.loserNext = { matchId: to.id, slot: dest.slot };
  });

  Object.entries(map.lbAdvance).forEach(([k, dest]) => {
    const [rStr, iStr] = k.split("-");
    const from = lbByRI(Number(rStr), Number(iStr));
    const to = lbByRI(dest.r, dest.i);
    if (!from || !to) return;
    from.meta.next = { matchId: to.id, slot: dest.slot };
  });

  return { matches: [...wbMatches, ...lbMatches, grand1], warnings: [] };
}

// Swiss: seed round 1 randomly; later rounds based on standings.
function generateSwiss(entries, rounds = 5) {
  const list = shuffle(entries);
  const matches = [];
  for (let i = 0; i < list.length; i += 2) {
    matches.push({
      id: uid(),
      kind: "SW",
      round: 1,
      index: i / 2,
      aEntryId: list[i]?.id ?? null,
      bEntryId: list[i + 1]?.id ?? null,
      scoreA: null,
      scoreB: null,
      winnerEntryId: null,
      meta: list[i + 1] ? {} : { label: "Bye" },
    });
  }
  return { matches, swissRounds: rounds, swissState: { currentRound: 1, byes: [] } };
}

// -----------------
// Progression
// -----------------
function applyAutoByes(matches) {
  let changed = true;
  let ms = matches.map((m) => ({ ...m, meta: { ...m.meta } }));

  const byId = () => new Map(ms.map((m) => [m.id, m]));

  while (changed) {
    changed = false;
    const map = byId();
    for (const m of ms) {
      if (m.winnerEntryId) continue;
      const auto = autoWinIfBye(m);
      if (!auto) continue;

      m.winnerEntryId = auto;
      changed = true;

      const next = m.meta?.next;
      if (next) {
        const nm = map.get(next.matchId);
        if (nm) {
          if (next.slot === "A") nm.aEntryId = auto;
          if (next.slot === "B") nm.bEntryId = auto;
        }
      }

      if (m.kind === "DE-W") {
        const loser = m.aEntryId === auto ? m.bEntryId : m.aEntryId;
        const loserNext = m.meta?.loserNext;
        if (loser && loserNext) {
          const lm = map.get(loserNext.matchId);
          if (lm) {
            if (loserNext.slot === "A") lm.aEntryId = loser;
            if (loserNext.slot === "B") lm.bEntryId = loser;
          }
        }
      }
    }
  }

  return ms;
}

function reportScore(matches, matchId, scoreA, scoreB) {
  let ms = matches.map((m) => ({ ...m, meta: { ...m.meta } }));
  const map = new Map(ms.map((m) => [m.id, m]));
  const m = map.get(matchId);
  if (!m) return matches;

  m.scoreA = scoreA;
  m.scoreB = scoreB;
  m.winnerEntryId = computeWinner(m);

  if (!m.winnerEntryId) return ms;

  const next = m.meta?.next;
  if (next) {
    const nm = map.get(next.matchId);
    if (nm) {
      if (next.slot === "A") nm.aEntryId = m.winnerEntryId;
      if (next.slot === "B") nm.bEntryId = m.winnerEntryId;
    }
  }

  if (m.kind === "DE-W") {
    const loser = m.aEntryId === m.winnerEntryId ? m.bEntryId : m.aEntryId;
    const loserNext = m.meta?.loserNext;
    if (loser && loserNext) {
      const lm = map.get(loserNext.matchId);
      if (lm) {
        if (loserNext.slot === "A") lm.aEntryId = loser;
        if (loserNext.slot === "B") lm.bEntryId = loser;
      }
    }
  }

  return applyAutoByes(ms);
}

function standingsForMatches(entriesById, matches, config = { winPoints: 2, lossPoints: 0, tiePoints: 1 }) {
  const { winPoints, lossPoints, tiePoints } = config;

  const rows = {};
  for (const [id, name] of entriesById.entries()) {
    rows[id] = { id, name, played: 0, wins: 0, losses: 0, ties: 0, pf: 0, pa: 0, diff: 0, points: 0 };
  }

  for (const m of matches) {
    if (!m.aEntryId) continue;

    // bye
    if (m.aEntryId && !m.bEntryId) {
      if (!m.winnerEntryId) continue;
      const A = rows[m.aEntryId];
      if (!A) continue;
      A.played += 1;
      A.wins += 1;
      A.points += winPoints;
      continue;
    }

    if (!m.aEntryId || !m.bEntryId) continue;
    if (m.scoreA === null || m.scoreB === null) continue;

    const A = rows[m.aEntryId];
    const B = rows[m.bEntryId];
    if (!A || !B) continue;

    A.played += 1;
    B.played += 1;
    A.pf += m.scoreA;
    A.pa += m.scoreB;
    B.pf += m.scoreB;
    B.pa += m.scoreA;

    if (m.scoreA > m.scoreB) {
      A.wins += 1;
      B.losses += 1;
      A.points += winPoints;
      B.points += lossPoints;
    } else if (m.scoreB > m.scoreA) {
      B.wins += 1;
      A.losses += 1;
      B.points += winPoints;
      A.points += lossPoints;
    } else {
      A.ties += 1;
      B.ties += 1;
      A.points += tiePoints;
      B.points += tiePoints;
    }
  }

  for (const id of Object.keys(rows)) rows[id].diff = rows[id].pf - rows[id].pa;

  const arr = Object.values(rows);
  arr.sort((x, y) => y.points - x.points || y.diff - x.diff || y.pf - x.pf || x.name.localeCompare(y.name));
  return arr;
}

function pairKey(a, b) {
  return a < b ? `${a}__${b}` : `${b}__${a}`;
}

function swissRoundComplete(swMatches, round) {
  const ms = swMatches.filter((m) => m.round === round);
  if (ms.length === 0) return false;
  return ms.every((m) => {
    if (m.aEntryId && !m.bEntryId) return Boolean(m.winnerEntryId);
    return m.scoreA !== null && m.scoreB !== null && Boolean(m.winnerEntryId);
  });
}

function generateNextSwissRound({ entriesById, swMatches, swissState, swissRounds }) {
  const nextRound = swissState.currentRound + 1;
  if (nextRound > swissRounds) return null;

  // avoid repeat pairings when possible
  const played = new Set();
  for (const m of swMatches) {
    if (!m.aEntryId || !m.bEntryId) continue;
    played.add(pairKey(m.aEntryId, m.bEntryId));
  }

  const standings = standingsForMatches(entriesById, swMatches);
  const ids = standings.map((s) => s.id);

  let byeId = null;
  if (ids.length % 2 === 1) {
    const alreadyByed = new Set(swissState.byes || []);
    byeId = [...ids].reverse().find((id) => !alreadyByed.has(id)) || ids[ids.length - 1];
  }

  const pool = ids.filter((id) => id !== byeId);
  const used = new Set();
  const pairs = [];

  for (let i = 0; i < pool.length; i++) {
    const a = pool[i];
    if (used.has(a)) continue;

    let opp = -1;
    for (let j = i + 1; j < pool.length; j++) {
      const b = pool[j];
      if (used.has(b)) continue;
      if (!played.has(pairKey(a, b))) {
        opp = j;
        break;
      }
    }
    if (opp === -1) {
      // fallback: first available
      for (let j = i + 1; j < pool.length; j++) {
        const b = pool[j];
        if (!used.has(b)) {
          opp = j;
          break;
        }
      }
    }
    if (opp === -1) break;

    const b = pool[opp];
    used.add(a);
    used.add(b);
    pairs.push([a, b]);
  }

  const newMatches = pairs.map(([a, b], idx) => ({
    id: uid(),
    kind: "SW",
    round: nextRound,
    index: idx,
    aEntryId: a,
    bEntryId: b,
    scoreA: null,
    scoreB: null,
    winnerEntryId: null,
    meta: {},
  }));

  if (byeId) {
    newMatches.push({
      id: uid(),
      kind: "SW",
      round: nextRound,
      index: newMatches.length,
      aEntryId: byeId,
      bEntryId: null,
      scoreA: null,
      scoreB: null,
      winnerEntryId: null,
      meta: { label: "Bye" },
    });
  }

  return {
    newMatches,
    nextState: {
      currentRound: nextRound,
      byes: byeId ? [...(swissState.byes || []), byeId] : [...(swissState.byes || [])],
    },
  };
}

// -----------------
// UI components
// -----------------
function Pill({ children, tone = "slate" }) {
  const tones = {
    slate: "bg-slate-100 text-slate-700 border-slate-200",
    blue: "bg-blue-50 text-blue-700 border-blue-200",
    green: "bg-green-50 text-green-700 border-green-200",
    amber: "bg-amber-50 text-amber-800 border-amber-200",
    red: "bg-red-50 text-red-700 border-red-200",
    purple: "bg-purple-50 text-purple-700 border-purple-200",
  };
  return (
    <span className={classNames("inline-flex items-center rounded-full border px-2 py-0.5 text-xs", tones[tone] || tones.slate)}>
      {children}
    </span>
  );
}

function Button({ children, onClick, variant = "primary", disabled = false, title, type = "button" }) {
  const base = "inline-flex items-center justify-center rounded-xl px-3 py-2 text-sm font-medium transition shadow-sm";
  const styles = {
    primary: "bg-slate-900 text-white hover:bg-slate-800 disabled:bg-slate-300",
    ghost: "bg-transparent text-slate-800 hover:bg-slate-100 disabled:text-slate-400",
    soft: "bg-slate-100 text-slate-900 hover:bg-slate-200 disabled:bg-slate-50 disabled:text-slate-400",
  };
  return (
    <button type={type} title={title} disabled={disabled} onClick={onClick} className={classNames(base, styles[variant])}>
      {children}
    </button>
  );
}

function Input({ value, onChange, placeholder, className = "" }) {
  return (
    <input
      value={value}
      onChange={(e) => onChange(e.target.value)}
      placeholder={placeholder}
      className={classNames("w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm outline-none focus:border-slate-400", className)}
    />
  );
}

function Select({ value, onChange, options }) {
  return (
    <select
      value={value}
      onChange={(e) => onChange(e.target.value)}
      className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm outline-none focus:border-slate-400"
    >
      {options.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
  );
}

function Card({ title, right, children }) {
  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
      <div className="mb-3 flex items-start justify-between gap-3">
        <div className="text-sm font-semibold text-slate-900">{title}</div>
        {right}
      </div>
      {children}
    </div>
  );
}

function MatchCard({ match, entriesById, onScore }) {
  const aName = match.aEntryId ? entriesById.get(match.aEntryId) : "—";
  const bName = match.bEntryId ? entriesById.get(match.bEntryId) : "—";
  const winner = match.winnerEntryId ? entriesById.get(match.winnerEntryId) : null;

  const [sa, setSa] = useState(match.scoreA ?? "");
  const [sb, setSb] = useState(match.scoreB ?? "");

  useEffect(() => {
    setSa(match.scoreA ?? "");
    setSb(match.scoreB ?? "");
  }, [match.scoreA, match.scoreB]);

  const disabled = !match.aEntryId || (!match.bEntryId && match.meta?.label !== "Bye");

  const label =
    match.kind === "RR" || match.kind === "SW"
      ? `Round ${match.round}`
      : `R${match.round} • M${match.index + 1}`;

  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-3 shadow-sm">
      <div className="mb-2 flex items-center justify-between">
        <div className="text-xs text-slate-500">{match.meta?.label || label}</div>
        {winner ? <Pill tone="green">Winner: {winner}</Pill> : <Pill tone="slate">Pending</Pill>}
      </div>

      <div className="space-y-1">
        <div className={classNames("flex items-center justify-between gap-2", winner && match.winnerEntryId === match.aEntryId && "font-semibold")}>
          <div className="truncate text-sm text-slate-900">{aName}</div>
          <div className="w-16">
            <input
              disabled={disabled || !match.bEntryId}
              value={sa}
              onChange={(e) => setSa(e.target.value)}
              className="w-full rounded-lg border border-slate-200 px-2 py-1 text-right text-sm outline-none focus:border-slate-400 disabled:bg-slate-50"
              inputMode="numeric"
              placeholder="-"
            />
          </div>
        </div>

        <div className={classNames("flex items-center justify-between gap-2", winner && match.winnerEntryId === match.bEntryId && "font-semibold")}>
          <div className="truncate text-sm text-slate-900">{bName}</div>
          <div className="w-16">
            <input
              disabled={disabled || !match.bEntryId}
              value={sb}
              onChange={(e) => setSb(e.target.value)}
              className="w-full rounded-lg border border-slate-200 px-2 py-1 text-right text-sm outline-none focus:border-slate-400 disabled:bg-slate-50"
              inputMode="numeric"
              placeholder="-"
            />
          </div>
        </div>
      </div>

      <div className="mt-2 flex items-center justify-between">
        <div className="text-xs text-slate-500">{disabled ? "Waiting for both players" : "Enter scores (no ties)"}</div>
        <Button
          variant="soft"
          disabled={!match.aEntryId || (!match.bEntryId && match.meta?.label !== "Bye")}
          onClick={() => onScore(match.id, ensureInt(sa), ensureInt(sb))}
        >
          Save
        </Button>
      </div>
    </div>
  );
}

function BracketColumns({ matches, entriesById, onScore }) {
  const rounds = useMemo(() => {
    const by = new Map();
    for (const m of matches) {
      const key = m.round;
      if (!by.has(key)) by.set(key, []);
      by.get(key).push(m);
    }
    for (const [k, arr] of by.entries()) arr.sort((a, b) => a.index - b.index);
    return [...by.entries()].sort((a, b) => a[0] - b[0]);
  }, [matches]);

  return (
    <div className="flex gap-4 overflow-x-auto pb-2">
      {rounds.map(([round, ms]) => (
        <div key={round} className="min-w-[280px]">
          <div className="mb-2 flex items-center justify-between">
            <div className="text-sm font-semibold text-slate-900">Round {round}</div>
            <Pill tone="blue">
              {ms.length} match{ms.length !== 1 ? "es" : ""}
            </Pill>
          </div>
          <div className="space-y-3">
            {ms.map((m) => (
              <MatchCard key={m.id} match={m} entriesById={entriesById} onScore={onScore} />
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

function Standings({ standings }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[640px] text-left text-sm">
        <thead className="text-xs text-slate-500">
          <tr>
            <th className="py-2">#</th>
            <th className="py-2">Name</th>
            <th className="py-2">P</th>
            <th className="py-2">W</th>
            <th className="py-2">L</th>
            <th className="py-2">PF</th>
            <th className="py-2">PA</th>
            <th className="py-2">Diff</th>
            <th className="py-2">Pts</th>
          </tr>
        </thead>
        <tbody>
          {standings.map((r, idx) => (
            <tr key={r.id} className={idx % 2 ? "bg-slate-50" : "bg-white"}>
              <td className="py-2 pl-2">{idx + 1}</td>
              <td className="py-2 font-medium text-slate-900">{r.name}</td>
              <td className="py-2">{r.played}</td>
              <td className="py-2">{r.wins}</td>
              <td className="py-2">{r.losses}</td>
              <td className="py-2">{r.pf}</td>
              <td className="py-2">{r.pa}</td>
              <td className="py-2">{r.diff}</td>
              <td className="py-2 font-semibold">{r.points}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="mt-2 text-xs text-slate-500">Tie-breakers: Points → Diff → PF → Name.</div>
    </div>
  );
}

export default function App() {
  const [tournaments, setTournaments] = useState([]);
  const [activeId, setActiveId] = useState(null);

  // Builder state
  const [name, setName] = useState("Friday Night Pool");
  const [mode, setMode] = useState("solo");
  const [format, setFormat] = useState("single");
  const [swissRounds, setSwissRounds] = useState("5");
  const [entryText, setEntryText] = useState("");
  const [entries, setEntries] = useState([]);
  const [warnings, setWarnings] = useState([]);

  const fileInputRef = useRef(null);

  useEffect(() => {
    const saved = safeParse(localStorage.getItem(LS_KEY), []);
    if (Array.isArray(saved)) {
      setTournaments(saved);
      if (saved[0]?.id) setActiveId(saved[0].id);
    }
  }, []);

  useEffect(() => {
    localStorage.setItem(LS_KEY, JSON.stringify(tournaments));
  }, [tournaments]);

  const active = useMemo(() => tournaments.find((t) => t.id === activeId) || null, [tournaments, activeId]);

  const entriesById = useMemo(() => {
    const map = new Map();
    if (!active) return map;
    for (const e of active.entries) map.set(e.id, formatEntry(e, active.mode));
    return map;
  }, [active]);

  const seMatches = useMemo(() => (active ? active.matches.filter((m) => m.kind === "SE") : []), [active]);
  const wbMatches = useMemo(() => (active ? active.matches.filter((m) => m.kind === "DE-W") : []), [active]);
  const lbMatches = useMemo(() => (active ? active.matches.filter((m) => m.kind === "DE-L") : []), [active]);
  const gfMatches = useMemo(() => (active ? active.matches.filter((m) => m.kind === "DE-GF") : []), [active]);
  const rrMatches = useMemo(() => (active ? active.matches.filter((m) => m.kind === "RR") : []), [active]);
  const swMatches = useMemo(() => (active ? active.matches.filter((m) => m.kind === "SW") : []), [active]);

  const rrStandings = useMemo(() => {
    if (!active || active.format !== "roundrobin") return null;
    return standingsForMatches(entriesById, rrMatches);
  }, [active, entriesById, rrMatches]);

  const swissStandings = useMemo(() => {
    if (!active || active.format !== "swiss") return null;
    return standingsForMatches(entriesById, swMatches);
  }, [active, entriesById, swMatches]);

  const swissInfo = useMemo(() => {
    if (!active || active.format !== "swiss") return null;
    const st = active.swissState || { currentRound: 1, byes: [] };
    const total = active.swissRounds || 5;
    const complete = swissRoundComplete(swMatches, st.currentRound);
    return { current: st.currentRound, total, complete };
  }, [active, swMatches]);

  function resetBuilderFromActive(t) {
    setName(t?.name || "New Tournament");
    setMode(t?.mode || "solo");
    setFormat(t?.format || "single");
    setEntries(t?.entries || []);
    setSwissRounds(String(t?.swissRounds || 5));
  }

  function addEntry() {
    const e = makeEntryFromText(entryText, mode);
    if (!e) return;
    setEntries((prev) => [...prev, e]);
    setEntryText("");
  }

  function removeEntry(id) {
    setEntries((prev) => prev.filter((e) => e.id !== id));
  }

  function clearBuilder() {
    setEntries([]);
    setEntryText("");
  }

  function importFromList(text) {
    const lines = text
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    const parsed = lines.map((l) => makeEntryFromText(l, mode)).filter(Boolean);
    setEntries((prev) => [...prev, ...parsed]);
  }

  function createTournament() {
    setWarnings([]);

    const min = format === "roundrobin" || format === "swiss" ? 3 : 2;
    const usableEntries = entries.filter(Boolean);
    if (usableEntries.length < min) {
      setWarnings([`Add at least ${min} ${mode === "duo" ? "teams" : "players"} to start.`]);
      return;
    }

    let gen;
    if (format === "single") gen = generateSingleElim(usableEntries);
    if (format === "roundrobin") gen = generateRoundRobin(usableEntries);
    if (format === "double") gen = generateDoubleElim(usableEntries);
    if (format === "swiss") gen = generateSwiss(usableEntries, Math.max(3, Math.min(8, Number(swissRounds) || 5)));

    const t = {
      id: uid(),
      name: name.trim() || "Untitled Tournament",
      mode,
      format,
      swissRounds: gen?.swissRounds || null,
      swissState: gen?.swissState || null,
      createdAt: nowISO(),
      updatedAt: nowISO(),
      status: "active",
      entries: usableEntries,
      matches: applyAutoByes(gen.matches),
      notes: "",
    };

    const ws = [];
    if (gen.warnings?.length) ws.push(...gen.warnings);
    setWarnings(ws);

    setTournaments((prev) => [t, ...prev]);
    setActiveId(t.id);
  }

  function updateActive(patch) {
    if (!active) return;
    setTournaments((prev) => prev.map((t) => (t.id === active.id ? { ...t, ...patch, updatedAt: nowISO() } : t)));
  }

  function onScore(matchId, sa, sb) {
    if (!active) return;
    let nextMatches = reportScore(active.matches, matchId, sa, sb);

    // Swiss: after a round completes, generate the next round pairings
    if (active.format === "swiss") {
      const st = active.swissState || { currentRound: 1, byes: [] };
      const rounds = active.swissRounds || 5;
      const sw = nextMatches.filter((m) => m.kind === "SW");

      if (swissRoundComplete(sw, st.currentRound) && st.currentRound < rounds) {
        const res = generateNextSwissRound({ entriesById, swMatches: sw, swissState: st, swissRounds: rounds });
        if (res) {
          nextMatches = applyAutoByes([...nextMatches, ...res.newMatches]);
          updateActive({ matches: nextMatches, swissState: res.nextState });
          return;
        }
      }
    }

    updateActive({ matches: nextMatches });
  }

  function deleteTournament(id) {
    setTournaments((prev) => prev.filter((t) => t.id !== id));
    if (activeId === id) {
      const next = tournaments.filter((t) => t.id !== id)[0]?.id || null;
      setActiveId(next);
    }
  }

  function exportActive() {
    if (!active) return;
    download(`tournament_${active.name.replace(/\s+/g, "_")}_${active.id}.json`, JSON.stringify(active, null, 2));
  }

  function importTournamentFile(file) {
    const reader = new FileReader();
    reader.onload = () => {
      const obj = safeParse(String(reader.result || ""), null);
      if (!obj || !obj.id || !obj.matches || !obj.entries) {
        setWarnings(["Import failed: not a valid tournament JSON."]);
        return;
      }
      obj.id = uid();
      obj.createdAt = nowISO();
      obj.updatedAt = nowISO();
      setTournaments((prev) => [obj, ...prev]);
      setActiveId(obj.id);
      setWarnings([]);
    };
    reader.readAsText(file);
  }

  return (
    <div className="min-h-screen bg-slate-50">
      <div className="mx-auto max-w-6xl px-4 py-6">
        <div className="mb-6 flex flex-col gap-2 md:flex-row md:items-end md:justify-between">
          <div>
            <div className="text-2xl font-bold text-slate-900">Pool Tournament Bracket Builder</div>
            <div className="text-sm text-slate-600">Single/Double Elim, Round Robin, and Swiss — saved locally.</div>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button variant="soft" onClick={exportActive} disabled={!active}>
              Export
            </Button>
            <input
              ref={fileInputRef}
              type="file"
              accept="application/json"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) importTournamentFile(f);
                e.target.value = "";
              }}
            />
            <Button variant="soft" onClick={() => fileInputRef.current?.click()}>
              Import
            </Button>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
          <div className="md:col-span-1">
            <Card title="Saved Tournaments" right={<Pill tone="purple">{tournaments.length} total</Pill>}>
              {tournaments.length === 0 ? (
                <div className="text-sm text-slate-600">No saved tournaments yet. Create one on the right.</div>
              ) : (
                <div className="space-y-2">
                  {tournaments.slice(0, 30).map((t) => (
                    <div
                      key={t.id}
                      className={classNames(
                        "rounded-xl border p-3",
                        t.id === activeId ? "border-slate-900 bg-slate-50" : "border-slate-200 bg-white"
                      )}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <button
                          onClick={() => {
                            setActiveId(t.id);
                            resetBuilderFromActive(t);
                            setWarnings([]);
                          }}
                          className="text-left"
                        >
                          <div className="text-sm font-semibold text-slate-900">{t.name}</div>
                          <div className="mt-1 flex flex-wrap gap-2">
                            <Pill tone="blue">{t.mode === "duo" ? "Duo" : "Solo"}</Pill>
                            <Pill tone="slate">
                              {t.format === "single" && "Single Elim"}
                              {t.format === "double" && "Double Elim"}
                              {t.format === "roundrobin" && "Round Robin"}
                              {t.format === "swiss" && `Swiss (${t.swissRounds || 5}r)`}
                            </Pill>
                            <Pill tone="amber">{t.entries?.length || 0} entries</Pill>
                          </div>
                          <div className="mt-1 text-xs text-slate-500">Updated: {prettyDate(t.updatedAt)}</div>
                        </button>
                        <Button variant="ghost" onClick={() => deleteTournament(t.id)}>
                          ✕
                        </Button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
              <div className="mt-3 text-xs text-slate-500">Stored on this device (localStorage).</div>
            </Card>
          </div>

          <div className="md:col-span-2 space-y-4">
            <Card title="Create a Tournament">
              <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
                <div className="md:col-span-2">
                  <div className="mb-1 text-xs font-medium text-slate-600">Tournament name</div>
                  <Input value={name} onChange={setName} placeholder="e.g., UWB Pool Night" />
                </div>
                <div>
                  <div className="mb-1 text-xs font-medium text-slate-600">Mode</div>
                  <Select
                    value={mode}
                    onChange={(v) => {
                      setMode(v);
                      setEntries([]);
                      setEntryText("");
                    }}
                    options={[
                      { value: "solo", label: "Solo (1 player)" },
                      { value: "duo", label: "Duo (teams of 2)" },
                    ]}
                  />
                </div>

                <div>
                  <div className="mb-1 text-xs font-medium text-slate-600">Format</div>
                  <Select
                    value={format}
                    onChange={setFormat}
                    options={[
                      { value: "single", label: "Single Elimination" },
                      { value: "double", label: "Double Elimination" },
                      { value: "roundrobin", label: "Round Robin" },
                      { value: "swiss", label: "Swiss" },
                    ]}
                  />
                </div>

                {format === "swiss" && (
                  <div>
                    <div className="mb-1 text-xs font-medium text-slate-600">Swiss rounds</div>
                    <Select
                      value={swissRounds}
                      onChange={setSwissRounds}
                      options={["3", "4", "5", "6", "7", "8"].map((v) => ({ value: v, label: `${v} rounds` }))}
                    />
                  </div>
                )}

                <div className="md:col-span-2">
                  <div className="mb-1 text-xs font-medium text-slate-600">Add {mode === "duo" ? "teams" : "players"}</div>
                  <div className="flex gap-2">
                    <Input value={entryText} onChange={setEntryText} placeholder={mode === "duo" ? "Team OR: Alice / Bob" : "Player name"} />
                    <Button onClick={addEntry} variant="primary" disabled={!entryText.trim()}>
                      Add
                    </Button>
                  </div>
                  <div className="mt-1 text-xs text-slate-500">Paste a list (one per line) then click “Import List”.</div>
                </div>

                <div className="flex items-end gap-2">
                  <Button
                    variant="soft"
                    onClick={() => {
                      if (!entryText.trim()) return;
                      importFromList(entryText);
                      setEntryText("");
                    }}
                    disabled={!entryText.trim()}
                  >
                    Import List
                  </Button>
                  <Button variant="ghost" onClick={clearBuilder}>
                    Clear
                  </Button>
                </div>
              </div>

              {warnings.length > 0 && (
                <div className="mt-3 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
                  <div className="mb-1 font-semibold">Heads up</div>
                  <ul className="list-disc pl-5">
                    {warnings.map((w, i) => (
                      <li key={i}>{w}</li>
                    ))}
                  </ul>
                </div>
              )}

              <div className="mt-4 grid grid-cols-1 gap-3 md:grid-cols-2">
                <div className="rounded-2xl border border-slate-200 bg-slate-50 p-3">
                  <div className="flex items-center justify-between">
                    <div className="text-sm font-semibold text-slate-900">
                      {entries.length} {mode === "duo" ? "teams" : "players"}
                    </div>
                    <Pill tone={entries.length >= 2 ? "green" : "red"}>{entries.length >= 2 ? "OK" : "Need more"}</Pill>
                  </div>
                  <div className="mt-2 max-h-40 overflow-auto space-y-2">
                    {entries.length === 0 ? (
                      <div className="text-sm text-slate-600">Add entries to see them here.</div>
                    ) : (
                      entries.map((e) => (
                        <div key={e.id} className="flex items-center justify-between rounded-xl bg-white px-3 py-2">
                          <div className="truncate text-sm text-slate-900">{formatEntry(e, mode)}</div>
                          <Button variant="ghost" onClick={() => removeEntry(e.id)}>
                            Remove
                          </Button>
                        </div>
                      ))
                    )}
                  </div>
                </div>

                <div className="rounded-2xl border border-slate-200 bg-white p-3">
                  <div className="text-sm font-semibold text-slate-900">Start</div>
                  <div className="mt-2 text-sm text-slate-600">Creates + saves the tournament automatically.</div>
                  <div className="mt-3">
                    <Button variant="primary" onClick={createTournament}>
                      Create tournament
                    </Button>
                  </div>
                  <div className="mt-2 text-xs text-slate-500">Seeding is randomized. BYEs auto-advance.</div>
                </div>
              </div>
            </Card>

            <Card
              title={active ? `Active: ${active.name}` : "Active Tournament"}
              right={
                active ? (
                  <div className="flex flex-wrap items-center gap-2">
                    <Pill tone="blue">{active.mode === "duo" ? "Duo" : "Solo"}</Pill>
                    <Pill tone="amber">{active.entries.length} entries</Pill>
                    <Pill tone="slate">{active.format}</Pill>
                  </div>
                ) : (
                  <Pill tone="slate">None selected</Pill>
                )
              }
            >
              {!active ? (
                <div className="text-sm text-slate-600">Select a tournament from the left, or create one above.</div>
              ) : (
                <div className="space-y-4">
                  {active.format === "single" && <BracketColumns matches={seMatches} entriesById={entriesById} onScore={onScore} />}

                  {active.format === "roundrobin" && (
                    <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                      <BracketColumns matches={rrMatches} entriesById={entriesById} onScore={onScore} />
                      {rrStandings ? <Standings standings={rrStandings} /> : null}
                    </div>
                  )}

                  {active.format === "swiss" && (
                    <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                      <div>
                        <div className="mb-2 flex items-center gap-2">
                          <div className="text-sm font-semibold text-slate-900">Pairings</div>
                          {swissInfo ? (
                            <Pill tone={swissInfo.complete ? "green" : "amber"}>
                              Round {swissInfo.current} of {swissInfo.total} {swissInfo.complete ? "complete" : "in progress"}
                            </Pill>
                          ) : null}
                        </div>
                        <div className="rounded-2xl border border-slate-200 bg-slate-50 p-3 text-sm text-slate-700">
                          Swiss auto-generates the next round when the current round is fully scored.
                        </div>
                        <div className="mt-3">
                          <BracketColumns matches={swMatches} entriesById={entriesById} onScore={onScore} />
                        </div>
                      </div>
                      <div>
                        <div className="mb-2 flex items-center gap-2">
                          <div className="text-sm font-semibold text-slate-900">Standings</div>
                          <Pill tone="blue">Win=2, Loss=0</Pill>
                        </div>
                        {swissStandings ? <Standings standings={swissStandings} /> : null}
                      </div>
                    </div>
                  )}

                  {active.format === "double" && (
                    <div className="space-y-4">
                      {wbMatches.length > 0 && <BracketColumns matches={wbMatches} entriesById={entriesById} onScore={onScore} />}
                      {lbMatches.length > 0 && <BracketColumns matches={lbMatches} entriesById={entriesById} onScore={onScore} />}
                      {gfMatches.length > 0 && (
                        <div className="max-w-md">
                          {gfMatches.map((m) => (
                            <MatchCard key={m.id} match={m} entriesById={entriesById} onScore={onScore} />
                          ))}
                        </div>
                      )}
                    </div>
                  )}

                  <div className="rounded-2xl border border-slate-200 bg-white p-3">
                    <div className="text-sm font-semibold text-slate-900">Notes</div>
                    <textarea
                      value={active.notes || ""}
                      onChange={(e) => updateActive({ notes: e.target.value })}
                      className="mt-2 w-full rounded-xl border border-slate-200 px-3 py-2 text-sm outline-none focus:border-slate-400"
                      rows={3}
                      placeholder="Rules, table assignments, race-to, entry fees, etc."
                    />
                    <div className="mt-2 text-xs text-slate-500">Created: {prettyDate(active.createdAt)} • Updated: {prettyDate(active.updatedAt)}</div>
                  </div>
                </div>
              )}
            </Card>
          </div>
        </div>
      </div>
    </div>
  );
}

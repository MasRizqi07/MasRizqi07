// scripts/generate-profile-card.mjs
//
// Self-hosted profile graphics for github.com/MasRizqi07.
// Run from the repository root:  node scripts/generate-profile-card.mjs
//
// Outputs
//   assets/system-info.svg          terminal-style identity card
//   assets/stats-bricks.svg         live contribution stats + weekly sparkline
//   assets/projects/<slug>.svg      one clickable card per featured project
//   assets/profile-data.json        last good data snapshot (fallback cache)
//   README.md                       only the block between the RECENT markers
//
// Data sources (all public, NO personal access token needed)
//   - https://github.com/users/<user>/contributions   public contribution calendar
//   - https://api.github.com/users/<user>[/repos]      public profile + repo list
//     (GITHUB_TOKEN is used when present only to raise the REST rate limit)
//
// Failure policy
//   - Network/data problems  -> logged, then fall back to the cached snapshot.
//   - Bugs in this script    -> the run FAILS (red) on purpose, so they get noticed.

import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";

// ---------------------------------------------------------------------
// 1. CONFIG  (edit this block, everything else is plumbing)
// ---------------------------------------------------------------------

const USER = "MasRizqi07";
const PROFILE_REPO = "MasRizqi07"; // the special profile repository itself
const TOKEN = process.env.GITHUB_TOKEN || process.env.GH_TOKEN || "";
const REPOS_FIXTURE = process.env.REPOS_FIXTURE || ""; // optional: saved JSON for offline tests

const CACHE_PATH = "assets/profile-data.json";
const README_PATH = "README.md";

const IDENTITY_ROWS = [
  ["Subject", "Achmad Rizqi Mubarok"],
  ["Role", "Full-Stack & Mobile Developer"],
  ["Org", "WebGenZ / GDGoC ITATS / HMIF ITATS"],
  ["Origin", "Surabaya, Indonesia"],
  ["Education", "Informatics Engineering, ITATS"],
  ["Status", "Building + Auditing + Shipping"],
  ["ToolChain", "VS Code, Git, Claude, Antigravity"],
  null,
  ["Core.Lang", "TypeScript, PHP, Java, Python, Dart"],
  ["Core.Frontend", "React, Next.js, Tailwind CSS"],
  ["Core.Backend", "NestJS, Laravel, Node.js"],
  ["Core.Database", "PostgreSQL, Prisma, Redis"],
  ["Core.Infra", "Vercel, Docker, GitHub Actions"],
  ["Core.Testing", "Vitest, Playwright, k6"],
  null,
  "LIVE_ROWS", // replaced by live repo rows when the REST API answered
  ["Grid.Mail", "achmadriskim07@gmail.com"],
  ["Grid.Portfolio", "pacoel-dev-folio.lovable.app"],
  ["Grid.LinkedIn", "ahmad-rizqi-mubarok-4b4598376"],
  ["Grid.GitHub", "@MasRizqi07"],
  ["Grid.Instagram", "@pacoel.dev"],
];

// status -> accent colour
const STATUS_COLOR = {
  "IN PROGRESS": "#ffbd2e",
  HARDENED: "#27c93f",
  STAGING: "#22d3ee",
  "GEMASTIK XIX": "#8b7cf6",
  ACTIVE: "#22d3ee",
};

const PROJECTS = [
  {
    repo: "War-Ticket-Platform",
    status: "IN PROGRESS",
    desc: "High-concurrency concert ticket checkout. Redis queue admission, distributed locking and Midtrans payment integrity for ticket-drop traffic.",
    tags: ["Next.js", "Upstash Redis", "Midtrans", "Supabase", "k6"],
  },
  {
    repo: "NgeBekasinYuk-Website",
    status: "HARDENED",
    desc: "C2C secondhand-tech marketplace with escrow. Server-authoritative orders and wallet, TOTP-protected admin, full audit trail.",
    tags: ["Next.js", "Prisma", "PostgreSQL", "Playwright"],
  },
  {
    repo: "warkop-yareh",
    status: "HARDENED",
    desc: "Cafe platform as a Turborepo monorepo: customer web, admin and API. Audited for IDOR, RLS gaps, signed payment webhooks, idempotent orders.",
    tags: ["NestJS", "Next.js", "Prisma", "Turborepo"],
  },
  {
    repo: "Kasbuka-Project",
    status: "STAGING",
    desc: "Community fundraising cash book. Append-only ledger with a SHA-256 hash chain and idempotent Midtrans sandbox webhooks.",
    tags: ["Next.js", "Prisma", "PostgreSQL", "Midtrans"],
  },
  {
    repo: "ICL-ITATS",
    status: "GEMASTIK XIX",
    desc: "Career Intelligence Platform built with a 3-person team: skill assessment, competency scoring and AI-assisted evaluation concepts.",
    tags: ["Laravel", "PHP", "Blade", "Tailwind"],
  },
  {
    repo: "CuanCerdas",
    status: "ACTIVE",
    desc: "Robo-advisor and financial literacy app for Gen Z: risk-profile quiz, rule-based allocation, paper trading on historical NAV data.",
    tags: ["Laravel", "Livewire", "Alpine.js"],
  },
];

const C = {
  bg: "#0a0e1a",
  panel: "#0f1420",
  border: "#2d2f45",
  accent: "#8b7cf6",
  cyan: "#22d3ee",
  text: "#c9d1d9",
  dim: "#6b7280",
  value: "#e5e7eb",
  green: "#27c93f",
};

const FONT =
  "ui-monospace, SFMono-Regular, Menlo, Consolas, 'Liberation Mono', 'DejaVu Sans Mono', monospace";

// ---------------------------------------------------------------------
// 2. SMALL HELPERS
// ---------------------------------------------------------------------

const esc = (s) =>
  String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" }[c]));

const fmtInt = (n) => Number(n).toLocaleString("en-US");

const fmtDay = (iso) =>
  new Date(iso + "T00:00:00Z").toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });

const monthShort = (iso) =>
  new Date(iso + "T00:00:00Z").toLocaleDateString("en-US", { month: "short", timeZone: "UTC" });

const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "");

function relTime(iso) {
  const days = Math.floor((Date.now() - new Date(iso).getTime()) / 86400000);
  if (days <= 0) return "today";
  if (days === 1) return "yesterday";
  if (days < 14) return `${days}d ago`;
  if (days < 60) return `${Math.floor(days / 7)}w ago`;
  if (days < 365) return `${Math.floor(days / 30)}mo ago`;
  return `${Math.floor(days / 365)}y ago`;
}

function wrap(text, max) {
  const words = text.split(/\s+/);
  const lines = [];
  let cur = "";
  for (const w of words) {
    if ((cur + " " + w).trim().length > max) {
      lines.push(cur);
      cur = w;
    } else {
      cur = (cur + " " + w).trim();
    }
  }
  if (cur) lines.push(cur);
  return lines;
}

function rng(seed) {
  let s = seed;
  return () => {
    s = (s * 9301 + 49297) % 233280;
    return s / 233280;
  };
}

// ---------------------------------------------------------------------
// 3. DATA FETCHING  (never throws: returns null on any problem)
// ---------------------------------------------------------------------

async function getText(url, headers = {}) {
  try {
    const res = await fetch(url, { headers: { "User-Agent": "profile-card-generator", ...headers } });
    if (!res.ok) {
      console.warn(`[warn] ${url} -> HTTP ${res.status}`);
      return null;
    }
    return await res.text();
  } catch (err) {
    console.warn(`[warn] ${url} -> ${err.message}`);
    return null;
  }
}

async function getJson(path) {
  const headers = { Accept: "application/vnd.github+json" };
  if (TOKEN) headers.Authorization = `Bearer ${TOKEN}`;
  const text = await getText(`https://api.github.com${path}`, headers);
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/** Parse the public contribution calendar (365 day cells + tooltips). */
async function fetchContributions() {
  const html = await getText(`https://github.com/users/${USER}/contributions`, { Accept: "text/html" });
  if (!html) return null;

  const cells = [...html.matchAll(/<td[^>]*data-date="([^"]+)"[^>]*id="([^"]+)"/g)].map((m) => ({
    date: m[1],
    id: m[2],
  }));
  const tips = new Map(
    [...html.matchAll(/<tool-tip[^>]*for="([^"]+)"[^>]*>\s*([^<]+?)\s*<\/tool-tip>/g)].map((m) => [m[1], m[2]]),
  );

  if (cells.length < 300 || tips.size < 300) {
    console.warn(`[warn] contribution calendar looked wrong (cells=${cells.length}, tips=${tips.size})`);
    return null;
  }

  const days = cells
    .map((c) => {
      const m = /^(\d+) contribution/.exec(tips.get(c.id) || "");
      return { date: c.date, count: m ? Number(m[1]) : 0 };
    })
    .sort((a, b) => a.date.localeCompare(b.date));

  return summarize(days);
}

function summarize(days) {
  const total = days.reduce((a, d) => a + d.count, 0);
  const activeDays = days.filter((d) => d.count > 0).length;

  let longest = 0, run = 0, runStart = "", longestRange = ["", ""];
  for (const d of days) {
    if (d.count > 0) {
      if (run === 0) runStart = d.date;
      run++;
      if (run > longest) {
        longest = run;
        longestRange = [runStart, d.date];
      }
    } else run = 0;
  }

  // current streak: today may still be empty, so start from yesterday in that case
  let i = days.length - 1;
  if (i >= 0 && days[i].count === 0) i--;
  let current = 0, curEnd = i >= 0 ? days[i].date : "", curStart = curEnd;
  while (i >= 0 && days[i].count > 0) {
    current++;
    curStart = days[i].date;
    i--;
  }

  // weekly sums (calendar columns are Sunday-first, 7 cells each)
  const weekly = [], weekStarts = [];
  for (let k = 0; k < days.length; k += 7) {
    const chunk = days.slice(k, k + 7);
    weekly.push(chunk.reduce((a, d) => a + d.count, 0));
    weekStarts.push(chunk[0].date);
  }

  return {
    total,
    activeDays,
    longest,
    longestRange: longest ? longestRange : null,
    current,
    currentRange: current ? [curStart, curEnd] : null,
    weekly,
    weekStarts,
    days: days.length,
    rangeStart: days[0].date,
    rangeEnd: days[days.length - 1].date,
  };
}

async function fetchRepos() {
  if (REPOS_FIXTURE && existsSync(REPOS_FIXTURE)) {
    console.log(`[info] using repo fixture ${REPOS_FIXTURE}`);
    return JSON.parse(readFileSync(REPOS_FIXTURE, "utf8"));
  }
  const all = [];
  for (let page = 1; page <= 5; page++) {
    const batch = await getJson(`/users/${USER}/repos?per_page=100&sort=pushed&page=${page}`);
    if (!Array.isArray(batch)) return all.length ? all : null;
    all.push(...batch);
    if (batch.length < 100) break;
  }
  return all;
}

function readCache() {
  try {
    return JSON.parse(readFileSync(CACHE_PATH, "utf8"));
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------
// 4. SVG: SYSTEM.INFO CARD
// ---------------------------------------------------------------------

function systemInfoSVG(live) {
  const W = 900;
  const cw = 7.5; // monospace advance at 12.5px (0.6em)
  const rightX = 470;
  const valueX = W - 40;
  const totalChars = Math.floor((valueX - rightX) / cw);
  const lineH = 19.5;
  const sepH = 10;
  const topY = 108;

  const rows = IDENTITY_ROWS.flatMap((r) => {
    if (r === "LIVE_ROWS") {
      if (!live) return [];
      const out = [];
      if (live.publicRepos != null) out.push(["Repos.Public", `${live.publicRepos} repositories`]);
      if (live.lastPush) out.push(["Last.Push", live.lastPush]);
      if (out.length) out.push(null);
      return out;
    }
    return [r];
  });

  let y = topY;
  let body = "";
  for (const r of rows) {
    if (!r) {
      y += sepH;
      continue;
    }
    const [k, v] = r;
    if (k.length + v.length > totalChars - 3) console.warn(`[warn] row too long, may overlap: ${k} / ${v}`);
    const dots = ".".repeat(Math.max(2, totalChars - k.length - v.length - 3));
    body += `
    <text x="${rightX}" y="${y}" font-size="12.5" fill="${C.accent}">${esc(k)}</text>
    <text x="${rightX + (k.length + 1) * cw}" y="${y}" font-size="12.5" fill="${C.dim}">${dots}</text>
    <text x="${valueX}" y="${y}" font-size="12.5" fill="${C.value}" text-anchor="end">${esc(v)}</text>`;
    y += lineH;
  }

  const H = Math.ceil(y + 44);

  // particle triangle with a handful of twinkling dots
  const rand = rng(42);
  const triCx = 235, triBase = H - 70, triSize = 250, apex = triBase - triSize;
  let dots = "";
  for (let i = 0; i < 430; i++) {
    let a = rand(), b = rand();
    if (a + b > 1) { a = 1 - a; b = 1 - b; }
    const px = triCx + a * (-triSize / 2) + b * (triSize / 2);
    const py = apex + (a + b) * triSize;
    const r = 1 + rand() * 1.6;
    const op = 0.25 + rand() * 0.65;
    const fill = rand() > 0.82 ? C.cyan : C.accent;
    const twinkle =
      i % 11 === 0
        ? `<animate attributeName="opacity" values="${op.toFixed(2)};0.08;${op.toFixed(2)}" dur="${(2 + rand() * 3).toFixed(1)}s" begin="${(rand() * 3).toFixed(1)}s" repeatCount="indefinite"/>`
        : "";
    dots += `<circle cx="${px.toFixed(1)}" cy="${py.toFixed(1)}" r="${r.toFixed(1)}" fill="${fill}" opacity="${op.toFixed(2)}">${twinkle}</circle>`;
  }

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="System info card for Achmad Rizqi Mubarok">
  <style>text{font-family:${FONT}}</style>
  <defs><clipPath id="r"><rect x="1" y="1" width="${W - 2}" height="${H - 2}" rx="14"/></clipPath></defs>
  <rect x="1" y="1" width="${W - 2}" height="${H - 2}" rx="14" fill="${C.bg}" stroke="${C.border}" stroke-width="1.5"/>
  <g clip-path="url(#r)">
    <rect width="${W}" height="42" fill="${C.panel}"/>
    <line x1="0" y1="42" x2="${W}" y2="42" stroke="${C.border}"/>
    <circle cx="26" cy="21" r="6" fill="#ff5f56"/><circle cx="46" cy="21" r="6" fill="#ffbd2e"/><circle cx="66" cy="21" r="6" fill="#27c93f"/>
    <text x="90" y="26" font-size="13" fill="${C.dim}">achmadriskim07@gmail.com -- % ./profile.sh --live</text>
    <circle cx="${W - 90}" cy="21" r="4" fill="${C.green}"><animate attributeName="opacity" values="1;0.25;1" dur="1.6s" repeatCount="indefinite"/></circle>
    <text x="${W - 78}" y="25" font-size="11" fill="${C.green}" letter-spacing="1">LIVE</text>

    <text x="40" y="76" font-size="12" fill="${C.cyan}" letter-spacing="2">VISUAL.MAP</text>
    ${dots}
    <line x1="420" y1="60" x2="420" y2="${H - 28}" stroke="${C.border}"/>

    <text x="${rightX}" y="76" font-size="12" fill="${C.cyan}" letter-spacing="2">SYSTEM.INFO</text>
    ${body}

    <text x="40" y="${H - 22}" font-size="12" fill="${C.dim}">&gt; More about me &amp; projects below in README<tspan fill="${C.cyan}">_<animate attributeName="fill-opacity" values="1;0;1" dur="1s" repeatCount="indefinite"/></tspan></text>
  </g>
</svg>`;
}

// ---------------------------------------------------------------------
// 5. SVG: STATS BRICKS + SPARKLINE
// ---------------------------------------------------------------------

function statsBricksSVG(s, extra, meta) {
  const W = 900, H = 316;
  const gap = 14;
  const tileW = (W - gap * 3) / 4;
  const range = (r) => (r ? `${fmtDay(r[0])} - ${fmtDay(r[1])}` : "no active streak");

  const tiles = [
    [fmtInt(s.total), "CONTRIBUTIONS", "last 12 months, public"],
    [fmtInt(s.activeDays), "ACTIVE DAYS", `of ${s.days || 365} days`],
    [fmtInt(s.current), "CURRENT STREAK", range(s.currentRange)],
    [fmtInt(s.longest), "LONGEST STREAK", range(s.longestRange)],
  ];

  let t = "";
  tiles.forEach(([big, label, sub], i) => {
    const x = i * (tileW + gap);
    const cx = x + tileW / 2;
    t += `
    <rect x="${x}" y="0" width="${tileW}" height="112" rx="12" fill="${C.panel}" stroke="${C.border}" stroke-width="1.5"/>
    <text x="${cx}" y="56" text-anchor="middle" font-size="34" font-weight="700" fill="${C.cyan}">${esc(big)}</text>
    <text x="${cx}" y="82" text-anchor="middle" font-size="11" fill="${C.text}" letter-spacing="1.5">${esc(label)}</text>
    <text x="${cx}" y="100" text-anchor="middle" font-size="10" fill="${C.dim}">${esc(sub)}</text>`;
  });

  // sparkline
  const px0 = 28, px1 = W - 28, py0 = 170, py1 = 236;
  const n = s.weekly.length;
  const max = Math.max(1, ...s.weekly);
  const X = (i) => px0 + (i * (px1 - px0)) / (n - 1);
  const Y = (v) => py1 - (v / max) * (py1 - py0);

  let line = `M ${X(0).toFixed(1)} ${Y(s.weekly[0]).toFixed(1)}`;
  for (let i = 1; i < n; i++) {
    const mx = (X(i - 1) + X(i)) / 2;
    line += ` C ${mx.toFixed(1)} ${Y(s.weekly[i - 1]).toFixed(1)}, ${mx.toFixed(1)} ${Y(s.weekly[i]).toFixed(1)}, ${X(i).toFixed(1)} ${Y(s.weekly[i]).toFixed(1)}`;
  }
  const area = `${line} L ${X(n - 1).toFixed(1)} ${py1} L ${X(0).toFixed(1)} ${py1} Z`;

  const peakI = s.weekly.indexOf(max);
  const peakX = X(peakI), peakY = Y(max);
  const peakAnchor = peakX > W - 140 ? "end" : peakX < 140 ? "start" : "middle";

  let months = "";
  let lastX = -100;
  s.weekStarts.forEach((d, i) => {
    if (i === 0 || monthShort(d) !== monthShort(s.weekStarts[i - 1])) {
      const x = X(i);
      if (x - lastX >= 34) {
        months += `<text x="${x.toFixed(1)}" y="256" font-size="10" fill="${C.dim}">${monthShort(d)}</text>`;
        lastX = x;
      }
    }
  });

  const grid = [0.25, 0.5, 0.75]
    .map((f) => `<line x1="${px0}" y1="${(py1 - f * (py1 - py0)).toFixed(1)}" x2="${px1}" y2="${(py1 - f * (py1 - py0)).toFixed(1)}" stroke="${C.border}" stroke-dasharray="2 5" opacity="0.6"/>`)
    .join("");

  const foot = [`source: public contribution calendar`, `refreshed ${meta.date} UTC${meta.stale ? " (cached snapshot)" : ""}`].join("  |  ");
  const extraTxt = [extra.publicRepos != null && `${extra.publicRepos} public repos`, extra.followers != null && `${extra.followers} ${extra.followers === 1 ? "follower" : "followers"}`, extra.stars != null && `${extra.stars} ${extra.stars === 1 ? "star" : "stars"}`]
    .filter(Boolean)
    .join("  |  ");

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="Contribution statistics for the last 12 months">
  <style>text{font-family:${FONT}}</style>
  <defs>
    <linearGradient id="fill" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="${C.accent}" stop-opacity="0.55"/>
      <stop offset="1" stop-color="${C.accent}" stop-opacity="0"/>
    </linearGradient>
  </defs>
  ${t}
  <rect x="0" y="128" width="${W}" height="162" rx="12" fill="${C.panel}" stroke="${C.border}" stroke-width="1.5"/>
  <text x="24" y="152" font-size="11" fill="${C.cyan}" letter-spacing="2">CONTRIBUTION.PULSE</text>
  <text x="${W - 24}" y="152" font-size="10" fill="${C.dim}" text-anchor="end">weekly total, last 12 months</text>
  ${grid}
  <path d="${area}" fill="url(#fill)"><animate attributeName="opacity" from="0" to="1" dur="1.6s" fill="freeze"/></path>
  <path d="${line}" fill="none" stroke="${C.cyan}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" pathLength="1" stroke-dasharray="1" stroke-dashoffset="0">
    <animate attributeName="stroke-dashoffset" from="1" to="0" dur="2.2s" fill="freeze"/>
  </path>
  <circle cx="${peakX.toFixed(1)}" cy="${peakY.toFixed(1)}" r="3.5" fill="${C.bg}" stroke="${C.cyan}" stroke-width="2"/>
  <text x="${peakX.toFixed(1)}" y="${Math.max(peakY - 9, 164).toFixed(1)}" font-size="10" fill="${C.text}" text-anchor="${peakAnchor}">peak ${max} (week of ${fmtDay(s.weekStarts[peakI])})</text>
  <circle cx="${X(n - 1).toFixed(1)}" cy="${Y(s.weekly[n - 1]).toFixed(1)}" r="3" fill="${C.green}"><animate attributeName="r" values="3;6;3" dur="2s" repeatCount="indefinite"/></circle>
  ${months}
  <text x="0" y="${H - 8}" font-size="10" fill="${C.dim}">${esc(foot)}</text>
  <text x="${W}" y="${H - 8}" font-size="10" fill="${C.dim}" text-anchor="end">${esc(extraTxt)}</text>
</svg>`;
}

// ---------------------------------------------------------------------
// 6. SVG: PROJECT CARD (one file per project, wrapped in a link by README)
// ---------------------------------------------------------------------

function projectCardSVG(p) {
  const W = 420, H = 176;
  const color = STATUS_COLOR[p.status] || C.cyan;
  const chipW = 29 + p.status.length * 6.5;
  const chipX = W - 16 - chipW;
  const lines = wrap(p.desc, 52).slice(0, 3);

  let pills = "";
  let x = 22;
  for (const tag of p.tags) {
    const w = tag.length * 6.1 + 18;
    pills += `<rect x="${x}" y="${H - 52}" width="${w.toFixed(1)}" height="20" rx="10" fill="${C.bg}" stroke="${C.border}"/>
    <text x="${(x + w / 2).toFixed(1)}" y="${H - 38}" font-size="10" fill="${C.cyan}" text-anchor="middle">${esc(tag)}</text>`;
    x += w + 6;
  }

  const desc = lines
    .map((l, i) => `<text x="22" y="${60 + i * 17}" font-size="11.5" fill="#9ca3af">${esc(l)}</text>`)
    .join("\n  ");

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(p.repo)}: ${esc(p.desc)}">
  <style>text{font-family:${FONT}}</style>
  <rect x="1" y="1" width="${W - 2}" height="${H - 2}" rx="12" fill="${C.panel}" stroke="${C.border}" stroke-width="1.5"/>
  <rect x="1" y="16" width="3.5" height="${H - 32}" rx="1.75" fill="${color}"/>
  <text x="22" y="34" font-size="15" font-weight="700" fill="${C.value}">${esc(p.repo)}<tspan fill="${C.cyan}">_<animate attributeName="fill-opacity" values="1;0;1" dur="1.2s" repeatCount="indefinite"/></tspan></text>
  <rect x="${chipX.toFixed(1)}" y="19" width="${chipW.toFixed(1)}" height="20" rx="10" fill="${color}" fill-opacity="0.14" stroke="${color}" stroke-opacity="0.7"/>
  <circle cx="${(chipX + 11).toFixed(1)}" cy="29" r="3" fill="${color}"/>
  <text x="${(chipX + 19).toFixed(1)}" y="33" font-size="9.5" fill="${color}" letter-spacing="0.8">${esc(p.status)}</text>
  ${desc}
  ${pills}
  <text x="22" y="${H - 14}" font-size="9.5" fill="${C.dim}">github.com/${USER}/${esc(p.repo)}</text>
  <path d="M ${W - 34} ${H - 18} h 12 m -5 -5 l 5 5 l -5 5" fill="none" stroke="${C.dim}" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>
</svg>`;
}

// ---------------------------------------------------------------------
// 7. README: live "recently active" block between markers
// ---------------------------------------------------------------------

function recentMarkdown(repos) {
  const featured = new Set(PROJECTS.map((p) => p.repo.toLowerCase()));
  const rows = repos
    .filter((r) => !r.fork && !r.archived && !r.private)
    .filter((r) => r.name.toLowerCase() !== PROFILE_REPO.toLowerCase() && !featured.has(r.name.toLowerCase()))
    .sort((a, b) => b.pushed_at.localeCompare(a.pushed_at))
    .slice(0, 6);
  if (!rows.length) return null;

  const lines = ["| Repository | Stack | Last push |", "|---|---|---|"];
  for (const r of rows) {
    lines.push(`| [${r.name}](https://github.com/${USER}/${r.name}) | ${r.language || "-"} | ${relTime(r.pushed_at)} |`);
  }
  return lines.join("\n");
}

function updateReadme(markdown) {
  if (!markdown || !existsSync(README_PATH)) return false;
  const src = readFileSync(README_PATH, "utf8");
  const re = /(<!--RECENT:START-->)[\s\S]*?(<!--RECENT:END-->)/;
  if (!re.test(src)) {
    console.warn("[warn] README markers not found, skipping recent-activity block");
    return false;
  }
  const next = src.replace(re, `$1\n${markdown}\n$2`);
  if (next !== src) writeFileSync(README_PATH, next);
  return next !== src;
}

// ---------------------------------------------------------------------
// 8. MAIN
// ---------------------------------------------------------------------

async function main() {
  mkdirSync("assets/projects", { recursive: true });

  const [liveContrib, repos, user] = await Promise.all([
    fetchContributions(),
    fetchRepos(),
    getJson(`/users/${USER}`),
  ]);

  const cache = readCache();
  let stale = false;
  let stats = liveContrib;
  if (!stats) {
    stale = true;
    stats = cache?.stats || null;
    console.warn(stats ? "[warn] using cached contribution snapshot" : "[error] no contribution data and no cache");
  }
  if (!stats) {
    // nothing to draw: keep existing files and fail loudly (data AND cache are both missing)
    throw new Error("No contribution data available (live fetch failed and no cache exists).");
  }

  const own = Array.isArray(repos) ? repos.filter((r) => !r.fork) : null;
  const extra = {
    publicRepos: user?.public_repos ?? (Array.isArray(repos) ? repos.length : cache?.extra?.publicRepos ?? null),
    followers: user?.followers ?? cache?.extra?.followers ?? null,
    stars: own ? own.reduce((a, r) => a + (r.stargazers_count || 0), 0) : cache?.extra?.stars ?? null,
    lastPush: Array.isArray(repos) && repos.length ? relTime(repos.map((r) => r.pushed_at).sort().pop()) : cache?.extra?.lastPush ?? null,
  };

  const meta = { date: new Date().toISOString().slice(0, 10), stale };

  writeFileSync("assets/system-info.svg", systemInfoSVG(extra));
  writeFileSync("assets/stats-bricks.svg", statsBricksSVG(stats, extra, meta));
  for (const p of PROJECTS) writeFileSync(`assets/projects/${slug(p.repo)}.svg`, projectCardSVG(p));

  if (!stale) writeFileSync(CACHE_PATH, JSON.stringify({ generatedOn: meta.date, stats, extra }, null, 2) + "\n");

  let readmeChanged = false;
  if (Array.isArray(repos)) readmeChanged = updateReadme(recentMarkdown(repos));

  console.log("Generated: system-info.svg, stats-bricks.svg, %d project cards", PROJECTS.length);
  console.log(
    `Stats: total=${stats.total} active=${stats.activeDays} current=${stats.current} longest=${stats.longest}${stale ? " (CACHED)" : " (LIVE)"}`,
  );
  console.log("Extra:", extra, "| README recent block changed:", readmeChanged);
}

main().catch((err) => {
  console.error("generate-profile-card failed:", err);
  process.exit(1);
});

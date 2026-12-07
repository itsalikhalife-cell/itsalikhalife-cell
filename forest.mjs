// Draws the contribution forest: one tree for each day of the current calendar year, in light and
// dark, plus the social pills that sit above it. Published to the output branch by
// .github/workflows/chart.yml. Run with LOGIN and GITHUB_TOKEN set.
// A Platane-style snake eats the forest, then the trees grow back. Tree timing is CSS @keyframes
// inside the SVG, and the snake is SMIL animateMotion, so both run in GitHub's <img>. The loop is
// 17.9s: the snake walks each week top to bottom, the grid stays empty, then the trees bounce back.
import { mkdir, writeFile } from 'node:fs/promises';

const LOGIN = process.env.LOGIN;
const TOKEN = process.env.GITHUB_TOKEN;
const OUT = 'dist';

const FONT = `-apple-system,BlinkMacSystemFont,'Segoe UI','Noto Sans',Helvetica,Arial,sans-serif`;

// A Sunday-start year grid at the same pitch as a full profile card (53 columns land on 880px).
const CELL = 15.5;
const CENTER0 = 37;
const GROUND0 = 34;
const LABEL_X = 32;
const LABEL_Y = 156;
const CARD_H = 174;
const CARD_R = 16;
// One loop. The snake crosses every cell in the first EAT seconds, the grid stays empty, then
// the trees bounce back, staggered by week, just before the loop restarts.
const CYCLE = 35.8;
const EAT = 16;
const REGROW_AT = 0.9;
const REGROW_SPAN = 0.055;

// Six steps from a faint sapling to a tall saturated crown. Thresholds are percentiles of this
// year's active days, so the whole gradient shows up however the year is shaped.
const LEVELS = [
	null,
	{ size: 11.2, stops: ['#e4f5ea', '#7fbf96', '#3c8c56'] },
	{ size: 12.8, stops: ['#d7f6c8', '#78c96c', '#389848'] },
	{ size: 14.4, stops: ['#c6f0ac', '#58c652', '#2a963c'] },
	{ size: 16.1, stops: ['#eef6a0', '#c2d446', '#7aa824'] },
	{ size: 18.0, stops: ['#ffe4a4', '#ffae1c', '#de7a0e'] },
	{ size: 20.0, stops: ['#ffc8a0', '#f07034', '#c24416'] },
];
const CUTS = [0.14, 0.32, 0.5, 0.68, 0.84];

const THEMES = {
	light: {
		card: '#fbfcfd',
		ink: '#172c33',
		stroke: '#172c33',
		strokeOpacity: 0.09,
		stub: '#e3ebf1',
		shadow: 0.16,
	},
	dark: {
		card: '#111821',
		ink: '#eef3f6',
		stroke: '#ffffff',
		strokeOpacity: 0.08,
		stub: '#243140',
		shadow: 0.35,
	},
};

const SOCIALS = [
	{
		file: 'social-x',
		label: '@ceokhalife',
		href: 'https://x.com/ceokhalife',
		alt: 'X @ceokhalife',
		icon: 'x',
		textWidth: 94,
	},
	{
		file: 'social-instagram',
		label: '@ceokhalifa',
		href: 'https://www.instagram.com/ceokhalifa/',
		alt: 'Instagram @ceokhalifa',
		icon: 'instagram',
		textWidth: 94,
	},
	{
		file: 'social-website',
		label: 'ceokhalifa.com',
		href: 'https://www.ceokhalifa.com',
		alt: 'ceokhalifa.com',
		icon: 'website',
		textWidth: 116,
	},
];

const fmt = (n) => Math.round(n).toLocaleString('en-US');
const n1 = (n) => (Math.round(n * 10) / 10).toString();
const esc = (s) =>
	String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

async function github(query, variables) {
	const res = await fetch('https://api.github.com/graphql', {
		method: 'POST',
		headers: {
			authorization: `bearer ${TOKEN}`,
			'content-type': 'application/json',
			'user-agent': 'contribution-forest',
		},
		body: JSON.stringify({ query, variables }),
	});
	const body = await res.json();
	if (!res.ok || body.errors) throw new Error(`GitHub API: ${JSON.stringify(body.errors ?? body)}`);
	return body.data;
}

const DAY = 86_400_000;

// One contributionsCollection call covers at most a year. A leap year is a day longer, so that
// case is read in two halves.
async function fetchDays(login, from, to) {
	const data = await github(
		`query($login: String!, $from: DateTime!, $to: DateTime!) { user(login: $login) {
      contributionsCollection(from: $from, to: $to) { contributionCalendar {
      weeks { contributionDays { date contributionCount } } } } } }`,
		{ from: from.toISOString(), login, to: to.toISOString() },
	);
	if (!data.user) throw new Error(`GitHub user ${login} not found`);
	return data.user.contributionsCollection.contributionCalendar.weeks
		.flatMap((w) => w.contributionDays)
		.map((d) => ({ count: d.contributionCount, date: d.date }));
}

async function contributions(login) {
	const year = new Date().getUTCFullYear();
	const from = new Date(Date.UTC(year, 0, 1));
	const yearEnd = new Date(Date.UTC(year, 11, 31, 23, 59, 59));
	const maxEnd = new Date(from.getTime() + 365 * DAY - 1000);
	if (yearEnd <= maxEnd) return { days: await fetchDays(login, from, yearEnd), year };
	const mid = new Date(Date.UTC(year, 6, 1));
	const first = await fetchDays(login, from, new Date(mid.getTime() - 1000));
	const second = await fetchDays(login, mid, yearEnd);
	return { days: [...first, ...second], year };
}

// Sunday in column zero, like the contribution calendar. Days outside the year are null so the
// first and last weeks stay aligned without drawing last December or next January.
function calendar(year, days) {
	const byDate = new Map(days.map((d) => [d.date, d.count]));
	const start = new Date(Date.UTC(year, 0, 1));
	start.setUTCDate(start.getUTCDate() - start.getUTCDay());
	const last = new Date(Date.UTC(year, 11, 31));
	const weeks = [];
	for (const cursor = new Date(start); cursor <= last; cursor.setUTCDate(cursor.getUTCDate() + 7)) {
		const week = [];
		for (let i = 0; i < 7; i++) {
			const day = new Date(cursor);
			day.setUTCDate(cursor.getUTCDate() + i);
			const date = day.toISOString().slice(0, 10);
			week.push(date.startsWith(String(year)) ? { count: byDate.get(date) ?? 0, date } : null);
		}
		weeks.push(week);
	}
	return weeks;
}

function levelFor(count, positive) {
	if (count <= 0 || positive.length === 0) return 0;
	if (positive.length === 1 || positive[0] === positive.at(-1)) return 4;
	let below = 0;
	let tied = 0;
	for (const n of positive) {
		if (n < count) below++;
		else if (n === count) tied++;
		else break;
	}
	const rank = (below + (tied - 1) / 2) / (positive.length - 1);
	for (let i = 0; i < CUTS.length; i++) if (rank < CUTS[i]) return i + 1;
	return LEVELS.length - 1;
}

// One round crown, drawn as a single filled path so the gradient covers the whole tree.
function circlePath(cx, cy, r) {
	return `M${n1(cx - r)} ${n1(cy)}a${n1(r)} ${n1(r)} 0 1 0 ${n1(r * 2)} 0a${n1(r)} ${n1(r)} 0 1 0 ${n1(-r * 2)} 0`;
}
// A round crown: a large top, two cheeks, and a lower puff so the silhouette stays a tree at 12px
// instead of pinching into a heart above the trunk.
const CROWN = [
	circlePath(6.7, 10.45, 4.15),
	circlePath(13.3, 10.45, 4.15),
	circlePath(10, 6.95, 5.55),
	circlePath(10, 12.05, 3.75),
].join('');

function treeSymbol(level) {
	const { stops } = LEVELS[level];
	const id = `t${level}`;
	return `<radialGradient id="g${level}" cx="0.32" cy="0.26" r="0.78">
      <stop offset="0" stop-color="${stops[0]}"/><stop offset=".55" stop-color="${stops[1]}"/><stop offset="1" stop-color="${stops[2]}"/>
    </radialGradient>
    <symbol id="${id}" viewBox="0 0 20 20">
      <ellipse cx="10" cy="18.55" rx="4.15" ry="0.95" fill="#0c1820" class="shadow"/>
      <rect x="8.85" y="13.35" width="2.3" height="5.15" rx="1.05" fill="#c0956a"/>
      <path fill="url(#g${level})" d="${CROWN}"/>
      <ellipse cx="8.15" cy="5.15" rx="1.9" ry="1.05" fill="#fff" opacity=".42" transform="rotate(-24 8.15 5.15)"/>
    </symbol>`;
}

function forest({ weeks, year, total }, themeName) {
	const theme = THEMES[themeName];
	const cols = weeks.length;
	const width = Math.round((CENTER0 + (cols - 1) * CELL + 13 / 2 + (CENTER0 - 13 / 2)) * 10) / 10;
	const positive = weeks
		.flat()
		.filter((d) => d && d.count > 0)
		.map((d) => d.count)
		.sort((a, b) => a - b);
	const cache = new Map();
	const levelOf = (count) => {
		if (!cache.has(count)) cache.set(count, levelFor(count, positive));
		return cache.get(count);
	};

	const cx = (col) => CENTER0 + col * CELL;
	const groundY = (row) => GROUND0 + row * CELL;
	// The <use> sits so the symbol's shadow (y 18.55 of 20) lands on the ground and the box is
	// centered on cx. The cell center is that same box center for a cell-sized tree, so the
	// snake and every tree share one grid.
	const SHADOW = 18.55 / 20;
	const cellX = cx;
	const cellY = (row) => groundY(row) - CELL * (SHADOW - 0.5);
	// Chronological order: each column is a week, Sunday at the top through Saturday at the
	// bottom, then the next week. Stop on today's cell so the snake never enters future days.
	// After that it climbs back up the same column and off the card, which only retraces days
	// it already ate.
	const todayISO = new Date().toISOString().slice(0, 10);
	const route = [{ x: cellX(0) - CELL * 1.6, y: cellY(0) }];
	let reachedToday = false;
	for (let col = 0; col < cols && !reachedToday; col++) {
		for (let row = 0; row < 7 && !reachedToday; row++) {
			const day = weeks[col][row];
			route.push({ col, row, x: cellX(col), y: cellY(row) });
			if (day && day.date >= todayISO) reachedToday = true;
		}
	}
	const last = route.at(-1);
	route.push({ x: last.x, y: -90 });
	forest.snakeEnd = reachedToday ? todayISO : 'full-year';
	// animateMotion keyPoints are fractions of path length, so arrival is distance, not point index.
	const along = [0];
	for (let i = 1; i < route.length; i++) {
		along.push(along[i - 1] + Math.hypot(route[i].x - route[i - 1].x, route[i].y - route[i - 1].y));
	}
	const pathLen = along.at(-1);
	const arrival = new Map();
	route.forEach((point, i) => {
		if (point.col == null) return;
		arrival.set(`${point.col}:${point.row}`, (along[i] / pathLen) * EAT);
	});

	let stubs = '';
	let trees = '';
	const frames = [];
	let eaten = 0;
	weeks.forEach((week, col) => {
		week.forEach((day, row) => {
			if (!day) return;
			const ground = groundY(row);
			stubs += `<ellipse cx="${n1(cx(col))}" cy="${n1(ground)}" rx="3.35" ry="1.7" fill="${theme.stub}"><title>${day.date}: ${day.count ? `${fmt(day.count)} ${day.count === 1 ? 'contribution' : 'contributions'}` : 'no contributions'}</title></ellipse>`;
			if (day.count <= 0) return;
			const level = levelOf(day.count);
			const size = LEVELS[level].size;
			const y = ground - size * (18.55 / 20);
			const at = arrival.get(`${col}:${row}`) ?? 0;
			// Gone exactly when the head reaches this center. The shrink is the one step into the cell,
			// so trees ahead of the head are still whole.
			const regrow = CYCLE * REGROW_AT + (col / Math.max(1, cols - 1)) * CYCLE * REGROW_SPAN + (6 - row) * 0.024;
			const marks = [Math.max(0, at - 0.18), at, regrow, regrow + 0.32, regrow + 0.64].map((t) => (t / CYCLE) * 100);
			for (let i = 0; i < marks.length; i++) {
				if (marks[i] <= (i ? marks[i - 1] : 0)) marks[i] = (i ? marks[i - 1] : 0) + 0.05;
			}
			const [a, b, c, d, e] = marks.map((p) => p.toFixed(2));
			const name = `e${eaten++}`;
			const around = (scale) =>
				`translate(${n1(cx(col))}px,${n1(ground)}px) scale(${scale}) translate(-${n1(cx(col))}px,-${n1(ground)}px)`;
			frames.push(
				`@keyframes ${name}{0%,${a}%{transform:${around(1)}}${b}%,${c}%{transform:${around(0)}}${d}%{transform:${around(1.15)}}${e}%,100%{transform:${around(1)}}}`,
			);
			trees += `<g style="animation:${name} ${CYCLE}s linear infinite"><title>${day.date}: ${fmt(day.count)} ${day.count === 1 ? 'contribution' : 'contributions'}</title><use href="#t${level}" x="${n1(cx(col) - size / 2)}" y="${n1(y)}" width="${n1(size)}" height="${n1(size)}"/></g>`;
		});
	});

	// Overlapping circles, each a fraction of a cell behind the one in front, so they read as one
	// tapered snake instead of separate dots. Tail is painted first; the head is last and largest.
	const speed = pathLen / EAT;
	const spacing = 5.2;
	const beadCount = 12;
	const beads = Array.from({ length: beadCount }, (_, i) => {
		const t = i / (beadCount - 1);
		return {
			r: n1(3.15 + t * 2.55),
			fill: i === beadCount - 1 ? '#3ee25f' : `hsl(${(118 - t * 8).toFixed(0)}, ${(62).toFixed(0)}%, ${(78 - t * 28).toFixed(0)}%)`,
			lag: ((beadCount - 1 - i) * spacing) / speed,
		};
	});
	const path = route.map((p, i) => `${i ? 'L' : 'M'}${n1(p.x)},${n1(p.y)}`).join(' ');
	const eatShare = (EAT / CYCLE).toFixed(4);
	const snake = beads
		.map(
			(bead) =>
				`<circle r="${bead.r}" fill="${bead.fill}" stroke="${theme.ink}" stroke-opacity="0.14" stroke-width="0.65" cx="0" cy="0" opacity="0"><animate attributeName="opacity" to="1" begin="${bead.lag.toFixed(3)}s" dur="0.02s" fill="freeze"/><animateMotion dur="${CYCLE}s" repeatCount="indefinite" begin="${bead.lag.toFixed(3)}s" calcMode="linear" keyPoints="0;1;1" keyTimes="0;${eatShare};1" path="${path}"/></circle>`,
		)
		.join('');
	forest.snake = { cells: route.length, eaten };

	const label = `${fmt(total)} contributions in ${year}`;
	const defs = LEVELS.map((level, i) => (level ? treeSymbol(i) : '')).join('');
	return `<svg xmlns="http://www.w3.org/2000/svg" width="${n1(width)}" height="${CARD_H}" viewBox="0 0 ${n1(width)} ${CARD_H}" font-family="${FONT}" role="img" aria-label="${esc(label)}">
  <title>${esc(label)}</title>
  <defs>
    ${defs}
    <clipPath id="card"><rect width="${n1(width)}" height="${CARD_H}" rx="${CARD_R}"/></clipPath>
    <style>
      text { font-variant-numeric: tabular-nums; }
      .shadow { opacity: ${theme.shadow}; }
      ${frames.join('')}
    </style>
  </defs>
  <rect width="${n1(width)}" height="${CARD_H}" rx="${CARD_R}" fill="${theme.card}"/>
  <g clip-path="url(#card)">
    ${stubs}
    ${trees}
    ${snake}
    <text x="${LABEL_X}" y="${LABEL_Y}" font-size="16" fill="${theme.ink}">${esc(label)}</text>
  </g>
  <rect x=".5" y=".5" width="${n1(width - 1)}" height="${CARD_H - 1}" rx="${CARD_R - 0.5}" fill="none" stroke="${theme.stroke}" stroke-opacity="${theme.strokeOpacity}"/>
</svg>
`;
}

function icon(name, ink) {
	if (name === 'x') {
		return `<svg x="12" y="10" width="16" height="16" viewBox="0 0 24 24"><path fill="${ink}" d="M18.9 1.15h3.68l-8.04 9.19L24 22.85h-7.4l-5.8-7.59-6.64 7.59H.47l8.6-9.83L0 1.15h7.59l5.25 6.93ZM17.61 20.64h2.04L6.49 3.24H4.3Z"/></svg>`;
	}
	if (name === 'instagram') {
		return `<svg x="12" y="10" width="16" height="16" viewBox="0 0 24 24">
      <rect x="2.6" y="2.6" width="18.8" height="18.8" rx="5.4" fill="none" stroke="${ink}" stroke-width="1.9"/>
      <circle cx="12" cy="12" r="4.15" fill="none" stroke="${ink}" stroke-width="1.9"/>
      <circle cx="17.35" cy="6.65" r="1.15" fill="${ink}"/>
    </svg>`;
	}
	return `<svg x="12" y="10" width="16" height="16" viewBox="0 0 24 24">
    <circle cx="12" cy="12" r="8.6" fill="none" stroke="${ink}" stroke-width="1.8"/>
    <ellipse cx="12" cy="12" rx="3.7" ry="8.6" fill="none" stroke="${ink}" stroke-width="1.8"/>
    <path d="M3.5 12h17M5.1 7.7h13.8M5.1 16.3h13.8" fill="none" stroke="${ink}" stroke-width="1.8" stroke-linecap="round"/>
  </svg>`;
}

function pill(social, themeName) {
	const theme = THEMES[themeName];
	const textX = 36;
	const width = Math.ceil(textX + social.textWidth + 15);
	const height = 36;
	return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" font-family="${FONT}" role="img" aria-label="${esc(social.alt)}">
  <title>${esc(social.alt)}</title>
  <a href="${esc(social.href)}">
    <rect x=".5" y=".5" width="${width - 1}" height="${height - 1}" rx="${(height - 1) / 2}" fill="${theme.card}" stroke="${theme.stroke}" stroke-opacity="${theme.strokeOpacity}"/>
    ${icon(social.icon, theme.ink)}
    <text x="${textX}" y="23" font-size="14" font-weight="600" fill="${theme.ink}">${esc(social.label)}</text>
  </a>
</svg>
`;
}

if (!LOGIN || !TOKEN) throw new Error('Set LOGIN and GITHUB_TOKEN');
const { days, year } = await contributions(LOGIN);
const weeks = calendar(year, days);
const total = weeks.flat().reduce((sum, day) => sum + (day ? day.count : 0), 0);
await mkdir(OUT, { recursive: true });
for (const theme of ['light', 'dark']) {
	await writeFile(`${OUT}/forest-${theme}.svg`, forest({ total, weeks, year }, theme));
	for (const social of SOCIALS) {
		await writeFile(`${OUT}/${social.file}-${theme}.svg`, pill(social, theme));
	}
}
const trees = weeks.flat().filter((day) => day && day.count > 0).length;
console.log(
	`Drew ${LOGIN}: ${fmt(total)} contributions in ${year}, ${trees} trees, ${weeks.length} weeks, snake ${forest.snake.cells} cells through ${forest.snakeEnd}`,
);

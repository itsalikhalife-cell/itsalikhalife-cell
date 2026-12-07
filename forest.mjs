// Draws the contribution forest: one tree for each day of the current calendar year, in light and
// dark, plus the social pills that sit above it. Published to the output branch by
// .github/workflows/chart.yml. Run with LOGIN and GITHUB_TOKEN set.
// A Platane/snk snake eats the forest, then the trees grow back. The route is that project's
// solver (snk-solver.mjs). Consecutive cells that are not orthogonally adjacent get the cells
// in between filled in, so the head moves one cell per frame. Frame i is drawn from path[i]
// alone: the head is that cell, and a tree is still on screen only when its cell is not among
// path[0..i]. pack-forest.py turns those PNGs into the GIFs the README embeds.
import { spawnSync } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import sharp from 'sharp';
import { createEmptyGrid, createSnakeFromCells, getBestRoute, getHeadX, getHeadY, setColor } from './snk-solver.mjs';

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
// One solver cell per frame at 30fps. After the path, the card is empty for 1.5s, then the
// forest is back for 1s, and the GIF loops.
const STEP = 1 / 30;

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

// Platane's snake4 starts just above the grid, head on the left, body trailing right.
// Platane's snake4 starts just above the grid, head on the left, body trailing right.
function solverHeads(weeks, levelOf, todayISO) {
	if (solverHeads.cache) return solverHeads.cache;
	const grid = createEmptyGrid(weeks.length, 7);
	const trees = [];
	for (let x = 0; x < weeks.length; x++) {
		for (let y = 0; y < 7; y++) {
			const day = weeks[x][y];
			if (!day || day.count <= 0 || day.date > todayISO) continue;
			setColor(grid, x, y, levelOf(day.count));
			trees.push({ x, y, date: day.date });
		}
	}
	const snake = createSnakeFromCells([
		{ x: 0, y: -1 },
		{ x: 1, y: -1 },
		{ x: 2, y: -1 },
		{ x: 3, y: -1 },
	]);
	const chain = getBestRoute(grid, snake);
	const heads = chain.map((step) => ({ x: getHeadX(step), y: getHeadY(step) }));
	solverHeads.cache = { heads, trees };
	return solverHeads.cache;
}

// Orthogonal walk. Every step changes column or row by exactly 1, never both, never more.
function walk(from, to) {
	const cells = [];
	let col = from.col;
	let row = from.row;
	const sx = Math.sign(to.col - col);
	const sy = Math.sign(to.row - row);
	while (col !== to.col) {
		col += sx;
		cells.push({ col, row });
	}
	while (row !== to.row) {
		row += sy;
		cells.push({ col, row });
	}
	return cells;
}

function connectedPath(heads) {
	const path = [{ col: heads[0].x, row: heads[0].y }];
	for (let i = 1; i < heads.length; i++) {
		const next = { col: heads[i].x, row: heads[i].y };
		const prev = path[path.length - 1];
		if (prev.col === next.col && prev.row === next.row) continue;
		path.push(...walk(prev, next));
	}
	for (let i = 1; i < path.length; i++) {
		const dx = Math.abs(path[i].col - path[i - 1].col);
		const dy = Math.abs(path[i].row - path[i - 1].row);
		if (dx + dy !== 1) throw new Error(`path jump at ${i}: ${path[i - 1].col},${path[i - 1].row} -> ${path[i].col},${path[i].row}`);
	}
	return path;
}

function sceneSvg({ width, theme, defs, stubs, treeMarkup, snake, debugMarkup, label }) {
	return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${CARD_H}" viewBox="0 0 ${width} ${CARD_H}" font-family="${FONT}">
  <defs>${defs}<clipPath id="card"><rect width="${width}" height="${CARD_H}" rx="${CARD_R}"/></clipPath></defs>
  <rect width="${width}" height="${CARD_H}" rx="${CARD_R}" fill="${theme.card}"/>
  <g clip-path="url(#card)">
    ${stubs}
    ${treeMarkup}
    ${snake}
    ${debugMarkup}
    <text x="${LABEL_X}" y="${LABEL_Y}" font-size="16" fill="${theme.ink}">${esc(label)}</text>
  </g>
  <rect x=".5" y=".5" width="${width - 1}" height="${CARD_H - 1}" rx="${CARD_R - 0.5}" fill="none" stroke="${theme.stroke}" stroke-opacity="${theme.strokeOpacity}"/>
</svg>`;
}

function snakeMarkup(cells, ink) {
	let marks = '';
	cells.forEach((cell, index) => {
		const t = cells.length === 1 ? 1 : index / (cells.length - 1);
		const radius = 3.15 + t * 3.15;
		const fill = index === cells.length - 1 ? '#3ee25f' : `hsl(${(122 - t * 10).toFixed(0)},64%,${(76 - t * 30).toFixed(0)}%)`;
		marks += `<circle cx="${n1(cell.x)}" cy="${n1(cell.y)}" r="${n1(radius)}" fill="${fill}" stroke="${ink}" stroke-opacity="0.14" stroke-width="0.55"/>`;
	});
	return marks;
}

// Frame i shows the head on path[i]. A tree is drawn only when its cell has not yet appeared in path[0..i].
async function renderTheme(sharp, { weeks, year, total, path, trees, firstVisit, themeName, debug, dir }) {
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
	const cellY = (row) => groundY(row) - CELL * (18.55 / 20 - 0.5);
	for (const cell of path) {
		cell.x = cx(cell.col);
		cell.y = cellY(cell.row);
	}
	const defs = LEVELS.map((level, index) => (level ? treeSymbol(index) : '')).join('');
	const todayISO = new Date().toISOString().slice(0, 10);
	let stubs = '';
	const treeBits = [];
	weeks.forEach((week, col) => {
		week.forEach((day, row) => {
			if (!day) return;
			const ground = groundY(row);
			stubs += `<ellipse cx="${n1(cx(col))}" cy="${n1(ground)}" rx="3.35" ry="1.7" fill="${theme.stub}"/>`;
			if (day.count <= 0 || day.date > todayISO) return;
			const level = levelOf(day.count);
			const size = LEVELS[level].size;
			const y = ground - size * (18.55 / 20);
			treeBits.push({
				key: `${col},${row}`,
				markup: `<use href="#t${level}" x="${n1(cx(col) - size / 2)}" y="${n1(y)}" width="${n1(size)}" height="${n1(size)}"/>`,
			});
		});
	});
	const label = `${fmt(total)} contributions in ${year}`;
	const holdFrames = Math.round(1.5 / STEP);
	const regrowFrames = Math.round(1 / STEP);
	const frames = path.length + holdFrames + regrowFrames;
	await mkdir(dir, { recursive: true });
	const raster = async (svg, file) => {
		const png = await sharp(Buffer.from(svg)).png().toBuffer();
		await writeFile(file, png);
	};
	for (let i = 0; i < path.length; i++) {
		const eaten = new Set();
		for (let k = 0; k <= i; k++) {
			const key = `${path[k].col},${path[k].row}`;
			if (firstVisit.get(key) !== undefined && firstVisit.get(key) <= i) eaten.add(key);
		}
		const treeMarkup = treeBits.filter((bit) => !eaten.has(bit.key)).map((bit) => bit.markup).join('');
		const body = [];
		for (let k = 3; k >= 0; k--) if (path[i - k]) body.push(path[i - k]);
		const head = path[i];
		const headKey = `${head.col},${head.row}`;
		let debugMarkup = '';
		if (debug && firstVisit.get(headKey) === i) {
			debugMarkup += `<rect x="${n1(head.x - 6)}" y="${n1(head.y - 6)}" width="12" height="12" fill="#ff1744"/>`;
		}
		if (debug) {
			debugMarkup += `<rect x="${n1(head.x - CELL / 2)}" y="${n1(head.y - CELL / 2)}" width="${CELL}" height="${CELL}" fill="none" stroke="#00e5ff" stroke-width="2.4"/>`;
		}
		const svg = sceneSvg({
			width,
			theme,
			defs,
			stubs,
			treeMarkup,
			snake: snakeMarkup(body, theme.ink),
			debugMarkup,
			label,
		});
		await raster(svg, `${dir}/${String(i).padStart(4, '0')}.png`);
		if (i === 0 || i % 200 === 0) console.log(`${themeName}${debug ? ' debug' : ''} frame ${i}/${frames}`);
	}
	const emptySvg = sceneSvg({
		width,
		theme,
		defs,
		stubs,
		treeMarkup: '',
		snake: '',
		debugMarkup: '',
		label,
	});
	const emptyPng = await sharp(Buffer.from(emptySvg)).png().toBuffer();
	for (let h = 0; h < holdFrames; h++) {
		await writeFile(`${dir}/${String(path.length + h).padStart(4, '0')}.png`, emptyPng);
	}
	const fullSvg = sceneSvg({
		width,
		theme,
		defs,
		stubs,
		treeMarkup: treeBits.map((bit) => bit.markup).join(''),
		snake: '',
		debugMarkup: '',
		label,
	});
	const fullPng = await sharp(Buffer.from(fullSvg)).png().toBuffer();
	for (let r = 0; r < regrowFrames; r++) {
		await writeFile(`${dir}/${String(path.length + holdFrames + r).padStart(4, '0')}.png`, fullPng);
	}
	return { frames, width };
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
const positive = weeks
	.flat()
	.filter((d) => d && d.count > 0)
	.map((d) => d.count)
	.sort((a, b) => a - b);
const levelCache = new Map();
const levelOf = (count) => {
	if (!levelCache.has(count)) levelCache.set(count, levelFor(count, positive));
	return levelCache.get(count);
};
const todayISO = new Date().toISOString().slice(0, 10);
const solved = solverHeads(weeks, levelOf, todayISO);
const path = connectedPath(solved.heads);
const treeSet = new Set(solved.trees.map((tree) => `${tree.x},${tree.y}`));
const firstVisit = new Map();
path.forEach((cell, index) => {
	const key = `${cell.col},${cell.row}`;
	if (treeSet.has(key) && !firstVisit.has(key)) firstVisit.set(key, index);
});
const missed = solved.trees.filter((tree) => !firstVisit.has(`${tree.x},${tree.y}`));
if (missed.length) throw new Error(`path misses ${missed.length} trees, first ${missed[0].x},${missed[0].y}`);
await mkdir(OUT, { recursive: true });
for (const social of SOCIALS) {
	for (const theme of ['light', 'dark']) {
		await writeFile(`${OUT}/${social.file}-${theme}.svg`, pill(social, theme));
	}
}
const shared = { weeks, year, total, path, trees: solved.trees, firstVisit };
const lightDir = '/tmp/forest-light-frames';
const darkDir = '/tmp/forest-dark-frames';
const debugDir = '/tmp/forest-debug-frames';
const only = process.env.FOREST_ONLY || '';
console.log(`Path ${path.length} cells, 4-connected, ${solved.trees.length} trees, one cell per frame`);
if (process.env.FOREST_SOLVE_ONLY === '1') {
	await writeFile(
		`${OUT}/snake-debug.json`,
		JSON.stringify({
			cells: path.map((cell) => [cell.col, cell.row]),
			trees: solved.trees.map((tree) => [tree.x, tree.y]),
			first: [...firstVisit.entries()],
		}),
	);
	process.exit(0);
}
if (only !== 'debug') {
	await renderTheme(sharp, { ...shared, themeName: 'light', debug: false, dir: lightDir });
	await renderTheme(sharp, { ...shared, themeName: 'dark', debug: false, dir: darkDir });
	packGif(lightDir, `${OUT}/forest-light.gif`);
	packGif(darkDir, `${OUT}/forest-dark.gif`);
}
if (only === 'debug' || process.env.FOREST_DEBUG === '1') {
	await renderTheme(sharp, { ...shared, themeName: 'light', debug: true, dir: debugDir });
}
await writeFile(
	`${OUT}/snake-debug.json`,
	JSON.stringify({
		cells: path.length,
		trees: solved.trees.length,
		step: STEP,
		arrivals: solved.trees.map((tree) => ({
			col: tree.x,
			row: tree.y,
			frame: firstVisit.get(`${tree.x},${tree.y}`),
		})),
	}),
);
console.log('Frames ready');

function packGif(dir, out) {
	const res = spawnSync('python3', ['pack-forest.py', dir, out], { stdio: 'inherit' });
	if (res.status !== 0) throw new Error(`Could not pack ${out}`);
}

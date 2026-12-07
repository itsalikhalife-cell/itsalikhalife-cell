// Draws the contribution forest: one tree for each day of the current calendar year, in light and
// dark, plus the social pills that sit above it. Published to the output branch by
// .github/workflows/chart.yml. Run with LOGIN and GITHUB_TOKEN set.
// A Platane/snk snake eats the forest, then the trees grow back. The route is that project's
// solver (snk-solver.mjs): a length-4 snake that clears every colored cell, cluster to cluster,
// tunneling outside instead of sweeping empty columns. Tree timing is CSS @keyframes inside the
// SVG, and the snake is SMIL animateMotion, so both run in GitHub's <img>. The loop is 45s.
import { mkdir, writeFile } from 'node:fs/promises';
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
// One loop. Most of the eat is the slow pass over trees. Tunnels and the outside run between
// clusters are much shorter in time, then the grid stays empty and the trees bounce back.
const CYCLE = 45;
const EAT = 37;
const LEAD_TIME = 0.7;
const EXIT_TIME = 0.75;
// How long the head stays centered on a tree after it arrives, so the pop is visibly under the head.
const DWELL = 0.07;
const REGROW_AT = 0.875;
const REGROW_SPAN = 0.07;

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

function cubicAt(p1, c1, c2, p2, t) {
	const u = 1 - t;
	return {
		x: u * u * u * p1.x + 3 * u * u * t * c1.x + 3 * u * t * t * c2.x + t * t * t * p2.x,
		y: u * u * u * p1.y + 3 * u * u * t * c1.y + 3 * u * t * t * c2.y + t * t * t * p2.y,
	};
}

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

// Rounded elbows of about one cell, then straight runs. Sampled as a polyline so SMIL keyPoints
// (fractions of browser path length) land on the same centers we measure here.
function buildSmoothPath(knots) {
	const verts = [];
	const knotAt = [];
	const add = (pt, isKnot) => {
		const x = Math.round(pt.x * 10) / 10;
		const y = Math.round(pt.y * 10) / 10;
		const prev = verts[verts.length - 1];
		if (prev && prev.x === x && prev.y === y) {
			if (isKnot) knotAt.push(verts.length - 1);
			return;
		}
		verts.push({ x, y });
		if (isKnot) knotAt.push(verts.length - 1);
	};
	for (let i = 0; i < knots.length - 1; i++) {
		const p0 = knots[Math.max(0, i - 1)];
		const p1 = knots[i];
		const p2 = knots[i + 1];
		const p3 = knots[Math.min(knots.length - 1, i + 2)];
		const dist = Math.hypot(p2.x - p1.x, p2.y - p1.y) || 0.01;
		const steps = Math.max(8, Math.ceil(dist / 2.2));
		const maxH = Math.min(CELL * 0.52, dist * 0.42);
		const bisector = (ax, ay, bx, by) => {
			const al = Math.hypot(ax, ay) || 1;
			const bl = Math.hypot(bx, by) || 1;
			let x = ax / al + bx / bl;
			let y = ay / al + by / bl;
			const l = Math.hypot(x, y);
			if (l < 0.25) return { x: bx / bl, y: by / bl };
			return { x: x / l, y: y / l };
		};
		const t1 = bisector(p1.x - p0.x, p1.y - p0.y, p2.x - p1.x, p2.y - p1.y);
		const t2 = bisector(p2.x - p1.x, p2.y - p1.y, p3.x - p2.x, p3.y - p2.y);
		const c1 = { x: p1.x + t1.x * maxH, y: p1.y + t1.y * maxH };
		const c2 = { x: p2.x - t2.x * maxH, y: p2.y - t2.y * maxH };
		for (let s = 0; s < steps; s++) {
			add(s === 0 ? p1 : cubicAt(p1, c1, c2, p2, s / steps), s === 0);
		}
	}
	add(knots[knots.length - 1], true);
	const knotLen = [];
	let total = 0;
	let cursor = 0;
	for (let i = 0; i < verts.length; i++) {
		if (i > 0) total += Math.hypot(verts[i].x - verts[i - 1].x, verts[i].y - verts[i - 1].y);
		while (knotAt[cursor] === i) {
			knotLen.push(total);
			cursor++;
		}
	}
	const d = verts.map((p, i) => `${i ? 'L' : 'M'}${p.x},${p.y}`).join('');
	return { d, total, knotLen, verts, knotAt };
}

// Same numbers that get written into animateMotion. keyTimes are fractions of the cycle.
function quantizeMotion(rawTimes, rawPoints) {
	const keyTimes = rawTimes.slice();
	const keyPoints = rawPoints.slice();
	keyTimes.push(1);
	keyPoints.push(keyPoints[keyPoints.length - 1]);
	for (let i = 1; i < keyTimes.length; i++) {
		if (!(keyTimes[i] > keyTimes[i - 1])) keyTimes[i] = Math.min(1, keyTimes[i - 1] + 0.00002);
	}
	keyTimes[keyTimes.length - 1] = 1;
	for (let i = 0; i < keyTimes.length; i++) {
		keyTimes[i] = Number(keyTimes[i].toFixed(5));
		keyPoints[i] = Number(keyPoints[i].toFixed(5));
		if (i > 0 && keyTimes[i] <= keyTimes[i - 1]) keyTimes[i] = Math.min(1, Number((keyTimes[i - 1] + 0.00002).toFixed(5)));
	}
	keyTimes[keyTimes.length - 1] = 1;
	return { keyTimes, keyPoints };
}

function pointOnMotion(verts, cum, keys, u) {
	const { keyTimes, keyPoints } = keys;
	const total = cum[cum.length - 1] || 1;
	let i = 1;
	while (i < keyTimes.length - 1 && keyTimes[i] < u) i++;
	const t0 = keyTimes[i - 1];
	const t1 = keyTimes[i];
	const span = t1 - t0;
	const f = span <= 0 ? 0 : Math.min(1, Math.max(0, (u - t0) / span));
	const s = (keyPoints[i - 1] + (keyPoints[i] - keyPoints[i - 1]) * f) * total;
	if (s <= 0) return verts[0];
	if (s >= total) return verts[verts.length - 1];
	let lo = 0;
	let hi = cum.length - 1;
	while (lo + 1 < hi) {
		const mid = (lo + hi) >> 1;
		if (cum[mid] < s) lo = mid;
		else hi = mid;
	}
	const edge = cum[hi] - cum[lo] || 1;
	const g = (s - cum[lo]) / edge;
	return {
		x: verts[lo].x + (verts[hi].x - verts[lo].x) * g,
		y: verts[lo].y + (verts[hi].y - verts[lo].y) * g,
	};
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
	const todayISO = new Date().toISOString().slice(0, 10);
	const solved = solverHeads(weeks, levelOf, todayISO);
	const treeAt = new Set(solved.trees.map((tree) => `${tree.x},${tree.y}`));
	const place = (cell) => ({ x: cellX(cell.x), y: cellY(cell.y), col: cell.x, row: cell.y });
	const knots = solved.heads.map(place);
	const last = knots[knots.length - 1];
	knots.push({ x: last.x, y: cellY(solved.heads[solved.heads.length - 1].y - 7), col: last.col, row: -9 });
	const firstEat = new Set();
	const kind = solved.heads.slice(1).map((cell, i) => {
		const prev = solved.heads[i];
		const ax = cell.x - prev.x;
		const ay = cell.y - prev.y;
		const bx = i ? prev.x - solved.heads[i - 1].x : ax;
		const by = i ? prev.y - solved.heads[i - 1].y : ay;
		const turn = ax * bx + ay * by === 0;
		const inside = cell.x >= 0 && cell.y >= 0 && cell.x < cols && cell.y < 7;
		const key = `${cell.x},${cell.y}`;
		if (inside && treeAt.has(key) && !firstEat.has(key)) {
			firstEat.add(key);
			return turn ? 'tree-turn' : 'tree';
		}
		if (!inside) return turn ? 'out-turn' : 'out';
		return turn ? 'empty-turn' : 'empty';
	});
	kind.push('exit');
	const curve = buildSmoothPath(knots);
	const pathLen = curve.total || 1;
	if (curve.knotLen.length !== knots.length) {
		throw new Error(`path knots ${knots.length} != lengths ${curve.knotLen.length}`);
	}
	const weightOf = (segmentKind) => {
		if (segmentKind === 'tree' || segmentKind === 'tree-turn') return segmentKind === 'tree-turn' ? 1.25 : 1;
		if (segmentKind === 'empty-turn') return 0.2;
		if (segmentKind === 'empty') return 0.1;
		if (segmentKind === 'out-turn') return 0.14;
		if (segmentKind === 'out') return 0.07;
		return 0;
	};
	const weights = kind.map(weightOf);
	const treeVisits = kind.filter((segmentKind) => segmentKind === 'tree' || segmentKind === 'tree-turn').length;
	const flex = weights.reduce((sum, w) => sum + w, 0) || 1;
	const flexBudget = Math.max(0.5, EAT - EXIT_TIME - LEAD_TIME - DWELL * treeVisits);
	const times = [LEAD_TIME];
	const incoming = [0];
	let clock = LEAD_TIME;
	for (let i = 0; i < kind.length; i++) {
		const dur = kind[i] === 'exit' ? EXIT_TIME : (weights[i] / flex) * flexBudget;
		clock += dur;
		times.push(clock);
		incoming.push(dur);
		if (kind[i] === 'tree' || kind[i] === 'tree-turn') clock += DWELL;
	}
	if (Math.abs(clock - EAT) > 0.08) {
		throw new Error(
			`route clock ${clock.toFixed(2)} != eat ${EAT} visits ${treeVisits} flex ${flexBudget.toFixed(2)} kinds ${kind.length}`,
		);
	}
	// Pad the exit so the head has left before the empty hold, without shifting eat times.
	const motion = [{ s: curve.knotLen[0], t: 0 }];
	solved.heads.forEach((cell, i) => {
		const s = curve.knotLen[i];
		motion.push({ s, t: times[i] });
		if (i > 0 && (kind[i - 1] === 'tree' || kind[i - 1] === 'tree-turn')) {
			motion.push({ s, t: times[i] + DWELL });
		}
	});
	motion.push({ s: curve.knotLen[knots.length - 1], t: times[times.length - 1] });
	// The head's on-screen position is this animateMotion spec: linear keyTimes/keyPoints
	// along the polyline. Eat times are sampled from THAT, not from the solver step clock.
	const cum = [0];
	for (let i = 1; i < curve.verts.length; i++) {
		cum.push(cum[i - 1] + Math.hypot(curve.verts[i].x - curve.verts[i - 1].x, curve.verts[i].y - curve.verts[i - 1].y));
	}
	const routeLen = cum[cum.length - 1] || 1;
	const headKeys = quantizeMotion(
		motion.map((key) => key.t / CYCLE),
		motion.map((key) => key.s / routeLen),
	);
	const headAt = (time) => pointOnMotion(curve.verts, cum, headKeys, time / CYCLE);
	const arrival = new Map();
	const arrivals = [];
	let worst = 0;
	for (const tree of solved.trees) {
		const point = place(tree);
		let bestT = 0;
		let bestD = Infinity;
		for (let frame = 0; frame <= Math.round(EAT * 60); frame++) {
			const time = frame / 60;
			const pos = headAt(time);
			const dist = Math.hypot(pos.x - point.x, pos.y - point.y);
			if (dist < bestD) {
				bestD = dist;
				bestT = time;
			}
		}
		if (bestD > 6) {
			throw new Error(`head never reaches tree ${tree.x},${tree.y} (closest ${bestD.toFixed(1)}px)`);
		}
		worst = Math.max(worst, bestD);
		arrival.set(`${tree.x}:${tree.y}`, { at: bestT, incoming: 0.08 });
		arrivals.push({ t: bestT, x: point.x, y: point.y, col: tree.x, row: tree.y, date: tree.date });
	}
	forest.headSync = { worst: worst.toFixed(2), trees: arrivals.length };
	const spent = {};
	for (let i = 0; i < kind.length; i++) spent[kind[i]] = (spent[kind[i]] || 0) + (times[i + 1] - times[i]);
	const filled = arrivals;
	const emptyCenters = [];
	for (let col = 0; col < cols; col++) {
		for (let row = 0; row < 7; row++) {
			const day = weeks[col][row];
			if (!day || day.count > 0 || day.date > todayISO) continue;
			emptyCenters.push({ x: cellX(col), y: cellY(row) });
		}
	}
	const nearest = (x, y, points) => {
		let best = 1e9;
		for (const p of points) {
			const dx = p.x - x;
			const dy = p.y - y;
			const d2 = dx * dx + dy * dy;
			if (d2 < best) best = d2;
		}
		return Math.sqrt(best);
	};
	let offFilled = 0;
	let onEmpty = 0;
	let measured = 0;
	for (let i = 0; i < kind.length; i++) {
		if (kind[i] === 'exit') continue;
		const dt = times[i + 1] - times[i];
		const from = curve.knotAt[i];
		const to = curve.knotAt[i + 1];
		const span = Math.max(1, to - from);
		for (let s = 0; s <= 4; s++) {
			const v = curve.verts[from + Math.round((span * s) / 4)];
			const share = dt / 5;
			measured += share;
			if (nearest(v.x, v.y, filled) > 12) offFilled += share;
			if (nearest(v.x, v.y, emptyCenters) < 6.5) onEmpty += share;
		}
	}
	forest.audit = { offFilled, onEmpty, measured };
	forest.snakeEnd = `${arrivals[0].col}:${arrivals[0].row}->${arrivals.at(-1).col}:${arrivals.at(-1).row}`;
	forest.route = { arrivals, pathLen, knots: knots.length, spent, trees: solved.trees.length };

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
			const hit = arrival.get(`${col}:${row}`);
			if (hit == null) {
				trees += `<use href="#t${level}" x="${n1(cx(col) - size / 2)}" y="${n1(y)}" width="${n1(size)}" height="${n1(size)}"><title>${day.date}: ${fmt(day.count)} ${day.count === 1 ? 'contribution' : 'contributions'}</title></use>`;
			} else {
			// Scale hits 0 at the solver arrival, and the shrink fits inside the step that
			// lands on this cell, so a tree never starts vanishing while the head is still elsewhere.
			const at = hit.at;
			const shrink = 0.02;
			const regrow = CYCLE * REGROW_AT + (col / Math.max(1, cols - 1)) * CYCLE * REGROW_SPAN + (6 - row) * 0.028;
			const marks = [Math.max(0, at - shrink), at, regrow, regrow + 0.38, regrow + 0.75].map((t) => (t / CYCLE) * 100);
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
			}
		});
	});

	// Overlapping circles on the same path, a fixed distance apart, so the body is one tapering
	// snake. Tail is painted first; the head is last, largest, and has zero lag.
	const spacing = 4.15;
	const beadCount = 14;
	const keyTimes = headKeys.keyTimes.map((v) => v.toFixed(5)).join(';');
	const eatShare = EAT / CYCLE;
	const fadeIn = 0.008;
	const fadeOut = Math.max(fadeIn + 0.01, (EAT - EXIT_TIME) / CYCLE);
	const opacityTimes = [0, fadeIn * 0.35, fadeIn, fadeOut, eatShare, 1];
	for (let i = 1; i < opacityTimes.length; i++) {
		if (opacityTimes[i] <= opacityTimes[i - 1]) opacityTimes[i] = Math.min(1, opacityTimes[i - 1] + 0.0004);
	}
	opacityTimes[opacityTimes.length - 1] = 1;
	const opacityAttr = `values="0;0;1;1;0;0" keyTimes="${opacityTimes.map((v) => v.toFixed(5)).join(';')}"`;
	const path = curve.d;
	const beads = Array.from({ length: beadCount }, (_, i) => {
		const t = i / (beadCount - 1);
		const lag = (beadCount - 1 - i) * spacing;
		const pts = i === beadCount - 1
			? headKeys.keyPoints
			: [...motion.map((key) => Number((Math.max(0, key.s - lag) / routeLen).toFixed(5))), Number((Math.max(0, motion[motion.length - 1].s - lag) / routeLen).toFixed(5))];
		return {
			r: n1(2.7 + t * 3.05),
			fill: i === beadCount - 1 ? '#3ee25f' : `hsl(${(122 - t * 10).toFixed(0)}, 64%, ${(76 - t * 30).toFixed(0)}%)`,
			keyPoints: pts.map((p) => Number(p).toFixed(5)).join(';'),
		};
	});
	const snake = beads
		.map(
			(bead) =>
				`<circle r="${bead.r}" fill="${bead.fill}" stroke="${theme.ink}" stroke-opacity="0.14" stroke-width="0.55" cx="0" cy="0" opacity="0"><animate attributeName="opacity" ${opacityAttr} dur="${CYCLE}s" repeatCount="indefinite" calcMode="linear"/><animateMotion dur="${CYCLE}s" repeatCount="indefinite" calcMode="linear" keyPoints="${bead.keyPoints}" keyTimes="${keyTimes}"><mpath href="#route"/></animateMotion></circle>`,
		)
		.join('');
	forest.snake = { cells: filled.length, eaten, cycle: CYCLE, eat: EAT };

	const label = `${fmt(total)} contributions in ${year}`;
	const defs = LEVELS.map((level, i) => (level ? treeSymbol(i) : '')).join('');
	return `<svg xmlns="http://www.w3.org/2000/svg" width="${n1(width)}" height="${CARD_H}" viewBox="0 0 ${n1(width)} ${CARD_H}" font-family="${FONT}" role="img" aria-label="${esc(label)}">
  <title>${esc(label)}</title>
  <defs>
    ${defs}
    <path id="route" d="${path}" fill="none"/>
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
const spent = Object.fromEntries(Object.entries(forest.route.spent).map(([key, value]) => [key, +value.toFixed(2)]));
await writeFile(
	`${OUT}/snake-debug.json`,
	JSON.stringify({ arrivals: forest.route.arrivals, spent, cycle: CYCLE, eat: EAT, trees: forest.route.trees }),
);
console.log(
	`Drew ${LOGIN}: ${fmt(total)} contributions in ${year}, ${trees} trees, snake eats ${forest.route.trees} through ${forest.snakeEnd}, head within ${forest.headSync.worst}px, path ${Math.round(forest.route.pathLen)}px, off-tree ${forest.audit.offFilled.toFixed(2)}s, on-empty ${forest.audit.onEmpty.toFixed(2)}s of ${forest.audit.measured.toFixed(1)}s`,
	spent,
);

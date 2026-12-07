// Port of the MIT-licensed Platane/snk solver (github.com/Platane/snk, packages/solver
// and packages/types). The search, tunnel scoring, and color order match that code.
// Closed-list membership is a hash of the same snake bytes so a year-sized grid finishes;
// a state is still accepted or rejected exactly when the original linear scan would.

const around4 = [
	{ x: 1, y: 0 },
	{ x: 0, y: -1 },
	{ x: -1, y: 0 },
	{ x: 0, y: 1 },
];

const getIndex = (grid, x, y) => x * grid.height + y;
export const isInside = (grid, x, y) => x >= 0 && y >= 0 && x < grid.width && y < grid.height;
const isInsideLarge = (grid, m, x, y) => x >= -m && y >= -m && x < grid.width + m && y < grid.height + m;
export const createEmptyGrid = (width, height) => ({ width, height, data: new Uint8Array(width * height) });
export const copyGrid = ({ width, height, data }) => ({ width, height, data: Uint8Array.from(data) });
export const getColor = (grid, x, y) => grid.data[getIndex(grid, x, y)] ?? 0;
const isEmpty = (color) => color === 0;
export const setColor = (grid, x, y, color) => {
	grid.data[getIndex(grid, x, y)] = color || 0;
};
const setColorEmpty = (grid, x, y) => setColor(grid, x, y, 0);

export const getHeadX = (snake) => snake[0] - 2;
export const getHeadY = (snake) => snake[1] - 2;
const getSnakeLength = (snake) => snake.length / 2;
const snakeKey = (snake) => snake.join(',');
const nextSnake = (snake, dx, dy) => {
	const copy = new Uint8Array(snake.length);
	for (let i = 2; i < snake.length; i++) copy[i] = snake[i - 2];
	copy[0] = snake[0] + dx;
	copy[1] = snake[1] + dy;
	return copy;
};
const snakeWillSelfCollide = (snake, dx, dy) => {
	const nx = snake[0] + dx;
	const ny = snake[1] + dy;
	for (let i = 2; i < snake.length - 2; i += 2) if (snake[i] === nx && snake[i + 1] === ny) return true;
	return false;
};
export const snakeToCells = (snake) =>
	Array.from({ length: snake.length / 2 }, (_, i) => ({ x: snake[i * 2] - 2, y: snake[i * 2 + 1] - 2 }));
export const createSnakeFromCells = (points) => {
	const snake = new Uint8Array(points.length * 2);
	for (let i = points.length; i--; ) {
		snake[i * 2] = points[i].x + 2;
		snake[i * 2 + 1] = points[i].y + 2;
	}
	return snake;
};

const sortPush = (arr, x, sortFn) => {
	let a = 0;
	let b = arr.length;
	if (arr.length === 0 || sortFn(x, arr[a]) <= 0) {
		arr.unshift(x);
		return;
	}
	while (b - a > 1) {
		const e = Math.ceil((a + b) / 2);
		const s = sortFn(x, arr[e]);
		if (s === 0) a = b = e;
		else if (s > 0) a = e;
		else b = e;
	}
	arr.splice(Math.ceil((a + b) / 2), 0, x);
};

const seen = () => {
	const set = new Set();
	return {
		has: (snake) => set.has(snakeKey(snake)),
		add: (snake) => set.add(snakeKey(snake)),
	};
};

const createOutside = (grid) => {
	const outside = createEmptyGrid(grid.width, grid.height);
	outside.data.fill(1);
	fillOutside(outside, grid, 0);
	return outside;
};
const fillOutside = (outside, grid, color = 0) => {
	let changed = true;
	while (changed) {
		changed = false;
		for (let x = outside.width; x--; )
			for (let y = outside.height; y--; )
				if (getColor(grid, x, y) <= color && !isOutside(outside, x, y) && around4.some((a) => isOutside(outside, x + a.x, y + a.y))) {
					changed = true;
					setColorEmpty(outside, x, y);
				}
	}
	return outside;
};
const isOutside = (outside, x, y) => !isInside(outside, x, y) || isEmpty(getColor(outside, x, y));

const getColorSafe = (grid, x, y) => (isInside(grid, x, y) ? getColor(grid, x, y) : 0);
const setEmptySafe = (grid, x, y) => {
	if (isInside(grid, x, y)) setColorEmpty(grid, x, y);
};
const isEmptySafe = (grid, x, y) => !isInside(grid, x, y) || isEmpty(getColor(grid, x, y));

const getTunnelPath = (snake0, tunnel) => {
	const chain = [];
	let snake = snake0;
	for (let i = 1; i < tunnel.length; i++) {
		const dx = tunnel[i].x - getHeadX(snake);
		const dy = tunnel[i].y - getHeadY(snake);
		snake = nextSnake(snake, dx, dy);
		chain.unshift(snake);
	}
	return chain;
};
const trimTunnelStart = (grid, tunnel) => {
	while (tunnel.length) {
		const { x, y } = tunnel[0];
		if (isEmptySafe(grid, x, y)) tunnel.shift();
		else break;
	}
};
const trimTunnelEnd = (grid, tunnel) => {
	while (tunnel.length) {
		const i = tunnel.length - 1;
		const { x, y } = tunnel[i];
		if (isEmptySafe(grid, x, y) || tunnel.findIndex((p) => p.x === x && p.y === y) < i) tunnel.pop();
		else break;
	}
};

const unwrapHeads = (m) => (!m ? [] : [...unwrapHeads(m.parent), { x: getHeadX(m.snake), y: getHeadY(m.snake) }]);

const getSnakeEscapePath = (grid, outside, snake0, color) => {
	const openList = [{ snake: snake0, w: 0, parent: null }];
	const closeList = seen();
	while (openList.length) {
		const o = openList.shift();
		const x = getHeadX(o.snake);
		const y = getHeadY(o.snake);
		if (isOutside(outside, x, y)) return unwrapHeads(o);
		for (const a of around4) {
			const c = getColorSafe(grid, x + a.x, y + a.y);
			if (c <= color && !snakeWillSelfCollide(o.snake, a.x, a.y)) {
				const snake = nextSnake(o.snake, a.x, a.y);
				if (!closeList.has(snake)) {
					const w = o.w + 1 + +(c === color) * 1000;
					sortPush(openList, { snake, w, parent: o }, (p, q) => p.w - q.w);
					closeList.add(snake);
				}
			}
		}
	}
	return null;
};

const getBestTunnel = (grid, outside, x, y, color, snakeN) => {
	const c = { x, y };
	const snake0 = createSnakeFromCells(Array.from({ length: snakeN }, () => c));
	const one = getSnakeEscapePath(grid, outside, snake0, color);
	if (!one) return null;
	const snakeICells = one.slice(0, snakeN);
	while (snakeICells.length < snakeN) snakeICells.push(snakeICells[snakeICells.length - 1]);
	const snakeI = createSnakeFromCells(snakeICells);
	const gridI = copyGrid(grid);
	for (const cell of one) setEmptySafe(gridI, cell.x, cell.y);
	const two = getSnakeEscapePath(gridI, outside, snakeI, color);
	if (!two) return null;
	one.shift();
	one.reverse();
	one.push(...two);
	trimTunnelStart(grid, one);
	trimTunnelEnd(grid, one);
	return one;
};

const getPathTo = (grid, snake0, x, y) => {
	const openList = [{ snake: snake0, w: 0, parent: null }];
	const closeList = seen();
	while (openList.length) {
		const c = openList.shift();
		const cx = getHeadX(c.snake);
		const cy = getHeadY(c.snake);
		for (const { x: dx, y: dy } of around4) {
			const nx = cx + dx;
			const ny = cy + dy;
			if (nx === x && ny === y) {
				const path = [nextSnake(c.snake, dx, dy)];
				let e = c;
				while (e.parent) {
					path.push(e.snake);
					e = e.parent;
				}
				return path;
			}
			if (
				isInsideLarge(grid, 2, nx, ny) &&
				!snakeWillSelfCollide(c.snake, dx, dy) &&
				(!isInside(grid, nx, ny) || isEmpty(getColor(grid, nx, ny)))
			) {
				const nsnake = nextSnake(c.snake, dx, dy);
				if (!closeList.has(nsnake)) {
					const w = c.w + 1;
					const h = Math.abs(nx - x) + Math.abs(ny - y);
					sortPush(openList, { snake: nsnake, parent: c, w, h, f: w + h }, (p, q) => p.f - q.f);
					closeList.add(nsnake);
				}
			}
		}
	}
	return null;
};

const getPriority = (grid, color, tunnel) => {
	let nColor = 0;
	let nLess = 0;
	for (let i = 0; i < tunnel.length; i++) {
		const { x, y } = tunnel[i];
		const c = getColorSafe(grid, x, y);
		if (!isEmpty(c) && i === tunnel.findIndex((p) => p.x === x && p.y === y)) {
			if (c === color) nColor += 1;
			else nLess += color - c;
		}
	}
	if (nColor === 0) return 99999;
	return nLess / nColor;
};

const clearResidualColoredLayer = (grid, outside, snake0, color) => {
	const snakeN = getSnakeLength(snake0);
	const tunnels = [];
	for (let x = grid.width; x--; )
		for (let y = grid.height; y--; ) {
			const c = getColor(grid, x, y);
			if (!isEmpty(c) && c < color) {
				const tunnel = getBestTunnel(grid, outside, x, y, color, snakeN);
				if (tunnel) tunnels.push({ x, y, priority: getPriority(grid, color, tunnel), tunnel });
			}
		}
	tunnels.sort((a, b) => b.priority - a.priority);
	const chain = [snake0];
	while (tunnels.length) {
		let minDistance = Infinity;
		let closest = null;
		const hx = getHeadX(chain[0]);
		const hy = getHeadY(chain[0]);
		const priority = tunnels[0].priority;
		for (let i = 0; tunnels[i] && tunnels[i].priority === priority; i++) {
			const t = tunnels[i].tunnel;
			const d = (t[0].x - hx) ** 2 + (t[0].y - hy) ** 2;
			if (d < minDistance) {
				minDistance = d;
				closest = t;
			}
		}
		chain.unshift(...getPathTo(grid, chain[0], closest[0].x, closest[0].y));
		chain.unshift(...getTunnelPath(chain[0], closest));
		for (const { x, y } of closest) setEmptySafe(grid, x, y);
		fillOutside(outside, grid);
		for (let i = tunnels.length; i--; ) {
			if (isEmpty(getColor(grid, tunnels[i].x, tunnels[i].y))) tunnels.splice(i, 1);
			else {
				const t = tunnels[i];
				const tunnel = getBestTunnel(grid, outside, t.x, t.y, color, snakeN);
				if (!tunnel) tunnels.splice(i, 1);
				else {
					t.tunnel = tunnel;
					t.priority = getPriority(grid, color, tunnel);
				}
			}
		}
		tunnels.sort((a, b) => b.priority - a.priority);
	}
	chain.pop();
	return chain;
};

// Upstream treats a cell as empty only when it is outside AND the out-of-range read is 0,
// which never happens, so every tunnel cell is kept as a target. Preserved on purpose.
const cleanEmptySafe = (grid, x, y) => !isInside(grid, x, y) && isEmpty(getColor(grid, x, y));

const clearCleanColoredLayer = (grid, outside, snake0, color) => {
	const snakeN = getSnakeLength(snake0);
	const points = [];
	for (let x = grid.width; x--; )
		for (let y = grid.height; y--; ) {
			const c = getColor(grid, x, y);
			if (!isEmpty(c) && c <= color && !points.some((p) => p.x === x && p.y === y)) {
				const tunnel = getBestTunnel(grid, outside, x, y, color, snakeN);
				if (tunnel) for (const p of tunnel) if (!cleanEmptySafe(grid, p.x, p.y)) points.push(p);
			}
		}
	const chain = [snake0];
	while (points.length) {
		const path = pathToNextPoint(grid, chain[0], color, points);
		if (!path) break;
		path.pop();
		for (const snake of path) setEmptySafe(grid, getHeadX(snake), getHeadY(snake));
		chain.unshift(...path);
	}
	fillOutside(outside, grid);
	chain.pop();
	return chain;
};

const unwrapSnakes = (m) => (!m ? [] : [m.snake, ...unwrapSnakes(m.parent)]);
const pathToNextPoint = (grid, snake0, color, points) => {
	const closeList = seen();
	const openList = [{ snake: snake0, parent: null }];
	while (openList.length) {
		const o = openList.shift();
		const x = getHeadX(o.snake);
		const y = getHeadY(o.snake);
		const i = points.findIndex((p) => p.x === x && p.y === y);
		if (i >= 0) {
			points.splice(i, 1);
			return unwrapSnakes(o);
		}
		for (const { x: dx, y: dy } of around4) {
			if (
				isInsideLarge(grid, 2, x + dx, y + dy) &&
				!snakeWillSelfCollide(o.snake, dx, dy) &&
				getColorSafe(grid, x + dx, y + dy) <= color
			) {
				const snake = nextSnake(o.snake, dx, dy);
				if (!closeList.has(snake)) {
					closeList.add(snake);
					openList.push({ snake, parent: o });
				}
			}
		}
	}
	return null;
};

export const getBestRoute = (grid0, snake0) => {
	const grid = copyGrid(grid0);
	const outside = createOutside(grid);
	const chain = [snake0];
	let maxColor = 0;
	for (const value of grid.data) if (value > maxColor) maxColor = value;
	for (let color = 1; color <= maxColor; color++) {
		if (color > 1) chain.unshift(...clearResidualColoredLayer(grid, outside, chain[0], color));
		chain.unshift(...clearCleanColoredLayer(grid, outside, chain[0], color));
	}
	return chain.reverse();
};

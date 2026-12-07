// Compile the fixed board collection. Each mask fixes the shape, including
// bolts (#), single arrows (+), optional positions (?), and wide arrows (A/B/C).
// Each variation chooses directions and optional positions, then has to meet
// the opening-exit and dependency requirements of its band.
import { writeFileSync } from 'node:fs';
import { loadClassic } from '../tests/load.mjs';

const { AXRules: Rules, AXRNG: RNG } = loadClassic('rng.js', 'rules.js');
const vectors = [[-1, 0], [0, 1], [1, 0], [0, -1]];
const bands = [
  [
    ['Cornice', ['++?.', '.+.+', '.++.', '?..+']],
    ['Turnstile', ['.+?.', '++.+', '.++.', '.?.+']],
    ['Steps', ['++..', '.++?', '..++', '?+..']],
    ['Crossbars', ['++?.', '..++', '++..', '.?++']],
  ],
  [
    ['Rail Yard', ['+?++.', '.....', '.++?+', '.....', '+++?+']],
    ['Switchback', ['.++?.', '.+.+.', '?+.+?', '.+.+.', '.+++.']],
    ['Corner Market', ['+++?.', '++..+', '.?#++', '+...+', '?+++.']],
    ['Gantry', ['++AA?', '+....', '++?.+', '....+', '?++++']],
  ],
  [
    ['Toll Gate', ['++?+++', '+....+', '.+#++?', '+..#.+', '+.AA.+', '?+++.?']],
    ['Twin Branches', ['+??+++', '++.+.?', '.#.+.+', '+.+.#.', '+.++.+', '?++.++']],
    ['Mill Wheel', ['..A++?', '+.A+..', '++#..+', '+..#++', '..++.B', '?++..B']],
    ['Split Crossing', ['+..+++', '++?+..', '##.+++', '?++..+', '..+##+', '++.+++']],
  ],
  [
    ['Crane Alley', ['+?+++++', '+.....+', '+AA#?++', '+.....+', '++#BB.+', '+..+..+', '+++++?+']],
    ['Bolt Harbor', ['++?++++', '+..#..+', '++.+#++', '+#.+..+', '++.#+++', '+..+.#+', '?++++++']],
    ['Counterflow', ['++A++.?', '+.A+..+', '+.+#.++', '?.++B.+', '+#..B++', '+.++..+', '+++++?+']],
    ['Wide Bridge', ['++AA?++', '+.....+', '+.#.+++', '++++.++', '+.++#.+', '+.....+', '++?BB++']],
  ],
  [
    ['Foundry Locks', ['++A++++', '+.A..++', '++#++++', '?.+##++', '+++BB.+', '+.++.#C', '+++++?C']],
    ['Iron Labyrinth', ['++?++++', '+#+++.+', '++..#++', '++AA+.+', '.##.+BB', '+++..?+', '?+++CC+']],
    ['Freight Ring', ['+AA++++', '?....#+', '++#++.+', '+.++#+B', '+++..+B', '+#++C++', '+++?C++']],
    ['Grand Exchange', ['+?++AA+', '+#.?.++', '++++#++', '+.B++++', '++B+.#C', '+.+#..C', '++++?++']],
  ],
];

function geometry(mask, rng) {
  const rows = mask.length;
  const cols = mask[0].length;
  const bolts = [];
  const groups = [];
  const named = new Map();
  for (const [r, line] of mask.entries()) {
    if (line.length !== cols) throw Error('Ragged authored mask');
    for (const [c, ch] of [...line].entries()) {
      const cell = r * cols + c;
      if (ch === '#') bolts.push(cell);
      else if (ch === '+' || (ch === '?' && rng.next() < 0.5)) groups.push([cell]);
      else if ('ABC'.includes(ch)) {
        if (!named.has(ch)) named.set(ch, []);
        named.get(ch).push(cell);
      }
    }
  }
  for (const cells of named.values()) {
    if (cells.length !== 2 || Math.abs(Math.floor(cells[0] / cols) - Math.floor(cells[1] / cols))
      + Math.abs(cells[0] % cols - cells[1] % cols) !== 1) throw Error('Wide arrows need adjacent cells');
    groups.push(cells);
  }
  return { rows, cols, bolts, groups };
}

function lane(cells, direction, rows, cols) {
  const [dr, dc] = vectors[direction];
  const seen = new Set();
  for (const cell of cells) {
    for (let r = Math.floor(cell / cols) + dr, c = cell % cols + dc;
      r >= 0 && c >= 0 && r < rows && c < cols; r += dr, c += dc) {
      if (!cells.includes(r * cols + c)) seen.add(r * cols + c);
    }
  }
  return [...seen];
}

function variation(mask, rng, band) {
  const { rows, cols, bolts, groups } = geometry(mask, rng);
  const occupied = new Set([...bolts, ...groups.flat()]);
  const original = new Set(occupied);
  const options = new Map(groups.map((cells) => [cells, vectors.map((_, direction) => ({
    direction, ray: lane(cells, direction, rows, cols),
  }))]));
  const placed = [];
  while (groups.length) {
    const next = [];
    groups.forEach((cells, index) => {
      for (const { direction, ray } of options.get(cells)) {
        if (ray.some((cell) => occupied.has(cell))) continue;
        const blockers = ray.filter((cell) => original.has(cell)).length;
        const score = rng.next() + Math.min(blockers, band + 1) * (0.12 + band * 0.035) + (ray.length ? 0.08 : 0);
        next.push({ cells, direction, ray, index, score });
      }
    });
    next.sort((a, b) => b.score - a.score);
    if (!next.length) return null;
    const piece = next[0];
    placed.push(piece);
    groups.splice(piece.index, 1);
    for (const cell of piece.cells) occupied.delete(cell);
  }
  const owning = new Map();
  placed.forEach((piece, index) => piece.cells.forEach((cell) => owning.set(cell, index)));
  const depths = Array(placed.length);
  for (let i = 0; i < placed.length; i++) {
    const blockers = placed[i].ray.map((cell) => owning.get(cell)).filter((index) => index !== undefined);
    depths[i] = 1 + Math.max(0, ...blockers.map((index) => depths[index]));
  }
  const opening = depths.filter((d) => d === 1).length;
  if (Math.max(...depths) < [2, 3, 4, 5, 6][band] || opening > Math.ceil(placed.length * [0.64, 0.55, 0.49, 0.43, 0.39][band])) return null;
  const pieces = placed.map(({ cells, direction }) => [direction, ...cells]).sort((a, b) => a[1] - b[1]);
  return [rows, cols, bolts, pieces];
}

function canonical([rows, cols, bolts, pieces]) {
  const signatures = [];
  for (const flipRows of [false, true]) for (const flipCols of [false, true]) for (const swap of [false, true]) {
    const columns = swap ? rows : cols;
    const transform = (cell) => {
      const y = Math.floor(cell / cols), x = cell % cols;
      const r = flipRows ? rows - 1 - y : y, c = flipCols ? cols - 1 - x : x;
      return swap ? c * columns + r : r * columns + c;
    };
    const mapDir = vectors.map(([r, c]) => {
      r = flipRows ? -r : r; c = flipCols ? -c : c;
      return vectors.findIndex(([dr, dc]) => dr === (swap ? c : r) && dc === (swap ? r : c));
    });
    const mappedBolts = bolts.map(transform).sort((a, b) => a - b);
    const mappedPieces = pieces.map(([d, ...cells]) => [mapDir[d], ...cells.map(transform).sort((a, b) => a - b)]).sort((a, b) => a[1] - b[1]);
    signatures.push(JSON.stringify([swap ? cols : rows, columns, mappedBolts, mappedPieces]));
  }
  return signatures.sort()[0];
}

function verify([rows, cols, bolts, pieces]) {
  const point = (cell) => [Math.floor(cell / cols), cell % cols];
  const layout = {
    bolts: bolts.map(point),
    pieces: pieces.map(([d, ...cells], i) => ({ id: 'p' + (i + 1), d, cells: cells.map(point) })),
  };
  if (!Rules.solve({ cfg: { board: { rows, cols } }, ...layout })) throw Error('No real-rules solution');
}

const used = new Set();
const deck = [];
for (const [band, masks] of bands.entries()) {
  const sets = masks.map(([name, mask]) => {
    const rng = RNG.derive(RNG.hashString(name), RNG.STREAM_RULES);
    const boards = [];
    for (let attempt = 0; attempt < 20000 && boards.length < 100; attempt++) {
      const board = variation(mask, rng, band);
      if (!board) continue;
      const key = canonical(board);
      if (used.has(key)) continue;
      verify(board);
      used.add(key);
      boards.push(board);
    }
    console.log(`${name}: ${boards.length} layouts`);
    if (boards.length !== 100) throw Error(`Cannot fill ${name}`);
    return boards;
  });
  for (let i = 0; i < 100; i++) for (const layouts of sets) deck.push(layouts[i]);
}
const target = new URL('../assets/board-collection.json', import.meta.url);
writeFileSync(target, '[\n' + deck.map((board) => JSON.stringify(board)).join(',\n') + '\n]\n');
console.log(`Wrote ${deck.length} fixed layouts`);

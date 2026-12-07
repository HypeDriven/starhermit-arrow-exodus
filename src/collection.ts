import { files } from "starhermit:engine";

type Cell = [number, number];
type EncodedArrow = [direction: number, ...cells: number[]];
type EncodedBoard = [rows: number, cols: number, bolts: number[], arrows: EncodedArrow[]];
export interface BoardLayout {
  bolts: Cell[];
  pieces: { id: string; d: number; cells: Cell[] }[];
}

export const BOARDS_PER_BAND = 400;
export const BOARD_BANDS = 5;
export const BOARDS_PER_PAGE = 20;
export const BOARD_COUNT = BOARDS_PER_BAND * BOARD_BANDS;

let collection: EncodedBoard[] | undefined;
function fixedBoards(): EncodedBoard[] {
  return collection ??= files.readJson("assets/board-collection.json") as unknown as EncodedBoard[];
}

const bandSummaries = new Map<number, { rows: number; cols: number; arrows: string; bolts: string | null; bigs: string | null }>();
export function bandSummary(band: number) {
  const cached = bandSummaries.get(band);
  if (cached) return cached;
  const start = band * BOARDS_PER_BAND;
  const boards = fixedBoards().slice(start, start + BOARDS_PER_BAND);
  const [rows, cols] = boards[0]!;
  const range = (counts: number[]): string | null => {
    const high = Math.max(...counts), low = Math.min(...counts);
    return !high ? null : high === low ? String(high) : `${low}–${high}`;
  };
  const summary = {
    rows, cols,
    arrows: range(boards.map((board) => board[3].length))!,
    bolts: range(boards.map((board) => board[2].length)),
    bigs: range(boards.map((board) => board[3].filter((arrow) => arrow.length === 3).length)),
  };
  bandSummaries.set(band, summary);
  return summary;
}

export function boardAt(index: number) {
  if (!Number.isInteger(index) || index < 0 || index >= BOARD_COUNT) return null;
  const [rows, cols, bolts, arrows] = fixedBoards()[index]!;
  const cell = (n: number): Cell => [Math.floor(n / cols), n % cols];
  const layout: BoardLayout = {
    bolts: bolts.map(cell),
    pieces: arrows.map(([d, ...cells], i) => ({ id: "p" + (i + 1), d, cells: cells.map(cell) })),
  };
  return {
    id: String(index + 1), seed: 0x41580000 + index, board: { rows, cols }, layout,
    arrows: arrows.length, bolts: bolts.length, bigs: arrows.filter((p) => p.length === 3).length,
    mechanics: { undo: true, hint: true },
  };
}

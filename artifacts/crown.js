const PEAKS = [0, 14, 28];
const DOT_RADIUS = 0.46;

export const CROWN_COLUMNS = 29;
export const CROWN_ROWS = 10;

const topRow = (column) => Math.min(...PEAKS.map((peak) => Math.abs(column - peak)));

const isOutline = (column, row) =>
  row === topRow(column) ||
  row === CROWN_ROWS - 1 ||
  (row > topRow(column) && [0, CROWN_COLUMNS - 1].includes(column));

export function crownDots() {
  const dots = [];
  for (let column = 0; column < CROWN_COLUMNS; column++) {
    for (let row = 0; row < CROWN_ROWS; row++) {
      if (isOutline(column, row)) dots.push({ column: column + 0.5, row: row + 0.5 });
    }
  }
  return dots;
}

export function renderCrown() {
  const circles = crownDots().map(
    ({ column, row }) => `<circle cx="${column}" cy="${row}" r="${DOT_RADIUS}"/>`,
  );
  return `<svg class="crown" viewBox="0 0 ${CROWN_COLUMNS} ${CROWN_ROWS}" aria-hidden="true">${circles.join("")}</svg>`;
}

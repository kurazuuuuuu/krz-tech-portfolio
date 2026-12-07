const PEAKS = [0, 14, 28];
const COLUMNS = 29;
const ROWS = 10;
const DOT_RADIUS = 0.46;

const topRow = (column) => Math.min(...PEAKS.map((peak) => Math.abs(column - peak)));

const isOutline = (column, row) =>
  row === topRow(column) ||
  row === ROWS - 1 ||
  (row > topRow(column) && [0, COLUMNS - 1].includes(column));

export function renderCrown() {
  const dots = [];
  for (let column = 0; column < COLUMNS; column++) {
    for (let row = 0; row < ROWS; row++) {
      if (!isOutline(column, row)) continue;
      dots.push(`<circle cx="${column + 0.5}" cy="${row + 0.5}" r="${DOT_RADIUS}"/>`);
    }
  }
  return `<svg class="crown" viewBox="0 0 ${COLUMNS} ${ROWS}" aria-hidden="true">${dots.join("")}</svg>`;
}

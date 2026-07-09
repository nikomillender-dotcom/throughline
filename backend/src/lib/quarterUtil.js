// Official quarter boundaries, server-side parity copy of
// src/store/quarterUtil.js. Q1 Sep-Nov, Q2 Dec-Feb, Q3 Mar-May, Q4 Jun-Aug.
// quarterKey uses the calendar year the quarter STARTS. The server derives
// and stamps quarterKey on every Activity save so a client can never forge it
// (it is a derived field, not client-supplied truth).

export function quarterKeyFor(dateStr) {
  const [yStr, mStr] = dateStr.split("-");
  const y = Number(yStr);
  const m = Number(mStr);

  if (m >= 9 && m <= 11) return `${y}-Q1`;
  if (m === 12) return `${y}-Q2`;
  if (m === 1 || m === 2) return `${y - 1}-Q2`;
  if (m >= 3 && m <= 5) return `${y}-Q3`;
  return `${y}-Q4`;
}

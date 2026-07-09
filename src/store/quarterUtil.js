// Official quarter boundaries (frontend-spec.md section 6.4), used only by the
// Activity Log filter in v1. Q1 Sep-Nov, Q2 Dec-Feb, Q3 Mar-May, Q4 Jun-Aug.
// quarterKey uses the calendar year the quarter STARTS.

/** @param {string} dateStr "YYYY-MM-DD" @returns {string} e.g. "2026-Q3" */
export function quarterKeyFor(dateStr) {
  const [yStr, mStr] = dateStr.split("-");
  const y = Number(yStr);
  const m = Number(mStr); // 1..12

  if (m >= 9 && m <= 11) return `${y}-Q1`; // Sep-Nov
  if (m === 12) return `${y}-Q2`; // Dec starts Q2, keyed to the year it starts
  if (m === 1 || m === 2) return `${y - 1}-Q2`; // Jan/Feb belong to the Q2 that started in December
  if (m >= 3 && m <= 5) return `${y}-Q3`; // Mar-May
  return `${y}-Q4`; // Jun-Aug
}

const QUARTER_LABELS = {
  Q1: "Q1 (Sep to Nov)",
  Q2: "Q2 (Dec to Feb)",
  Q3: "Q3 (Mar to May)",
  Q4: "Q4 (Jun to Aug)",
};

export function formatQuarterKey(quarterKey) {
  const [year, q] = quarterKey.split("-");
  return `${QUARTER_LABELS[q] || q} ${year}`;
}

export function adjustScore(raw, policy, events = []) {
  const p = policy || {};
  const selected = new Set([p.hidden && "tab_hidden", p.fullscreen && "fullscreen_exit"].filter(Boolean));
  const times = events.filter(e => selected.has(e?.type)).map(e => Date.parse(e.at)).filter(Number.isFinite).sort((a,b) => a-b);
  let incidents = 0, last = -Infinity;
  for (const time of times) {
    if (time-last >= 1500) incidents++;
    last = time;
  }
  const over = Math.max(0, incidents - (p.free || 0));
  const deduction = over ? Math.min(p.cap || 0, (p.first || 0) + (over-1)*(p.repeat || 0)) : 0;
  const cents = n => Math.round(n*100)/100;
  const graceMarks = p.grace || 0;
  const penaltyMarks = cents(p.negative ? deduction : Math.min(raw + graceMarks, deduction));
  return {rawMarks:cents(raw), graceMarks, penaltyMarks, incidents, obtainedMarks:cents(raw+graceMarks-penaltyMarks)};
}

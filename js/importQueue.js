// One transaction per quiz keeps the ownership lookups within the rules budget.
export async function importQueue(items, commit, progress) {
  const saved = [], failed = [];
  for (const item of items) {
    try { await commit(item); saved.push(item); }
    catch (error) { failed.push({ item, error }); }
    progress(saved.length, failed.length);
  }
  return { saved, failed };
}

// Test-only migration used by `node tools/build.mjs --test-next` (rule B5).
// Adds `note: "migrated"` to the workspace record, stamped per rule V1.
export function nextMigration(raw) {
  const records = (raw.records || []).map((r) => {
    if (!r || r.id !== 'ws' || typeof r.c !== 'string') return r
    return { ...r, note: 'migrated', fu: { ...(r.fu || {}), note: r.c.slice(0, 11) + '0mig' } }
  })
  return { ...raw, records }
}

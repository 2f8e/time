import { MIGRATIONS } from '../parts/migrations.js'
import { PlanfileError } from './errors.js'

/**
 * migrations[n] turns raw schema-n data into raw schema-(n+1) data.
 * A migration is pure and deterministic (rule V1): it never reads the clock or random numbers.
 * A migrated field carries the stamp of the field it came from; a field with no source uses the
 * record's `c` with the client part replaced by `0mig`.
 */
export const migrations = { ...MIGRATIONS }

/** Apply migrations in sequence until the data is at `target`. Returns { data, migrated }. */
export function migrateData(raw, target) {
  if (!raw || !Number.isInteger(raw.schema)) throw new PlanfileError('E_NOT_PLANFILE', 'schema is not an integer')
  if (raw.schema > target) {
    throw new PlanfileError('E_NEWER_SCHEMA', 'data is schema ' + raw.schema + ', this app understands ' + target)
  }
  let data = raw
  let migrated = false
  while (data.schema < target) {
    const from = data.schema
    const step = migrations[from]
    if (typeof step !== 'function') throw new PlanfileError('E_MIGRATION', 'no migration from schema ' + from)
    data = { ...step(data), schema: from + 1 }
    migrated = true
  }
  return { data, migrated }
}

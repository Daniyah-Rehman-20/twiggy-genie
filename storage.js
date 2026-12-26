import { DatabaseSync } from 'node:sqlite'
import pg from 'pg'
const remote = process.env.DATABASE_URL && process.env.DB !== ':memory:'
const db = remote
  ? new pg.Pool({
      connectionString: process.env.DATABASE_URL,
      max: 6,
      connectionTimeoutMillis: 6000,
    })
  : new DatabaseSync(process.env.DB || 'twiggy.db')
export const engine = remote ? 'postgres' : 'sqlite'
if (remote)
  db.on('error', () => console.error('Database connection interrupted'))
const ddl =
  'CREATE TABLE IF NOT EXISTS users(id ' +
  (remote ? 'SERIAL' : 'INTEGER') +
  ' PRIMARY KEY,email TEXT UNIQUE,salt TEXT,pass TEXT,state TEXT NOT NULL); CREATE TABLE IF NOT EXISTS sessions(hash TEXT PRIMARY KEY,uid INTEGER REFERENCES users(id),expires BIGINT); CREATE INDEX IF NOT EXISTS by_expiry ON sessions(expires)'
if (remote) await db.query(ddl)
else db.exec('PRAGMA journal_mode=WAL;' + ddl)
export function sql(query) {
  if (!remote) return db.prepare(query)
  let index = 0
  const statement = query.replace(/\?/g, () => '$' + ++index)
  return {
    get: async (...values) => (await db.query(statement, values)).rows[0],
    run: async (...values) => ({
      changes: (await db.query(statement, values)).rowCount,
    }),
  }
}

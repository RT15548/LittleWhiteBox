import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';

export function createD1TestDatabase(t) {
    const sql = new DatabaseSync(':memory:');
    sql.exec('PRAGMA foreign_keys = ON');
    sql.exec(readFileSync(new URL('../schema.sql', import.meta.url), 'utf8'));
    t.after(() => sql.close());
    let loseResponse = false;
    const DB = {
        prepare(query) {
            const create = values => {
                const execute = () => {
                    const statement = sql.prepare(query);
                    if (statement.columns().length) { return { results: statement.all(...values), success: true, meta: { changes: 0 } }; }
                    const result = statement.run(...values);
                    return { results: [], success: true, meta: { changes: Number(result.changes) } };
                };
                return { bind: (...bound) => create(bound), execute, run: async () => execute(), all: async () => execute(), first: async () => execute().results[0] ?? null };
            };
            return create([]);
        },
        async batch(statements) {
            sql.exec('BEGIN IMMEDIATE');
            let results;
            try { results = statements.map(statement => statement.execute()); sql.exec('COMMIT'); }
            catch (error) { sql.exec('ROLLBACK'); throw error; }
            if (loseResponse) { loseResponse = false; throw new Error('test: response lost after committed D1 transaction'); }
            return results;
        },
    };
    return { DB, sql, loseNextResponse: () => { loseResponse = true; } };
}

import { execFileSync } from "node:child_process";

/** CI is Node 20 (no `node:sqlite`), so a tiny D1 stand-in runs every statement through the sqlite3 CLI. Binds are `?N` or positional `?`. */
export function sqliteD1(dbPath: string): D1Database {
  const literal = (value: unknown): string =>
    value === null || value === undefined ? "NULL" :
    typeof value === "number" ? String(value) : `'${String(value).replace(/'/g, "''")}'`;
  const statement = (sql: string, binds: unknown[] = []) => {
    // Numbered (?1) binds by index; bare ? binds in order. A literal ? inside a SQL string would be replaced too.
    let next = 0;
    const bound = sql.replace(/\?(\d+)?/g, (_m, n: string | undefined) => literal(binds[n ? Number(n) - 1 : next++]));
    const run = (json: boolean) =>
      execFileSync("sqlite3", json ? ["-json", dbPath, bound] : [dbPath, bound], { encoding: "utf8" }).trim();
    const self = {
      bound,
      bind: (...values: unknown[]) => statement(sql, values),
      all: async () => ({ results: run(true) ? JSON.parse(run(true)) : [] }),
      first: async () => {
        const out = run(true);
        return out ? (JSON.parse(out)[0] ?? null) : null;
      },
      run: async () => {
        run(false);
        return { success: true };
      },
    };
    return self;
  };
  return {
    prepare: (sql: string) => statement(sql),
    // One process for the whole batch, as one transaction (as D1 does); stdin, because a batch can exceed argv limits.
    batch: async (stmts: Array<{ bound: string }>) => {
      const input = `BEGIN;\n${stmts.map((s) => `${s.bound};`).join("\n")}\nCOMMIT;\n`;
      execFileSync("sqlite3", ["-bail", dbPath], { input, encoding: "utf8" });
      return stmts.map(() => ({ success: true, results: [] }));
    },
  } as unknown as D1Database;
}

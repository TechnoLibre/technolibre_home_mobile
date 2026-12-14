/**
 * Mock of @capacitor-community/sqlite.
 *
 * Simulates a SQLite database in memory using Maps.
 * Handles basic CREATE TABLE, INSERT, SELECT, UPDATE, DELETE.
 * INSERT OR IGNORE / OR REPLACE key rows on the table's declared primary
 * key (column or table constraint), the first column when none is declared,
 * and accept several value tuples in one statement. A SELECT
 * takes `col = ?`, `col != ?`, `col > ?`, `col < ?`,
 * `col LIKE ? ESCAPE '\'`, `col IS NULL`, `col [NOT] IN (?, ...)` and
 * `(a = 1 OR b = 1 …)` (integer literals) conditions joined by AND, then
 * an optional `ORDER BY col [ASC|DESC][, col [ASC|DESC]]…` (`rowid` is the row's
 * place in the table) and `LIMIT n` or `LIMIT ?`, with or without a WHERE.
 * A DELETE takes `col = ?` and `col [NOT] IN (?, ...)` joined by AND. The DELETE and UPDATE
 * that move a config id's rows under another (`? || substr(id, length(?)
 * + 1)`) are read as such. Anything else (a virtual table, a trigger,
 * sqlite_master) is accepted and does nothing.
 */

/**
 * SQLite's LIKE with an escape character: `%` any run of characters, `_`
 * one character, the escape makes the next character literal; case is
 * folded for ASCII letters only, as SQLite does without ICU. NULL never
 * matches.
 */
function sqliteLike(value: any, pattern: string, escape: string): boolean {
  if (value === null || value === undefined) return false;
  const lower = (s: string) => s.replace(/[A-Z]/g, (c) => c.toLowerCase());
  let re = "";
  const chars = Array.from(lower(String(pattern)));
  for (let i = 0; i < chars.length; i++) {
    const c = chars[i];
    if (c === escape && i + 1 < chars.length) re += chars[++i].replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
    else if (c === "%") re += "[\\s\\S]*";
    else if (c === "_") re += "[\\s\\S]";
    else re += c.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
  }
  return new RegExp("^" + re + "$", "u").test(lower(String(value)));
}

type Row = Record<string, any>;

/**
 * Row predicate of a WHERE clause whose conditions consume `values` in
 * order. A condition of another shape compares the column before its `=`
 * with the next value.
 */
function wherePredicate(clause: string, values: any[]): (row: Row) => boolean {
  let next = 0;
  const tests = clause.split(/\s+AND\s+/i).map((cond) => {
    const c = cond.trim();
    const inMatch = c.match(/^(\w+)\s+(NOT\s+)?IN\s*\(([^)]*)\)$/i);
    if (inMatch) {
      const col = inMatch[1];
      const negate = !!inMatch[2];
      const count = (inMatch[3].match(/\?/g) ?? []).length;
      const set = values.slice(next, next + count);
      next += count;
      return (row: Row) => set.includes(row[col]) !== negate;
    }
    const col = c.split(/\s*=\s*/)[0].trim();
    const value = values[next++];
    return (row: Row) => row[col] === value;
  });
  return (row) => tests.every((test) => test(row));
}

class MockDBConnection {
  private tables: Map<string, Row[]> = new Map();
  private columns: Map<string, string[]> = new Map();
  private primaryKeys: Map<string, string[]> = new Map();

  /** Rows of `values` laid out as consecutive tuples of `cols`. */
  private tuples(cols: string[], values: any[]): Row[] {
    const rows: Row[] = [];
    for (let i = 0; i + cols.length <= values.length; i += cols.length) {
      const row: Row = {};
      cols.forEach((col, j) => { row[col] = values[i + j]; });
      rows.push(row);
    }
    return rows;
  }

  private sameKey(table: string, cols: string[], a: Row, b: Row): boolean {
    const pk = this.primaryKeys.get(table) ?? [cols[0]];
    return pk.every((col) => a[col] === b[col]);
  }

  async open() {
    return {};
  }

  async close() {
    return {};
  }

  async execute(sql: string) {
    const createMatch = sql.match(
      /CREATE TABLE IF NOT EXISTS\s+(\w+)\s*\((.+)\)/is
    );
    if (createMatch) {
      const table = createMatch[1];
      let body = createMatch[2];
      let pk: string[] | undefined;
      const tablePk = body.match(/,\s*PRIMARY KEY\s*\(([^)]+)\)/i);
      if (tablePk) {
        pk = tablePk[1].split(",").map((c) => c.trim());
        body = body.replace(tablePk[0], "");
      }
      const defs = body.split(",").map((c) => c.trim());
      const colDefs = defs.map((c) => c.split(/\s+/)[0]);
      const columnPk = defs.find((d) => /\bPRIMARY KEY\b/i.test(d));
      if (!pk && columnPk) pk = [columnPk.split(/\s+/)[0]];
      if (!this.tables.has(table)) {
        this.tables.set(table, []);
        this.columns.set(table, colDefs);
        if (pk) this.primaryKeys.set(table, pk);
      }
    }

    const alterMatch = sql.match(/ALTER TABLE\s+(\w+)\s+ADD COLUMN\s+(\w+)(?:.*\bDEFAULT\s+('[^']*'|-?\d+))?/i);
    if (alterMatch) {
      const table = alterMatch[1];
      const col = alterMatch[2];
      // Existing rows take the column's DEFAULT ('' or a number), else null
      const literal = alterMatch[3];
      const fill = literal === undefined ? null : literal.startsWith("'") ? literal.slice(1, -1) : Number(literal);
      const cols = this.columns.get(table) ?? [];
      if (!cols.includes(col)) {
        cols.push(col);
        this.columns.set(table, cols);
        const rows = this.tables.get(table) ?? [];
        rows.forEach((row) => { if (!(col in row)) row[col] = fill; });
      }
    }

    return { changes: { changes: 0 } };
  }

  async run(sql: string, values?: any[]) {
    const insertOrIgnoreMatch = sql.match(
      /INSERT OR IGNORE INTO\s+(\w+)\s*\(([^)]+)\)\s*VALUES\s*\(([^)]+)\)/i
    );
    if (insertOrIgnoreMatch && values) {
      const table = insertOrIgnoreMatch[1];
      const cols = insertOrIgnoreMatch[2].split(",").map((c) => c.trim());
      const rows = this.tables.get(table) || [];
      let changes = 0;
      for (const row of this.tuples(cols, values)) {
        if (!rows.some((r) => this.sameKey(table, cols, r, row))) {
          rows.push(row);
          changes++;
        }
      }
      this.tables.set(table, rows);
      return { changes: { changes } };
    }

    const insertOrReplaceMatch = sql.match(
      /INSERT OR REPLACE INTO\s+(\w+)\s*\(([^)]+)\)\s*VALUES\s*\(([^)]+)\)/i
    );
    if (insertOrReplaceMatch && values) {
      const table = insertOrReplaceMatch[1];
      const cols = insertOrReplaceMatch[2].split(",").map((c) => c.trim());
      let rows = this.tables.get(table) || [];
      const added = this.tuples(cols, values);
      for (const row of added) {
        rows = rows.filter((r) => !this.sameKey(table, cols, r, row));
        rows.push(row);
      }
      this.tables.set(table, rows);
      return { changes: { changes: added.length } };
    }

    const insertMatch = sql.match(
      /INSERT INTO\s+(\w+)\s*\(([^)]+)\)\s*VALUES\s*\(([^)]+)\)/i
    );
    if (insertMatch && values) {
      const table = insertMatch[1];
      const cols = insertMatch[2].split(",").map((c) => c.trim());
      const row: Row = {};
      cols.forEach((col, i) => {
        row[col] = values[i];
      });
      const rows = this.tables.get(table) || [];
      rows.push(row);
      this.tables.set(table, rows);
      return { changes: { changes: 1 } };
    }

    // A key moved to another prefix: `? || substr(id, length(?) + 1)`, the prefix then the key past the old one
    const moved = String.raw`\?\s*\|\|\s*substr\(id,\s*length\(\?\)\s*\+\s*1\)`;
    const movedKey = (row: Row, prefix: string, old: string) => prefix + String(row.id).slice(old.length);
    const deleteMoved = sql.match(new RegExp(
      String.raw`^DELETE FROM\s+(\w+)\s+WHERE\s+config_id\s*=\s*\?\s+AND\s+id\s+IN\s*\(SELECT\s+${moved}\s+FROM\s+\1\s+WHERE\s+config_id\s*=\s*\?\)$`, "i"
    ));
    if (deleteMoved && values) {
      const table = deleteMoved[1];
      const rows = this.tables.get(table) || [];
      const [target, prefix, old, from] = values;
      const taken = new Set(rows.filter((r) => r.config_id === from).map((r) => movedKey(r, prefix, old)));
      const kept = rows.filter((r) => !(r.config_id === target && taken.has(r.id)));
      this.tables.set(table, kept);
      return { changes: { changes: rows.length - kept.length } };
    }
    const updateMoved = sql.match(new RegExp(
      String.raw`^UPDATE\s+(\w+)\s+SET\s+config_id\s*=\s*\?,\s*id\s*=\s*${moved}\s+WHERE\s+config_id\s*=\s*\?$`, "i"
    ));
    if (updateMoved && values) {
      const [target, prefix, old, from] = values;
      let changes = 0;
      for (const row of this.tables.get(updateMoved[1]) || []) {
        if (row.config_id !== from) continue;
        row.id = movedKey(row, prefix, old);
        row.config_id = target;
        changes++;
      }
      return { changes: { changes } };
    }

    const deleteAllMatch = sql.match(/^\s*DELETE FROM\s+(\w+)\s*$/i);
    if (deleteAllMatch) {
      const changes = (this.tables.get(deleteAllMatch[1]) ?? []).length;
      this.tables.set(deleteAllMatch[1], []);
      return { changes: { changes } };
    }

    const deleteMatch = sql.match(
      /DELETE FROM\s+(\w+)\s*WHERE\s+(.+)/i
    );
    if (deleteMatch && values) {
      const table = deleteMatch[1];
      const rows = this.tables.get(table) || [];
      const matches = wherePredicate(deleteMatch[2], values);
      const filtered = rows.filter((row) => !matches(row));
      const changes = rows.length - filtered.length;
      this.tables.set(table, filtered);
      return { changes: { changes } };
    }

    const updateMatch = sql.match(
      /UPDATE\s+(OR\s+REPLACE\s+)?(\w+)\s+SET\s+([\s\S]+?)\s+WHERE\s+([\s\S]+)/i
    );
    if (updateMatch && values) {
      const orReplace = !!updateMatch[1];
      const table = updateMatch[2];
      const setCols = updateMatch[3]
        .split(",")
        .map((c) => c.trim().split(/\s*=\s*/)[0]);
      const whereCols = updateMatch[4]
        .split(/\s+AND\s+/i)
        .map((c) => c.trim().split(/\s*=\s*/)[0]);
      const whereValues = values.slice(setCols.length);
      const setValues = values.slice(0, setCols.length);
      let rows = this.tables.get(table) || [];
      let changes = 0;
      // OR REPLACE: a row holding the new primary key (the table's first column), other than the updated one, is removed
      const pk = (this.columns.get(table) ?? [])[0];
      const pkAt = setCols.indexOf(pk);
      if (orReplace && pkAt >= 0) {
        const kept = rows.filter(
          (row) => row[pk] !== setValues[pkAt] || whereCols.every((col, i) => row[col] === whereValues[i])
        );
        this.tables.set(table, kept);
        rows = kept;
      }
      rows.forEach((row) => {
        const match = whereCols.every(
          (col, i) => row[col] === whereValues[i]
        );
        if (match) {
          setCols.forEach((col, i) => {
            row[col] = setValues[i];
          });
          changes++;
        }
      });
      return { changes: { changes } };
    }

    return { changes: { changes: 0 } };
  }

  /**
   * Each statement of the set run in order, as one transaction: a
   * statement that throws restores every table as it was before the set.
   */
  async executeSet(set: { statement: string; values?: any[] }[], _transaction?: boolean) {
    const before = new Map([...this.tables].map(([t, rows]) => [t, rows.map((r) => ({ ...r }))]));
    let changes = 0;
    try {
      for (const s of set) changes += (await this.run(s.statement, s.values ?? [])).changes.changes;
    } catch (e) {
      this.tables = before;
      throw e;
    }
    return { changes: { changes } };
  }

  async query(sql: string, values?: any[]) {
    // PRAGMA table_info(tableName), the name bare or double-quoted
    const pragmaMatch = sql.match(/PRAGMA\s+table_info\(\s*"?(\w+)"?\s*\)/i);
    if (pragmaMatch) {
      const table = pragmaMatch[1];
      const cols = this.columns.get(table) ?? [];
      return { values: cols.map((name) => ({ name })) };
    }

    // SELECT [* | col1, col2, ...] FROM table [WHERE ...] [ORDER BY ...] [LIMIT n|?]
    let statement = sql.trim();
    const limitMatch = statement.match(/\s*\bLIMIT\s+(\d+|\?)\s*$/i);
    if (limitMatch) statement = statement.slice(0, limitMatch.index);
    const orderMatch = statement.match(/\s*\bORDER BY\s+(\w+(?:\s+(?:ASC|DESC))?(?:\s*,\s*\w+(?:\s+(?:ASC|DESC))?)*)\s*$/i);
    if (orderMatch) statement = statement.slice(0, orderMatch.index);
    const selectMatch = statement.match(
      /SELECT\s+(.+?)\s+FROM\s+(\w+)(?:\s+WHERE\s+(.+))?/is
    );
    if (selectMatch) {
      const colList = selectMatch[1].trim();
      const table = selectMatch[2];
      let rows = this.tables.get(table) ?? [];

      const where = selectMatch[3] ?? "";
      const conds = where.trim()
        ? where
            .split(/\s+AND\s+/i)
            .map((c) => {
              const isNull = c.trim().match(/^(\w+)\s+IS\s+NULL$/i);
              if (isNull) return { col: isNull[1], op: "IS NULL", escape: "", at: -1 };
              const inList = c.trim().match(/^(\w+)\s+(NOT\s+)?IN\s*\(([^)]*)\)$/i);
              if (inList) {
                const count = (inList[3].match(/\?/g) ?? []).length;
                return { col: inList[1], op: inList[2] ? "NOT IN" : "IN", escape: "", at: 0, count };
              }
              const anyOf = c.trim().match(/^\((\w+\s*=\s*\d+(?:\s+OR\s+\w+\s*=\s*\d+)*)\)$/i);
              if (anyOf) {
                const pairs = anyOf[1].split(/\s+OR\s+/i).map((x) => x.split("=").map((y) => y.trim()));
                return { col: "", op: "ANY", escape: "", at: -1, pairs: pairs.map(([k, v]) => [k, Number(v)] as [string, number]) };
              }
              const m = c.trim().match(/^(\w+)\s*(!=|>|<|=|LIKE)\s*\?(?:\s+ESCAPE\s+'(.)')?$/i);
              return m ? { col: m[1], op: m[2].toUpperCase(), escape: m[3] ?? "", at: 0 } : { col: "", op: "=", escape: "", at: 0 };
            })
        : [] as { col: string; op: string; escape: string; at: number; count?: number; pairs?: [string, number][] }[];
      // Each `?` condition takes the next value, an IN list one per `?`; `IS NULL` takes none
      let bound = 0;
      for (const c of conds) {
        if (c.at < 0) continue;
        c.at = bound;
        bound += c.count ?? 1;
      }
      if (conds.length > 0 && (values || conds.some((c) => c.at < 0))) {
        const test = (v: any, c: { op: string; escape: string }, x: any): boolean =>
          c.op === "IS NULL" ? v === null || v === undefined
            : c.op === "=" ? v === x : c.op === "!=" ? v !== x : c.op === ">" ? v > x : c.op === "<" ? v < x : sqliteLike(v, x, c.escape);
        const inList = (c: { at: number; count?: number }) => (values ?? []).slice(c.at, c.at + (c.count ?? 0));
        rows = rows.filter((row) => conds.every((c) => c.op === "ANY"
          ? c.pairs!.some(([k, v]) => row[k] === v)
          : c.op === "IN" || c.op === "NOT IN"
            ? inList(c).includes(row[c.col]) !== (c.op === "NOT IN")
            : test(row[c.col], c, c.at >= 0 ? values?.[c.at] : undefined)));
      }
      if (orderMatch) {
        const keys = orderMatch[1].split(",").map((k) => {
          const [col, dir] = k.trim().split(/\s+/);
          return { col, dir: dir?.toUpperCase() === "DESC" ? -1 : 1 };
        });
        // rowid is the place in the table: a row replaced goes last, as SQLite gives it a new rowid
        const at = new Map(rows.map((r, i) => [r, i]));
        const value = (r: Row, col: string) => (col.toLowerCase() === "rowid" ? at.get(r) : r[col]);
        rows = [...rows].sort((a, b) => {
          for (const { col, dir } of keys) {
            const x = value(a, col);
            const y = value(b, col);
            if (x < y) return -dir;
            if (x > y) return dir;
          }
          return 0;
        });
      }
      if (limitMatch) rows = rows.slice(0, Number(limitMatch[1] === "?" ? values?.[bound] : limitMatch[1]));

      if (colList === "*") {
        return { values: rows };
      }

      // COALESCE(SUM(COALESCE(a, 0) + COALESCE(b, 0)), 0) AS alias
      const sumMatch = colList.match(
        /^COALESCE\(SUM\(COALESCE\((\w+), 0\) \+ COALESCE\((\w+), 0\)\), 0\) AS (\w+)$/i
      );
      if (sumMatch) {
        const [, a, b, alias] = sumMatch;
        const total = rows.reduce((sum, row) => sum + (row[a] ?? 0) + (row[b] ?? 0), 0);
        return { values: [{ [alias]: total }] };
      }
      // COALESCE(SUM(a), 0) AS alias
      const sumOne = colList.match(/^COALESCE\(SUM\((\w+)\), 0\) AS (\w+)$/i);
      if (sumOne) {
        const [, a, alias] = sumOne;
        return { values: [{ [alias]: rows.reduce((sum, row) => sum + (row[a] ?? 0), 0) }] };
      }

      // MAX(a) AS alias: the largest value that is not null, null without one
      const maxOne = colList.match(/^MAX\((\w+)\) AS (\w+)$/i);
      if (maxOne) {
        const [, a, alias] = maxOne;
        const present = rows.map((row) => row[a]).filter((v) => v !== null && v !== undefined);
        return { values: [{ [alias]: present.length ? present.reduce((m, v) => (v > m ? v : m)) : null }] };
      }

      // Project specific columns
      const requestedCols = colList.split(",").map((c) => c.trim());
      return {
        values: rows.map((row) => {
          const r: Row = {};
          requestedCols.forEach((col) => { r[col] = row[col] ?? null; });
          return r;
        }),
      };
    }

    return { values: [] };
  }
}

export class SQLiteConnection {
  private connections: Map<string, MockDBConnection> = new Map();

  constructor(_capacitorSQLite: any) {}

  async setEncryptionSecret(_secret: string) {
    return {};
  }

  async checkConnectionsConsistency() {
    return { result: true };
  }

  async isConnection(database: string, _readonly: boolean) {
    return { result: this.connections.has(database) };
  }

  async retrieveConnection(database: string, _readonly: boolean) {
    return this.connections.get(database) ?? new MockDBConnection();
  }

  async createConnection(
    database: string,
    _encrypted: boolean,
    _mode: string,
    _version: number,
    _isReadOnly: boolean
  ) {
    const conn = new MockDBConnection();
    this.connections.set(database, conn);
    return conn;
  }

  async closeConnection(database: string, _isReadOnly: boolean) {
    this.connections.delete(database);
    return {};
  }
}

export const CapacitorSQLite = {};

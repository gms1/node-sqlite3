const { readFileSync } = require('fs');
const { loadSqlite3 } = require('./module');

const sqlite3 = loadSqlite3();
const setupSQL = readFileSync(`${__dirname}/select-data.sql`, 'utf8');

const INSERT_ROWS = 10000;
const SELECT_ROWS = 10000;
const MAX_ID = 100000;

const INSERT_SQL = 'INSERT INTO foo VALUES (?, ?)';
const SELECT_SQL = `SELECT id, txt FROM foo LIMIT ${SELECT_ROWS}`;
const GET_SQL = 'SELECT id, txt FROM foo WHERE id = ?';

const insertOptions = {
    iterations: 3,
    warmupIterations: 1,
    warmupTime: 100,
    time: 500,
};

const selectOptions = {
    iterations: 5,
    warmupIterations: 2,
    warmupTime: 100,
    time: 300,
};

function promisifyRun(db, sql, params = []) {
    return new Promise((resolve, reject) => {
        db.run(sql, params, function (err) {
            if (err) reject(err);
            else resolve(this);
        });
    });
}

function promisifyExec(db, sql) {
    return new Promise((resolve, reject) => {
        db.exec(sql, (err) => {
            if (err) reject(err);
            else resolve();
        });
    });
}

function promisifyClose(db) {
    return new Promise((resolve, reject) => {
        db.close((err) => {
            if (err) reject(err);
            else resolve();
        });
    });
}

function prepareStatement(db, sql) {
    return new Promise((resolve, reject) => {
        const stmt = db.prepare(sql);
        stmt.on('error', reject);
        stmt.bind((err) => {
            if (err) reject(err);
            else resolve(stmt);
        });
    });
}

function finalizeStatement(stmt) {
    return new Promise((resolve) => {
        stmt.finalize(() => resolve());
    });
}

async function openSelectDatabase() {
    const db = new sqlite3.Database(':memory:');
    await promisifyExec(db, setupSQL);
    await promisifyExec(db, 'CREATE INDEX idx_foo_id ON foo(id)');
    return db;
}

function insertBenchmark(prepared) {
    let db = null;

    return {
        options: insertOptions,

        async beforeEach() {
            db = new sqlite3.Database(':memory:');
            await promisifyRun(db, 'CREATE TABLE foo (id INT, txt TEXT)');
        },

        async fn() {
            if (prepared) {
                await promisifyRun(db, 'BEGIN');
                return new Promise((resolve, reject) => {
                    let settled = false;
                    const done = (err) => {
                        if (settled) return;
                        settled = true;
                        if (err) reject(err);
                        else resolve();
                    };

                    const stmt = db.prepare(INSERT_SQL);
                    stmt.on('error', done);
                    for (let i = 0; i < INSERT_ROWS; i++) {
                        stmt.run(i, 'Row ' + i);
                    }
                    stmt.finalize(() => {
                        db.run('COMMIT', done);
                    });
                });
            }

            return new Promise((resolve, reject) => {
                let settled = false;
                const done = (err) => {
                    if (settled) return;
                    settled = true;
                    if (err) reject(err);
                    else resolve();
                };

                db.serialize(() => {
                    db.run('BEGIN', (err) => {
                        if (err) done(err);
                    });
                    for (let i = 0; i < INSERT_ROWS; i++) {
                        db.run(INSERT_SQL, [i, 'Row ' + i], (err) => {
                            if (err) done(err);
                        });
                    }
                    db.run('COMMIT', done);
                });
            });
        },

        async afterEach() {
            await promisifyClose(db);
        },
    };
}

function selectBenchmark(mode, prepared) {
    let db = null;
    let stmt = null;
    let nextId = 0;

    return {
        options: selectOptions,

        async beforeAll() {
            db = await openSelectDatabase();
            try {
                if (prepared) {
                    stmt = await prepareStatement(db, mode === 'get' ? GET_SQL : SELECT_SQL);
                }
            }
            catch (err) {
                await promisifyClose(db);
                db = null;
                throw err;
            }
        },

        async fn() {
            return new Promise((resolve, reject) => {
                const done = (err) => {
                    if (err) reject(err);
                    else resolve();
                };

                if (mode === 'get') {
                    const id = (nextId++ % MAX_ID) + 1;
                    if (prepared) stmt.get(id, done);
                    else db.get(GET_SQL, id, done);
                }
                else if (mode === 'all') {
                    if (prepared) stmt.all(done);
                    else db.all(SELECT_SQL, done);
                }
                else if (mode === 'each') {
                    let rows = 0;
                    const onRow = (err) => {
                        if (err) reject(err);
                        else rows++;
                    };
                    const onDone = (err) => done(err);
                    if (prepared) stmt.each(onRow, onDone);
                    else db.each(SELECT_SQL, onRow, onDone);
                }
                else {
                    if (prepared) stmt.map(done);
                    else db.map(SELECT_SQL, done);
                }
            });
        },

        async afterAll() {
            if (stmt) {
                await finalizeStatement(stmt);
                stmt = null;
            }
            if (db) {
                await promisifyClose(db);
                db = null;
            }
        },
    };
}

module.exports = {
    prefix: 'operations',
    benchmarks: {
        'db.insert': insertBenchmark(false),
        'db.get': selectBenchmark('get', false),
        'db.all': selectBenchmark('all', false),
        'db.each': selectBenchmark('each', false),
        'db.map': selectBenchmark('map', false),
        'stmt.insert': insertBenchmark(true),
        'stmt.get': selectBenchmark('get', true),
        'stmt.all': selectBenchmark('all', true),
        'stmt.each': selectBenchmark('each', true),
        'stmt.map': selectBenchmark('map', true),
    },
};

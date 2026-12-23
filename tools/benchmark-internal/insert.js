const fs = require('fs');
const { loadSqlite3 } = require('./module');

const sqlite3 = loadSqlite3();
const insertTransactionSql = fs.readFileSync(__dirname + '/insert-transaction.sql', 'utf8');
const iterations = 10000;
const options = {
    iterations: 3,
    warmupIterations: 1,
    warmupTime: 100,
    time: 1000,
};

/**
 * Helper to promisify sqlite3 operations
 */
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

/**
 * Insert benchmarks with proper setup/teardown separation.
 * Setup (create database, create table) and teardown (close database)
 * are NOT measured - only the actual insert operations are measured.
 */
module.exports = {
    prefix: 'insert',
    benchmarks: {
        'literal file': (() => {
            let db = null;

            return {
                options,
                async beforeEach() {
                    // Setup: Create in-memory database and table - NOT measured
                    db = new sqlite3.Database(':memory:');
                    await promisifyRun(db, 'CREATE TABLE foo (id INT, txt TEXT)');
                },

                async fn() {
                    // Benchmark: Execute SQL file - MEASURED
                    await promisifyExec(db, insertTransactionSql);
                },

                async afterEach() {
                    // Teardown: Close database - NOT measured
                    await promisifyClose(db);
                },
            };
        })(),

        'transaction with two statements': (() => {
            let db = null;

            return {
                options,
                async beforeEach() {
                    // Setup: Create database and table - NOT measured
                    db = new sqlite3.Database(':memory:');
                    await promisifyRun(db, 'CREATE TABLE foo (id INT, txt TEXT)');
                },

                async fn() {
                    // Benchmark: Insert with transaction and two parallel statements - MEASURED
                    await new Promise((resolve, reject) => {
                        db.serialize(async () => {
                            await promisifyRun(db, 'BEGIN');

                            db.parallelize(() => {
                                const stmt1 = db.prepare('INSERT INTO foo VALUES (?, ?)');
                                const stmt2 = db.prepare('INSERT INTO foo VALUES (?, ?)');
                                for (let i = 0; i < iterations; i++) {
                                    stmt1.run(i, 'Row ' + i);
                                    i++;
                                    stmt2.run(i, 'Row ' + i);
                                }
                                let finalized = 0;
                                const checkDone = (err) => {
                                    if (err) reject(err);
                                    finalized++;
                                    if (finalized === 2) {
                                        promisifyRun(db, 'COMMIT').then(resolve).catch(reject);
                                    }
                                };
                                stmt1.finalize(checkDone);
                                stmt2.finalize(checkDone);
                            });
                        });
                    });
                },

                async afterEach() {
                    // Teardown: Close database - NOT measured
                    await promisifyClose(db);
                },
            };
        })(),

        'with transaction': (() => {
            let db = null;

            return {
                options,
                async beforeEach() {
                    // Setup: Create database and table - NOT measured
                    db = new sqlite3.Database(':memory:');
                    await promisifyRun(db, 'CREATE TABLE foo (id INT, txt TEXT)');
                },

                async fn() {
                    // Benchmark: Insert with transaction - MEASURED
                    await new Promise((resolve, reject) => {
                        db.serialize(async () => {
                            await promisifyRun(db, 'BEGIN');
                            const stmt = db.prepare('INSERT INTO foo VALUES (?, ?)');
                            for (let i = 0; i < iterations; i++) {
                                stmt.run(i, 'Row ' + i);
                            }
                            stmt.finalize(async (err) => {
                                if (err) {
                                    reject(err);
                                    return;
                                }
                                await promisifyRun(db, 'COMMIT');
                                resolve();
                            });
                        });
                    });
                },

                async afterEach() {
                    // Teardown: Close database - NOT measured
                    await promisifyClose(db);
                },
            };
        })(),

        'without transaction': (() => {
            let db = null;

            return {
                options,
                async beforeEach() {
                    // Setup: Create database and table - NOT measured
                    db = new sqlite3.Database(':memory:');
                    await promisifyRun(db, 'CREATE TABLE foo (id INT, txt TEXT)');
                },

                async fn() {
                    // Benchmark: Insert without transaction - MEASURED
                    await new Promise((resolve, reject) => {
                        db.serialize(() => {
                            const stmt = db.prepare('INSERT INTO foo VALUES (?, ?)');
                            for (let i = 0; i < iterations; i++) {
                                stmt.run(i, 'Row ' + i);
                            }
                            stmt.finalize((err) => {
                                if (err) reject(err);
                                else resolve();
                            });
                        });
                    });
                },

                async afterEach() {
                    // Teardown: Close database - NOT measured
                    await promisifyClose(db);
                },
            };
        })(),
    },
};

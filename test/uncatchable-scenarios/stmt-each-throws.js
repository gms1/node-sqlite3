/**
 * Regression scenario: JS row callback throws inside Statement::AsyncEach.
 * Previously the pending exception was lost, the handle was never closed, and
 * the process hung forever. It must now surface as an uncaught JS exception
 * and exit with code 1.
 */
'use strict';

const sqlite3 = require('../..');

const db = new sqlite3.Database(':memory:', function(err) {
    if (err) { console.error('open error:', err.message); process.exit(1); }

    db.serialize(function() {
        db.run('CREATE TABLE test (id INTEGER PRIMARY KEY, value TEXT)', function(err) {
            if (err) { console.error('create error:', err.message); process.exit(1); }
        });
        db.run("INSERT INTO test (value) VALUES ('one')", function(err) {
            if (err) { console.error('insert error:', err.message); process.exit(1); }
        });
        db.run("INSERT INTO test (value) VALUES ('two')", function(err) {
            if (err) { console.error('insert error:', err.message); process.exit(1); }
        });
        db.run("INSERT INTO test (value) VALUES ('three')", function(err) {
            if (err) { console.error('insert error:', err.message); process.exit(1); }
        });
        db.each('SELECT id, value FROM test ORDER BY id', function(err, row) {
            if (err) throw err;
            if (row.id === 2) {
                throw new Error('intentional throw from each callback');
            }
        });
    });
});

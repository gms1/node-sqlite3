var sqlite3 = require('..');
var assert = require('assert');

describe('query properties', function() {
    var db;
    before(function(done) {
        db = new sqlite3.Database(':memory:');
        db.run("CREATE TABLE foo (id INT, txt TEXT)", done);
    });

    it('should return the correct lastID', function(done) {
        var stmt = db.prepare("INSERT INTO foo VALUES(?, ?)");
        var j = 1;
        for (var i = 0; i < 5000; i++) {
            stmt.run(i, "demo", function(err) {
                if (err) throw err;
                // Relies on SQLite's row numbering to be gapless and starting
                // from 1.
                assert.equal(j++, this.lastID);
            });
        }
        db.wait(done);
    });

    it('should set lastID and changes when run is called without callback', function (done) {
        db.run("CREATE TABLE bar (id INTEGER PRIMARY KEY, txt TEXT)", function (err) {
            if (err) throw err;
            var stmt = db.prepare("INSERT INTO bar (txt) VALUES (?)");
            stmt.run("demo");
            db.wait(function (err) {
                if (err) throw err;
                assert.equal(stmt.lastID, 1);
                assert.equal(stmt.changes, 1);
                stmt.finalize(done);
            });
        });
    });

    it('should return the correct changes count', function(done) {
        db.run("UPDATE foo SET id = id + 1 WHERE id % 2 = 0", function(err) {
            if (err) throw err;
            assert.equal(2500, this.changes);
            done();
        });
    });
});

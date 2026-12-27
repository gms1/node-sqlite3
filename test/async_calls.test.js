"use strict";

var sqlite3 = require('..');
const assert = require("assert");
const { createHook, executionAsyncId } = require("async_hooks");


describe('async_hooks', function() {
    let db;
    let dbId;
    let asyncHook;

    beforeEach(function() {
        db = new sqlite3.Database(':memory:');

        asyncHook = createHook({
            init(asyncId, type) {
                if (dbId == null && type.startsWith("sqlite3.")) {
                    dbId = asyncId;
                }
            }
        }).enable();
    });

    it('should support performance measuring with async hooks', function(done) {
        db.run("DROP TABLE user", () => {
            const cbId = executionAsyncId();
            assert.strictEqual(cbId, dbId);
            done();
        });
    });

    it('should balance init/destroy for sqlite3.Statement.Each async resources', function (done) {
        const initIds = new Set();
        const destroyIds = new Set();
        let finished = false;

        const eachHook = createHook({
            init(asyncId, type) {
                if (type === 'sqlite3.Statement.Each') {
                    initIds.add(asyncId);
                }
            },
            destroy(asyncId) {
                if (initIds.has(asyncId)) {
                    destroyIds.add(asyncId);
                }
            }
        }).enable();

        function finish(err) {
            if (finished) return;
            finished = true;
            eachHook.disable();
            done(err);
        }

        function waitForDestroy(deadline) {
            for (const id of initIds) {
                if (!destroyIds.has(id)) {
                    if (Date.now() > deadline) {
                        return finish(new Error(
                            `Timed out waiting for ${initIds.size - destroyIds.size} sqlite3.Statement.Each destroy hooks`
                        ));
                    }
                    return setImmediate(() => waitForDestroy(deadline));
                }
            }
            finish();
        }

        db.run('CREATE TABLE each_hooks (id INTEGER)', function (err) {
            if (err) return finish(err);
            db.run('INSERT INTO each_hooks VALUES (1), (2), (3)', function (err) {
                if (err) return finish(err);
                db.each('SELECT id FROM each_hooks', function (err) {
                    if (err) return finish(err);
                }, function (err, count) {
                    if (err) return finish(err);
                    assert.strictEqual(count, 3);
                    assert.ok(initIds.size > 0, 'Expected sqlite3.Statement.Each async resources');
                    waitForDestroy(Date.now() + 5000);
                });
            });
        });
    });

    afterEach(function() {
        if (asyncHook != null) {
            asyncHook.disable();
        }
        dbId = null;
        if (db != null) {
            db.close();
        }
    });
});

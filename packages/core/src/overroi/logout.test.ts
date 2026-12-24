import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { Client } from 'pg';
import { applyLogout } from './logout.js';

const url = process.env.TEST_DATABASE_URL;
test('logout rolls back its receipt on failure and is applied once on retry', { skip: !url }, async () => {
  const target = new URL(url!);
  assert.ok(['127.0.0.1', 'localhost', '[::1]'].includes(target.hostname));
  assert.match(target.pathname, /_test$/);
  const db = new Client({ connectionString: url });
  await db.connect();
  try {
    await db.query(`create temp table overroi_logout_jtis (jti text primary key, sub text, expires_at timestamptz);
      create temp table users (overroi_sub text, session_version int, updated_at timestamptz,
        constraint temporary_failure check (session_version = 1));
      insert into users values ('a', 1, now()), ('b', 1, now())`);
    const logout = () => applyLogout(db, 'notice', 'a', new Date(Date.now() + 60_000));
    await assert.rejects(logout, { code: '23514' });
    assert.equal((await db.query('select jti from overroi_logout_jtis')).rowCount, 0);
    await db.query('alter table users drop constraint temporary_failure');
    assert.equal(await logout(), true);
    assert.equal(await logout(), false);
    assert.deepEqual((await db.query('select session_version from users order by overroi_sub')).rows,
      [{ session_version: 2 }, { session_version: 1 }]);
  } finally {
    await db.end();
  }
});

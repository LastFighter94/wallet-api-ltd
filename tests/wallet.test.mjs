import 'dotenv/config';
import assert from 'node:assert/strict';
import { execFileSync, fork } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { after, before, describe, it } from 'node:test';
import pg from 'pg';

describe('wallet GraphQL API', () => {
  const name = 'wallet_test_' + randomUUID().replaceAll('-', '');
  const adminUrl =
    process.env.DATABASE_URL ??
    'postgresql://postgres:postgres@localhost:5432/postgres';
  const admin = new pg.Client({ connectionString: adminUrl });
  const testUrl = new URL(adminUrl);
  testUrl.pathname = '/' + name;
  const replicas = [];
  const endpoints = [];
  let created = false;

  before(async () => {
    await admin.connect();
    await admin.query('CREATE DATABASE ' + name);
    created = true;
    await admin.query(
      'ALTER DATABASE ' + name + " SET timezone TO 'Asia/Irkutsk'",
    );
    const env = { ...process.env, DATABASE_URL: testUrl.href };
    execFileSync(
      process.execPath,
      ['node_modules/prisma/build/index.js', 'migrate', 'deploy'],
      { env },
    );
    for (let i = 0; i < 2; i++) {
      const child = fork(new URL('./replica.mjs', import.meta.url), [], {
        env,
      });
      replicas.push(child);
      const url = await new Promise((resolve, reject) => {
        child.once('message', resolve);
        child.once('error', reject);
        child.once('exit', (code) =>
          reject(new Error('Replica exited with status ' + code)),
        );
      });
      endpoints.push(url + '/graphql');
    }
  });

  after(async () => {
    await Promise.all(
      replicas
        .filter((r) => r.connected)
        .map((child) => {
          const exited = once(child, 'exit');
          child.disconnect();
          return exited;
        }),
    );
    try {
      if (created) await admin.query('DROP DATABASE ' + name);
    } finally {
      await admin.end();
    }
  });

  async function gql(query, replica = 0) {
    const response = await fetch(endpoints[replica], {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ query }),
    });
    assert.equal(response.status, 200);
    return response.json();
  }

  async function data(query, replica) {
    const result = await gql(query, replica);
    assert.equal(result.errors, undefined, JSON.stringify(result.errors));
    return result.data;
  }

  it('returns the requested nested data and exact balances including open and partially captured holds', async () => {
    const { user } = await data(
      '{ user(name:"Alice"){ name accounts { id currency balance available transactions { amount createdAt } } monthlyStats { month currency income expense count } } }',
    );
    assert.equal(user.name, 'Alice');
    assert.deepEqual(
      user.accounts.map(({ id, currency, balance, available }) => [
        id,
        currency,
        balance,
        available,
      ]),
      [
        [101, 'USD', '5723.68', '5408.18'],
        [102, 'USD', '501.23', '301.23'],
        [103, 'EUR', '972.62', '972.62'],
        [104, 'GBP', '0.00', '0.00'],
      ],
    );
    assert.deepEqual(user.accounts[0].transactions[0], {
      amount: '2500.10',
      createdAt: '2025-12-15T09:00:00.000Z',
    });
    assert.deepEqual(user.accounts[3].transactions, []);
    assert.deepEqual(
      user.monthlyStats.map((r) => [
        r.month,
        r.currency,
        r.income,
        r.expense,
        r.count,
      ]),
      [
        ['2025-12', 'USD', '2500.10', '0.00', 1],
        ['2026-01', 'USD', '2550.40', '265.66', 7],
        ['2026-02', 'EUR', '1012.00', '59.97', 4],
        ['2026-02', 'USD', '226.77', '1212.33', 10],
        ['2026-03', 'EUR', '20.69', '0.10', 3],
        ['2026-03', 'USD', '2500.10', '64.50', 2],
        ['2026-12', 'USD', '0.00', '9.97', 1],
      ],
    );
  });

  it('matches exact case, handles an empty wallet and an unknown user', async () => {
    const result = await data(
      '{ lower:user(name:"alice"){ id } empty:user(name:"Dave"){ accounts { id } monthlyStats { month } } unknown:user(name:"Nobody"){ name } }',
    );
    assert.deepEqual(result, {
      lower: { id: 4 },
      empty: { accounts: [], monthlyStats: [] },
      unknown: null,
    });
  });

  it('posts deposits, withdrawals and an atomic internal transfer visible to the other replica', async () => {
    const fields = '{ id amount accountFromId accountToId status }';
    const { deposit } = await data(
      'mutation { deposit(accountId:101,amount:"0.20")' + fields + '}',
    );
    assert.ok(deposit.id > 70);
    assert.equal(deposit.amount, '0.20');
    const { withdraw } = await data(
      'mutation { withdraw(accountId:101,amount:"0.10")' + fields + '}',
    );
    assert.equal(withdraw.accountToId, null);
    const { transfer } = await data(
      'mutation { transfer(fromAccountId:101,toAccountId:102,amount:"5.00")' +
        fields +
        '}',
    );
    assert.equal(transfer.accountFromId, 101);
    assert.equal(transfer.accountToId, 102);
    assert.equal(transfer.status, 'COMPLETED');
    const { user } = await data(
      '{user(name:"Alice"){accounts{id balance available transactions{id}}}}',
      1,
    );
    assert.equal(user.accounts[0].balance, '5718.78');
    assert.equal(user.accounts[0].available, '5403.28');
    assert.equal(user.accounts[1].balance, '506.23');
    assert.ok(
      user.accounts
        .slice(0, 2)
        .every((a) => a.transactions.some((t) => t.id === transfer.id)),
    );
  });

  it('rejects invalid amounts, missing accounts, self transfers, FX and spending reserved funds', async () => {
    const snapshot =
      '{user(name:"Alice"){accounts{id balance available transactions{id}}}}';
    const before = await data(snapshot);
    for (const call of [
      ...['0', '-1', '1.005', '1e2', 'NaN', '10000000000000000'].map(
        (a) => 'deposit(accountId:101,amount:"' + a + '")',
      ),
      'deposit(accountId:9999,amount:"1")',
      'withdraw(accountId:102,amount:"400")',
      'transfer(fromAccountId:101,toAccountId:101,amount:"1")',
      'transfer(fromAccountId:101,toAccountId:103,amount:"1")',
      'transfer(fromAccountId:101,toAccountId:9999,amount:"1")',
    ]) {
      const result = await gql('mutation {' + call + '{id}}');
      assert.equal(result.errors?.[0]?.extensions.code, 'BAD_USER_INPUT', call);
    }
    assert.deepEqual(await data(snapshot), before);
  });

  it('preserves cents above the safe integer range through GraphQL and PostgreSQL', async () => {
    const { deposit } = await data(
      'mutation {deposit(accountId:1001,amount:"9007199254740993.01"){amount}}',
    );
    assert.equal(deposit.amount, '9007199254740993.01');
    const { user } = await data(
      '{user(name:"Alice Jr"){accounts{balance}}}',
      1,
    );
    assert.equal(user.accounts[0].balance, '9007199254741993.00');
  });

  it('allows only one of two competing debits across two independent app processes', async () => {
    await data('mutation {deposit(accountId:104,amount:"10"){id}}');
    const query = 'mutation {withdraw(accountId:104,amount:"8"){id}}';
    const results = await Promise.all([gql(query, 0), gql(query, 1)]);
    assert.equal(results.filter((r) => r.data?.withdraw).length, 1);
    assert.equal(
      results.filter(
        (r) => r.errors?.[0].message === 'Insufficient available funds.',
      ).length,
      1,
    );
    const { user } = await data(
      '{user(name:"Alice"){accounts{id balance available}}}',
    );
    assert.deepEqual(
      user.accounts.find((a) => a.id === 104),
      { id: 104, balance: '2.00', available: '2.00' },
    );
  });
});

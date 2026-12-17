# Wallet GraphQL API

A PostgreSQL-backed ledger with a NestJS GraphQL endpoint. The bundled migrations create a sample database with Alice, Bob and their accounts.

## Run locally

Start Docker, then run `make up` from the directory containing this README. Open [the GraphQL endpoint](http://localhost:3000/graphql). On the first run Docker downloads the images and builds the application. If port 3000 is occupied, run `WALLET_PORT=3001 make up` and use port 3001.

`make down` stops the stack and keeps the database volume. Running `make up` again preserves posted transactions.

## Query a wallet

Paste this operation into the GraphQL explorer and press Run. The optional account id identifies a mutation target. Include the monthly currency when a user holds several currencies.

```graphql
query Wallet {
  user(name: "Alice") {
    name
    accounts {
      id
      currency
      balance
      available
      transactions { amount createdAt }
    }
    monthlyStats { month currency income expense count }
  }
}
```

On a fresh database the first four accounts returned for Alice are:

| Account | Currency | Balance | Available |
| --- | --- | ---: | ---: |
| 101 | USD | 5723.68 | 5408.18 |
| 102 | USD | 501.23 | 301.23 |
| 103 | EUR | 972.62 | 972.62 |
| 104 | GBP | 0.00 | 0.00 |

For January 2026 her USD income is 2550.40, her expenses are 265.66 and the count is 7. A terminal can query the same endpoint:

```sh
curl -sS http://localhost:3000/graphql -H 'Content-Type: application/json' \
  -d '{"query":"{ user(name: \"Alice\") { accounts { id currency balance available } } }"}'
```

## Post transactions

Paste and run this mutation **once**. GraphQL executes the three fields in order. Each field posts a separate transaction. The transfer itself moves funds atomically.

```graphql
mutation TryWallet {
  deposit(accountId: 101, amount: "10.00") { id amount }
  withdraw(accountId: 101, amount: "3.00") { id amount }
  transfer(fromAccountId: 101, toAccountId: 102, amount: "2.00") {
    id accountFromId accountToId amount status
  }
}
```

Run the wallet query again. From the initial seed, account 101 now has a balance of **5728.68** and **5413.18** available. Account 102 has **503.23** and **303.23** respectively. Running the mutation again posts three more transactions.

Amounts are positive decimal strings with up to 16 integer digits and two fractional digits. Both transfer accounts must exist, differ and use the same currency. Invalid input or insufficient available funds produces a GraphQL error with code `BAD_USER_INPUT`.

## Ledger rules

- User lookup is case-sensitive and exact. An unknown name returns `null`.
- Balance is the sum of completed credits minus completed debits. Available funds additionally subtract the remaining amount of outgoing holds. An 80.00 hold followed by a 64.50 capture leaves 15.50 reserved. A failed child releases the rest. Incoming holds become spendable when captured. Account history includes all statuses in chronological order.
- Monthly statistics measure **gross external cash flows** per UTC calendar month and currency. Each completed external movement counts once. Refunds and chargebacks count in the direction money moves, in the month they settle. Transfers between accounts of the same owner appear in each account's history and are excluded from monthly totals. Months with no qualifying movements have no row.
- All mutation paths lock the affected PostgreSQL account rows in ascending id order. A debit reads the available balance after acquiring the locks. A completed transfer is one ledger row shared by its source and destination.

## Run the checks

Run `make test` with Docker. The integration suite creates a disposable database, applies the real migrations, starts two independent API processes, calls GraphQL over HTTP and removes the database afterwards. It can run with or without the main wallet stack.

For development with Node.js 24 and an existing PostgreSQL server, set `DATABASE_URL` using `.env.example` as a starting point. Use a dedicated wallet database. Run `npm ci`, `npx prisma migrate deploy`, `npm run build` and `npm run start:prod`. The direct endpoint defaults to [port 3917](http://localhost:3917/graphql). Run `npm test` with a local database role that can create and drop a disposable database.

Before submitting, fill in each owner block in [DECISIONS.md](DECISIONS.md) in your own words.

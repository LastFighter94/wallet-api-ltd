# Wallet design decisions

## Money type

I store amounts as PostgreSQL `NUMERIC(18,2)` and return decimal strings through GraphQL. That lets the wallet add two deposits of `"0.10"` and `"0.20"` and return exactly `"0.30"`. A floating-point sum can produce `0.30000000000000004`. Formatting that number for display would still leave the underlying arithmetic approximate.

## Primary keys and seed data

I kept the existing integer IDs. The seed inserts transaction IDs 1 through 70 explicitly, so PostgreSQL's sequence can still hand out 1 on the first deposit and cause a duplicate-key error. The new migration advances the sequences for users, accounts and transactions past the IDs already in use. On a freshly seeded database, the first deposit gets transaction ID 71.

## Balance and available

I use `balance` for completed credits minus completed debits, and `available` for the amount the account can spend. In Alice's account 101, transaction 23 reserves 80.00. Transaction 24 points back to it through `parent_id` and captures 64.50. That reduces the balance by 64.50 and leaves 15.50 reserved. A failed child releases the remaining hold. Incoming holds become spendable only when the money settles.

## Monthly stats

I group completed payments by UTC month and currency. This keeps a payment near midnight in the same reporting month regardless of the database server's time zone. Moving money between Alice's own accounts leaves her total funds unchanged, so I exclude those transfers from income, expense and count. A refund or chargeback counts in the direction the money actually moved and in the month it settled. USD and EUR get separate rows because the ledger has no reporting exchange rate.

## Mutations and concurrency

With 10.00 available, two simultaneous withdrawals of 8.00 should produce one success and one rejection. Each mutation locks the affected account rows in PostgreSQL. Once a withdrawal has the lock, it reads the available amount again before posting. The second withdrawal therefore sees 2.00, even if a different API replica handles it. Transfers lock both accounts in ID order and record the debit and credit in a single ledger entry.

## Nested data in GraphQL

A query for Alice's name needs one database lookup. Adding account balances and monthly statistics brings the total to three queries. Requesting transaction history adds one more query for all of Alice's accounts together. The accounts share that result for the duration of the request, so opening a wallet with four accounts still takes four queries in total.

## Database initialization

I run `prisma migrate deploy` in one Compose job after PostgreSQL is healthy. Both API replicas wait for that job to finish successfully before they start. Prisma records applied migrations in the database, so running `make up` again keeps the existing ledger and skips the seed migration that already ran.

## Dockerfile

I build the TypeScript application and generate Prisma Client in the build stage. The runtime image contains Node.js, the compiled application and its production dependencies. It runs as the `node` user. On the local ARM64 machine, Docker reported an image size of 626 MB. One API container took about 0.53 seconds from container start to Nest's startup confirmation with the database ready. The first image build and database migrations happen separately.

## Template conventions

I kept NestJS, Prisma migrations, strict TypeScript and Docker Compose. I kept the wallet in one application because a transfer can be recorded in one database transaction. I changed how locking and caching work because each replica has its own memory. A lock or cached balance there cannot tell it what another replica just spent. PostgreSQL is the shared source for both the lock and the available balance.

## What I delegated

Project author: [LastFighter94](https://github.com/LastFighter94).

<!-- OWNER: what you wrote or decided yourself, what you delegated to a
tool, and how you checked the result -->

All six tests passed against PostgreSQL, including two API processes trying to withdraw the same funds. The final check sent the assignment's Alice query through nginx and returned her four seeded accounts.

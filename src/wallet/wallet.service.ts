import { Injectable } from '@nestjs/common';
import { GraphQLError } from 'graphql';
import { Prisma, type Transaction } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { MonthlyStats, WalletTransaction } from './wallet.types.js';

type Balances = {
  id: number;
  currency: string;
  balance: Prisma.Decimal;
  available: Prisma.Decimal;
};

function invalid(message: string): never {
  throw new GraphQLError(message, { extensions: { code: 'BAD_USER_INPUT' } });
}

function asTransaction(row: Transaction): WalletTransaction {
  return { ...row, amount: row.amount.toFixed(2) };
}

@Injectable()
export class WalletService {
  constructor(private readonly db: PrismaService) {}

  user(name: string) {
    return this.db.user.findFirst({
      where: { name },
      orderBy: { id: 'asc' },
      select: { id: true, name: true },
    });
  }

  async accounts(userId: number) {
    const rows = await this.db.$queryRaw<Balances[]>`
      SELECT id, currency, balance, available FROM wallet_balances
      WHERE user_id = ${userId} ORDER BY id
    `;
    // Sibling accounts share one history query, only if GraphQL requests it.
    let histories: ReturnType<WalletService['histories']> | undefined;
    const ids = rows.map((row) => row.id);
    return rows.map((row) => ({
      id: row.id,
      currency: row.currency,
      balance: row.balance.toFixed(2),
      available: row.available.toFixed(2),
      loadTransactions: async () => {
        histories ??= this.histories(ids);
        return (await histories).get(row.id) ?? [];
      },
    }));
  }

  private async histories(ids: number[]) {
    const rows = await this.db.transaction.findMany({
      where: {
        OR: [{ accountFromId: { in: ids } }, { accountToId: { in: ids } }],
      },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
    const byAccount = new Map(ids.map((id) => [id, [] as WalletTransaction[]]));
    for (const row of rows) {
      const item = asTransaction(row);
      if (row.accountFromId !== null)
        byAccount.get(row.accountFromId)?.push(item);
      if (row.accountToId !== null && row.accountToId !== row.accountFromId) {
        byAccount.get(row.accountToId)?.push(item);
      }
    }
    return byAccount;
  }

  async monthlyStats(userId: number): Promise<MonthlyStats[]> {
    const rows = await this.db.$queryRaw<
      (Omit<MonthlyStats, 'income' | 'expense'> & {
        income: Prisma.Decimal;
        expense: Prisma.Decimal;
      })[]
    >`
      SELECT to_char(e.created_at AT TIME ZONE 'UTC', 'YYYY-MM') AS month, a.currency,
             coalesce(sum(e.amount) FILTER (WHERE e.incoming), 0) AS income,
             coalesce(sum(e.amount) FILTER (WHERE NOT e.incoming), 0) AS expense,
             count(*)::int AS count
      FROM accounts a
      JOIN wallet_entries e ON e.account_id = a.id
      LEFT JOIN accounts peer ON peer.id = e.peer_id
      WHERE a.user_id = ${userId} AND e.status = 'COMPLETED'
        AND peer.user_id IS DISTINCT FROM a.user_id
      GROUP BY month, a.currency ORDER BY month, a.currency
    `;
    return rows.map((row) => ({
      ...row,
      income: row.income.toFixed(2),
      expense: row.expense.toFixed(2),
    }));
  }

  async post(from: number | null, to: number | null, value: string) {
    if (
      !/^(?:0|[1-9]\d{0,15})(?:\.\d{1,2})?$/.test(value) ||
      value.trim() !== value
    ) {
      invalid(
        'Amount must be a positive decimal string with at most two fractional digits.',
      );
    }
    const amount = new Prisma.Decimal(value);
    if (amount.isZero()) invalid('Amount must be positive.');
    if (from === to) invalid('Source and destination accounts must differ.');
    const ids = [from, to].filter((id): id is number => id !== null);
    return this.db.$transaction(
      async (tx) => {
        // Every replica locks the same account rows in the same order. Check available
        // funds in a separate READ COMMITTED statement after acquiring the locks.
        const accounts = await tx.$queryRaw<{ id: number; currency: string }[]>`
        SELECT id, currency FROM accounts WHERE id IN (${Prisma.join(ids)})
        ORDER BY id FOR UPDATE
      `;
        if (accounts.length !== ids.length) invalid('Account does not exist.');
        if (
          accounts.length === 2 &&
          accounts[0].currency !== accounts[1].currency
        ) {
          invalid('Transfers require matching currencies.');
        }
        if (from !== null) {
          const [source] = await tx.$queryRaw<Pick<Balances, 'available'>[]>`
          SELECT available FROM wallet_balances WHERE id = ${from}
        `;
          if (source.available.lessThan(amount))
            invalid('Insufficient available funds.');
        }
        return asTransaction(
          await tx.transaction.create({
            data: {
              accountFromId: from,
              accountToId: to,
              amount,
              status: 'COMPLETED',
              createdAt: new Date(),
            },
          }),
        );
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted },
    );
  }
}

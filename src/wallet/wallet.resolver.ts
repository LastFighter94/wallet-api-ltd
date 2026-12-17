import {
  Args,
  Int,
  Mutation,
  Parent,
  Query,
  ResolveField,
  Resolver,
} from '@nestjs/graphql';
import { WalletService } from './wallet.service.js';
import {
  MonthlyStats,
  WalletAccount,
  WalletTransaction,
  WalletUser,
} from './wallet.types.js';

@Resolver(() => WalletUser)
export class WalletResolver {
  constructor(private readonly wallet: WalletService) {}

  @Query(() => WalletUser, { nullable: true })
  user(@Args('name') name: string) {
    return this.wallet.user(name);
  }

  @ResolveField(() => [WalletAccount])
  accounts(@Parent() user: WalletUser) {
    return this.wallet.accounts(user.id);
  }

  @ResolveField(() => [MonthlyStats])
  monthlyStats(@Parent() user: WalletUser) {
    return this.wallet.monthlyStats(user.id);
  }

  @Mutation(() => WalletTransaction)
  deposit(
    @Args('accountId', { type: () => Int }) id: number,
    @Args('amount') amount: string,
  ) {
    return this.wallet.post(null, id, amount);
  }

  @Mutation(() => WalletTransaction)
  withdraw(
    @Args('accountId', { type: () => Int }) id: number,
    @Args('amount') amount: string,
  ) {
    return this.wallet.post(id, null, amount);
  }

  @Mutation(() => WalletTransaction)
  transfer(
    @Args('fromAccountId', { type: () => Int }) from: number,
    @Args('toAccountId', { type: () => Int }) to: number,
    @Args('amount') amount: string,
  ) {
    return this.wallet.post(from, to, amount);
  }
}

@Resolver(() => WalletAccount)
export class AccountResolver {
  @ResolveField(() => [WalletTransaction])
  transactions(
    @Parent() account: { loadTransactions: () => Promise<WalletTransaction[]> },
  ) {
    return account.loadTransactions();
  }
}

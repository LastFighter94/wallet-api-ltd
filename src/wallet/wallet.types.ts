import {
  Field,
  GraphQLISODateTime,
  Int,
  ObjectType,
  registerEnumType,
} from '@nestjs/graphql';
import { TransactionStatus } from '../generated/prisma/enums.js';

registerEnumType(TransactionStatus, { name: 'TransactionStatus' });

@ObjectType('Transaction')
export class WalletTransaction {
  @Field(() => Int) id!: number;
  @Field(() => String) amount!: string;
  @Field(() => GraphQLISODateTime) createdAt!: Date;
  @Field(() => TransactionStatus) status!: TransactionStatus;
  @Field(() => Int, { nullable: true }) accountFromId!: number | null;
  @Field(() => Int, { nullable: true }) accountToId!: number | null;
}

@ObjectType('Account')
export class WalletAccount {
  @Field(() => Int) id!: number;
  @Field(() => String) currency!: string;
  @Field(() => String) balance!: string;
  @Field(() => String) available!: string;
  @Field(() => [WalletTransaction]) transactions!: WalletTransaction[];
}

@ObjectType('MonthlyStats')
export class MonthlyStats {
  @Field(() => String) month!: string;
  @Field(() => String) currency!: string;
  @Field(() => String) income!: string;
  @Field(() => String) expense!: string;
  @Field(() => Int) count!: number;
}

@ObjectType('User')
export class WalletUser {
  @Field(() => Int) id!: number;
  @Field(() => String) name!: string;
  @Field(() => [WalletAccount]) accounts!: WalletAccount[];
  @Field(() => [MonthlyStats]) monthlyStats!: MonthlyStats[];
}

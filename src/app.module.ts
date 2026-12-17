import { ApolloServerPluginLandingPageLocalDefault } from '@apollo/server/plugin/landingPage/default';
import { ApolloDriver, ApolloDriverConfig } from '@nestjs/apollo';
import { Module } from '@nestjs/common';
import { GraphQLModule } from '@nestjs/graphql';
import { AppResolver } from './app.resolver.js';
import { AccountResolver, WalletResolver } from './wallet/wallet.resolver.js';
import { WalletService } from './wallet/wallet.service.js';
import { PrismaModule } from './prisma/prisma.module.js';

@Module({
  imports: [
    GraphQLModule.forRoot<ApolloDriverConfig>({
      driver: ApolloDriver,
      autoSchemaFile: true,
      playground: false,
      introspection:
        process.env.NODE_ENV !== 'production' ||
        process.env.GRAPHQL_INTROSPECTION === 'true',
      plugins: [ApolloServerPluginLandingPageLocalDefault()],
    }),
    PrismaModule,
  ],
  providers: [AppResolver, WalletResolver, AccountResolver, WalletService],
})
export class AppModule {}

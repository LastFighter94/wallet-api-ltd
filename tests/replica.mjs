import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { AppModule } from '../dist/app.module.js';

const app = await NestFactory.create(AppModule, {
  logger: false,
  abortOnError: false,
});
await app.listen(0, '127.0.0.1');
process.once('disconnect', () => void app.close());
process.send(await app.getUrl());

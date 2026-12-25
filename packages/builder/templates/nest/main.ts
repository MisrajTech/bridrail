import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module.ts';

// Without Nest’s body parser, because webhook signatures cover the exact bytes. Give the routes of your own that take
// JSON a parser of theirs, such as `consumer.apply(express.json()).forRoutes(…)`.
const app = await NestFactory.create(AppModule, { bodyParser: false });
app.enableShutdownHooks();
await app.listen(process.env.PORT ?? 3000);

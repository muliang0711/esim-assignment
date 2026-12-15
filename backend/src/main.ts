import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { SwaggerModule, DocumentBuilder } from '@nestjs/swagger';
import { AppModule } from './app.module.js';

const app = await NestFactory.create(AppModule);
app.setGlobalPrefix('api');
app.enableShutdownHooks();
const config = new DocumentBuilder()
  .setTitle('eSIM catalogue')
  .setVersion('0.1')
  .build();
SwaggerModule.setup('docs', app, SwaggerModule.createDocument(app, config));
await app.listen(Number(process.env.PORT ?? 3000), '127.0.0.1');

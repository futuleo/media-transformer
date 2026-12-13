import "reflect-metadata";
import dotenv from "dotenv";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { NestFactory } from "@nestjs/core";
import { AppModule } from "./app.module.js";
import { StructuredErrorsFilter } from "./structured-errors.filter.js";
import { ValidationPipe } from "@nestjs/common";

const envCandidates = [
  resolve(process.cwd(), ".env"),
  resolve(process.cwd(), "..", ".env"),
  resolve(process.cwd(), "..", "..", ".env"),
];
const envPath = envCandidates.find((candidate) => existsSync(candidate));
if (envPath) dotenv.config({ path: envPath });

async function bootstrap(): Promise<void> {
  const app = await NestFactory.create(AppModule);
  app.enableShutdownHooks();
  app.useGlobalFilters(app.get(StructuredErrorsFilter));
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );
  app.enableCors({ origin: "http://localhost:5173" });
  await app.listen(process.env.PORT ?? 8000);
}

bootstrap();

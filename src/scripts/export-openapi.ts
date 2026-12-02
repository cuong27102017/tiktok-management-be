import * as fs from 'fs';
import * as path from 'path';
import { NestFactory } from '@nestjs/core';
import { AppModule } from '../app.module';
import { PrismaService } from '../prisma/prisma.service';
import { createSwaggerDocument } from '../app.setup';

async function exportOpenApi() {
  const app = await NestFactory.create(AppModule, {
    logger: ['error', 'warn'],
  });

  // Skip real DB connection during static OpenAPI spec generation
  const prisma = app.get(PrismaService);
  prisma.onModuleInit = async () => {};
  prisma.onModuleDestroy = async () => {};

  const document = createSwaggerDocument(app);
  const outDir = path.resolve(process.cwd(), 'openapi');
  fs.mkdirSync(outDir, { recursive: true });
  const outPath = path.join(outDir, 'openapi-v1.json');
  fs.writeFileSync(outPath, JSON.stringify(document, null, 2), 'utf8');

  console.log(`OpenAPI v1.0 spec exported to ${outPath}`);
  await app.close();
}

exportOpenApi().catch((err) => {
  console.error('Failed to export OpenAPI spec:', err);
  process.exit(1);
});

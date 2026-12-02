import { INestApplication, ValidationPipe } from '@nestjs/common';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';

export function buildCorsWhitelist(): string[] {
  const originsEnv = process.env.CORS_ORIGINS || '';
  const origins = originsEnv
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean);

  const extId = process.env.CHROME_EXTENSION_ID?.trim();
  if (extId) {
    origins.push(`chrome-extension://${extId}`);
  }

  return origins;
}

export function configureApp(app: INestApplication) {
  app.use(helmet());
  app.use(cookieParser());

  const whitelist = buildCorsWhitelist();
  const isDev = process.env.NODE_ENV !== 'production';

  app.enableCors({
    origin: (origin, callback) => {
      // Allow server-to-server / curl / same-origin requests with no Origin header
      if (!origin) return callback(null, true);
      if (whitelist.includes(origin)) return callback(null, true);
      if (isDev && /^http:\/\/localhost(:\d+)?$/.test(origin)) {
        return callback(null, true);
      }
      return callback(new Error(`CORS policy blocked origin: ${origin}`), false);
    },
    credentials: true,
    methods: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE', 'OPTIONS'],
    allowedHeaders: [
      'Content-Type',
      'Authorization',
      'X-Extension-Version',
    ],
  });

  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );
}

export function createSwaggerDocument(app: INestApplication) {
  const config = new DocumentBuilder()
    .setTitle('TikTok Shop Finance & Profit Management API')
    .setDescription(
      'OpenAPI v1.0 specification for Product, Promotion, Order Sync & Financial Ledger Engine (Stainless Steel Jewelry)',
    )
    .setVersion('1.0.0')
    .addBearerAuth(
      {
        type: 'http',
        scheme: 'bearer',
        bearerFormat: 'JWT',
        description: 'Web App JWT Access Token (15m)',
      },
      'jwt',
    )
    .addBearerAuth(
      {
        type: 'http',
        scheme: 'bearer',
        bearerFormat: 'API Token',
        description: 'Chrome Extension API Token (tks_...)',
      },
      'api-token',
    )
    .build();

  return SwaggerModule.createDocument(app, config);
}

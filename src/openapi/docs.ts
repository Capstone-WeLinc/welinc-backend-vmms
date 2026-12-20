import { Logger } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { apiReference } from '@scalar/nestjs-api-reference';
import type { Request, Response } from 'express';
import { existsSync } from 'fs';
import { join, sep } from 'path';
import { apiDocsEnabled, type Env } from '../config/env';
import { buildDocument } from './document';

const PREFIX = '/vmms/docs';

function scalarBundlePath(): string | null {
  try {
    const main = require.resolve('@scalar/api-reference');
    const root = main.slice(0, main.lastIndexOf(`${sep}dist${sep}`));
    const path = join(root, 'dist', 'browser', 'standalone.js');
    return existsSync(path) ? path : null;
  } catch {
    return null;
  }
}

/** Mount docs outside VMMS controllers and their business-route guards. */
export function mountDocs(
  app: NestExpressApplication,
  config: ConfigService<Env, true>,
): void {
  if (!apiDocsEnabled((key) => config.get(key, { infer: true }))) return;

  const logger = new Logger('ApiDocs');
  const bundle = scalarBundlePath();
  if (!bundle) {
    logger.error(
      'API docs are off: @scalar/api-reference/dist/browser/standalone.js is missing',
    );
    return;
  }

  const document = buildDocument(app);
  const express = app.getHttpAdapter().getInstance() as {
    get: (path: string, handler: (req: Request, res: Response) => void) => void;
  };
  express.get(`${PREFIX}/openapi.json`, (_req, res) => res.json(document));
  express.get(`${PREFIX}/scalar.js`, (_req, res) => {
    res.setHeader('Cache-Control', 'public, max-age=3600');
    res.type('application/javascript').sendFile(bundle);
  });
  express.get(
    PREFIX,
    apiReference({
      pageTitle: 'VMMS API',
      url: `${PREFIX}/openapi.json`,
      cdn: `${PREFIX}/scalar.js`,
      withDefaultFonts: false,
      showDeveloperTools: 'never',
      agent: { disabled: true },
      persistAuth: false,
      authentication: { preferredSecurityScheme: 'vmmsUserToken' },
    }) as (req: Request, res: Response) => void,
  );
  logger.log(`API docs at ${PREFIX}`);
}

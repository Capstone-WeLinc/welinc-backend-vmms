import { Controller, Get, Logger, Param, Post } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { Env } from '../config/env';
import { mountDocs } from './docs';

const apiReference = jest.fn((options: { url: string; cdn: string }) => {
  return (_req: unknown, res: { send: (html: string) => void }) =>
    res.send(
      `<html><title>VMMS API</title><script src="${options.cdn}"></script><div data-url="${options.url}"></div></html>`,
    );
});
jest.mock('@scalar/nestjs-api-reference', () => ({
  apiReference: (options: { url: string; cdn: string }) =>
    apiReference(options),
}));

@Controller('ping')
class PingController {
  @Get()
  ping() {
    return { ok: true };
  }
}

@Controller()
class HealthController {
  @Get('health')
  health() {
    return { status: 'ok' };
  }
}

@Controller('integrations/bms')
class BmsController {
  @Post(':vehicleId/trip-eligibility')
  tripEligibility(@Param('vehicleId') vehicleId: string) {
    return { vehicleId };
  }

  @Get('maintenance-schedules')
  schedules() {
    return [];
  }
}

async function appWith(values: Partial<Record<keyof Env, unknown>>) {
  const moduleRef = await Test.createTestingModule({
    controllers: [PingController, HealthController, BmsController],
  }).compile();
  const app = moduleRef.createNestApplication<NestExpressApplication>();
  app.setGlobalPrefix('vmms');
  const config = {
    get: (key: keyof Env) => values[key],
  } as unknown as ConfigService<Env, true>;
  mountDocs(app, config);
  await app.init();
  return app;
}

const DOC_PATHS = [
  '/vmms/docs',
  '/vmms/docs/openapi.json',
  '/vmms/docs/scalar.js',
];

describe('mountDocs with the switch on', () => {
  let app: NestExpressApplication;

  beforeAll(async () => {
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    app = await appWith({ API_DOCS_ENABLED: true, NODE_ENV: 'development' });
  });

  afterAll(async () => {
    await app.close();
    jest.restoreAllMocks();
  });

  it('serves OpenAPI JSON for VMMS routes and omits the docs routes', async () => {
    const res = await request(app.getHttpServer())
      .get('/vmms/docs/openapi.json')
      .expect(200);
    expect(res.type).toBe('application/json');
    const body = res.body as {
      openapi: string;
      paths: Record<string, unknown>;
      components: { securitySchemes: Record<string, unknown> };
    };
    expect(body.openapi).toMatch(/^3\./);
    expect(Object.keys(body.paths)).toContain('/vmms/ping');
    expect(body.paths).not.toHaveProperty('/vmms/docs');
    expect(body.components.securitySchemes).toHaveProperty('vmmsUserToken');
    expect(body.components.securitySchemes).toHaveProperty('vmmsServiceToken');
    expect(body.paths['/vmms/ping']).toMatchObject({
      get: { tags: ['Ping'], security: [{ vmmsUserToken: [] }] },
    });
    expect(body.paths['/vmms/health']).toMatchObject({
      get: { tags: ['Health'] },
    });
    expect(
      (body.paths['/vmms/health'] as { get: { security?: unknown } }).get,
    ).not.toHaveProperty('security');
    expect(
      body.paths['/vmms/integrations/bms/maintenance-schedules'],
    ).toMatchObject({
      get: { security: [{ vmmsServiceToken: [] }] },
    });
    expect(
      body.paths['/vmms/integrations/bms/{vehicleId}/trip-eligibility'],
    ).toMatchObject({
      post: { security: [{ vmmsServiceToken: [] }] },
    });
  });

  it('serves the Scalar bundle from the app with a cache header', async () => {
    const res = await request(app.getHttpServer())
      .get('/vmms/docs/scalar.js')
      .expect(200);
    expect(res.type).toBe('application/javascript');
    expect(res.headers['cache-control']).toBe('public, max-age=3600');
    expect(res.text.length).toBeGreaterThan(1000);
  });

  it('serves a page that loads the script and document from the same origin', async () => {
    const res = await request(app.getHttpServer())
      .get('/vmms/docs')
      .expect(200);
    expect(res.type).toBe('text/html');
    expect(res.text).toContain('VMMS API');
    expect(res.text).toContain('/vmms/docs/scalar.js');
    expect(res.text).toContain('/vmms/docs/openapi.json');
  });

  it('keeps the normal routes working', async () => {
    await request(app.getHttpServer())
      .get('/vmms/ping')
      .expect(200, { ok: true });
  });
});

describe('mountDocs with the switch off', () => {
  it.each([
    [
      'API_DOCS_ENABLED is false',
      { API_DOCS_ENABLED: false, NODE_ENV: 'development' },
    ],
    ['unset in production', { NODE_ENV: 'production' }],
  ])(
    'answers 404 on all documentation paths when %s',
    async (_name, values) => {
      const app = await appWith(values);
      try {
        for (const path of DOC_PATHS) {
          const res = await request(app.getHttpServer()).get(path);
          expect(res.status).toBe(404);
          expect((res.body as { message: string }).message).toContain(
            `Cannot GET ${path}`,
          );
        }
      } finally {
        await app.close();
      }
    },
  );

  it('serves docs when unset outside production', async () => {
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    const app = await appWith({ NODE_ENV: 'development' });
    try {
      await request(app.getHttpServer())
        .get('/vmms/docs/openapi.json')
        .expect(200);
    } finally {
      await app.close();
      jest.restoreAllMocks();
    }
  });

  it('allows staging to explicitly enable docs in production mode', async () => {
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    const app = await appWith({
      API_DOCS_ENABLED: true,
      NODE_ENV: 'production',
    });
    try {
      await request(app.getHttpServer())
        .get('/vmms/docs/openapi.json')
        .expect(200);
    } finally {
      await app.close();
      jest.restoreAllMocks();
    }
  });
});

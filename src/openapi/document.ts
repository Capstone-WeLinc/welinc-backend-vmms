import type { INestApplication } from '@nestjs/common';
import {
  DocumentBuilder,
  SwaggerModule,
  type OpenAPIObject,
} from '@nestjs/swagger';
import { readFileSync } from 'fs';
import { resolve } from 'path';

function packageVersion(): string {
  const raw = readFileSync(resolve('package.json'), 'utf8');
  return (JSON.parse(raw) as { version: string }).version;
}

const DESCRIPTION = [
  'The VMMS API for fleet records, maintenance schedules, work orders, fuel,',
  'reports, and integrations. User routes use a VMMS user access token; service',
  'integration routes may require a VMMS service access token.',
  'The `/vmms/session` routes support the VMMS web session and refresh cookie.',
  '',
  'Shared sign-in and tokens are provided by welinc-auth. The VMMS API routes',
  'retain their existing role and session checks; this reference does not grant access.',
].join('\n');

function sortKeys<T extends object>(value: T): T {
  return Object.fromEntries(
    Object.entries(value).sort(([a], [b]) => a.localeCompare(b, 'en')),
  ) as T;
}

function routeTag(path: string): string {
  const segments = path.split('/').filter(Boolean);
  if (segments[0] === 'vmms') segments.shift();
  if (segments[0] === 'integrations' && segments[1]) {
    return `Integrations: ${segments[1].toUpperCase()}`;
  }
  const first = segments[0] ?? 'system';
  return first
    .split('-')
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');
}

const COOKIE_SESSION_PATHS = new Set([
  '/session/refresh',
  '/session/activity',
  '/session/logout',
]);
const PUBLIC_PATHS = new Set([
  '/health',
  '/session/start',
  '/session/callback',
  ...COOKIE_SESSION_PATHS,
]);
const SERVICE_OPERATIONS = new Set([
  'post /integrations/bms/{vehicleId}/trip-eligibility',
  'post /integrations/bms/trip-odometer-readings',
  'post /integrations/bms/utilization-summaries',
  'post /integrations/bms/pre-trip-inspections',
  'post /integrations/bms/post-trip-inspections',
  'get /integrations/bms/maintenance-schedules',
  'post /integrations/vrms/repair-events',
  'post /integrations/vrms/repeat-repairs',
  'post /integrations/vrms/retirement-requests',
  'post /integrations/vrms/referral-events',
  'post /integrations/vrms/vehicle-register-requests',
]);

/** Creates a stable OpenAPI description from the Nest controllers and DTOs. */
export function buildDocument(app: INestApplication): OpenAPIObject {
  const config = new DocumentBuilder()
    .setTitle('VMMS API')
    .setVersion(packageVersion())
    .setDescription(DESCRIPTION)
    .addServer('/')
    .addBearerAuth(
      {
        type: 'http',
        scheme: 'bearer',
        bearerFormat: 'JWT',
        description:
          'A VMMS user access token from the VMMS web or mobile session flow.',
      },
      'vmmsUserToken',
    )
    .addBearerAuth(
      {
        type: 'http',
        scheme: 'bearer',
        bearerFormat: 'JWT',
        description:
          'A VMMS service access token from welinc-auth with the route-specific scope.',
      },
      'vmmsServiceToken',
    )
    .addCookieAuth(
      'vmms_rt',
      {
        type: 'apiKey',
        in: 'cookie',
        description: 'The VMMS web session refresh cookie.',
      },
      'vmmsSession',
    )
    .build();

  const doc = SwaggerModule.createDocument(app, config);
  doc.paths = sortKeys(doc.paths);
  const tags = new Map<string, { name: string }>();
  for (const [path, item] of Object.entries(doc.paths)) {
    const tag = routeTag(path);
    tags.set(tag, { name: tag });
    const routePath = path.replace(/^\/vmms(?=\/|$)/, '') || '/';
    for (const [method, rawOperation] of Object.entries(item)) {
      if (
        method === 'parameters' ||
        !rawOperation ||
        typeof rawOperation !== 'object'
      )
        continue;
      const operation = rawOperation as {
        tags?: string[];
        security?: Array<Record<string, string[]>>;
      };
      operation.tags = [tag];
      if (SERVICE_OPERATIONS.has(`${method} ${routePath}`)) {
        operation.security = [{ vmmsServiceToken: [] }];
      } else if (COOKIE_SESSION_PATHS.has(routePath)) {
        operation.security = [{ vmmsSession: [] }];
      } else if (!PUBLIC_PATHS.has(routePath)) {
        operation.security = [{ vmmsUserToken: [] }];
      }
    }
    doc.paths[path] = sortKeys(item);
  }
  doc.tags = [...tags.values()].sort((a, b) =>
    a.name.localeCompare(b.name, 'en'),
  );
  if (doc.components?.schemas) {
    doc.components.schemas = sortKeys(doc.components.schemas);
  }
  return doc;
}

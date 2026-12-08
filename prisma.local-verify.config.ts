import { defineConfig } from 'prisma/config';

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) {
  throw new Error('Set DATABASE_URL to a disposable local VMMS verification database.');
}

const target = new URL(databaseUrl);
const databaseName = decodeURIComponent(target.pathname.slice(1));
if (
  !['localhost', '127.0.0.1', '::1', 'vmms-db'].includes(target.hostname) ||
  !/^welinc_vmms_verify_[a-z0-9_]+$/i.test(databaseName)
) {
  throw new Error(
    'Local verification accepts only localhost and databases named welinc_vmms_verify_*.',
  );
}

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: { path: 'prisma/migrations' },
  datasource: { url: databaseUrl },
});

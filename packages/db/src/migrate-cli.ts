import { migrate } from './migrate.js';

const required = (name: string): string => {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is required. Copy .env.example to .env.`);
  return value;
};

const applied = await migrate(required('DATABASE_OWNER_URL'), {
  app: required('DATABASE_APP_URL'),
  platform: required('DATABASE_PLATFORM_URL'),
  verifier: required('DATABASE_VERIFIER_URL'),
});
console.log(applied.length ? `Applied ${applied.join(', ')}` : 'Already up to date');

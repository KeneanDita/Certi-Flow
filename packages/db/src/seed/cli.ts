import { seedFixtures, TENANT_A, TENANT_B } from './fixtures.js';

if (process.env.NODE_ENV === 'production') throw new Error('Refusing to seed in production.');
const url = process.env.DATABASE_OWNER_URL;
const password = process.env.SEED_PASSWORD;
if (!url || !password) throw new Error('DATABASE_OWNER_URL and SEED_PASSWORD are required.');
await seedFixtures(url, password);
console.log(`Seeded /t/${TENANT_A.slug} and /t/${TENANT_B.slug}`);

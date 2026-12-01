import { addWaitingAttempt } from './fixtures.js';

if (process.env.NODE_ENV === 'production') throw new Error('Refusing to seed in production.');
const url = process.env.DATABASE_OWNER_URL;
if (!url) throw new Error('DATABASE_OWNER_URL is required.');
console.log(JSON.stringify(await addWaitingAttempt(url, process.env.SEED_PASSWORD)));

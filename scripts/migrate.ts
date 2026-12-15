import { migrate } from '../server/db.js';

const n = await migrate();
console.log(`Database is at schema version ${n}.`);

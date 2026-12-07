// Makes a consistent copy of the SQLite database, safe even while the app is running.
// Usage: node deploy/backup-db.mjs <source db.sqlite> <destination file>
import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';

const [src, dst] = process.argv.slice(2);
if (!src || !dst) {
  console.error('Usage: node deploy/backup-db.mjs <source> <destination>');
  process.exit(1);
}
fs.rmSync(dst, { force: true });
const db = new DatabaseSync(src, { readOnly: true });
db.exec(`VACUUM INTO '${dst.replace(/'/g, "''")}'`);
db.close();
console.log('Database copied to', dst);

import { loadConfig } from '../config.js';
import { createRepository } from './repository.js';

async function main() {
  const cfg = loadConfig();
  const repo = createRepository(cfg.databaseUrl);
  await repo.init();
  console.log('Database migrations applied successfully.');
  await repo.close();
}

main().catch((err) => {
  console.error('Migration failed:', err);
  process.exit(1);
});

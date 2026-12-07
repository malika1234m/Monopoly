import { buildServer } from './app.js';

async function main() {
  const server = await buildServer();
  const addr = await server.start();
  console.log(`Monopoly authoritative server listening on ${addr}`);

  const shutdown = async (signal: string) => {
    console.log(`Received ${signal}, shutting down Monopoly server gracefully...`);
    await server.stop();
    process.exit(0);
  };

  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
}

main().catch((err) => {
  console.error('Failed to start Monopoly server:', err);
  process.exit(1);
});

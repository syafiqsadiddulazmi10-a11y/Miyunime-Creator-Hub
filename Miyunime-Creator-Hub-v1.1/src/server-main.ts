import { OpenDbFromEnv } from './database.ts';
import { ConsoleLogger } from './logger.ts';
import { CreateServer } from './server.ts';

const port = Number(process.env.PORT ?? 3000);
const host = process.env.HOST ?? '127.0.0.1';
if (!Number.isInteger(port) || port < 1 || port > 65535) {
  console.error(`PORT tidak valid: "${process.env.PORT}". Gunakan angka 1 sampai 65535.`);
  process.exit(1);
}

const handle = await OpenDbFromEnv();
const hasUsers = (await handle.Db.get<{ Count: number }>('SELECT COUNT(*) AS Count FROM User'))?.Count ?? 0;
const server = CreateServer(handle.Db, () => new Date(), { Log: ConsoleLogger });

server.on('error', (error: NodeJS.ErrnoException) => {
  const hint = error.code === 'EADDRINUSE' ? `Port ${port} sudah dipakai. Jalankan dengan PORT=<port lain>.` : error.message;
  ConsoleLogger({ Level: 'error', Event: 'SERVER_START_FAILED', Code: error.code, Message: hint });
  process.exit(1);
});
server.listen(port, host, () => {
  ConsoleLogger({ Event: 'SERVER_STARTED', Url: `http://${host === '0.0.0.0' ? 'localhost' : host}:${port}`, Database: handle.Description });
  if (!hasUsers) ConsoleLogger({ Level: 'warn', Event: 'NO_USERS', Message: 'Database belum berisi akun. Jalankan "npm run seed" terlebih dahulu.' });
});

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    ConsoleLogger({ Event: 'SERVER_STOPPING', Signal: signal });
    server.close(() => {
      void handle.Close().finally(() => process.exit(0));
    });
    setTimeout(() => process.exit(0), 3000).unref();
  });
}

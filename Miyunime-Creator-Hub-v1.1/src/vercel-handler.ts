import { OpenDbFromEnv, type Db } from './database.ts';
import { ConsoleLogger, type Logger } from './logger.ts';
import { CreateRequestHandler } from './server.ts';

/**
 * Titik masuk fungsi serverless Vercel (dipanggil dari api/[...path].js).
 * Koneksi database dibuka malas SEKALI per instance (cold start) dan dipakai ulang. Bila gagal (mis. variabel Turso belum diatur),
 * promise dibuang agar permintaan berikutnya mencoba lagi dan tidak terjebak galat lama.
 */
export function CreateVercelHandler(open: () => Promise<{ Db: Db }> = OpenDbFromEnv, log: Logger = ConsoleLogger) {
  let pending: Promise<Db> | null = null;
  const GetDb = (): Promise<Db> => {
    if (!pending) {
      const attempt = open().then(h => h.Db);
      pending = attempt;
      attempt.catch(() => {
        if (pending === attempt) pending = null;
      });
    }
    return pending;
  };
  return CreateRequestHandler(GetDb, () => new Date(), { Log: log });
}

export default CreateVercelHandler();

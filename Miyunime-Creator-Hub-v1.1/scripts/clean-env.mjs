// Variabel milik lingkungan deployment yang tidak boleh bocor ke tes (BUG-004).
// Di Vercel, TURSO_* dan VERCEL* ikut terbaca saat build. seed.ts membaca TURSO_DATABASE_URL, sehingga tes seed
// dianggap menyeed database remote dan ditolak. Bila CONFIRM_SEED=yes ikut terisi, tes bisa MENGHAPUS data Turso sungguhan.
export const DeploymentEnvPattern = /^(TURSO_|VERCEL(_|$)|CONFIRM_SEED$|DATABASE_FILE$|DEMO_PASSWORD$)/;

export function CleanEnv(env = process.env, extra = {}) {
  const clean = {};
  for (const [key, value] of Object.entries(env)) {
    if (!DeploymentEnvPattern.test(key)) clean[key] = value;
  }
  return { ...clean, ...extra };
}

export const RemovedNames = (env = process.env) => Object.keys(env).filter(key => DeploymentEnvPattern.test(key)).sort();

import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import * as schema from "./schema";

type DrizzleInstance = ReturnType<typeof drizzle<typeof schema>>;

const globalForDb = globalThis as typeof globalThis & {
  __dmsPostgresPool?: Pool;
  __dmsDrizzle?: DrizzleInstance;
};

function createPool(): Pool {
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) {
    throw new Error(
      "DATABASE_URL is not configured. Set it in .env.local or Vercel Environment Variables."
    );
  }

  const isLocal =
    databaseUrl.includes("localhost") || databaseUrl.includes("127.0.0.1");

  return new Pool({
    connectionString: databaseUrl,
    max: 15,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 10_000,
    ssl: isLocal ? undefined : { rejectUnauthorized: false },
  });
}

export function getPool(): Pool {
  if (!globalForDb.__dmsPostgresPool) {
    globalForDb.__dmsPostgresPool = createPool();
  }
  return globalForDb.__dmsPostgresPool;
}

function getDbInstance(): DrizzleInstance {
  if (!globalForDb.__dmsDrizzle) {
    globalForDb.__dmsDrizzle = drizzle(getPool(), { schema });
  }
  return globalForDb.__dmsDrizzle;
}

export const db = new Proxy({} as DrizzleInstance, {
  get(_target, prop, receiver) {
    return Reflect.get(getDbInstance(), prop, receiver);
  },
});

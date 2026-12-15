/**
 * Espejo idempotente de prisma/migrations/20261215120000_mcp_connector: permisos OAuth del
 * conector MCP (Claude). migrate-db.ts lo corre en cada build, así que cada sentencia puede
 * repetirse sin cambiar nada.
 */
export const MCP_SQL: string[] = [
  `CREATE TABLE IF NOT EXISTS "mcp_grants" ("id" TEXT NOT NULL, "userId" TEXT NOT NULL, "clientId" TEXT NOT NULL, "clientName" TEXT NOT NULL, "redirectUri" TEXT NOT NULL, "scope" TEXT NOT NULL DEFAULT 'noutlife', "codeHash" TEXT, "codeChallenge" TEXT, "codeExpiresAt" TIMESTAMP(3), "refreshTokenHash" TEXT, "lastUsedAt" TIMESTAMP(3), "revokedAt" TIMESTAMP(3), "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, CONSTRAINT "mcp_grants_pkey" PRIMARY KEY ("id"))`,
  `CREATE UNIQUE INDEX IF NOT EXISTS "mcp_grants_codeHash_key" ON "mcp_grants"("codeHash")`,
  `CREATE UNIQUE INDEX IF NOT EXISTS "mcp_grants_refreshTokenHash_key" ON "mcp_grants"("refreshTokenHash")`,
  `CREATE INDEX IF NOT EXISTS "mcp_grants_userId_idx" ON "mcp_grants"("userId")`,
  `DO $$ BEGIN ALTER TABLE "mcp_grants" ADD CONSTRAINT "mcp_grants_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE; EXCEPTION WHEN duplicate_object THEN NULL; END $$`,
  `ALTER TABLE "mcp_grants" ENABLE ROW LEVEL SECURITY`,
];

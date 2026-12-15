-- Conector MCP (Claude): permisos OAuth por persona. Espejo idempotente en src/lib/mcp-migrations.ts (lo corre migrate-db.ts).

-- CreateTable
CREATE TABLE "mcp_grants" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "clientName" TEXT NOT NULL,
    "redirectUri" TEXT NOT NULL,
    "scope" TEXT NOT NULL DEFAULT 'noutlife',
    "codeHash" TEXT,
    "codeChallenge" TEXT,
    "codeExpiresAt" TIMESTAMP(3),
    "refreshTokenHash" TEXT,
    "lastUsedAt" TIMESTAMP(3),
    "revokedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "mcp_grants_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "mcp_grants_codeHash_key" ON "mcp_grants"("codeHash");

-- CreateIndex
CREATE UNIQUE INDEX "mcp_grants_refreshTokenHash_key" ON "mcp_grants"("refreshTokenHash");

-- CreateIndex
CREATE INDEX "mcp_grants_userId_idx" ON "mcp_grants"("userId");

-- AddForeignKey
ALTER TABLE "mcp_grants" ADD CONSTRAINT "mcp_grants_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- RLS como el resto de tablas: solo la API (rol del servidor) la lee.
ALTER TABLE "mcp_grants" ENABLE ROW LEVEL SECURITY;

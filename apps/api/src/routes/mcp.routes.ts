import { Router, type NextFunction, type Request, type Response } from 'express';
import { prisma } from '../lib/prisma';
import { protectedResourceMetadataUrl, verifyMcpAccessToken, MCP_SCOPE } from '../lib/mcp-oauth';
import { TOOLS, ToolError, callTool, findTool } from '../mcp/tools';

/**
 * Servidor MCP de NoutLife (transporte Streamable HTTP, sin estado): cada POST trae un mensaje
 * JSON-RPC y se responde con JSON. Solo herramientas; no hay sesiones, flujos SSE ni recursos.
 */
const router = Router();

export const SUPPORTED_PROTOCOL_VERSIONS = ['2025-06-18', '2025-03-26', '2024-11-05'];
const LATEST_PROTOCOL_VERSION = SUPPORTED_PROTOCOL_VERSIONS[0];
const SERVER_INFO = { name: 'noutlife', title: 'NoutLife', version: '1.0.0' };
const INSTRUCTIONS = [
  'NoutLife es la app de vida gamificada de la persona (misiones, hábitos, diario, comida, sueño, gimnasio).',
  'Cuando la persona cuente lo que comió, entrenó, durmió o vivió, regístralo con la herramienta que corresponda.',
  'Para completar una misión o marcar un hábito, busca primero su id con ver_misiones o ver_habitos.',
  'Las fechas de día van como AAAA-MM-DD; las horas de sueño en ISO 8601 con la zona horaria de la persona.',
].join(' ');

/** Resultados largos (p. ej. el plan del día) se recortan para no inundar la conversación. */
const MAX_RESULT_CHARS = 30_000;

interface McpRequest extends Request {
  mcpUserId?: string;
}

async function requireMcpToken(req: McpRequest, res: Response, next: NextFunction): Promise<void> {
  const header = req.headers.authorization;
  const token = header?.startsWith('Bearer ') ? header.slice(7) : '';
  const payload = token ? verifyMcpAccessToken(token) : null;
  const challenge = (error?: string) =>
    `Bearer realm="NoutLife", resource_metadata="${protectedResourceMetadataUrl()}", scope="${MCP_SCOPE}"${error ? `, error="${error}"` : ''}`;
  if (!payload) {
    res.setHeader('WWW-Authenticate', challenge(token ? 'invalid_token' : undefined));
    res.status(401).json({ error: 'invalid_token', error_description: 'Conecta NoutLife desde Claude para continuar.' });
    return;
  }
  try {
    // El acceso puede haberse retirado desde la web: se revisa en cada llamada.
    const grant = await prisma.mcpGrant.findUnique({ where: { id: payload.gid }, select: { userId: true, revokedAt: true } });
    if (!grant || grant.revokedAt || grant.userId !== payload.sub) {
      res.setHeader('WWW-Authenticate', challenge('invalid_token'));
      res.status(401).json({ error: 'invalid_token', error_description: 'El acceso fue retirado.' });
      return;
    }
    req.mcpUserId = payload.sub;
    next();
  } catch (err) {
    next(err);
  }
}

router.post('/', requireMcpToken, async (req: McpRequest, res: Response) => {
  const body = req.body;
  if (Array.isArray(body)) {
    // JSON-RPC en lote ya no forma parte de MCP (2025-06-18).
    res.status(400).json(rpcError(null, -32600, 'Los lotes JSON-RPC no se admiten.'));
    return;
  }
  if (!body || typeof body !== 'object' || body.jsonrpc !== '2.0' || typeof body.method !== 'string') {
    res.status(400).json(rpcError(body?.id ?? null, -32600, 'Solicitud JSON-RPC no válida.'));
    return;
  }
  // Notificaciones (sin id) y respuestas del cliente: se aceptan sin cuerpo.
  if (body.id === undefined || body.id === null) {
    res.status(202).end();
    return;
  }
  const response = await handleRpc(req.mcpUserId!, body.method, body.params ?? {}, body.id);
  res.json(response);
});

// Sin flujo SSE del servidor ni sesiones que cerrar.
// Sin token, GET y DELETE también responden 401 con WWW-Authenticate: algunos clientes
// (la app de Claude) prueban primero con GET y, si reciben 405, nunca llegan a OAuth.
// Con un token válido siguen siendo 405, porque no hay flujo SSE ni sesiones que cerrar.
const methodNotAllowed = (_req: Request, res: Response) => { res.setHeader('Allow', 'POST'); res.status(405).json(rpcError(null, -32000, 'Método no permitido.')); };
router.get('/', requireMcpToken, methodNotAllowed);
router.delete('/', requireMcpToken, methodNotAllowed);

export async function handleRpc(userId: string, method: string, params: Record<string, unknown>, id: string | number) {
  switch (method) {
    case 'initialize': {
      const requested = typeof params.protocolVersion === 'string' ? params.protocolVersion : '';
      return rpcResult(id, {
        protocolVersion: SUPPORTED_PROTOCOL_VERSIONS.includes(requested) ? requested : LATEST_PROTOCOL_VERSION,
        capabilities: { tools: { listChanged: false } },
        serverInfo: SERVER_INFO,
        instructions: INSTRUCTIONS,
      });
    }
    case 'ping':
      return rpcResult(id, {});
    case 'tools/list':
      return rpcResult(id, {
        tools: TOOLS.map((t) => ({
          name: t.name,
          title: t.title,
          description: t.description,
          inputSchema: t.inputSchema,
          annotations: { title: t.title, readOnlyHint: t.readOnly, destructiveHint: false, idempotentHint: t.readOnly, openWorldHint: false },
        })),
      });
    case 'tools/call': {
      const tool = findTool(params.name);
      if (!tool) return rpcError(id, -32602, `Herramienta desconocida: ${String(params.name)}`);
      try {
        const result = await callTool(tool, userId, params.arguments);
        let text = JSON.stringify(result ?? null, null, 2);
        if (text.length > MAX_RESULT_CHARS) text = `${text.slice(0, MAX_RESULT_CHARS)}\n… (recortado)`;
        return rpcResult(id, { content: [{ type: 'text', text }], isError: false });
      } catch (err) {
        if (err instanceof ToolError) return rpcResult(id, { content: [{ type: 'text', text: err.message }], isError: true });
        console.error(`MCP tool ${tool.name} error:`, err);
        return rpcResult(id, { content: [{ type: 'text', text: 'NoutLife no pudo completar la acción. Inténtalo de nuevo en un momento.' }], isError: true });
      }
    }
    case 'resources/list':
      return rpcResult(id, { resources: [] });
    case 'prompts/list':
      return rpcResult(id, { prompts: [] });
    default:
      return rpcError(id, -32601, `Método no encontrado: ${method}`);
  }
}

const rpcResult = (id: string | number, result: unknown) => ({ jsonrpc: '2.0' as const, id, result });
const rpcError = (id: string | number | null, code: number, message: string) => ({ jsonrpc: '2.0' as const, id, error: { code, message } });

export default router;

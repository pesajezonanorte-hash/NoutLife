# Conector de NoutLife para Claude

NoutLife expone un servidor MCP remoto con OAuth para que Claude lea y registre datos de tu cuenta sin abrir el navegador.

- URL del conector: `https://noutlife.site/api/v1/mcp`
- Inicio de sesión: OAuth 2.1 con PKCE. Claude se registra solo (registro dinámico) y tú apruebas el acceso en una página de NoutLife con tu sesión de Google ya iniciada. No hay claves de API.

## Cómo agregarlo en Claude

1. Con el cambio desplegado, ve en Claude a Ajustes > Conexiones (o Conectores) > Agregar conector personalizado.
2. Pega `https://noutlife.site/api/v1/mcp` y guarda.
3. Pulsa Conectar. Se abre NoutLife: si no tienes sesión, entra con Google, vuelve a pulsar Conectar en Claude y luego Permitir.

## Herramientas

Resumen del día, diario, comidas y agua, sueño, asistencia al gimnasio, entrenamientos y ejercicios, misiones y hábitos. Las zonas Pro (diario, comida, sueño) siguen exigiendo el plan Pro.

## Variables de entorno (API)

- `MCP_OAUTH_SECRET` (opcional): secreto para firmar clientes y tokens del conector. Si falta, se deriva de `JWT_SECRET`. Cambiarlo invalida todas las conexiones.
- `MCP_PUBLIC_ORIGIN` (opcional): origen público del conector. Por defecto `https://noutlife.site`; no se toma de `WEB_URL`.

## Seguridad

- Los códigos y tokens de refresco se guardan solo como hash SHA-256 en `mcp_grants`; los códigos son de un solo uso y los tokens de refresco rotan.
- Los tokens de acceso duran 1 hora y se rechazan si la conexión fue revocada.
- Revocar: `POST /api/v1/oauth/revoke`, o listar y borrar conexiones con `GET/DELETE /api/v1/oauth/grants` (sesión de la app).

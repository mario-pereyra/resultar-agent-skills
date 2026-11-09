# Protocolo `$totvsserver/*` (TDS-LS ↔ AppServer)

Extraído del código compilado de la extensión `totvs.tds-vscode` 2.1.x (`out/protocolMessages.js`, `out/serversView.js`, `out/utils.js`) y **verificado en vivo** contra un AppServer Protheus Harpia.

## Transporte

- `advpls.exe language-server` habla **LSP/JSON-RPC por stdio**: framing `Content-Length: <n>\r\n\r\n<json>`.
- El `initialize` tarda ~30-60s. El LS puede enviar **requests server→cliente** durante el handshake (`workspace/configuration`, `client/registerCapability`, `window/workDoneProgress/create`): hay que responderlas (basta `result: null` o array de `null` por ítem) o el handshake no completa.
- `initializationOptions.settings`: array de `{scope, key, value}` que la extensión arma desde `totvsLanguageServer.*` (`advpls.fsencoding`, `linter.includes`, etc.).

## Secuencia de sesión

```
initialize / initialized
$totvsserver/validation      → {build, secure}                (sin auth)
$totvsserver/connect         → {connectionToken, needAuthentication}
$totvsserver/reconnect       → {connectionToken, environment, user}   (auth por token guardado)
  — o —
$totvsserver/authentication  → {connectionToken}              (auth por user+password)
... operaciones ...
shutdown / exit
```

## Mensajes verificados

### `$totvsserver/validation`
```json
{"validationInfo": {"server": "<ip>", "port": 50208, "serverType": "totvs_server_protheus"}}
→ {"build": "7.00.240223P", "secure": 1}
```
`serverType` es **string** (`totvs_server_protheus|logix|totvstec`). En `connect` en cambio es **int** (1|2|3).

### `$totvsserver/connect`
```json
{"connectionInfo": {
  "connType": 3, "serverName": "<nombre>", "identification": "<id>",
  "serverType": 1, "server": "<ip>", "port": 50208,
  "build": "7.00.240223P|AUTO", "bSecure": 1,
  "environment": "<ENV>", "autoReconnect": true}}
→ {"connectionToken": "<token>", "needAuthentication": true}
```
`connType`: `3` = CONNT_DEBUGGER (IDE), `13` = CONNT_MONITOR (de `ConnTypeIds` en protocolMessages.js).

### `$totvsserver/reconnect`
```json
{"reconnectInfo": {"connectionToken": "<savedToken>", "serverName": "<nombre>", "connType": 3}}
→ {"connectionToken": "<nuevo token autenticado>", "environment": "<ENV>", "user": "<usuario>"}
```
El `<savedToken>` es el que la extensión persiste en `servers.json.savedTokens["<serverId>:<env>"]` tras una autenticación exitosa (`saveConnectionToken` en utils.js; usado por `doReconnect` en serversView.js). Reutilizarlo **autentica sin contraseña** — es la vía "reconectar" de la UI.

### `$totvsserver/authentication`
```json
{"authenticationInfo": {"connectionToken": "<token>", "environment": "<ENV>",
  "user": "<u>", "password": "<p>", "encoding": "CP1252"}}
→ {"connectionToken": "<token autenticado>", "isOidcAuth": false}
```

### `$totvsserver/inspectorFunctions`
```json
{"inspectorFunctionsInfo": {"connectionToken": "<t>", "environment": "<ENV>"}}
→ {"message": "Success", "functions": ["FUNC (FUENTE.PRX:linea) XY", "#NONE#MODULO.PRW#NONE# (MODULO.PRW:0) PD", ...]}
```
La extensión parsea con `/(#NONE#)?(.*)(#NONE#)?\s\((.*):(\d+)\)\s?(.)(.)/i` → `{function, source, line, source_status, rpo_status}`. `#NONE#X#NONE#` = entrada de módulo sin función nombrada. Flags: `D` estándar / `C` custom (segundo char).

### `$totvsserver/inspectorObjects`
```json
{"inspectorObjectsInfo": {"connectionToken": "<t>", "environment": "<ENV>", "includeTres": false}}
→ {"message": "Success", "objects": ["NOMBRE.EXT (dd/mm/aaaa hh:mm:ss) XY", ...]}
```
Parseo de la extensión: `/(.*)\s\((.*)\)\s(.)(.)/i` → `{source, date, source_status, rpo_status}`.

### Otros mensajes vistos en la extensión (no implementados en el cliente)
`$totvsserver/compilation` (compilationInfo: connectionToken, authorizationToken, environment, includeUris, fileUris, compileOptions, extensionsAllowed, includeUrisRequired, syntaxOnly), `$totvsserver/rpoInfo`, `patchInfo`, `patchApply`, `templateApply`, `getPatchDir`, `serverPermissions`, `serverInformations`, `disconnect`, `stopServer`, `$totvsmonitor/auth`.

## Persistencia en `~/.totvsls/servers.json`

- `configurations[]`: `{id, type, name, address, port, secure, buildVersion, includes[], environments[], environment, username, token, informations{permissions[], ...}}`.
- `connectedServer`: copia del server activo con su `token` de sesión.
- `lastConnectedServer`: id del último conectado.
- `savedTokens`: array de pares `["<id>:<env>", {id, token}]` — tokens reutilizables por `reconnect`.
- `permissions.authorizationtoken`: token de compilación (RPO token).

**Advertencia:** solo lectura. La extensión vigila el archivo y lo reescribe; escribirlo desde fuera puede corromper la sesión del usuario en VS Code.

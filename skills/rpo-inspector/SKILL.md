---
name: rpo-inspector
description: "Consulta el RPO de un AppServer Protheus sin abrir VS Code: inspector de objetos y funciones, validación de servidor y metadatos del RPO. Habla LSP/JSON-RPC por stdio con advpls.exe (TDS-LS de tds-vscode) y autentica reutilizando los tokens de sesión guardados en ~/.totvsls/servers.json — el mismo mecanismo de 'reconectar' de la extensión, sin pedir contraseña. Usar cuando el usuario diga 'verifica la compilación', 'comprueba que quedó en el RPO', 'inspector de objetos/funciones', 'existe la función/PE X', 'fecha de compilación de X', 'lista las customizaciones del ambiente', o después de compilar para confirmar que el objeto quedó actualizado."
license: MIT
metadata:
  domain: Protheus
  maintainer: Resultar Soluciones SRL
  version: '1.0.0'
  category: RPO / Build Verification
---

# RPO Inspector (TDS-LS sin VS Code)

## Qué hace

Permite al agente consultar el **repositorio de objetos (RPO)** de un AppServer Protheus de forma autónoma, usando el mismo canal que la extensión TDS-VSCode:

- **`validate`**: build y modo seguro del AppServer (sin autenticación).
- **`objects`**: objetos/fuentes compilados en el RPO con **fecha de compilación** y marca custom/estándar — sirve para verificar que algo quedó compilado.
- **`functions`**: funciones del RPO con **fuente y línea** (`FUNC (FUENTE.PRX:linea) flags`).
- **`rpoinfo`**: metadatos del repositorio.

La cadena probada: `initialize` (LSP) → `$totvsserver/validation` → `$totvsserver/connect` → `$totvsserver/reconnect` con el token persistido → `$totvsserver/inspectorFunctions|inspectorObjects`. Ver `references/protocolo-totvsserver.md` para el detalle del protocolo.

## Requisitos

- **Node.js** (sin dependencias externas; solo stdlib).
- Extensión **TOTVS.tds-vscode** instalada en VS Code (contiene `advpls.exe`; el script la auto-descubre en `~/.vscode/extensions/totvs.tds-vscode-*/...` — la más reciente — o se fuerza con `ADVPLS_EXE`).
- `~/.totvsls/servers.json` con el servidor registrado y, para auth sin clave, una entrada en `savedTokens["<serverId>:<env>"]` (la genera la extensión cuando el usuario conecta en VS Code al menos una vez).
- Alcance de red al AppServer (VPN si aplica). **Cada ejecución abre una sesión real** en el AppServer (ocupa licencia, visible en el monitor) y la cierra al terminar.

## Uso

```bash
cd <raiz-de-la-skill>/scripts

node tds_ls_client.mjs validate  --name MI_SERVIDOR
node tds_ls_client.mjs functions --name MI_SERVIDOR --filter MATA410
node tds_ls_client.mjs objects   --name MI_SERVIDOR --filter MATA410
node tds_ls_client.mjs rpoinfo   --name MI_SERVIDOR
```

`--name <NAME>` resuelve `address/port/id/environment/type` desde `servers.json`. Alternativa explícita: `--server S --port P --env E --server-id ID`. Otros flags: `--filter` (substring, case-insensitive, se aplica en cliente sobre la lista completa), `--include-tres` (objects), `--no-validate`, `-v` (traza JSON-RPC).

Salida: stderr lleva el progreso (`[connect]`, `[reconnect]`, conteo); stdout lleva el resultado, una línea por ítem:

```
MATA410 (MATA410.PRX:45) PD            <- función (fuente:linea) flags
MATA410.PRX (02/09/2026 14:31:25) PD   <- objeto (fecha compilación) flags
U_MT410INC (MT410INC.PRW:23) NC        <- custom (C) vs estándar (D)
```

## Autenticación — regla dura

1. **Primero `reconnect` con el token guardado** (`savedTokens[serverId:env]` o `--token`): no pide contraseña. Es exactamente lo que hace la extensión al reconectar.
2. Si falla o no existe → el agente NO tiene la clave. El usuario debe (a) conectar una vez en VS Code para renovar `savedTokens`, o (b) pasar `--user/--password` o `TDSLS_USER`/`TDSLS_PASSWORD` **en ejecución**. La contraseña nunca se guarda en el workspace, nunca se escribe en `servers.json` (la extensión lo vigila y lo reescribe).

## Seguridad de operaciones

- **Read-only libres**: `validate`, `objects`, `functions`, `rpoinfo`, `connect`.
- **Operaciones con efectos** (`$totvsserver/compilation`, `deleteProg`, `patchApply`, `defragRPO` — expuestas por el protocolo pero NO implementadas aquí): solo con aprobación explícita del usuario.

## Fallos frecuentes

| Síntoma | Causa | Acción |
|---|---|---|
| `timeout esperando respuesta a initialize` | El LS tarda 30-60s; o requests server→cliente sin responder | El cliente ya contesta `workspace/configuration`/`registerCapability`; reintentar una vez |
| `Could not connect` en validate | Sin red/VPN al AppServer | Informar y parar; no reintentar en caliente |
| `[reconnect] fallo` + `Sin token reutilizable` | Token expirado o ambiente nunca conectado | El usuario conecta en VS Code o provee credenciales |
| Lista vacía | Filtro muy restrictivo o RPO vacío | Quitar `--filter` o revisar el ambiente |

## Notas

- `initialize` tarda ~30-60s; `functions`/`objects` descargan la lista completa del RPO (~5-15s) y el `--filter` se aplica en cliente.
- El `connType=3` (debugger) abre sesión paralela a la del usuario en VS Code: no la altera ni la puede alterar.
- Detalles del wire protocol (mensajes `$totvsserver/*`, formatos de respuesta, connType, flags de estado): `references/protocolo-totvsserver.md`.

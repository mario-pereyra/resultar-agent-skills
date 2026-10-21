# Guía de Recetas Rápidas TDN para Desarrolladores Protheus (ADVPL / TLPP)

Esta guía contiene los patrones y expresiones CQL más efectivos para localizar información técnica de TOTVS Protheus ERP en TDN con precisión milimétrica.

---

## 1. Localización de Puntos de Entrada (Entry Points)

Para encontrar la documentación oficial de un Punto de Entrada (ej: `MATA410`, `MATA010`, `FINA050`):

```bash
# Por su nombre: los 6 puntos de entrada medidos salen 1.º
node scripts/tdn.mjs search MT410TOK

# Varios candidatos de una rutina por el prefijo del título
node scripts/tdn.mjs search 'space = "PROT" AND title ~ "MT410*"'

# Sin el nombre: el índice «Pontos de Entrada - <módulo>» los enlaza por rutina
# (esta consulta lo saca 3.º: 471925923, Faturamento)
node scripts/tdn.mjs search 'text~"ponto de entrada MATA410 gravação"'
```

Por la rutina y «Ponto de Entrada», el punto de entrada en sí no entra en el top 10 en ninguno de los 6 casos medidos: búscalo por su nombre o ve al índice. Detalle en [`cql-syntax.md`](cql-syntax.md).

---

## 2. Búsqueda de Funciones Nativas y Clases Framework

Para consultar la firma de funciones de ADVPL (`DbSeek`, `RecLock`, `FWExecStatement`, etc.) y clases MVC (`FWFormModel`, `FWFormView`, `FWMBrowse`):

```bash
# Espacio de Tecnología / ADVPL
node scripts/tdn.mjs search 'space = "tec" AND title ~ "DbSeek"'

# Funciones de base de datos y consulta: RecLock, FWExecStatement, Posicione, xFilial, SuperGetMV
node scripts/tdn.mjs search 'space = "framework" AND title ~ "RecLock"'

# Clases del Framework Protheus (MVC, PO-UI, APIs)
node scripts/tdn.mjs search 'space = "framework" AND title ~ "FWFormModel"'
```

`RecLock`, `FWExecStatement`, `Posicione`, `xFilial`, `SuperGetMV` y `LockByName` tienen su página en `framework`, no en `tec` (comprobado el 2026-10-05; los resultados de `tec` para esos títulos son páginas «posicionamento»). Si dudas del espacio de una función, busca en ambos con `space in (tec, framework)`.

---

## 3. Descarga de Ejemplos de Código y Fuentes (.prw / .tlpp)

Con credencial `TDN_PAT`, existen más de 440 fuentes de ejemplo descargables adjuntos en TDN:

```bash
# Buscar adjuntos .prw en el espacio PROT
node scripts/tdn.mjs files --ext .prw -s PROT

# Descargar todos los adjuntos .prw de una página específica a disco
node scripts/tdn.mjs fetch <page_id> --ext .prw --out ./ejemplos/
```

> **Nota de Codificación**: Los fuentes Protheus descargados de TDN se preservan en sus bytes originales. Si fueron creados para el compilador RDMake de Protheus, vienen codificados en **Windows-1252 (CP1252)**.

---

## 4. Diagnóstico de Errores y Help de Sistema

Cuando Protheus emite un Help (ej: `NOFREEZE`, `A410NITEM`, `REGNOIS`):

```bash
# Búsqueda exacta del mensaje de error
node scripts/tdn.mjs search 'space = "PROT" AND text ~ "\"A410NITEM\""'
```

---

## 5. Comprobar que una página compleja llegó entera

```bash
node scripts/tdn.mjs verify <page_id_o_url>
```

Sin captura del navegador, `verify` compara con `export_view` y lista como «Sin medir» lo que pinta JavaScript (`pagetree`, draw.io). Cómo leer el informe y cómo medir contra el navegador: [`verify.md`](verify.md).


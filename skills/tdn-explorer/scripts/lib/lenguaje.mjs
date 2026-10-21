/**
 * Deteccion del lenguaje de un bloque de codigo.
 *
 * La etiqueta que trae Confluence (`brush: cpp`) **no se usa nunca**.
 * El lenguaje se deduce estrictamente de la estructura léxica del contenido.
 */

/** Una sola de estas identifica ADVPL/TLPP sin ambiguedad. */
const ADVPL_FUERTES = [
  /^\s*#include\s+["'][^"']+\.[ct]h["']/im,
  /^\s*#include\s+["'](totvs|tlpp-core|protheus|parmtype|topconn|tbiconn|fwmvcdef|restful)\.ch["']/im,
  /\b(user|static|main)\s+(function|procedure)\b/i,
  /^\s*(using\s+namespace|namespace)\s+[\w.]+/im,
  /\bclass\s+\w+(\s+from\s+\w+)?\s*(?:data|method|public|private|protected|\n)/i,
  /\bmethod\s+\w+\s*\([^)]*\)\s*(?:as\s+\w+\s*)?class\s+\w+/i,
  /\b(BeginSQL|EndSQL)\b/i,
  /%\s*(table|xfilial|notDel|exp|order)\s*:/i,
  /\/\*\s*\{\s*Protheus\.doc\s*\}/i,
  /\b(WSRESTFUL|WSMETHOD|WSSERVICE|WSSTRUCT)\s+\w+/i,
  /@(Get|Post|Put|Patch|Delete)\s*\(\s*["']/i,
];

/** Indicadores sugerentes de ADVPL/TLPP (hacen falta al menos dos). */
const ADVPL_DEBILES = [
  /:=/,
  /\b(end\s*(?:if|do|case|class|for|method|sequence|structure|ws)|endtran(?:saction)?)\b/i,
  /\b(DbSelectArea|DbSetOrder|DbSeek|DbGoTop|DbSkip|RecLock|MsUnlock|MsExecAuto|xFilial|FWExecStatement|FWFormModel|FWFormView|FWMBrowse|ConOut|FWLogMsg)\s*\(/i,
  /\b(local|private|public|static)\s+[a-zA-Z_]\w*(?:\s*(?:as\s+\w+|:=|,))/i,
  /\bas\s+(character|numeric|logical|date|array|object|json|jsonobject|codeblock|variant|integer|double|decimal)\b/i,
  /\w+->\w+/,
  /\.(and|or|not|t|f)\./i,
  /\b(JsonObject|JsonArray)\s*:\s*new\b/i,
  /::\w+|\b_Super\s*:\s*new\b/i,
  /\b(Do\s+Case|Do\s+While|Begin\s+Sequence)\b/i,
];

export function detectarLenguaje(codigo, _opciones = {}) {
  const texto = (codigo ?? '').trim();
  if (!texto) return null;

  if (esAdvpl(texto)) return 'advpl';
  if (esJson(texto)) return 'json';
  if (esXml(texto)) return 'xml';
  if (esSql(texto)) return 'sql';
  if (esPython(texto)) return 'python';
  return null;
}

function esAdvpl(texto) {
  if (ADVPL_FUERTES.some((r) => r.test(texto))) return true;
  return ADVPL_DEBILES.filter((r) => r.test(texto)).length >= 2;
}

function esJson(texto) {
  if (!/^[[{]/.test(texto)) return false;
  try {
    JSON.parse(texto);
    return true;
  } catch {
    return false;
  }
}

function esXml(texto) {
  if (/^<\?xml\b/i.test(texto)) return true;
  return /^<([a-zA-Z][\w:-]*)[\s>]/.test(texto) && /<\/[a-zA-Z][\w:-]*>|\/>/.test(texto);
}

function esSql(texto) {
  const sinComentarios = texto.replace(/^(?:\s*(?:--[^\r\n]*|\/\*[\s\S]*?\*\/)\s*)*/g, '');
  const verbo = /^(select|insert|update|delete|create|alter|drop|with|declare|truncate)\b/i.exec(sinComentarios);
  if (!verbo) return false;
  return /\b(from|into|table|set|values|where|index|select)\b/i.test(sinComentarios);
}

function esPython(texto) {
  if (/^\s*(from\s+\w+(\.\w+)*\s+import|import\s+\w+)/m.test(texto) && /\b(def|class|self|print|if\s+__name__)\b/.test(texto)) return true;
  if (/\bfrom\s+tir\s+import\s+Webapp\b/i.test(texto)) return true;
  if (/^\s*def\s+\w+\s*\([^)]*\)\s*:/m.test(texto) && /\b(self|return)\b/.test(texto)) return true;
  return false;
}

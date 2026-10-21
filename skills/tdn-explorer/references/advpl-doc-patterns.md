# Cómo están estructuradas las páginas técnicas de TDN

Saber qué forma tiene una página ayuda a decidir si la que encontraste sirve, y qué sección leer.

**No hay una plantilla única.** Muestreando páginas reales de `tec`, `framework` y `PROT` aparecen al menos cuatro estructuras distintas, y muchas páginas no siguen ninguna. Lo que sigue son las formas observadas, con el tamaño de la muestra a la vista.

## Función del lenguaje (`tec`)

La forma clásica, la de `DBSeek` (id `6063453`):

```
Título
Descripción breve

## Sintaxe          → un bloque de código con la firma
## Parâmetros       → tabla
## Retorno          → tabla
## Observações      → lista de notas
## Exemplos         → bloques de código ADVPL
```

Cabecera de la tabla de parámetros, tal cual la emite TDN:

```
| Nome | Tipo | Descrição | Obrigatório | Referência |
```

La firma va como bloque de código pero **no es código ejecutable**: `DBSeek( < xExp >, [ lSoftSeek ], [ lLast ] )` es notación, con `< >` para lo obligatorio y `[ ]` para lo opcional.

## Clase (`tec`, `framework`)

Las páginas de clase usan otras secciones:

```
## Classe <nombre>
## Construtores
## Métodos
## Propriedades
```

Observado en `tJWT` (id `774607537`) y `TMSPrinter` (id `6063264`).

## Documento técnico de corrección (`framework`, `PROT`)

Las páginas "DT" documentan una corrección concreta, no una API. Se reconocen por sus secciones numeradas:

```
01.DADOS GERAIS
02.SITUAÇÃO/REQUISITO
03.SOLUÇÃO
04.DEMAIS INFORMAÇÕES
05.ASSUNTOS RELACIONADOS
```

Si buscas cómo se usa algo y caes en una de estas, **casi siempre quieres otra página**: esta describe un bug y su arreglo, con su número de ticket.

## Guía de uso (`PROT`)

```
CONTEÚDO
01.VISÃO GERAL
02.EXEMPLO DE UTILIZAÇÃO
03.…
```

Suele abrir con un índice de anclas internas.

## Puntos de Entrada (`PROT`)

2 860 páginas con `"Ponto de Entrada"` en el título, y su estructura **varía mucho**: algunas usan la guía numerada, otras encabezan con una tabla de metadatos (`Linha de Produto:`, `Segmento:`, `Módulo:`).

Lo que sí es constante: **`PARAMIXB`** es el array por el que el punto de entrada recibe sus parámetros, y las páginas lo documentan. Los índices concretos (`PARAMIXB[1]`, `[2]`…) dependen de cada punto de entrada; léelos en su página, no los asumas.

## Lo que la página no te dice

- **El bloque de código miente sobre su lenguaje.** TDN etiqueta ADVPL como `cpp`, como `java` y hasta como `xml`. `tdn` ignora esa etiqueta y deduce el lenguaje del contenido; si consumes la API directamente, haz lo mismo.
- **La fecha importa más que el contenido.** Cuatro de los cinco primeros resultados sobre DBSeek llevan entre 8 y 11 años sin tocarse. `tdn` lo pone en el frontmatter y en cada línea de resultado.
- **Los adjuntos no siempre están en el cuerpo.** Una página puede llevar un `.docx` o un `.prw` que su texto nunca menciona. `tdn get` lista todos al final y marca los que el cuerpo no referencia.
- **Los diagramas draw.io no llegan en el cuerpo, pero su fuente sí se extrae.** Los dibuja JavaScript en el navegador, así que `body.view` trae un `div` vacío y un script. `tdn` lo declara en su sitio con un aviso, y el markdown no lleva el texto del diagrama. La fuente (XML) se baja en anónimo desde el adjunto (`/download/attachments/{id}/{nombre}?api=v2`, tipo `application/drawio`) o desde la ruta `loadUrl` del script (`/rest/drawio/1.0/diagram/crud/…`, JSON con el mismo `xml`); el PNG, desde `imageUrl`. Comprobado el 2026-10-05.

## Tamaño de la muestra

Estructuras observadas en 8 páginas muestreadas con CQL (3 de `tec`, 2 de `framework`, 3 de `PROT`), más las 7 páginas de los fixtures de la skill. Las formas están confirmadas; **su frecuencia relativa no se midió**.

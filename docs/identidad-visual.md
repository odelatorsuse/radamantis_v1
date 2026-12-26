---
título: Radamantis — Identidad visual
proyecto: Radamantis
fecha: 2026-08-28
estado: DECIDIDO
---

# Identidad visual

## Paleta cliente (Telegram, futuras landing/booking pages) — confianza y calidez

| Opción | Primario | Fondo | Acento | Texto | Nota |
|---|---|---|---|---|---|
| **A — calidez terracota (ELEGIDA)** | `#D85A30` | `#FAECE7` | `#639922` | `#712B13` | — |
| B — ámbar cálido | `#EF9F27` | `#FAEEDA` | `#0C447C` | `#633806` | descartada |
| C — verde confianza | `#639922` | `#EAF3DE` | `#D85A30` | `#27500A` | descartada |

## Paleta consola admin — futurista, base azul

Revisada en Etapa 8.5 (2026-08-28): la opción C (azul + teal) se sintió poco "dark" en la implementación real del dashboard (fondo verde-musgo, no negro). Oscar pidió más opciones con fondo casi negro; se generaron 3 alternativas nuevas y se eligió **Slate/Indigo**.

| Opción | Fondo | Panel | Primario | Acento | Texto sobre fondo oscuro | Borde | Advertencia | Nota |
|---|---|---|---|---|---|---|---|---|
| A — azul eléctrico oscuro | `#042C53` | — | `#378ADD` | `#0C447C` | `#E6F1FB` | — | — | descartada (Fase 2) |
| B — azul + violeta | `#26215C` | — | `#378ADD` | `#7F77DD` | `#EEEDFE` | — | — | descartada (Fase 2) |
| C — azul + teal | `#04342C` | `#0a4a3f` | `#378ADD` | `#1D9E75` | `#E1F5EE` | `#12604f` | `#E3B341` | descartada en Etapa 8.5 — se sentía poco "dark" |
| D — Charcoal/Teal | `#0A0F0D` | `#121815` | `#2FB8A6` | `#34D399` | `#E7F5EF` | `#1E2A26` | `#F2B84B` | descartada, Oscar prefirió F |
| E — Deep Space Blue | `#070B14` | `#0F1524` | `#4C8DFF` | `#14C38E` | `#EAF0FA` | `#1B2540` | `#FFB454` | descartada, Oscar prefirió F |
| **F — Slate/Indigo (ELEGIDA, Etapa 8.5)** | `#0B1120` | `#131B2E` | `#5B8DEF` | `#22C55E` | `#E7ECF3` | `#1F2A44` | `#F5A623` | — |

## Sistema visual vigente de `/admin`, `/console` y `/conectar` (2026-12-26)

CONFIRMADO por Oscar: tema claro al abrir y commbox.io como referencia de estilo. Se toma su lenguaje visual (medido en su página), no su logo, textos, fotos ni tipografía comercial. Los tokens viven en `public/ui/theme.css`.

| Uso | Valor |
|---|---|
| Fondo, tarjetas, borde | `#F7F6F6`, `#FFFFFF`, `#E9E7E5` |
| Texto y botón principal | `#161313` |
| Selección, enlaces, gráficas | `#006BDC` |
| Portadas y entrada (`.wash`) | cielo `#EEF3FB` con durazno `#FBCCAA` |
| Tipografía | Inter Tight; títulos y cifras en peso 400. Fira Code solo para ids y tokens |
| Forma | botones en píldora, tarjetas de 18 px, campos de 12 px |

- `.wash` va solo en la portada de Inicio y de Bots y en la entrada de la consola.

### Tema oscuro (2026-12-25)

La paleta del handover de Oscar. Se elige con el botón de la luna y se guarda por navegador.

| Uso | Valor |
|---|---|
| Fondo, superficie, borde | `#080B11`, `#10151F`, `#212A3B` (sólidos) |
| Acción principal y selección | `#2563EB` |
| Acento: icono activo y flujo | `#00F2FE` |
| En línea | `#10B981` |
| Pausada, necesita atención | `#FBBF24` |
| Tipografía | Inter; Fira Code solo para ids y tokens |

- Todo estado usa la cápsula `.state` (`ok`, `warn`, `bad`, con `alert` para el triángulo). El verde y el ámbar nunca son decorativos.
- Un bot sin canal se muestra como «Sin canal», no «EN LÍNEA».
- En `/console` el color de «Mi marca» reemplaza al cian y al azul de los botones.

### Estructura (2026-12-26)

Oscar pidió que se vea como las herramientas comerciales. La referencia de estilo es commbox.io.

- Superficies planas con un solo borde: sin partículas, brillos ni vidrio. El único brillo es el nodo Agente de «Flujo», pedido en el handover.
- Escritorio: menú lateral agrupado y barra superior con ruta, buscador ⌘K, «Crear» y tema. Teléfono: barra inferior con las secciones principales, campos de 16 px para que iOS no haga zoom y tablas que se leen como fichas.
- Las personas llevan iniciales con color y el logo de su canal; las etapas del embudo, un color fijo. Los logos salen de `public/ui/channel-icons.js`.
- El detalle de un bot en `/admin` se divide en Resumen, Conectores, Conocimiento, Ajustes y Acceso del cliente. «Nuevo bot» es su propia pantalla.
- Tema claro y oscuro en `/admin` y `/console`, con los mismos tokens de `public/ui/theme.css`.

## Naming
- Nombre interno del proyecto: **Radamantis**.
- Nombre comercial: pendiente de definir — no usar "Radamanthys" ni ningún otro nombre en código/dashboard todavía.

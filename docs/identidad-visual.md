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

## Sistema visual vigente de `/admin` y `/console` (2026-12-25)

Sustituye a la opción F. Definido por Oscar en su handover de diseño. Los tokens comunes viven en `public/ui/theme.css`.

| Uso | Valor |
|---|---|
| Fondo (degradado) | `#080B11` a `#0C101A` |
| Acción principal y selección | `#2563EB` |
| Acento, enlaces y flujo | `#00F2FE` |
| En línea | `#10B981` |
| Pausada, necesita atención | `#FBBF24` |
| Tipografía | Inter; Fira Code solo para ids y tokens |

- Todo estado usa la cápsula `.state` (`ok`, `warn`, `bad`, con `alert` para el triángulo). El verde y el ámbar nunca son decorativos.
- Un bot sin canal se muestra como «Sin canal», no «EN LÍNEA».
- En `/console` el color de «Mi marca» reemplaza al cian y al azul de los botones. El tema claro redefine los mismos tokens en `public/crm/crm.css`.

## Naming
- Nombre interno del proyecto: **Radamantis**.
- Nombre comercial: pendiente de definir — no usar "Radamanthys" ni ningún otro nombre en código/dashboard todavía.

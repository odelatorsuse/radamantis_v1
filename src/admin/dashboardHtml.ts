// Panel de super-admin. Superficies, bordes, estados y tipografía salen de
// public/ui/theme.css, compartido con /console; aquí viven el acento del
// panel (azul eléctrico para acciones y selección, cian para enlaces y el
// flujo) y sus componentes propios. El verde queda reservado para "en
// línea" y el ámbar para "necesita atención": nunca son decorativos.
// Consume exclusivamente /api/admin/* (D9).
export const DASHBOARD_HTML = `<!DOCTYPE html>
<html lang="es">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover.0" />
<title>Radamantis · Admin</title>
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Fira+Code:wght@400;500;600&family=Inter+Tight:wght@400..700&display=swap" rel="stylesheet">
<link rel="stylesheet" href="/ui/theme.css">
<style>
  :root {
    --primary: #2563EB;
    --accent: #00F2FE;
  }
  @media (prefers-reduced-motion: reduce) {
    * { animation-duration: 0.001ms !important; animation-iteration-count: 1 !important; transition-duration: 0.001ms !important; }
  }
  * { box-sizing: border-box; }
  html, body { margin: 0; padding: 0; }
  body {
    display: grid;
    grid-template-columns: 232px minmax(0, 1fr);
    min-height: 100vh;
    color: var(--text);
    position: relative;
    z-index: 1;
  }
  code, .mono { font-family: "Fira Code", "SF Mono", monospace; }
  a { color: inherit; }
  h1, h2, h3 { margin: 0; font-weight: 500; }
  svg { display: block; }
  ::placeholder { color: var(--text-muted); opacity: 0.65; }
  :focus-visible { outline: 2px solid var(--primary); outline-offset: 2px; box-shadow: 0 0 0 5px color-mix(in srgb, var(--primary) 18%, transparent); border-radius: 4px; }
  ::-webkit-scrollbar { width: 10px; height: 10px; }
  ::-webkit-scrollbar-track { background: transparent; }
  ::-webkit-scrollbar-thumb { background: var(--surface-alt); border-radius: 8px; }
  ::-webkit-scrollbar-thumb:hover { background: color-mix(in srgb, var(--primary) 35%, transparent); }



  /* --- Menú --- */
  .sidebar { background: var(--bg-sidebar); border-right: 1px solid var(--border); padding: 18px 12px 12px; display: flex; flex-direction: column; gap: 22px; position: sticky; top: 0; height: 100vh; z-index: 10; }
  .sidebar-logo { display: grid; grid-template-columns: auto 1fr; column-gap: 10px; align-items: center; padding: 0 6px; }
  .sidebar-logo .mark { grid-row: span 2; width: 32px; height: 32px; display: grid; place-items: center; border-radius: 8px; background: var(--primary); color: #fff; font-weight: 800; }
  .sidebar-logo .name { font-weight: 700; font-size: 0.86rem; letter-spacing: 0.05em; }
  .sidebar-logo .plan { font-size: 0.62rem; font-weight: 600; letter-spacing: 0.08em; color: var(--text-muted); text-transform: uppercase; white-space: nowrap; margin-top: 1px; }
  .sidebar-nav { display: flex; flex-direction: column; gap: 1px; }
  .nav-item, .nav-item:hover { all: unset; box-sizing: border-box; cursor: pointer; display: flex; align-items: center; gap: 10px; padding: 7px 10px; min-height: 36px; border-radius: var(--radius-sm); font-size: 0.875rem; font-weight: 500; color: var(--text-muted); }
  .nav-item svg { width: 18px; height: 18px; flex-shrink: 0; }
  .nav-item:hover { color: var(--text); background: var(--surface-alt); }
  .nav-item.active { background: var(--primary-soft); color: var(--text); font-weight: 600; }
  .nav-item.active svg { color: var(--accent); }
  .nav-item:focus-visible { outline: 2px solid var(--primary); }
  .sidebar-actions { margin-top: auto; display: flex; gap: 8px; }
  .sidebar-actions #logoutBtn { flex: 1; justify-content: center; }
  #themeBtn { padding: 9px 10px; }
  :root[data-theme="light"] .i-sun, :root:not([data-theme="light"]) .i-moon { display: none; }

  /* --- Contenido --- */
  .main { padding: 26px 32px 48px; min-width: 0; width: 100%; max-width: 1320px; margin: 0 auto; }
  .topbar { display: flex; justify-content: space-between; align-items: flex-end; margin-bottom: 20px; flex-wrap: wrap; gap: 12px; }
  .bots-tools { display: flex; gap: 10px; align-items: center; flex-wrap: wrap; }
  .hint { font-size: 0.85rem; line-height: 1.5; color: var(--text-muted); margin: 0 0 14px; max-width: 80ch; }
  .line { display: flex; gap: 8px; }
  .field-label { display: block; font-size: 0.8rem; font-weight: 500; color: var(--text-muted); margin: 14px 0 5px; }

  /* Secciones del detalle de un bot. */
  .tabs { display: flex; gap: 22px; border-bottom: 1px solid var(--border); margin-bottom: 22px; overflow-x: auto; scrollbar-width: none; }
  .tabs::-webkit-scrollbar { display: none; }
  .tabs button, .tabs button:hover { all: unset; cursor: pointer; padding: 10px 0; font-size: 0.88rem; font-weight: 500; color: var(--text-muted); white-space: nowrap; border-bottom: 2px solid transparent; }
  .tabs button:hover { color: var(--text); }
  .tabs button[aria-selected="true"] { color: var(--text); font-weight: 600; border-color: var(--primary); }
  .tabs button:focus-visible { outline: 2px solid var(--primary); outline-offset: -2px; }
  .pane > .section-title:first-child { margin-top: 0; }
  .page-title { font-size: 1.85rem; line-height: 1.2; font-weight: 400; }
  .hero .page-title { font-size: 2.5rem; line-height: 1.1; }
  .hero .crumbs { color: var(--text); }
  .title-row { display: flex; align-items: center; gap: 12px; flex-wrap: wrap; }
  .search { position: relative; width: 290px; }
  .search svg { position: absolute; left: 12px; top: 50%; margin-top: -8px; width: 16px; height: 16px; color: var(--text-muted); pointer-events: none; }
  .search input { width: 100%; height: 40px; padding: 0 58px 0 36px; }
  .search kbd { position: absolute; right: 9px; top: 50%; transform: translateY(-50%); font: 500 0.7rem var(--font); color: var(--text-muted); border: 1px solid var(--border); border-radius: 6px; padding: 2px 6px; pointer-events: none; }
  .search input:focus + kbd { opacity: 0; }
  #newBotBtn, .search input { border-radius: var(--pill); }
  #newBotBtn { height: 40px; display: inline-flex; align-items: center; gap: 7px; padding: 0 16px; }
  .filters { display: flex; justify-content: space-between; align-items: center; gap: 12px; flex-wrap: wrap; margin-bottom: 18px; }
  .seg { display: flex; gap: 4px; background: var(--surface-alt); border: 1px solid var(--border); border-radius: var(--pill); padding: 3px; overflow-x: auto; max-width: 100%; }
  .seg button, .seg button:hover { all: unset; box-sizing: border-box; cursor: pointer; padding: 6px 14px; border-radius: var(--pill); font-size: 0.82rem; font-weight: 500; color: var(--text-muted); white-space: nowrap; }
  .seg button:hover { color: var(--text); }
  .seg button[aria-pressed="true"] { background: var(--solid); color: var(--text); font-weight: 600; box-shadow: 0 0 0 1px var(--border-strong); }
  .seg button:focus-visible { outline: 2px solid var(--accent); }
  .seg .n { opacity: 0.75; margin-left: 5px; font-variant-numeric: tabular-nums; }
  .tab-view { display: none; }
  .tab-view.active { display: block; }

  h2.section-title { font-size: 1.15rem; margin: 32px 0 12px; display: flex; align-items: center; gap: 8px; }
  h2.section-title > svg { color: var(--accent); }
  .panel { background: var(--panel); border: 1px solid var(--border); border-radius: var(--radius); padding: 18px; margin-bottom: 16px; box-shadow: var(--shadow-sm); }

  /* --- Backlog (Agencia: tablero Kanban de modificaciones pendientes a
     Radamantis). 6 columnas es demasiado para un grid de columnas
     iguales en pantallas normales — scroll horizontal con ancho mínimo
     por columna en vez de exprimirlas, igual de usable en desktop y
     celular. --- */
  .kanbanBoard { display: flex; gap: 16px; margin-top: 6px; overflow-x: auto; padding-bottom: 10px; }
  .kanbanColumn { background: var(--bg-2); border: 1px solid var(--border); border-radius: var(--radius-sm); padding: 12px; min-height: 220px; flex: 0 0 250px; transition: box-shadow 0.15s; }
  .kanbanColumn.dragover { box-shadow: inset 0 0 0 2px var(--accent); }
  .kanbanColumnTitle { font-weight: 700; font-size: 0.85rem; color: var(--text); margin-bottom: 10px; display: flex; justify-content: space-between; align-items: center; }
  .kanbanColumnTitle .count { background: var(--glass); border-radius: 999px; padding: 1px 8px; font-size: 0.75rem; }
  .kanbanCard { background: var(--panel); border: 1px solid var(--border); border-radius: var(--radius-sm); padding: 10px 12px; margin-bottom: 10px; cursor: grab; }
  .kanbanCard.dragging { opacity: 0.4; }
  .kanbanCardTitle { font-weight: 600; font-size: 0.92rem; }
  .kanbanCardDesc { font-size: 0.8rem; color: var(--text-muted); margin-top: 4px; white-space: pre-wrap; }
  .kanbanCardNotes { font-size: 0.76rem; color: var(--primary-2); margin-top: 6px; font-style: italic; white-space: pre-wrap; }
  .kanbanCardActions { display: flex; gap: 6px; margin-top: 8px; }
  .kanbanCardActions button { font-size: 0.72rem; padding: 4px 8px; }

  /* --- Conectores (Agencia: canales disponibles con íconos reales) --- */
  .connector-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(190px, 1fr)); gap: 10px; margin-bottom: 6px; }
  .connector-grid.wide { grid-template-columns: repeat(auto-fill, minmax(270px, 1fr)); }
  button.connector-card, button.connector-card:hover { all: unset; box-sizing: border-box; background: var(--glass); border: 1px solid var(--border); border-radius: var(--radius-sm); padding: 13px 14px; display: flex; align-items: center; gap: 12px; cursor: pointer; transition: border-color 150ms ease, background 150ms ease; }
  button.connector-card:hover { border-color: color-mix(in srgb, var(--accent) 45%, transparent); }
  button.connector-card.selected { border-color: var(--primary); background: var(--primary-soft); box-shadow: inset 0 0 0 1px var(--primary); }
  button.connector-card:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  .connector-text { min-width: 0; display: grid; gap: 3px; justify-items: start; }
  .connector-icon { width: 30px; height: 30px; flex-shrink: 0; color: var(--accent); }
  .connector-icon svg { width: 100%; height: 100%; }
  .connector-name { font-size: 0.88rem; font-weight: 600; }
  .connector-status { font-size: 0.76rem; line-height: 1.4; color: var(--text-muted); }
  .channel-row-icon { width: 20px; height: 20px; flex-shrink: 0; display: inline-flex; }
  .channel-row-icon svg { width: 100%; height: 100%; }
  .channel-field-group { display: flex; flex-direction: column; gap: 3px; flex: 1; min-width: 200px; }
  .channel-field-group label { font-size: 0.72rem; color: var(--text-muted); }

  /* --- Bot cards --- */
  .bot-grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 16px; margin-bottom: 8px; }
  .bot-card {
    background: var(--panel); border: 1px solid var(--border); border-radius: var(--radius);
    padding: 18px; display: flex; flex-direction: column; gap: 12px;
    transition: transform 150ms ease, border-color 150ms ease, box-shadow 150ms ease;
    box-shadow: var(--shadow-sm);
  }
  .bot-card:hover { border-color: color-mix(in srgb, var(--accent) 45%, transparent); box-shadow: var(--shadow-md); }
  .bot-card-header { display: flex; justify-content: space-between; align-items: flex-start; }
  .bot-icon { width: 40px; height: 40px; border-radius: 10px; background: var(--primary-soft); border: 1px solid color-mix(in srgb, var(--primary) 40%, transparent); display: flex; align-items: center; justify-content: center; color: var(--accent); }
  .bot-icon svg { width: 22px; height: 22px; }
  .bot-badge { font-size: 0.72rem; font-weight: 600; padding: 3px 10px; border-radius: var(--pill); background: var(--surface-alt); color: var(--text-muted); white-space: nowrap; }
  .bot-name { font-weight: 600; font-size: 1.02rem; overflow-wrap: anywhere; }
  .bot-meta { font-size: 0.8rem; color: var(--text-muted); }
  .bot-endpoint { font-family: "Fira Code", monospace; font-size: 0.72rem; color: var(--text-muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .bot-card-footer { display: flex; justify-content: space-between; align-items: center; border-top: 1px solid var(--border); padding-top: 10px; font-size: 0.78rem; }
  .status-line { display: flex; align-items: center; gap: 6px; color: var(--text-muted); }
  .status-dot { width: 8px; height: 8px; border-radius: 50%; flex-shrink: 0; }
  .status-dot.ok { background: var(--ok); box-shadow: 0 0 6px var(--ok); animation: pulse-led 1.8s ease-in-out infinite; }
  .status-dot.necesita_atencion { background: var(--warn); box-shadow: 0 0 6px var(--warn); }
  .status-dot.error { background: var(--danger); box-shadow: 0 0 6px var(--danger); animation: pulse-led-danger 1.4s ease-in-out infinite; }
  .status-dot.idle { background: var(--ok); box-shadow: 0 0 4px var(--ok); }
  @keyframes pulse-led {
    0%, 100% { opacity: 1; box-shadow: 0 0 4px var(--ok); }
    50% { opacity: 0.45; box-shadow: 0 0 10px var(--ok); }
  }
  @keyframes pulse-led-danger {
    0%, 100% { opacity: 1; box-shadow: 0 0 4px var(--danger); }
    50% { opacity: 0.45; box-shadow: 0 0 10px var(--danger); }
  }

  #flowDiagram { padding: 0; overflow: hidden; }
  .flow-scroll { overflow-x: auto; background: radial-gradient(color-mix(in srgb, var(--text-muted) 30%, transparent) 1px, transparent 1.2px) 0 0 / 20px 20px, var(--bg); }
  .flow-canvas { position: relative; padding: 34px 24px 38px; }
  .flow-connectors { position: absolute; top: 0; left: 0; pointer-events: none; z-index: 1; overflow: visible; }
  .flow-line { fill: none; stroke-width: 2; }
  .flow-line-solid { stroke: var(--accent); stroke-dasharray: 7 5; animation: flow-march 0.9s linear infinite; }
  .flow-line-dashed { stroke: #6478A5; stroke-width: 1.5; stroke-dasharray: 3 5; }
  .flow-arrow-solid { fill: var(--accent); }
  .flow-arrow-dashed { fill: #6478A5; }
  @keyframes flow-march { to { stroke-dashoffset: -24; } }
  .flow-main-row { display: flex; gap: 96px; align-items: flex-start; justify-content: center; position: relative; z-index: 2; }
  .flow-main-row .flow-node { width: 210px; }
  .flow-resource-row { display: flex; gap: 18px; justify-content: center; margin-top: 84px; position: relative; z-index: 2; }
  .flow-node { background: var(--solid); border: 1px solid var(--border); border-radius: 12px; padding: 13px 14px; flex-shrink: 0; box-shadow: var(--shadow-sm); }
  .flow-node.flow-node-main { margin-top: 34px; border-color: var(--accent); box-shadow: 0 0 0 3px color-mix(in srgb, var(--accent) 14%, transparent), 0 0 30px color-mix(in srgb, var(--accent) 26%, transparent); }
  .flow-resource-row .flow-node { flex: 1 1 0; min-width: 0; max-width: 220px; }
  .flow-node-title { font-weight: 600; font-size: 0.88rem; display: flex; align-items: center; gap: 8px; }
  .flow-node-icon { width: 17px; height: 17px; flex-shrink: 0; color: var(--accent); }
  .flow-node-title .status-dot { margin-left: auto; }
  .flow-node-detail { font-size: 0.77rem; color: var(--text-muted); margin-top: 4px; line-height: 1.45; }
  .flow-node.flow-node-off { border-style: dashed; }
  .flow-node.flow-node-off .flow-node-title > span:not(.status-dot), .flow-node.flow-node-off .flow-node-detail { opacity: 0.6; }
  .flow-legend { display: flex; gap: 22px; font-size: 0.78rem; color: var(--text-muted); padding: 12px 18px; border-bottom: 1px solid var(--border); align-items: center; flex-wrap: wrap; }
  .flow-legend > span { display: inline-flex; align-items: center; gap: 8px; }
  .flow-legend-line { width: 24px; height: 0; border-top: 2px solid var(--accent); }
  .flow-legend-line.dashed { border-top: 2px dashed #6478A5; }

  @media (prefers-reduced-motion: reduce) {
    .status-dot.ok { animation: none; }
  }
  .bot-card-link, .bot-card-link:hover { all: unset; color: var(--primary-2); font-weight: 600; font-size: 0.82rem; display: inline-flex; align-items: center; gap: 5px; cursor: pointer; }
  .bot-card-link:hover { text-decoration: underline; text-underline-offset: 3px; }
  .bot-card-link:focus-visible { outline: 2px solid var(--accent); outline-offset: 3px; border-radius: 4px; }
  .bot-card-link svg { width: 14px; height: 14px; }

  table { width: 100%; border-collapse: collapse; font-size: 0.88rem; }
  th, td { text-align: left; padding: 8px; border-bottom: 1px solid var(--border); }
  th { color: var(--text-muted); font-weight: 600; font-size: 0.78rem; white-space: nowrap; }
  tbody tr:last-child td { border-bottom: 0; }
  .panel:has(> table) { overflow-x: auto; }

  option { background: var(--solid); color: var(--text); }
  input, select, button, textarea { font-family: inherit; font-size: 0.9rem; padding: 9px 12px; border-radius: var(--radius-sm); border: 1px solid var(--border); background: var(--field); color: var(--text); transition: border-color 0.15s, box-shadow 0.15s; }
  input:focus, select:focus, textarea:focus { outline: none; border-color: var(--primary); box-shadow: 0 0 0 3px color-mix(in srgb, var(--primary) 22%, transparent); }
  textarea { width: 100%; min-height: 90px; }
  button { cursor: pointer; padding: 9px 18px; border-radius: var(--pill); transition: filter 150ms ease, box-shadow 150ms ease; }
  button:hover { filter: brightness(1.1); }
  .google-btn { display: flex; align-items: center; justify-content: center; gap: 10px; margin: 8px 0 4px; padding: 11px 18px; border-radius: var(--pill); border: 1px solid var(--border-strong); background: var(--panel); color: var(--text); font-weight: 600; text-decoration: none; }
  .google-btn:hover { background: var(--surface-alt); }
  button:where(:not(.secondary)) { background: var(--cta); border-color: transparent; color: #fff; font-weight: 600; }
  button.secondary { background: var(--glass); color: var(--text); border-color: var(--border); display: inline-flex; align-items: center; gap: 6px; }
  button.secondary:hover { border-color: var(--border-strong); background: var(--surface-alt); filter: none; }
  button.secondary svg { width: 14px; height: 14px; }
  form { display: flex; gap: 8px; flex-wrap: wrap; align-items: center; margin-bottom: 8px; }
  #tenantForm { display: block; }
  #channelForm { align-items: flex-end; }
  .error { color: var(--danger); font-size: 0.85rem; margin-top: 8px; }
  .success-msg { color: var(--ok); font-size: 0.85rem; margin-top: 8px; }
  .empty { opacity: 0.6; font-size: 0.85rem; }
  option:disabled { color: #4A5568; }

  .metrics { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 12px; margin-bottom: 16px; }
  .metric { background: var(--panel); border: 1px solid var(--border); border-radius: var(--radius); box-shadow: var(--shadow-sm); padding: 14px 16px; display: flex; flex-direction: column; justify-content: space-between; gap: 6px; }
  .metric .value { font-size: 2.1rem; line-height: 1.2; font-weight: 400; letter-spacing: -0.03em; }
  .metric .label { font-size: 0.75rem; color: var(--text-muted); }
  #tenantDetail { display: none; }

  #authGate { grid-column: 1 / -1; width: min(380px, calc(100vw - 40px)); margin: auto; padding: 40px 0; }
  #authGate .sidebar-logo { padding: 0; margin-bottom: 30px; }
  #authGate form { display: block; margin: 0; }
  #authGate input { width: 100%; height: 42px; }
  #authGate form button { width: 100%; height: 42px; margin-top: 18px; }
  #authGate details { margin-top: 26px; padding-top: 18px; border-top: 1px solid var(--border); }
  #authGate summary { cursor: pointer; font-size: 0.85rem; color: var(--text-muted); }

  /* Aviso de sesión real del cliente, encima de su consola. */
  #consolePreviewOverlay { display: none; position: fixed; inset: 0; z-index: 100; background: var(--bg); flex-direction: column; }
  .session-bar { display: flex; align-items: center; justify-content: space-between; gap: 14px; padding: 9px 16px; background: var(--solid); border-bottom: 1px solid var(--warn); font-size: 0.86rem; color: var(--text-muted); }
  .session-bar > div { display: flex; align-items: center; gap: 12px; flex-wrap: wrap; }
  .session-bar strong { color: var(--text); }
  .session-bar button { flex: none; }

  @media (max-width: 1100px) { .bot-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
  @media (max-width: 768px) {
    body { display: block; }
    .hero { padding: 22px 20px; }
    .hero .page-title { font-size: 2rem; }
    .bot-grid { grid-template-columns: minmax(0, 1fr); }
    .bots-tools, .search { width: 100%; }
    .search { flex: 1; }
    .search kbd { display: none; }
    .session-bar p { display: none; }
    .sidebar { flex-direction: row; align-items: center; height: 56px; padding: 0 12px 0 14px; border-right: 0; border-bottom: 1px solid var(--border); }
    .sidebar-logo { padding: 0; }
    .sidebar-actions { margin: 0 0 0 auto; }
    .sidebar-nav { position: fixed; inset: auto 0 0 0; z-index: 30; display: flex; flex-direction: row; background: var(--bg-sidebar); border-top: 1px solid var(--border); padding: 5px 4px calc(5px + env(safe-area-inset-bottom)); }
    .nav-item, .nav-item:hover { flex: 1 1 0; min-width: 0; flex-direction: column; gap: 3px; padding: 5px 0; font-size: 0.66rem; font-weight: 600; background: none; }
    .nav-item.active { background: none; color: var(--primary-2); }
    .nav-item.active svg { color: inherit; }
    .nav-item svg { width: 21px; height: 21px; }
    .main { padding: 18px 16px calc(90px + env(safe-area-inset-bottom)); }
    .metrics { grid-template-columns: repeat(2, minmax(0, 1fr)); }
    .filters select { width: 100%; }
    .line { flex-wrap: wrap; }
    .line > input { flex: 1 1 100% !important; }
    .kanbanColumn { flex-basis: 78vw; }
    input:not([type="checkbox"]), textarea, select { font-size: 16px !important; }
    form > input, form > select { flex: 1 1 100% !important; width: 100% !important; }
    /* Cada fila de una tabla de datos es una ficha: la etiqueta sale del
       encabezado (data-label). */
    table.cards thead { display: none; }
    table.cards tr { display: block; padding: 12px 0; border-bottom: 1px solid var(--border); }
    table.cards tr:last-child { border-bottom: 0; }
    table.cards td { display: flex; justify-content: space-between; align-items: center; gap: 16px; padding: 4px 0; border: 0; text-align: right; overflow-wrap: anywhere; }
    table.cards td::before { content: attr(data-label); flex: none; color: var(--text-muted); font-size: 0.8rem; text-align: left; }
    table.cards td[data-label=""]::before { display: none; }
  }
</style>
<script>document.documentElement.dataset.theme = localStorage.getItem("radamantisTheme") || "light";</script>
</head>
<body>

<div id="authGate" style="display:none">
  <div class="sidebar-logo">
    <span class="mark" aria-hidden="true">R</span>
    <div class="name">RADAMANTIS</div>
    <div class="plan">Admin · Super-admin</div>
  </div>
  <h1 class="page-title">Entra al panel</h1>
  <a id="googleLoginBtn" class="google-btn" href="/api/admin/google/start">
    <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true"><path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.2-.1-2.4-.4-3.5z"/><path fill="#FF3D00" d="M6.3 14.7l6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z"/><path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-7.9l-6.5 5C9.5 39.6 16.2 44 24 44z"/><path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.2-.1-2.4-.4-3.5z"/></svg>
    Entrar con Google
  </a>
  <p class="error" id="loginError"></p>
  <details id="keyLogin">
    <summary>Entrar con la llave maestra</summary>
    <form id="authForm">
      <label class="field-label" for="adminKeyInput">Admin API key</label>
      <input id="adminKeyInput" type="password" autocomplete="off" />
      <button type="submit" class="secondary" style="justify-content:center">Entrar con API key</button>
    </form>
    <p class="error" id="authError"></p>
  </details>
</div>

<aside class="sidebar" id="sidebar" style="display:none">
  <div class="sidebar-logo">
    <span class="mark" aria-hidden="true">R</span>
    <div class="name">RADAMANTIS</div>
    <div class="plan">Admin · Super-admin</div>
  </div>
  <nav class="sidebar-nav" aria-label="Principal">
    <button class="nav-item active" data-tab="bots">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="8" width="16" height="11" rx="3"/><path d="M12 8V4"/><circle cx="12" cy="3" r="1.1" fill="currentColor" stroke="none"/><circle cx="9" cy="13.5" r="1.2" fill="currentColor" stroke="none"/><circle cx="15" cy="13.5" r="1.2" fill="currentColor" stroke="none"/><path d="M4 13H2M22 13h-2"/></svg>
      Bots
    </button>
    <button class="nav-item" data-tab="handoffs">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/></svg>
      Handoffs
    </button>
    <button class="nav-item" data-tab="usage" id="navUsage">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 20V10"/><path d="M12 20V4"/><path d="M20 20v-7"/></svg>
      Uso
    </button>
    <button class="nav-item" data-tab="team" id="navTeam">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg>
      Equipo
    </button>
    <button class="nav-item" data-tab="platform" id="navPlatform">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 9h18"/><circle cx="7" cy="6.5" r="0.6" fill="currentColor" stroke="none"/><circle cx="10" cy="6.5" r="0.6" fill="currentColor" stroke="none"/></svg>
      Plataforma
    </button>
    <button class="nav-item" data-tab="backlog" id="navBacklog">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="6" height="16" rx="1.5"/><rect x="9.5" y="4" width="6" height="10" rx="1.5"/><rect x="16" y="4" width="6" height="7" rx="1.5"/></svg>
      Backlog
    </button>
  </nav>
  <div class="sidebar-actions">
    <button class="secondary" id="logoutBtn">Cerrar sesión</button>
    <button class="secondary" id="themeBtn" aria-label="Cambiar entre tema claro y oscuro"><svg class="i-sun" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6L7 7M17 17l1.4 1.4M18.4 5.6L17 7M7 17l-1.4 1.4"/></svg><svg class="i-moon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" aria-hidden="true"><path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z"/></svg></button>
  </div>
</aside>

<main class="main" id="app" style="display:none">

  <!-- Tab: Bots -->
  <section class="tab-view active" id="tab-bots">
    <div class="topbar hero wash" id="botsTopbar">
      <div>
        <nav class="crumbs" aria-label="Ruta"><span>Panel</span><span aria-current="page">Bots</span></nav>
        <div class="title-row"><h1 class="page-title">Bots</h1><span class="c-chip" id="botsCountBadge">0 bots</span></div>
      </div>
      <div class="bots-tools">
        <div class="search">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="M21 21l-4.35-4.35"/></svg>
          <input id="botSearch" type="search" placeholder="Buscar bot..." aria-label="Buscar bot" autocomplete="off" />
          <kbd id="searchKey">⌘K</kbd>
        </div>
        <button type="button" id="newBotBtn">+ Nuevo Bot</button>
      </div>
    </div>

    <div id="tenantDetail">
      <nav class="crumbs" aria-label="Ruta"><span>Panel</span><span><button type="button" id="closeDetailBtn">Bots</button></span><span aria-current="page" id="detailCrumb"></span></nav>
      <div class="title-row" style="margin-bottom:18px"><h1 class="page-title" id="detailTitle"></h1><span class="bot-badge" id="detailVertical"></span><span id="detailState"></span></div>
      <div class="tabs" id="detailTabs" role="tablist" aria-label="Secciones del bot">
        <button type="button" role="tab" data-pane="resumen">Resumen</button>
        <button type="button" role="tab" data-pane="conectores">Conectores</button>
        <button type="button" role="tab" data-pane="conocimiento">Conocimiento</button>
        <button type="button" role="tab" data-pane="ajustes">Ajustes</button>
        <button type="button" role="tab" data-pane="acceso">Acceso del cliente</button>
      </div>

      <div class="pane" id="pane-resumen" role="tabpanel">
      <div class="metrics" id="detailMetrics"></div>

      <h2 class="section-title">Flujo</h2>
      <p class="hint">Así está armado este bot ahora mismo — datos reales, no una maqueta.</p>
      <div class="panel" id="flowDiagram">
        <div class="flow-legend">
          <span><span class="flow-legend-line solid"></span>flujo de mensajes</span>
          <span><span class="flow-legend-line dashed"></span>recursos del agente</span>
          <span><span class="status-dot ok"></span>actividad en los últimos 5 min</span>
        </div>
        <div class="flow-scroll" id="flowScroll">
          <div class="flow-canvas" id="flowCanvas">
            <svg class="flow-connectors" id="flowConnectors" aria-hidden="true"></svg>
            <div class="flow-main-row" id="flowMainRow"></div>
            <div class="flow-resource-row" id="flowResourceRow"></div>
          </div>
        </div>
      </div>
      </div>

      <div class="pane" id="pane-conectores" role="tabpanel" hidden>
      <h2 class="section-title">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" style="width:16px;height:16px"><path d="M10 13a5 5 0 0 0 7.07 0l2.83-2.83a5 5 0 0 0-7.07-7.07L11.5 4.5"/><path d="M14 11a5 5 0 0 0-7.07 0L4.1 13.83a5 5 0 0 0 7.07 7.07L12.5 19.5"/></svg>
        Conectores
      </h2>
      <div class="panel">
        <p class="hint">Elige un canal y vincúlalo a este tenant.</p>
        <div class="connector-grid" id="connectorGrid"></div>
        <form id="channelForm" style="margin-top:16px;flex-wrap:wrap">
          <div id="channelFieldsContainer" style="display:flex;gap:8px;flex:1;flex-wrap:wrap"></div>
          <button type="submit">Vincular canal</button>
        </form>
        <p class="error" id="channelError"></p>
      </div>

      <div class="panel" id="channelsList" style="background:transparent;border:none;padding:0"></div>
      <p id="channelUpdateError"></p>
      </div>

      <div class="pane" id="pane-conocimiento" role="tabpanel" hidden>
      <h2 class="section-title">Base de conocimiento (KB)</h2>
      <p class="hint">Pega un array JSON de <code>{"id": "...", "content": "..."}</code> — se embebe y se sube a Vectorize directo, sin CLI.</p>
      <div class="panel">
      <form id="kbForm">
        <textarea id="kbDocsInput" placeholder='[{"id":"horario","content":"Lunes a viernes 9 a 18"}]' style="min-height:120px"></textarea>
        <button type="submit">Cargar KB</button>
      </form>
      <p id="kbError"></p>
      </div>
      </div>

      <div class="pane" id="pane-ajustes" role="tabpanel" hidden>
      <h2 class="section-title">Comportamiento</h2>
      <div class="panel">
      <form id="settingsForm">
        <select id="settingsTone">
          <option value="calido">Cálido</option>
          <option value="formal">Formal</option>
          <option value="divertido">Divertido</option>
        </select>
        <select id="settingsLanguage">
          <option value="es">Español</option>
          <option value="en">Inglés</option>
          <option value="pt">Portugués</option>
        </select>
        <input id="settingsCurrency" placeholder="Moneda (ej. MXN)" style="width:100px" />
        <input id="settingsTimezone" placeholder="Zona horaria (ej. America/Mexico_City)" style="width:220px" />
        <button type="submit">Guardar</button>
      </form>
      <label class="field-label" for="settingsPromptOverride">Override de prompt (vacío = usa el del vertical)</label>
      <textarea id="settingsPromptOverride" placeholder="Instrucciones a medida para este tenant..."></textarea>

      <label class="field-label">Horario de atención por día (varía por negocio)</label>
      <table id="businessHoursTable" style="margin-bottom:10px">
        <thead><tr><th>Día</th><th>Abierto</th><th>Desde</th><th>Hasta</th></tr></thead>
        <tbody></tbody>
      </table>
      <p id="settingsError"></p>
      </div>

      <h2 class="section-title">Calendario</h2>
      <div class="panel">
      <div id="calendarStatus" style="font-size:0.9rem"></div>
      <p id="calendarError"></p>
      </div>

      <h2 class="section-title" id="dangerTitle" style="color:var(--danger)">Zona de peligro</h2>
      <div class="panel" id="deleteTenantPanel" style="border-color:var(--danger)">
        <p class="hint">Borra este cliente PARA SIEMPRE: conversaciones, citas, KB, catálogo, canales conectados, calendario, todo. No se puede deshacer.</p>
        <button class="secondary" id="deleteTenantOpenBtn" style="border-color:var(--danger);color:var(--danger)">Borrar cliente</button>
        <div id="deleteTenantConfirm" style="display:none;margin-top:12px">
          <label class="field-label">Escribe el id exacto del tenant (<code id="deleteTenantIdLabel"></code>) para confirmar</label>
          <div class="line" style="margin-top:6px">
            <input type="text" id="deleteTenantConfirmInput" placeholder="id del tenant" style="flex:1" />
            <button id="deleteTenantConfirmBtn" style="background:var(--danger-deep);border-color:var(--danger)">Borrar para siempre</button>
            <button class="secondary" id="deleteTenantCancelBtn">Cancelar</button>
          </div>
          <p class="error" id="deleteTenantError"></p>
        </div>
      </div>
      </div>

      <div class="pane" id="pane-acceso" role="tabpanel" hidden>
      <h2 class="section-title">Acceso a consola del cliente</h2>
      <div class="panel">
        <p class="hint">Comparte esta URL con tu cliente. Entra con la cuenta de Google del correo que agregues abajo; no hay contraseñas.</p>
        <div class="line" style="margin-bottom:14px">
          <input type="text" id="consoleUrlDisplay" readonly style="flex:1;font-family:'Fira Code',monospace;font-size:0.8rem" />
          <button type="button" class="secondary" id="copyConsoleUrlBtn">Copiar URL</button>
          <button type="button" id="viewConsoleBtn">Ver consola (sin salir de aquí)</button>
        </div>
        <p class="error" id="viewConsoleError"></p>

        <table class="cards" id="tenantUsersTable">
          <thead><tr><th>Email</th><th>Desde</th><th></th></tr></thead>
          <tbody></tbody>
        </table>
        <p class="empty" id="tenantUsersEmpty" style="display:none">Nadie tiene acceso a esta consola todavía.</p>

        <h3 style="margin-top:18px;font-size:0.95rem">Dar acceso</h3>
        <form id="newTenantUserForm">
          <input type="email" id="newTenantUserEmail" placeholder="Correo de Google del dueño del negocio" required style="flex:1" />
          <button type="submit">Dar acceso</button>
        </form>
        <p class="error" id="newTenantUserMsg"></p>
      </div>
      </div>
    </div>

    <div id="botsListView">
      <div class="filters">
        <div class="seg" id="botSegments" role="group" aria-label="Filtrar por estado"></div>
        <select id="botVerticalFilter" aria-label="Filtrar por giro"></select>
      </div>
      <div class="bot-grid" id="botGrid"></div>
      <p class="empty" id="tenantsEmpty" style="display:none"></p>

    </div>

    <div id="tenantCreateSection" style="display:none">
      <nav class="crumbs" aria-label="Ruta"><span>Panel</span><span><button type="button" id="closeCreateBtn">Bots</button></span><span aria-current="page">Nuevo bot</span></nav>
      <h1 class="page-title" style="margin-bottom:18px">Nuevo bot</h1>
        <div class="panel">
          <p class="hint">Elige el giro del negocio — define el tono del bot, qué puede hacer (agenda de citas o solo preguntas) y qué documentos de KB conviene subir después.</p>
          <div class="connector-grid wide" id="verticalGrid"></div>
          <button type="button" class="secondary" id="verticalToggle" style="margin-top:10px"></button>

          <form id="tenantForm" style="margin-top:16px">
            <input id="tenantId" placeholder="id (ej. vet-norte)" required style="width:100%;display:block" />
            <input id="tenantName" placeholder="Nombre del negocio" required style="width:100%;display:block;margin-top:8px" />

            <label class="field-label">Zona horaria del negocio</label>
            <input id="tenantTimezone" list="tzList" value="America/Mexico_City" style="width:100%;display:block" />
            <datalist id="tzList">
              <option value="America/Mexico_City"></option>
              <option value="America/Tijuana"></option>
              <option value="America/Cancun"></option>
              <option value="America/Bogota"></option>
              <option value="America/Lima"></option>
              <option value="America/Santiago"></option>
              <option value="America/Argentina/Buenos_Aires"></option>
              <option value="America/New_York"></option>
              <option value="America/Los_Angeles"></option>
            </datalist>
            <p style="font-size:0.78rem;color:var(--text-muted);margin-top:4px">Importante para que las citas se calculen bien — no se puede adivinar del giro.</p>

            <label class="field-label">Canal inicial</label>
            <select id="tenantChannelChoice" style="width:100%;display:block">
              <option value="">Decidir después (lo vinculas en Conectores)</option>
              <option value="telegram">Telegram</option>
              <option value="web">Sitio web (widget)</option>
            </select>
            <input id="tenantChannelValue" style="width:100%;display:none;margin-top:8px" />

            <div id="tenantStaffGroup" style="display:none;margin-top:14px">
              <label class="field-label">Personal a agendar por separado (opcional)</label>
              <input id="tenantStaffInput" placeholder="ej. Ana, Carlos — vacío si agenda con el negocio en general" style="width:100%;display:block" />
            </div>
            <div id="tenantPadelModeGroup" style="display:none;margin-top:14px">
              <label class="field-label">¿Cómo juegan normalmente?</label>
              <select id="tenantPadelModeInput" style="width:100%;display:block">
                <option value="individual">Retas americanas (pareja rotativa)</option>
                <option value="pareja">Torneos de pareja fija</option>
              </select>
              <p style="font-size:0.78rem;color:var(--text-muted);margin-top:4px">Solo precarga el formulario de "Nueva convocatoria" en su consola — cada convocatoria puede elegir su propia modalidad de todos modos.</p>
            </div>
            <p id="tenantCatalogHint" style="display:none;font-size:0.78rem;color:var(--text-muted);margin-top:10px"></p>

            <button type="submit" style="margin-top:16px">Crear cliente</button>
          </form>
          <div id="verticalKbHint" style="font-size:0.8rem;color:var(--text-muted);margin-top:8px"></div>
          <p class="error" id="tenantError"></p>
        </div>
    </div>
  </section>

  <!-- Tab: Handoffs -->
  <section class="tab-view" id="tab-handoffs">
    <div class="topbar">
      <div>
        <nav class="crumbs" aria-label="Ruta"><span>Panel</span><span aria-current="page">Handoffs</span></nav>
        <h1 class="page-title">Handoffs abiertos</h1>
      </div>
    </div>
    <div class="panel">
      <table class="cards" id="handoffsTable">
        <thead><tr><th>Tenant</th><th>Canal</th><th>Chat</th><th>Motivo</th><th>Desde</th><th></th></tr></thead>
        <tbody></tbody>
      </table>
      <p class="empty" id="handoffsEmpty" style="display:none">No hay handoffs abiertos.</p>
    </div>
  </section>

  <!-- Tab: Uso -->
  <section class="tab-view" id="tab-usage">
    <div class="topbar">
      <div>
        <nav class="crumbs" aria-label="Ruta"><span>Panel</span><span aria-current="page">Uso</span></nav>
        <h1 class="page-title">Uso y costos</h1>
      </div>
    </div>

    <h2 class="section-title">OpenAI</h2>
    <p class="hint">Costo ESTIMADO calculado sobre uso real (tokens, minutos de audio) con las tarifas públicas de OpenAI — no es el número exacto de tu factura, pero se calcula sobre datos reales, nunca inventados.</p>
    <div class="metrics" id="usageCostMetrics"></div>

    <div class="panel">
      <table class="cards" id="usageTable">
        <thead><tr><th>Tenant</th><th>Requests</th><th>Prompt tokens</th><th>Completion tokens</th><th>Costo estimado (total)</th><th>Detalle</th></tr></thead>
        <tbody></tbody>
      </table>
      <p class="empty" id="usageEmpty" style="display:none">Sin uso registrado todavía.</p>
    </div>

    <h2 class="section-title">Cloudflare</h2>
    <p class="hint">Costo ESTIMADO de infraestructura (Workers, D1, Durable Objects, Vectorize) solo del mes en curso — Cloudflare no expone histórico completo por esta vía. El almacenamiento de Durable Objects es a nivel de TODA la cuenta (la API de Cloudflare no permite aislarlo por Worker).</p>
    <div class="metrics" id="cloudflareCostMetrics"></div>
    <div class="panel" id="cloudflareUsagePanel">
      <table class="cards" id="cloudflareUsageTable">
        <thead><tr><th>Métrica</th><th>Uso</th><th>Costo estimado</th></tr></thead>
        <tbody></tbody>
      </table>
      <p class="empty" id="cloudflareUsageEmpty" style="display:none">Todavía no está conectado. Pídele a Claude Code que lo configure — necesita un API Token de tu cuenta de Cloudflare con permiso de Analytics.</p>
    </div>
  </section>

  <!-- Tab: Equipo (solo rol admin) -->
  <section class="tab-view" id="tab-team">
    <div class="topbar">
      <div>
        <nav class="crumbs" aria-label="Ruta"><span>Panel</span><span aria-current="page">Equipo</span></nav>
        <h1 class="page-title">Equipo</h1>
      </div>
    </div>
    <p class="hint">Cada persona entra con la cuenta de Google de su correo. Admin = acceso total. Operador = ve todo pero no puede crear tenants, rotar tokens de canal ni ver Uso.</p>
    <div class="panel">
      <table class="cards" id="teamTable">
        <thead><tr><th>Email</th><th>Rol</th><th>Desde</th><th></th></tr></thead>
        <tbody></tbody>
      </table>
      <p class="empty" id="teamEmpty" style="display:none">Sin miembros del equipo todavía (aparte de la API key).</p>
    </div>

    <h2 class="section-title">Agregar miembro</h2>
    <div class="panel">
      <form id="teamForm">
        <input id="teamEmail" type="email" placeholder="Email" required style="flex:1" />
        <select id="teamRole">
          <option value="operador">Operador</option>
          <option value="admin">Admin</option>
        </select>
        <button type="submit">Crear</button>
      </form>
      <p class="error" id="teamError"></p>
    </div>
  </section>

  <!-- Tab: Plataforma (solo rol admin) -->
  <section class="tab-view" id="tab-platform">
    <div class="topbar">
      <div>
        <nav class="crumbs" aria-label="Ruta"><span>Panel</span><span aria-current="page">Plataforma</span></nav>
        <h1 class="page-title">Plataforma</h1>
      </div>
    </div>
    <p class="hint">Credenciales compartidas por TODOS los tenants — se configuran una sola vez aquí, nunca por cliente. Cada cliente conecta después sus propias cuentas desde su consola, en "Canales". Para WhatsApp también puedes mandarle un enlace desde el detalle del tenant, en "Conectores".</p>

    <h2 class="section-title">WhatsApp por Kapso</h2>
    <div class="panel">
      <p class="hint">Conecta el WhatsApp de tus clientes con la app de Meta de Kapso, sin que verifiques una empresa. Crea la llave en <a href="https://app.kapso.ai" target="_blank" rel="noopener" style="color:var(--primary-2)">app.kapso.ai</a>, en la sección de API keys de tu proyecto, y pégala aquí. Desde ese momento los enlaces de WhatsApp usan Kapso.</p>
      <form id="kapsoForm" style="display:grid;grid-template-columns:minmax(0,1fr);gap:12px;justify-items:start">
        <div class="channel-field-group" style="width:100%">
          <label for="kapsoApiKey">Llave de API</label>
          <input id="kapsoApiKey" type="password" autocomplete="off" required />
        </div>
        <button type="submit">Guardar y probar</button>
      </form>
      <p id="kapsoMsg" role="status"></p>
    </div>

    <h2 class="section-title">
      <span style="width:16px;height:16px;display:inline-flex;vertical-align:-3px;margin-right:2px"><svg viewBox="0 0 24 24" fill="#1877F2" xmlns="http://www.w3.org/2000/svg"><path d="M9.101 23.691v-7.98H6.627v-3.667h2.474v-1.58c0-4.085 1.848-5.978 5.858-5.978.401 0 .955.042 1.468.103a8.68 8.68 0 0 1 1.141.195v3.325a8.623 8.623 0 0 0-.653-.036 26.805 26.805 0 0 0-.733-.009c-.707 0-1.259.096-1.675.309a1.686 1.686 0 0 0-.679.622c-.258.42-.374.995-.374 1.752v1.297h3.919l-.386 2.103-.287 1.564h-3.246v8.245C19.396 23.238 24 18.179 24 12.044c0-6.627-5.373-12-12-12s-12 5.373-12 12c0 5.628 3.874 10.35 9.101 11.647Z"/></svg></span>
      Meta (WhatsApp, Facebook e Instagram)
    </h2>
    <div class="panel">
      <p class="hint">Pasos en <a href="https://developers.facebook.com/apps" target="_blank" rel="noopener" style="color:var(--primary-2)">developers.facebook.com/apps</a>:</p>
      <ol style="font-size:0.85rem;color:var(--text-muted);padding-left:18px;margin-top:0">
        <li>Crea una app de tipo "Negocio" y agrega <strong>WhatsApp</strong>, <strong>Messenger</strong>, <strong>Instagram</strong> y <strong>Inicio de sesión con Facebook para empresas</strong>. Copia abajo el App ID y el App Secret (Configuración, Básica).</li>
        <li>En Webhooks pega la URL y el Verify Token de abajo. En <em>WhatsApp Business Account</em> suscribe <code>messages</code>, <code>message_template_status_update</code>, <code>template_category_update</code>, <code>user_preferences</code>, <code>account_update</code> y <code>smb_message_echoes</code>. En <em>Page</em> e <em>Instagram</em>, <code>messages</code> y <code>messaging_postbacks</code>.</li>
        <li>En Inicio de sesión con Facebook para empresas, Configuración: activa el inicio de sesión con el SDK de JavaScript, agrega el dominio de este panel y la dirección de regreso de abajo.</li>
        <li>En Configuraciones, crea una con la variación <strong>WhatsApp Embedded Signup</strong> y pega su ID abajo. Crea otra general con permisos de Páginas e Instagram para el segundo ID.</li>
        <li>Verifica tu empresa y pide acceso avanzado en Revisión de la app: <code>whatsapp_business_messaging</code>, <code>whatsapp_business_management</code>, <code>pages_messaging</code>, <code>pages_show_list</code>, <code>pages_manage_metadata</code>, <code>instagram_basic</code> e <code>instagram_manage_messages</code>. Hasta entonces solo conectan las cuentas con un rol en la app.</li>
      </ol>

      <label class="field-label">Webhook URL (pégala en Meta)</label>
      <div class="line" style="margin-bottom:10px">
        <input id="platformWebhookUrl" readonly style="flex:1;font-family:'Fira Code',monospace;font-size:0.78rem" />
        <button type="button" class="secondary" id="copyWebhookUrlBtn">Copiar</button>
      </div>

      <label class="field-label">Dirección de regreso (OAuth, pégala en Meta)</label>
      <input id="platformOauthUrl" readonly style="width:100%;margin-bottom:10px;font-family:'Fira Code',monospace;font-size:0.78rem" />

      <form id="platformSettingsForm" style="display:grid;grid-template-columns:minmax(0,1fr);gap:12px;justify-items:stretch">
        <div class="channel-field-group">
          <label>Verify Token (pégalo en Meta, no lo cambies si ya lo pegaste)</label>
          <div class="line">
            <input id="platformVerifyToken" style="flex:1;font-family:'Fira Code',monospace;font-size:0.8rem" />
            <button type="button" class="secondary" id="generateVerifyTokenBtn">Generar nuevo</button>
          </div>
        </div>
        <div class="channel-field-group">
          <label>App ID</label>
          <input id="platformMetaAppId" placeholder="id numérico de tu App de Meta" />
        </div>
        <div class="channel-field-group">
          <label>App Secret</label>
          <input id="platformMetaAppSecret" placeholder="app secret (Configuración → Básica)" />
        </div>
        <div class="channel-field-group">
          <label>ID de configuración de WhatsApp (activa el botón Conectar WhatsApp en la consola de los clientes)</label>
          <input id="platformWhatsappConfigId" placeholder="id numérico de la configuración Embedded Signup" />
        </div>
        <div class="channel-field-group">
          <label>ID de configuración de Páginas e Instagram (opcional)</label>
          <input id="platformPagesConfigId" placeholder="vacío: se piden los permisos uno por uno" />
        </div>
        <button type="submit">Guardar</button>
      </form>
      <p id="platformSettingsMsg"></p>
    </div>

    <!-- WhatsApp por QR (prueba, no oficial): ver public/ui/whatsapp-qr.js -->
    <h2 class="section-title">
      <span style="width:16px;height:16px;display:inline-flex;vertical-align:-3px;margin-right:2px" id="waQrPlatformIcon"></span>
      WhatsApp por QR (prueba, no oficial)
    </h2>
    <div class="panel" id="waQrPlatform"></div>
  </section>

  <!-- Tab: Backlog (solo rol admin) — Agencia: tablero Kanban de
       modificaciones pendientes a Radamantis mismo. -->
  <section class="tab-view" id="tab-backlog">
    <div class="topbar">
      <div>
        <nav class="crumbs" aria-label="Ruta"><span>Panel</span><span aria-current="page">Backlog</span></nav>
        <h1 class="page-title">Backlog</h1>
      </div>
    </div>
    <p class="hint">Modificaciones pendientes a Radamantis — arrastra una tarjeta para cambiar su estado. "Pendiente" = necesita algo de ti (aprobarla, aclararla, revisar una duda). Mover una tarjeta a "Aprobado" es lo que dispara que se empiece a trabajar en ella. "En espera" = la pausamos a propósito, no es prioridad ahora. "Test" = código hecho y probado, esperando que la pruebes o apruebes el deploy. "Terminada" = ya desplegada y confirmada.</p>

    <div class="panel">
      <h3 style="margin-top:0">+ Nueva tarea</h3>
      <form id="backlogForm">
        <input id="backlogTitleInput" placeholder="Título (ej. 'Agregar recordatorio de cita por SMS')" required style="flex:1 1 100%" />
        <textarea id="backlogDescInput" placeholder="Detalle (opcional)" style="width:100%;min-height:60px;margin-bottom:8px"></textarea>
        <button type="submit">Agregar</button>
      </form>
      <p class="error" id="backlogFormMsg"></p>
    </div>

    <div class="kanbanBoard" id="kanbanBoard">
      <div class="kanbanColumn" data-status="pendiente">
        <div class="kanbanColumnTitle"><span>Pendiente</span><span class="count" id="kanbanCountPendiente">0</span></div>
        <div class="kanbanCards" id="kanbanCardsPendiente"></div>
      </div>
      <div class="kanbanColumn" data-status="aprobado">
        <div class="kanbanColumnTitle"><span>Aprobado</span><span class="count" id="kanbanCountAprobado">0</span></div>
        <div class="kanbanCards" id="kanbanCardsAprobado"></div>
      </div>
      <div class="kanbanColumn" data-status="en_espera">
        <div class="kanbanColumnTitle"><span>En espera</span><span class="count" id="kanbanCountEnEspera">0</span></div>
        <div class="kanbanCards" id="kanbanCardsEnEspera"></div>
      </div>
      <div class="kanbanColumn" data-status="en_progreso">
        <div class="kanbanColumnTitle"><span>En progreso</span><span class="count" id="kanbanCountEnProgreso">0</span></div>
        <div class="kanbanCards" id="kanbanCardsEnProgreso"></div>
      </div>
      <div class="kanbanColumn" data-status="test">
        <div class="kanbanColumnTitle"><span>Test</span><span class="count" id="kanbanCountTest">0</span></div>
        <div class="kanbanCards" id="kanbanCardsTest"></div>
      </div>
      <div class="kanbanColumn" data-status="terminada">
        <div class="kanbanColumnTitle"><span>Terminada</span><span class="count" id="kanbanCountTerminada">0</span></div>
        <div class="kanbanCards" id="kanbanCardsTerminada"></div>
      </div>
    </div>
  </section>

</main>

<!-- Agencia ("ver consola sin cambiar de ventana"): vista embebida de
     /console para un tenant, sin salir de /admin. El token es de
     impersonación de 15 min (createImpersonationToken) — se guarda en
     localStorage bajo las MISMAS llaves que usa /console (mismo origen),
     y se restaura el valor anterior al cerrar para no pisar una sesión
     real que Oscar pudiera tener abierta en otra pestaña. -->
<div id="consolePreviewOverlay" role="dialog" aria-modal="true" aria-label="Consola del cliente">
  <div class="session-bar">
    <div><span class="state warn alert">Sesión real</span><span>Estás en la consola de <strong id="consolePreviewTenantLabel"></strong></span><p style="margin:0">Lo que respondas o cambies aquí le llega de verdad a este cliente.</p></div>
    <button type="button" class="secondary" id="closeConsolePreviewBtn">Cerrar consola</button>
  </div>
  <iframe id="consolePreviewFrame" style="flex:1;border:none;width:100%"></iframe>
</div>

<script src="/ui/channel-icons.js"></script>
<script src="/crm/wa-guide.js"></script>
<script src="/ui/whatsapp-qr.js"></script>
<script>
(function () {
  var STORAGE_KEY = "radamantisAdminKey";
  var STORAGE_ROLE_KEY = "radamantisAdminRole";
  var BOT_ICON_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="8" width="16" height="11" rx="3"/><path d="M12 8V4"/><circle cx="12" cy="3" r="1.1" fill="currentColor" stroke="none"/><circle cx="9" cy="13.5" r="1.2" fill="currentColor" stroke="none"/><circle cx="15" cy="13.5" r="1.2" fill="currentColor" stroke="none"/><path d="M4 13H2M22 13h-2"/></svg>';
  var ARROW_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12h14"/><path d="M13 6l6 6-6 6"/></svg>';

  function adminKey() { return localStorage.getItem(STORAGE_KEY) || ""; }
  // Rol "admin" implícito para quien entra con la API key maestra (acceso
  // total, siempre) — el rol real (admin/operador) solo distingue entre
  // personas que entraron con usuario/contraseña.
  function currentRole() { return localStorage.getItem(STORAGE_ROLE_KEY) || "admin"; }
  function isAdmin() { return currentRole() === "admin"; }

  function api(path, options) {
    options = options || {};
    options.headers = Object.assign({}, options.headers, {
      "Authorization": "Bearer " + adminKey(),
      "Content-Type": "application/json",
    });
    return fetch("/api/admin" + path, options).then(function (res) {
      if (res.status === 401) { showAuthGate("Key inválida o expirada."); throw new Error("unauthorized"); }
      return res.json().then(function (data) {
        if (!res.ok) throw new Error(data.error || "Error");
        return data;
      });
    });
  }

  function showAuthGate(err) {
    document.getElementById("sidebar").style.display = "none";
    document.getElementById("app").style.display = "none";
    document.getElementById("authGate").style.display = "block";
    document.getElementById("authError").textContent = err || "";
    if (err) document.getElementById("keyLogin").open = true;
  }

  document.getElementById("themeBtn").addEventListener("click", function () {
    var theme = document.documentElement.dataset.theme === "light" ? "dark" : "light";
    document.documentElement.dataset.theme = theme;
    localStorage.setItem("radamantisTheme", theme);
  });

  // En el teléfono las tablas de datos se leen como fichas: cada celda
  // toma su etiqueta del encabezado de su columna.
  document.querySelectorAll("table.cards").forEach(function (table) {
    var labels = Array.prototype.map.call(table.querySelectorAll("thead th"), function (th) { return th.textContent; });
    new MutationObserver(function () {
      table.querySelectorAll("tbody tr").forEach(function (row) {
        Array.prototype.forEach.call(row.cells, function (cell, i) { cell.dataset.label = labels[i] || ""; });
      });
    }).observe(table.tBodies[0], { childList: true, subtree: true });
  });

  function showApp() {
    document.getElementById("authGate").style.display = "none";
    document.getElementById("sidebar").style.display = "";
    document.getElementById("app").style.display = "block";
    applyRoleUI();
    loadAll();
  }

  // Etapa Agencia (Equipo/roles): esto es SOLO cosmético — la restricción
  // real está en el servidor (requireAdmin en admin/routes.ts). Ocultar
  // aquí evita que un operador vea controles que de todos modos rebotarían
  // con 403, no reemplaza la validación server-side.
  function applyRoleUI() {
    var admin = isAdmin();
    document.getElementById("navUsage").style.display = admin ? "" : "none";
    document.getElementById("navTeam").style.display = admin ? "" : "none";
    document.getElementById("navPlatform").style.display = admin ? "" : "none";
    document.getElementById("navBacklog").style.display = admin ? "" : "none";
    document.getElementById("newBotBtn").style.display = admin ? "" : "none";
    document.getElementById("deleteTenantPanel").style.display = admin ? "" : "none";
    document.getElementById("dangerTitle").style.display = admin ? "" : "none";
  }

  document.querySelectorAll(".nav-item").forEach(function (btn) {
    btn.addEventListener("click", function () {
      document.querySelectorAll(".nav-item").forEach(function (b) { b.classList.remove("active"); });
      document.querySelectorAll(".tab-view").forEach(function (v) { v.classList.remove("active"); });
      btn.classList.add("active");
      document.getElementById("tab-" + btn.dataset.tab).classList.add("active");
      if (btn.dataset.tab === "bots") showBotsList();
    });
  });

  // Un bot sin canal no puede contestarle a nadie: no se anuncia "en línea".
  function botStatus(openHandoffs, channelCount) {
    if (openHandoffs > 0) return "attention";
    return channelCount > 0 ? "online" : "offline";
  }
  var BOT_STATES = {
    online: { label: "EN LÍNEA", cls: "ok", filter: "En línea" },
    attention: { label: "Necesita atención", cls: "warn alert", filter: "Necesitan atención" },
    offline: { label: "Sin canal", cls: "", filter: "Sin canal" },
  };

  function el(tag, cls, text) {
    var node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined) node.textContent = text;
    return node;
  }
  function stateBadge(status) { return el("span", "state " + BOT_STATES[status].cls, BOT_STATES[status].label); }
  function plural(n, one, many) { return n + " " + (n === 1 ? one : many); }
  function searchable(text) { return text.normalize("NFD").replace(/\\p{M}/gu, "").toLowerCase(); }

  var tenants = [];
  var botFilter = "all";
  var VERTICAL_NAMES = {};
  function verticalName(id) { return VERTICAL_NAMES[id] || id.replace(/_/g, " "); }

  function loadTenants() {
    return api("/tenants").then(function (data) {
      tenants = data.tenants;
      renderBots();
    });
  }

  function visibleBots() {
    var q = searchable(document.getElementById("botSearch").value.trim());
    var vertical = document.getElementById("botVerticalFilter").value;
    return tenants.filter(function (t) {
      return (botFilter === "all" || botStatus(t.open_handoffs, t.channel_count) === botFilter) &&
        (!vertical || t.vertical_id === vertical) &&
        (!q || searchable(t.name + " " + t.id + " " + verticalName(t.vertical_id)).indexOf(q) !== -1);
    });
  }

  function renderBots() {
    document.getElementById("botsCountBadge").textContent = plural(tenants.length, "bot", "bots");

    var counts = { all: tenants.length, online: 0, attention: 0, offline: 0 };
    tenants.forEach(function (t) { counts[botStatus(t.open_handoffs, t.channel_count)] += 1; });
    var segments = document.getElementById("botSegments");
    segments.replaceChildren.apply(segments, ["all", "online", "attention", "offline"].map(function (key) {
      var btn = el("button", "", key === "all" ? "Todos" : BOT_STATES[key].filter);
      btn.type = "button";
      btn.setAttribute("aria-pressed", String(botFilter === key));
      btn.appendChild(el("span", "n", String(counts[key])));
      btn.addEventListener("click", function () {
        botFilter = key;
        renderBots();
        segments.querySelector("[aria-pressed=true]").focus();
      });
      return btn;
    }));

    var select = document.getElementById("botVerticalFilter");
    var chosen = select.value;
    var used = Array.from(new Set(tenants.map(function (t) { return t.vertical_id; })));
    select.replaceChildren(new Option("Todos los giros", ""));
    used.forEach(function (id) { select.add(new Option(verticalName(id), id)); });
    select.value = used.indexOf(chosen) === -1 ? "" : chosen;

    var bots = visibleBots();
    var grid = document.getElementById("botGrid");
    grid.replaceChildren.apply(grid, bots.map(botCard));
    var empty = document.getElementById("tenantsEmpty");
    empty.style.display = bots.length ? "none" : "block";
    empty.textContent = tenants.length ? "Ningún bot coincide con la búsqueda." : "Todavía no tienes bots. Crea el primero con + Nuevo Bot.";
  }

  function botCard(t) {
    var card = el("article", "bot-card");
    var header = el("div", "bot-card-header");
    var icon = el("div", "bot-icon");
    icon.innerHTML = VERTICAL_ICONS[t.vertical_id] || BOT_ICON_SVG;
    header.append(icon, el("span", "bot-badge", verticalName(t.vertical_id)));

    var names = el("div");
    names.append(el("div", "bot-name", t.name), el("div", "bot-endpoint mono", t.id));

    var meta = [plural(t.channel_count, "canal", "canales")];
    if (t.open_handoffs) meta.push(plural(t.open_handoffs, "chat espera a una persona", "chats esperan a una persona"));

    var footer = el("div", "bot-card-footer");
    var link = el("button", "bot-card-link", "Ver detalle ");
    link.type = "button";
    link.setAttribute("aria-label", "Ver detalle de " + t.name);
    link.insertAdjacentHTML("beforeend", ARROW_SVG);
    link.addEventListener("click", function () { openTenantDetail(t.id); });
    footer.append(stateBadge(botStatus(t.open_handoffs, t.channel_count)), link);

    card.append(header, names, el("div", "bot-meta", meta.join(" · ")), footer);
    return card;
  }

  function showBotsList() {
    document.getElementById("tenantDetail").style.display = "none";
    document.getElementById("tenantCreateSection").style.display = "none";
    document.getElementById("botsListView").style.display = "block";
    document.getElementById("botsTopbar").style.display = "";
    currentDetailTenantId = null;
  }

  var botSearch = document.getElementById("botSearch");
  botSearch.addEventListener("input", renderBots);
  botSearch.addEventListener("keydown", function (e) {
    if (e.key !== "Enter") return;
    var first = visibleBots()[0];
    if (first) openTenantDetail(first.id);
  });
  document.getElementById("botVerticalFilter").addEventListener("change", renderBots);
  if (!/Mac|iPhone|iPad/.test(navigator.platform)) document.getElementById("searchKey").textContent = "Ctrl K";
  document.addEventListener("keydown", function (e) {
    if (!(e.metaKey || e.ctrlKey) || e.key.toLowerCase() !== "k") return;
    if (document.getElementById("app").style.display === "none" || document.getElementById("consolePreviewOverlay").style.display === "flex") return;
    e.preventDefault();
    document.querySelector(".nav-item[data-tab=bots]").click();
    botSearch.focus();
    botSearch.select();
  });
  document.getElementById("newBotBtn").addEventListener("click", function () {
    document.getElementById("botsListView").style.display = "none";
    document.getElementById("botsTopbar").style.display = "none";
    document.getElementById("tenantCreateSection").style.display = "block";
    window.scrollTo(0, 0);
  });
  document.getElementById("closeCreateBtn").addEventListener("click", showBotsList);

  var redrawFlow = null;
  function showPane(name) {
    document.querySelectorAll("#detailTabs button").forEach(function (b) {
      b.setAttribute("aria-selected", String(b.dataset.pane === name));
    });
    document.querySelectorAll("#tenantDetail .pane").forEach(function (p) { p.hidden = p.id !== "pane-" + name; });
    if (name === "resumen" && redrawFlow) redrawFlow();
  }
  document.querySelectorAll("#detailTabs button").forEach(function (b) {
    b.addEventListener("click", function () { showPane(b.dataset.pane); });
  });

  // Agencia (onboarding de clientes, 12 giros): íconos genéricos propios
  // (no marcas — a diferencia de Conectores, aquí no hay un "producto real"
  // que representar) por tipo de negocio, mismo criterio de "SVG real, no
  // emoji" del resto del panel.
  var VERTICAL_ICONS = {
    veterinaria: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="8" cy="10" r="1.8"/><circle cx="16" cy="10" r="1.8"/><circle cx="10.5" cy="5.5" r="1.4"/><circle cx="13.5" cy="5.5" r="1.4"/><path d="M12 13c-3 0-5 1.8-5 4 0 2 1.8 3 5 3s5-1 5-3c0-2.2-2-4-5-4z"/></svg>',
    estetica: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 2l1.8 6.2L20 10l-6.2 1.8L12 18l-1.8-6.2L4 10l6.2-1.8z"/></svg>',
    dentista: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3C9.5 3 7.5 4.8 7.5 7.2c0 1 .3 1.7.6 2.9.4 1.5.9 3.5.9 6.4 0 1 .4 1.5.9 1.5s.8-.5.9-1.4c.2-1 .6-1.5 1.2-1.5s1 .5 1.2 1.5c.1.9.5 1.4.9 1.4s.9-.5.9-1.5c0-2.9.5-4.9.9-6.4.3-1.2.6-1.9.6-2.9C16.5 4.8 14.5 3 12 3z"/></svg>',
    gimnasio: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="10" width="3.5" height="4" rx="1"/><rect x="18.5" y="10" width="3.5" height="4" rx="1"/><rect x="7.5" y="8" width="2" height="8" rx="1"/><rect x="14.5" y="8" width="2" height="8" rx="1"/><path d="M9.5 12h5"/></svg>',
    restaurante: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M7 2v7a2 2 0 0 0 4 0V2M9 2v20"/><path d="M17 2c-1.4 0-2.5 1.8-2.5 4.5S15.6 11 17 11v11"/></svg>',
    barberia: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="6" cy="6" r="2.5"/><circle cx="6" cy="18" r="2.5"/><path d="M8.5 8.5L19 19M8.5 15.5L19 5"/></svg>',
    clinica: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M12 8v8M8 12h8"/></svg>',
    cafeteria_panaderia: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 8h13v6a5 5 0 0 1-5 5H9a5 5 0 0 1-5-5V8z"/><path d="M17 9h1.5a2.5 2.5 0 0 1 0 5H17"/><path d="M8 2c0 1-1 1-1 2s1 1 1 2M12 2c0 1-1 1-1 2s1 1 1 2"/></svg>',
    tienda: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M6 8h12l-1 12a2 2 0 0 1-2 2H9a2 2 0 0 1-2-2L6 8z"/><path d="M9 8V6a3 3 0 0 1 6 0v2"/></svg>',
    spa: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 2c4 3.2 7 7.5 7 11.2A7 7 0 0 1 5 13.2C5 9.5 8 5.2 12 2z"/></svg>',
    inmobiliaria: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 11l9-8 9 8"/><path d="M5 10v10h14V10"/><path d="M10 20v-6h4v6"/></svg>',
    coach: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1" fill="currentColor" stroke="none"/></svg>',
    padel: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="6" y="2" width="10" height="13" rx="5"/><circle cx="11" cy="8.5" r="0.1"/><path d="M11 15v3M8 21h6"/><circle cx="19" cy="19" r="2.2"/></svg>',
    pediatria: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M9 14.5a4 4 0 0 0 6 0M9 10h.01M15 10h.01M12 3c-1.5 1-1.5 3 0 3.5"/></svg>',
    nutricion: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 7c-2-2-7-1.5-7 4.5C5 16 8 21 10 21c1 0 1.3-.6 2-.6s1 .6 2 .6c2 0 5-5 5-9.5C19 5.5 14 5 12 7z"/><path d="M12 7c0-2 1-4 3-4.5"/></svg>',
    sandbox: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.9l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.9-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1-1.6 1.7 1.7 0 0 0-1.9.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.9 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.6-1 1.7 1.7 0 0 0-.3-1.9l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.9.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.9-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.9V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/></svg>'
  };

  var VERTICAL_BLURBS = {
    veterinaria: "Citas y consultas para mascotas.",
    estetica: "Estética y salón de belleza — citas de servicio.",
    dentista: "Citas dentales, tratamientos y seguros.",
    gimnasio: "Membresías, clases y horarios.",
    restaurante: "Reservación de mesa y menú.",
    barberia: "Citas de corte y barba.",
    clinica: "Citas médicas, especialidades y doctores.",
    cafeteria_panaderia: "Menú y pedidos — sin agenda.",
    tienda: "Productos, precios y políticas — sin agenda.",
    spa: "Tratamientos, paquetes y citas.",
    inmobiliaria: "Zonas, tipos de propiedad y visitas.",
    coach: "Sesiones, metodología y precios.",
    padel: "Convocatorias de Retas Americanas por grupo de Telegram, cupo y lista de espera.",
    pediatria: "Consultas, vacunas y control de niño sano.",
    nutricion: "Consultas, planes y seguimiento semanal.",
    sandbox: "Genérico, sin KB ni handoff (pruebas)."
  };

  var selectedVerticalId = null;
  var VERTICAL_KB_SCHEMAS = {};
  // Agencia (preguntas mínimas de alta): qué preguntar además de KB/canal se
  // deriva de toolsEnabled, NO de un campo nuevo por giro — así agregar un
  // giro nuevo no requiere tocar esta lógica (D6, cero cambios al core).
  var VERTICAL_TOOLS = {};

  function updateVerticalKbHint() {
    var hint = document.getElementById("verticalKbHint");
    var kb = VERTICAL_KB_SCHEMAS[selectedVerticalId] || [];
    hint.textContent = kb.length ? ("Documentos de KB sugeridos para subir después: " + kb.join(", ") + ".") : "";
  }

  function updateOnboardingExtras() {
    var tools = VERTICAL_TOOLS[selectedVerticalId] || [];
    var staffGroup = document.getElementById("tenantStaffGroup");
    staffGroup.style.display = tools.indexOf("bookAppointment") !== -1 ? "block" : "none";
    var catalogHint = document.getElementById("tenantCatalogHint");
    if (tools.indexOf("searchCatalog") !== -1) {
      catalogHint.style.display = "block";
      catalogHint.textContent = "Este giro usa catálogo con fotos — se carga después desde la consola del cliente (pestaña Catálogo).";
    } else {
      catalogHint.style.display = "none";
    }
    // Backlog de Agencia (ronda de canchas + parejas): padel es especial —
    // no se deriva de toolsEnabled (sus 3 tools de torneo no lo delatan),
    // así que se especifica el giro directo, mismo criterio documentado
    // en el comentario de arriba de VERTICAL_TOOLS.
    document.getElementById("tenantPadelModeGroup").style.display = selectedVerticalId === "padel" ? "block" : "none";
  }

  var showAllVerticals = false;
  document.getElementById("verticalToggle").addEventListener("click", function () {
    showAllVerticals = !showAllVerticals;
    loadVerticals();
  });

  function connectorCard(iconSvg, name, selected, extra) {
    var card = el("button", "connector-card" + (selected ? " selected" : ""));
    card.type = "button";
    card.setAttribute("aria-pressed", String(selected));
    var icon = el("span", "connector-icon");
    icon.innerHTML = iconSvg;
    var text = el("span", "connector-text");
    text.append(el("span", "connector-name", name), extra);
    card.append(icon, text);
    return card;
  }

  function renderVerticalGrid(verticals) {
    document.getElementById("verticalToggle").textContent = showAllVerticals ? "Ver solo mis giros principales" : "Ver otros giros";
    var grid = document.getElementById("verticalGrid");
    grid.innerHTML = "";
    verticals.forEach(function (v) {
      if (v.verticalId === "sandbox") return; // interno, no es un giro real para onboarding
      VERTICAL_KB_SCHEMAS[v.verticalId] = v.kbSchema || [];
      VERTICAL_TOOLS[v.verticalId] = v.toolsEnabled || [];
      if (!v.focus && !showAllVerticals) return;
      var card = connectorCard(VERTICAL_ICONS[v.verticalId] || VERTICAL_ICONS.sandbox, v.displayName, v.verticalId === selectedVerticalId, el("span", "connector-status", VERTICAL_BLURBS[v.verticalId] || ""));
      card.addEventListener("click", function () {
        selectedVerticalId = v.verticalId;
        renderVerticalGrid(verticals);
        updateVerticalKbHint();
        updateOnboardingExtras();
      });
      grid.appendChild(card);
    });
  }

  function loadVerticals() {
    return api("/verticals").then(function (data) {
      if (!selectedVerticalId && data.verticals.some(function (v) { return v.verticalId !== "sandbox"; })) {
        selectedVerticalId = data.verticals.filter(function (v) { return v.verticalId !== "sandbox"; })[0].verticalId;
      }
      data.verticals.forEach(function (v) { VERTICAL_NAMES[v.verticalId] = v.displayName.split(/ [/(]/)[0]; });
      renderBots();
      renderVerticalGrid(data.verticals);
      updateVerticalKbHint();
      updateOnboardingExtras();
    });
  }

  function loadHandoffs() {
    return api("/handoffs?open=true").then(function (data) {
      var tbody = document.querySelector("#handoffsTable tbody");
      tbody.innerHTML = "";
      document.getElementById("handoffsEmpty").style.display = data.handoffs.length ? "none" : "block";
      data.handoffs.forEach(function (h) {
        var tr = document.createElement("tr");
        var td = document.createElement("td");
        var btn = document.createElement("button");
        btn.className = "secondary";
        btn.textContent = "Resolver";
        btn.onclick = function () {
          api("/handoffs/" + h.id + "/resolve", { method: "POST" }).then(loadHandoffs);
        };
        tr.innerHTML = "<td>" + h.tenant_id + "</td><td>" + h.channel + "</td><td>" + h.chat_id + "</td><td>" +
          h.reason + "</td><td>" + h.created_at + "</td>";
        td.appendChild(btn);
        tr.appendChild(td);
        tbody.appendChild(tr);
      });
    });
  }

  function formatUsd(n) {
    return "$" + n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 4 });
  }

  // Agencia ("widgets de costo real en /admin"): todo lo que se muestra
  // aquí sale de GET /usage, que a su vez calcula sobre uso real
  // (usage_log) — nunca un número decorativo. "Estimado" en el copy es a
  // propósito: no es el número exacto de la factura de OpenAI.
  function loadUsage() {
    return api("/usage").then(function (data) {
      var metricsEl = document.getElementById("usageCostMetrics");
      metricsEl.innerHTML = "";
      metricsEl.appendChild(metricTile(formatUsd(data.totalEstimatedCostUsdThisMonth), "Estimado este mes"));
      metricsEl.appendChild(metricTile(formatUsd(data.totalEstimatedCostUsd), "Estimado total (histórico)"));

      var tbody = document.querySelector("#usageTable tbody");
      tbody.innerHTML = "";
      document.getElementById("usageEmpty").style.display = data.usage.length ? "none" : "block";
      data.usage.forEach(function (u) {
        var tr = document.createElement("tr");
        var detail = u.breakdown.map(function (b) {
          var extra = b.audioSeconds ? Math.round(b.audioSeconds) + "s audio" : b.promptTokens + "/" + b.completionTokens + " tok";
          return b.model + " (" + b.requests + "x, " + extra + ", " + formatUsd(b.estimatedCostUsd) + ")";
        }).join("; ");
        tr.innerHTML = "<td>" + u.tenant_id + "</td><td>" + u.requests + "</td><td>" +
          u.prompt_tokens + "</td><td>" + u.completion_tokens + "</td><td>" + formatUsd(u.estimatedCostUsd) + "</td>" +
          "<td class='mono' style='font-size:0.72rem;color:var(--text-muted)'>" + detail + "</td>";
        tbody.appendChild(tr);
      });
    });
  }

  // Agencia ("widgets de costo real en /admin", parte Cloudflare): igual
  // que loadUsage(), pero sobre GET /cloudflare-usage — si el token de
  // Cloudflare no está configurado o falla la consulta, se muestra el
  // mensaje de "no disponible" en vez de un número inventado.
  function loadCloudflareUsage() {
    return api("/cloudflare-usage").then(function (data) {
      var metricsEl = document.getElementById("cloudflareCostMetrics");
      metricsEl.innerHTML = "";
      metricsEl.appendChild(metricTile(formatUsd(data.totalEstimatedCostUsd), "Estimado este mes"));

      var tbody = document.querySelector("#cloudflareUsageTable tbody");
      tbody.innerHTML = "";
      document.getElementById("cloudflareUsageEmpty").style.display = "none";
      data.lines.forEach(function (l) {
        var tr = document.createElement("tr");
        tr.innerHTML = "<td>" + l.label + "</td><td>" + l.usage.toLocaleString("en-US") + " " + l.unit + "</td><td>" + formatUsd(l.estimatedCostUsd) + "</td>";
        tbody.appendChild(tr);
      });
    }).catch(function () {
      document.getElementById("cloudflareCostMetrics").innerHTML = "";
      document.querySelector("#cloudflareUsageTable tbody").innerHTML = "";
      document.getElementById("cloudflareUsageEmpty").style.display = "block";
    });
  }

  function loadAll() {
    loadVerticals().then(loadTenants).catch(function () {});
    loadHandoffs().catch(function () {});
    if (isAdmin()) {
      loadUsage().catch(function () {});
      loadCloudflareUsage();
      loadTeam().catch(function () {});
      loadPlatformSettings().catch(function () {});
      loadBacklog().catch(function () {});
    }
  }

  // Agencia (conectores, autoservicio real): App ID/Secret/Verify Token de
  // Meta se editan aquí — Oscar pidió explícitamente no depender de que
  // Claude los configure vía wrangler cada vez que arranca un canal nuevo.
  function loadPlatformSettings() {
    document.getElementById("platformOauthUrl").value = window.location.origin + "/oauth/facebook/callback";
    document.getElementById("platformWebhookUrl").value = window.location.origin + "/webhook/meta";
    return api("/platform-settings").then(function (data) {
      document.getElementById("platformVerifyToken").value = data.metaVerifyToken || "";
      document.getElementById("platformMetaAppId").value = data.metaAppId || "";
      document.getElementById("platformMetaAppSecret").value = data.metaAppSecret || "";
      document.getElementById("platformWhatsappConfigId").value = data.metaWhatsappConfigId || "";
      document.getElementById("platformPagesConfigId").value = data.metaPagesConfigId || "";
      document.getElementById("kapsoApiKey").placeholder = data.kapsoReady ? "Guardada. Pega otra para cambiarla" : "Pega tu llave";
    }).then(function () {
      document.getElementById("waQrPlatformIcon").innerHTML = window.RadIcons.whatsapp_qr;
      window.RadWaQr.platform(document.getElementById("waQrPlatform"), { api: api });
    });
  }

  document.getElementById("kapsoForm").addEventListener("submit", function (e) {
    e.preventDefault();
    var input = document.getElementById("kapsoApiKey");
    var msgEl = document.getElementById("kapsoMsg");
    msgEl.className = "";
    msgEl.textContent = "Probando la llave…";
    api("/platform-settings/kapso", { method: "PUT", body: JSON.stringify({ apiKey: input.value }) })
      .then(function () {
        input.value = "";
        input.placeholder = "Guardada. Pega otra para cambiarla";
        msgEl.className = "success-msg";
        msgEl.textContent = "Kapso aceptó la llave. Ya puedes crear enlaces de WhatsApp.";
      })
      .catch(function (err) { msgEl.className = "error"; msgEl.textContent = err.message; });
  });

  document.getElementById("copyWebhookUrlBtn").addEventListener("click", function () {
    var input = document.getElementById("platformWebhookUrl");
    navigator.clipboard.writeText(input.value).then(function () {
      var btn = document.getElementById("copyWebhookUrlBtn");
      btn.textContent = "¡Copiado!";
      setTimeout(function () { btn.textContent = "Copiar"; }, 1500);
    });
  });

  document.getElementById("generateVerifyTokenBtn").addEventListener("click", function () {
    // Solo lo llena en el input — no se guarda hasta que se aprieta
    // "Guardar", para no invalidar por accidente el que ya está pegado
    // en el Webhook de Meta si el operador solo quería ver cómo se ve.
    var token = "rad-" + Array.from(crypto.getRandomValues(new Uint8Array(18))).map(function (b) { return b.toString(16).padStart(2, "0"); }).join("");
    document.getElementById("platformVerifyToken").value = token;
  });

  document.getElementById("platformSettingsForm").addEventListener("submit", function (e) {
    e.preventDefault();
    var body = {
      metaVerifyToken: document.getElementById("platformVerifyToken").value,
      metaAppId: document.getElementById("platformMetaAppId").value,
      metaAppSecret: document.getElementById("platformMetaAppSecret").value,
      metaWhatsappConfigId: document.getElementById("platformWhatsappConfigId").value.trim(),
      metaPagesConfigId: document.getElementById("platformPagesConfigId").value.trim(),
    };
    var msgEl = document.getElementById("platformSettingsMsg");
    api("/platform-settings", { method: "PUT", body: JSON.stringify(body) })
      .then(function () { msgEl.className = "success-msg"; msgEl.textContent = "Guardado."; })
      .catch(function (err) { msgEl.className = "error"; msgEl.textContent = err.message; });
  });

  // Backlog de Agencia: tablero Kanban de modificaciones pendientes a
  // Radamantis mismo — arrastrar una tarjeta entre columnas cambia su
  // status (PUT /backlog/:id). Drag-and-drop nativo del navegador (HTML5
  // DnD API), sin librería — mismo criterio "vanilla JS" de todo el panel.
  var KANBAN_COLUMN_IDS = {
    pendiente: "kanbanCardsPendiente", aprobado: "kanbanCardsAprobado", en_espera: "kanbanCardsEnEspera",
    en_progreso: "kanbanCardsEnProgreso", test: "kanbanCardsTest", terminada: "kanbanCardsTerminada",
  };
  var KANBAN_COUNT_IDS = {
    pendiente: "kanbanCountPendiente", aprobado: "kanbanCountAprobado", en_espera: "kanbanCountEnEspera",
    en_progreso: "kanbanCountEnProgreso", test: "kanbanCountTest", terminada: "kanbanCountTerminada",
  };

  function loadBacklog() {
    return api("/backlog").then(function (data) {
      Object.keys(KANBAN_COLUMN_IDS).forEach(function (status) {
        document.getElementById(KANBAN_COLUMN_IDS[status]).innerHTML = "";
      });
      var counts = { pendiente: 0, aprobado: 0, en_espera: 0, en_progreso: 0, test: 0, terminada: 0 };
      data.items.forEach(function (item) {
        var status = KANBAN_COLUMN_IDS[item.status] ? item.status : "pendiente";
        counts[status]++;
        document.getElementById(KANBAN_COLUMN_IDS[status]).appendChild(renderBacklogCard(item));
      });
      Object.keys(KANBAN_COUNT_IDS).forEach(function (status) {
        document.getElementById(KANBAN_COUNT_IDS[status]).textContent = String(counts[status]);
      });
    });
  }

  function renderBacklogCard(item) {
    var card = document.createElement("div");
    card.className = "kanbanCard";
    card.draggable = true;
    card.dataset.id = String(item.id);
    card.addEventListener("dragstart", function () {
      card.classList.add("dragging");
    });
    card.addEventListener("dragend", function () {
      card.classList.remove("dragging");
    });

    var title = document.createElement("div");
    title.className = "kanbanCardTitle";
    title.textContent = item.title;
    card.appendChild(title);

    if (item.description) {
      var desc = document.createElement("div");
      desc.className = "kanbanCardDesc";
      desc.textContent = item.description;
      card.appendChild(desc);
    }

    if (item.resultNotes) {
      var notes = document.createElement("div");
      notes.className = "kanbanCardNotes";
      notes.textContent = item.resultNotes;
      card.appendChild(notes);
    }

    var actions = document.createElement("div");
    actions.className = "kanbanCardActions";
    var editBtn = document.createElement("button");
    editBtn.type = "button";
    editBtn.className = "secondary";
    editBtn.textContent = "Editar";
    editBtn.addEventListener("click", function () {
      var newTitle = prompt("Título:", item.title);
      if (newTitle === null) return;
      var newDesc = prompt("Detalle:", item.description || "");
      if (newDesc === null) return;
      api("/backlog/" + item.id, { method: "PUT", body: JSON.stringify({ title: newTitle, description: newDesc }) }).then(loadBacklog);
    });
    var delBtn = document.createElement("button");
    delBtn.type = "button";
    delBtn.className = "secondary";
    delBtn.textContent = "Borrar";
    delBtn.addEventListener("click", function () {
      if (!confirm('¿Borrar "' + item.title + '"?')) return;
      api("/backlog/" + item.id, { method: "DELETE" }).then(loadBacklog);
    });
    actions.appendChild(editBtn);
    actions.appendChild(delBtn);
    card.appendChild(actions);

    return card;
  }

  document.querySelectorAll(".kanbanColumn").forEach(function (column) {
    column.addEventListener("dragover", function (e) {
      e.preventDefault();
      column.classList.add("dragover");
    });
    column.addEventListener("dragleave", function () {
      column.classList.remove("dragover");
    });
    column.addEventListener("drop", function (e) {
      e.preventDefault();
      column.classList.remove("dragover");
      var dragging = document.querySelector(".kanbanCard.dragging");
      if (!dragging) return;
      var id = dragging.dataset.id;
      var newStatus = column.dataset.status;
      api("/backlog/" + id, { method: "PUT", body: JSON.stringify({ status: newStatus }) }).then(loadBacklog);
    });
  });

  document.getElementById("backlogForm").addEventListener("submit", function (e) {
    e.preventDefault();
    var msgEl = document.getElementById("backlogFormMsg");
    var body = {
      title: document.getElementById("backlogTitleInput").value,
      description: document.getElementById("backlogDescInput").value || null,
    };
    api("/backlog", { method: "POST", body: JSON.stringify(body) })
      .then(function () {
        document.getElementById("backlogForm").reset();
        msgEl.textContent = "";
        loadBacklog();
      })
      .catch(function (err) { msgEl.textContent = err.message; });
  });

  function loadTeam() {
    return api("/admin-users").then(function (data) {
      var tbody = document.querySelector("#teamTable tbody");
      tbody.innerHTML = "";
      document.getElementById("teamEmpty").style.display = data.users.length ? "none" : "block";
      data.users.forEach(function (u) {
        var tr = document.createElement("tr");
        var tdEmail = document.createElement("td");
        tdEmail.textContent = u.email;
        var tdRole = document.createElement("td");
        tdRole.textContent = u.role;
        var tdCreated = document.createElement("td");
        tdCreated.textContent = u.createdAt;
        var tdDelete = document.createElement("td");
        var delBtn = document.createElement("button");
        delBtn.className = "secondary";
        delBtn.textContent = "Quitar acceso";
        delBtn.onclick = function () {
          if (!confirm("¿Quitar el acceso de " + u.email + "?")) return;
          api("/admin-users/" + u.id, { method: "DELETE" }).then(loadTeam);
        };
        tdDelete.appendChild(delBtn);
        tr.appendChild(tdEmail);
        tr.appendChild(tdRole);
        tr.appendChild(tdCreated);
        tr.appendChild(tdDelete);
        tbody.appendChild(tr);
      });
    });
  }

  var currentDetailTenantId = null;
  // Agencia ("ver consola sin cambiar de ventana"): snapshot de lo que
  // había en las llaves de /console ANTES de abrir la vista embebida, para
  // restaurarlo al cerrar — /admin y /console comparten localStorage por
  // ser el mismo origen, así que sin esto una sesión real de Oscar en otra
  // pestaña de /console se perdería silenciosamente.
  var consolePreviewPrevToken = null;
  var consolePreviewPrevTenant = null;
  var DAY_ROWS = [["mon", "Lunes"], ["tue", "Martes"], ["wed", "Miércoles"], ["thu", "Jueves"], ["fri", "Viernes"], ["sat", "Sábado"], ["sun", "Domingo"]];

  function renderBusinessHours(businessHours) {
    var tbody = document.querySelector("#businessHoursTable tbody");
    tbody.innerHTML = "";
    DAY_ROWS.forEach(function (row) {
      var key = row[0];
      var label = row[1];
      var day = businessHours[key];
      var tr = document.createElement("tr");
      var openCheckbox = document.createElement("input");
      openCheckbox.type = "checkbox";
      openCheckbox.checked = !!day;
      openCheckbox.dataset.day = key;
      openCheckbox.className = "bh-open";
      var startInput = document.createElement("input");
      startInput.type = "time";
      startInput.value = day ? day.start : "09:00";
      startInput.dataset.day = key;
      startInput.className = "bh-start";
      var endInput = document.createElement("input");
      endInput.type = "time";
      endInput.value = day ? day.end : "18:00";
      endInput.dataset.day = key;
      endInput.className = "bh-end";

      var tdDay = document.createElement("td");
      tdDay.textContent = label;
      var tdOpen = document.createElement("td");
      tdOpen.appendChild(openCheckbox);
      var tdStart = document.createElement("td");
      tdStart.appendChild(startInput);
      var tdEnd = document.createElement("td");
      tdEnd.appendChild(endInput);
      tr.appendChild(tdDay);
      tr.appendChild(tdOpen);
      tr.appendChild(tdStart);
      tr.appendChild(tdEnd);
      tbody.appendChild(tr);
    });
  }

  function readBusinessHoursFromForm() {
    var result = {};
    DAY_ROWS.forEach(function (row) {
      var key = row[0];
      var openBox = document.querySelector(".bh-open[data-day='" + key + "']");
      var startInput = document.querySelector(".bh-start[data-day='" + key + "']");
      var endInput = document.querySelector(".bh-end[data-day='" + key + "']");
      result[key] = openBox.checked ? { start: startInput.value, end: endInput.value } : null;
    });
    return result;
  }

  function metricTile(value, label) {
    var div = document.createElement("div");
    div.className = "metric";
    div.innerHTML = "<div class='value'>" + value + "</div><div class='label'>" + label + "</div>";
    return div;
  }

  function openTenantDetail(tenantId) {
    if (tenantId !== currentDetailTenantId) showPane("resumen");
    currentDetailTenantId = tenantId;
    return api("/tenants/" + tenantId).then(function (data) {
      var t = data.tenant;
      document.getElementById("detailTitle").textContent = t.name;
      document.getElementById("detailCrumb").textContent = t.id;
      document.getElementById("detailVertical").textContent = verticalName(t.vertical_id);
      document.getElementById("detailState").replaceChildren(stateBadge(botStatus(t.metrics.status === "necesita_atencion" ? 1 : 0, t.channels.length)));

      var metricsEl = document.getElementById("detailMetrics");
      metricsEl.innerHTML = "";
      metricsEl.appendChild(metricTile(t.metrics.messagesIn, "Mensajes entrantes"));
      metricsEl.appendChild(metricTile(t.metrics.messagesOut, "Mensajes salientes"));
      metricsEl.appendChild(metricTile(t.metrics.conversations, "Conversaciones"));
      metricsEl.appendChild(metricTile(t.channels.length, "Canales conectados"));

      var channelsList = document.getElementById("channelsList");
      channelsList.innerHTML = "";
      document.getElementById("channelUpdateError").textContent = "";
      if (t.channels.length === 0) {
        channelsList.innerHTML = "<p class='empty'>Sin canales vinculados.</p>";
      }
      t.channels.forEach(function (ch) {
        var row = document.createElement("form");
        row.style.marginBottom = "6px";
        var icon = document.createElement("span");
        icon.className = "channel-row-icon";
        icon.innerHTML = CHANNEL_ICONS[ch.channel] || "";
        var label = document.createElement("span");
        label.className = "bot-badge";
        label.textContent = (CHANNEL_CONFIG[ch.channel] || {}).name || ch.channel;
        // Facebook/Instagram necesitan mostrar también el routeKey (Page ID
        // / Instagram Business Account ID) — sirve para resolver el tenant
        // en el webhook COMPARTIDO de Meta, no es el token en sí.
        var routeKeyInput = null;
        // Facebook/Instagram se conectan por OAuth ahora (CHANNEL_CONFIG ya
        // no lista routeKey como campo manual), pero su route_key real
        // (Page ID / Instagram Business Account ID) sigue viviendo en la
        // fila — mostrarlo aquí sirve para inspeccionar/corregir a mano.
        var hasRouteKey = ch.channel === "facebook" || ch.channel === "instagram";
        if (hasRouteKey) {
          routeKeyInput = document.createElement("input");
          routeKeyInput.type = "text";
          routeKeyInput.value = ch.route_key || "";
          routeKeyInput.placeholder = "Page ID / IG Business Account ID";
          routeKeyInput.style.flex = "1";
          routeKeyInput.disabled = !isAdmin();
        }
        var tokenInput = document.createElement("input");
        tokenInput.type = ch.external_id_masked ? "password" : "text";
        tokenInput.style.flex = "1";
        // El servidor solo manda el final del token (es secreto): el campo
        // queda vacío y sirve para pegar uno nuevo.
        if (ch.external_id_masked) {
          tokenInput.value = "";
          tokenInput.autocomplete = "off";
          tokenInput.placeholder = ch.external_id ? "Guardado (termina en " + ch.external_id.slice(1) + "). Pega uno nuevo para cambiarlo" : "Guardado. Pega uno nuevo para cambiarlo";
        } else {
          tokenInput.value = ch.external_id;
        }
        // Rotar el token es solo-admin en el servidor (requireAdmin) — para
        // un operador el input queda de solo lectura, sin botón, en vez de
        // dejarlo enviar y recibir un 403.
        tokenInput.disabled = !isAdmin();
        row.appendChild(icon);
        row.appendChild(label);
        if (ch.channel === "whatsapp" && ch.external_id.indexOf("|kapso|") > 0) {
          row.appendChild(el("span", null, "Conectado por Kapso, número " + ch.route_key));
          channelsList.appendChild(row);
          return;
        }
        if (routeKeyInput) row.appendChild(routeKeyInput);
        row.appendChild(tokenInput);
        // La línea por QR la maneja el gateway: no hay token que pegar.
        if (ch.channel === "whatsapp_qr") { tokenInput.style.display = "none"; channelsList.appendChild(row); return; }
        if (!isAdmin()) { channelsList.appendChild(row); return; }
        if (ch.external_id_masked) {
          var revealBtn = document.createElement("button");
          revealBtn.type = "button";
          revealBtn.className = "secondary";
          revealBtn.textContent = "Mostrar";
          revealBtn.onclick = function () {
            if (tokenInput.type === "text") {
              tokenInput.type = "password";
              revealBtn.textContent = "Mostrar";
              return;
            }
            var reveal = function () { tokenInput.type = "text"; revealBtn.textContent = "Ocultar"; };
            if (tokenInput.value) { reveal(); return; }
            revealBtn.disabled = true;
            api("/tenants/" + tenantId + "/channels/" + ch.channel + "/secret")
              .then(function (data) { tokenInput.value = data.externalId; reveal(); })
              .catch(function (err) { var m = document.getElementById("channelUpdateError"); m.className = "error"; m.textContent = err.message; })
              .then(function () { revealBtn.disabled = false; });
          };
          row.appendChild(revealBtn);
        }
        var updateBtn = document.createElement("button");
        updateBtn.type = "submit";
        updateBtn.className = "secondary";
        updateBtn.textContent = "Actualizar token";
        row.appendChild(updateBtn);
        row.addEventListener("submit", function (e) {
          e.preventDefault();
          var msgEl = document.getElementById("channelUpdateError");
          if (!tokenInput.value.trim()) { msgEl.className = "error"; msgEl.textContent = "Pega el token nuevo antes de actualizar."; return; }
          var putBody = { externalId: tokenInput.value };
          if (routeKeyInput) putBody.routeKey = routeKeyInput.value;
          api("/tenants/" + tenantId + "/channels/" + ch.channel, {
            method: "PUT",
            body: JSON.stringify(putBody),
          })
            .then(function (data) {
              if (data.webhookRegistered) {
                msgEl.className = "success-msg";
                msgEl.textContent = "Token actualizado y webhook re-registrado.";
              } else if (data.webhookError) {
                msgEl.className = "error";
                msgEl.textContent = "Token guardado, pero el webhook falló: " + data.webhookError;
              } else {
                msgEl.className = "success-msg";
                msgEl.textContent = "Token actualizado.";
              }
            })
            .catch(function (err) { msgEl.className = "error"; msgEl.textContent = err.message; });
        });
        if (ch.channel === "web") {
          var snippetBtn = document.createElement("button");
          snippetBtn.type = "button";
          snippetBtn.className = "secondary";
          snippetBtn.textContent = "Copiar snippet";
          snippetBtn.onclick = function () {
            var snippet = '<script src="' + window.location.origin + '/widget.js" data-tenant="' + tenantId + '"><\\/script>';
            navigator.clipboard.writeText(snippet).then(function () {
              snippetBtn.textContent = "¡Copiado!";
              setTimeout(function () { snippetBtn.textContent = "Copiar snippet"; }, 1500);
            });
          };
          row.appendChild(snippetBtn);
        }
        channelsList.appendChild(row);
      });

      document.getElementById("settingsTone").value = t.settings.tone;
      document.getElementById("settingsLanguage").value = t.settings.language;
      document.getElementById("settingsCurrency").value = t.settings.currency;
      document.getElementById("settingsTimezone").value = t.settings.timezone;
      renderBusinessHours(t.settings.businessHours);
      document.getElementById("settingsPromptOverride").value = t.settings.promptOverride || "";
      document.getElementById("settingsError").textContent = "";
      document.getElementById("settingsError").className = "";

      document.getElementById("tenantCreateSection").style.display = "none";
      document.getElementById("botsListView").style.display = "none";
      document.getElementById("botsTopbar").style.display = "none";
      document.getElementById("tenantDetail").style.display = "block";
      window.scrollTo(0, 0);
      loadCalendarStatus(tenantId);
      loadFlow(tenantId);
      selectedChannel = "telegram";
      connectedChannels = t.channels.map(function (ch) { return ch.channel; });
      renderConnectorGrid();
      renderChannelFields();
      document.getElementById("channelError").textContent = "";
      document.getElementById("deleteTenantIdLabel").textContent = tenantId;
      document.getElementById("deleteTenantConfirm").style.display = "none";
      document.getElementById("deleteTenantConfirmInput").value = "";
      document.getElementById("deleteTenantError").textContent = "";
      document.getElementById("consoleUrlDisplay").value = window.location.origin + "/console";
      document.getElementById("viewConsoleError").textContent = "";
      document.getElementById("newTenantUserForm").reset();
      document.getElementById("newTenantUserMsg").textContent = "";
      loadTenantUsers(tenantId);
    });
  }

  var TOOL_LABELS = {
    handoffHuman: "Pasar a una persona",
    checkAvailability: "Ver horarios",
    bookAppointment: "Agendar cita",
    recordAppointmentFeedback: "Seguimiento de cita",
    searchCatalog: "Buscar en catálogo",
    checkTournamentStatus: "Estado del torneo",
    registerForTournament: "Inscribir al torneo",
    cancelTournamentRegistration: "Cancelar inscripción",
    confirmAttendance: "Confirmar asistencia",
  };

  // Un ícono por tipo de nodo (mismo estilo de línea que el resto del
  // panel: stroke, sin relleno) — nunca los íconos/logos de Forja, son
  // glifos genéricos (avión de papel, chip, base de datos, libro, lupa,
  // persona, calendario, estrella) para cada concepto real de Radamantis.
  var FLOW_ICONS = {
    herramienta: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M14.7 6.3a4 4 0 0 0-5.4 5.2L3 17.8 6.2 21l6.3-6.3a4 4 0 0 0 5.2-5.4l-2.6 2.6-2.4-.6-.6-2.4z"/></svg>',
    canal: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M22 2 11 13"/><path d="M22 2 15 22l-4-9-9-4 20-7z"/></svg>',
    agente: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="8" width="16" height="11" rx="3"/><path d="M12 8V4"/><circle cx="12" cy="3" r="1.1" fill="currentColor" stroke="none"/><circle cx="9" cy="13.5" r="1.2" fill="currentColor" stroke="none"/><circle cx="15" cy="13.5" r="1.2" fill="currentColor" stroke="none"/></svg>',
    respuesta: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 5h16v11H8l-4 4V5z"/></svg>',
    modelo: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="6" y="6" width="12" height="12" rx="2"/><path d="M6 10H3M6 14H3M18 10h3M18 14h3M10 6V3M14 6V3M10 18v3M14 18v3"/></svg>',
    memoria: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><ellipse cx="12" cy="5" rx="8" ry="3"/><path d="M4 5v14c0 1.66 3.58 3 8 3s8-1.34 8-3V5"/><path d="M4 12c0 1.66 3.58 3 8 3s8-1.34 8-3"/></svg>',
    conocimiento: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"/></svg>',
    searchKb: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="7"/><path d="M21 21l-4.35-4.35"/></svg>',
    handoffHuman: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="8" r="3.2"/><path d="M5 20c0-3.5 3-6 7-6s7 2.5 7 6"/></svg>',
    checkAvailability: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/></svg>',
    bookAppointment: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4M12 14v4M10 16h4"/></svg>',
    recordAppointmentFeedback: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 2l3.09 6.26L22 9.27l-5 4.87L18.18 21 12 17.77 5.82 21 7 14.14l-5-4.87 6.91-1.01L12 2z"/></svg>',
  };

  // status: "ok" (verde, pulsa) | "necesita_atencion" (ámbar) | "error"
  // (rojo, pulsa) | null (sin LED — no hay una condición real que medir
  // para ese nodo, ej. Modelo/Memoria son configuración fija).
  function flowNode(iconKey, title, detailLines, opts) {
    opts = opts || {};
    var node = document.createElement("div");
    node.className = "flow-node" + (opts.main ? " flow-node-main" : "") + (opts.off ? " flow-node-off" : "");
    var titleEl = document.createElement("div");
    titleEl.className = "flow-node-title";
    var iconWrap = document.createElement("span");
    iconWrap.className = "flow-node-icon";
    iconWrap.innerHTML = FLOW_ICONS[iconKey] || FLOW_ICONS.herramienta;
    titleEl.appendChild(iconWrap);
    var titleText = document.createElement("span");
    titleText.textContent = title;
    titleEl.appendChild(titleText);
    if (opts.status) {
      var dot = document.createElement("span");
      dot.className = "status-dot " + opts.status;
      titleEl.appendChild(dot);
    }
    node.appendChild(titleEl);
    detailLines.forEach(function (line) {
      var d = document.createElement("div");
      d.className = "flow-node-detail";
      d.textContent = line;
      node.appendChild(d);
    });
    return node;
  }

  // Dibuja las líneas del canvas (estilo n8n, animadas) DESPUÉS de que los
  // nodos ya están en el DOM — mide posiciones reales con
  // getBoundingClientRect en vez de coordenadas fijas, así se acomoda
  // solo sin importar cuántas tools tenga habilitadas cada tenant.
  function drawFlowConnectors(canvasEl, svgEl, connections) {
    var origin = canvasEl.getBoundingClientRect();
    svgEl.setAttribute("width", canvasEl.scrollWidth);
    svgEl.setAttribute("height", canvasEl.scrollHeight);
    svgEl.innerHTML = "<defs>" + ["solid", "dashed"].map(function (style) {
      return "<marker id='flowArrow-" + style + "' viewBox='0 0 10 10' refX='9' refY='5' markerWidth='9' markerHeight='9' markerUnits='userSpaceOnUse' orient='auto'><path class='flow-arrow-" + style + "' d='M0 0L10 5L0 10z'/></marker>";
    }).join("") + "</defs>";
    // Las salidas verticales se reparten a lo ancho del nodo de origen para
    // que las curvas no nazcan todas del mismo punto.
    var vertical = connections.filter(function (c) { return c.direction === "vertical"; });
    connections.forEach(function (conn) {
      var from = conn.from.getBoundingClientRect();
      var to = conn.to.getBoundingClientRect();
      var x1, y1, x2, y2, d;
      if (conn.direction === "horizontal") {
        x1 = from.right - origin.left; y1 = from.top - origin.top + from.height / 2;
        x2 = to.left - origin.left - 3; y2 = to.top - origin.top + to.height / 2;
        var midX = (x1 + x2) / 2;
        d = "M" + x1 + " " + y1 + " C" + midX + " " + y1 + " " + midX + " " + y2 + " " + x2 + " " + y2;
      } else {
        var share = (vertical.indexOf(conn) + 1) / (vertical.length + 1);
        x1 = from.left - origin.left + from.width * share; y1 = from.bottom - origin.top;
        x2 = to.left - origin.left + to.width / 2; y2 = to.top - origin.top - 3;
        var midY = (y1 + y2) / 2;
        d = "M" + x1 + " " + y1 + " C" + x1 + " " + midY + " " + x2 + " " + midY + " " + x2 + " " + y2;
      }
      var path = document.createElementNS("http://www.w3.org/2000/svg", "path");
      path.setAttribute("d", d);
      path.setAttribute("class", "flow-line flow-line-" + conn.style);
      path.setAttribute("marker-end", "url(#flowArrow-" + conn.style + ")");
      svgEl.appendChild(path);
    });
  }

  // Agencia ("Flujo"): canvas tipo n8n con los nodos REALES de Radamantis
  // (nunca los de Forja) — cada dato viene de GET /tenants/:id/flow, nada
  // decorativo ni inventado. 0 llamadas significa "no se ha usado todavía",
  // no "no existe". El LED de cada nodo refleja una condición real
  // verificable (canal conectado, KB con documentos, calendario
  // conectado) — nunca un estado inventado o siempre-verde.
  function loadFlow(tenantId) {
    var canvas = document.getElementById("flowCanvas");
    var svg = document.getElementById("flowConnectors");
    var mainRow = document.getElementById("flowMainRow");
    var resourceRow = document.getElementById("flowResourceRow");
    mainRow.innerHTML = "";
    resourceRow.innerHTML = "";
    svg.innerHTML = "";
    redrawFlow = null;

    api("/tenants/" + tenantId + "/flow").then(function (f) {
      var channelLabel = f.channels.length ? f.channels.map(function (c) { return c.channel; }).join(", ") : "sin canal";
      var canalNode = flowNode("canal", "Canal", [channelLabel, f.conversationCount + " conversaciones"], {
        off: f.channels.length === 0,
        status: f.channels.length === 0 ? "error" : f.recentActivity ? "ok" : "idle",
      });
      var agenteNode = flowNode("agente", "Agente", ["Durable Object", "1 por conversación"], { main: true, status: f.agentStatus === "necesita_atencion" ? "necesita_atencion" : "ok" });
      var respuestaNode = flowNode("respuesta", "Respuesta", ["se envía por el canal de origen"], { status: "ok" });
      mainRow.appendChild(canalNode);
      mainRow.appendChild(agenteNode);
      mainRow.appendChild(respuestaNode);

      var resourceNodes = [];
      resourceNodes.push(flowNode("modelo", "Modelo", [f.model.provider, f.model.name], { status: "ok" }));
      resourceNodes.push(flowNode("memoria", "Memoria", [f.memory.store, "últimos " + f.memory.windowMessages + " mensajes"], { status: "ok" }));

      if (f.rag.enabled) {
        var ragOff = f.rag.documentCount === 0;
        resourceNodes.push(flowNode("conocimiento", "RAG / Conocimiento", [
          "umbral de relevancia " + f.rag.minRelevanceScore,
          f.rag.documentCount + " documento(s) indexado(s)",
          (f.toolCallCounts30d.searchKb || 0) + " llamadas/30d",
        ], { off: ragOff, status: ragOff ? "error" : "ok" }));
      }

      f.toolsEnabled.forEach(function (toolName) {
        if (toolName === "searchKb") return; // ya mostrado arriba como RAG/Conocimiento
        var isCalendarTool = toolName === "checkAvailability" || toolName === "bookAppointment" || toolName === "recordAppointmentFeedback";
        var off = isCalendarTool && !f.calendarConnected;
        var detail = [(f.toolCallCounts30d[toolName] || 0) + " llamadas/30d"];
        if (off) detail.push("calendario no conectado");
        var toolNode = flowNode(toolName, TOOL_LABELS[toolName] || toolName, detail, { off: off, status: off ? "error" : "ok" });
        toolNode.title = toolName;
        resourceNodes.push(toolNode);
      });

      resourceNodes.forEach(function (n) { resourceRow.appendChild(n); });
      canvas.style.minWidth = Math.max(780, resourceNodes.length * 168 + 30) + "px";

      // Layout ya resuelto por flexbox — ahora sí se puede medir para trazar
      // las líneas reales entre los nodos.
      var connections = [
        { from: canalNode, to: agenteNode, direction: "horizontal", style: "solid" },
        { from: agenteNode, to: respuestaNode, direction: "horizontal", style: "solid" },
      ];
      resourceNodes.forEach(function (n) { connections.push({ from: agenteNode, to: n, direction: "vertical", style: "dashed" }); });
      // Con la pestaña oculta no hay medidas: se dibuja al mostrarla.
      redrawFlow = function () {
        if (!canvas.offsetParent) return;
        drawFlowConnectors(canvas, svg, connections);
        // Con muchas herramientas el lienzo es más ancho que la pantalla: el
        // Agente queda al centro.
        var scroller = document.getElementById("flowScroll");
        scroller.scrollLeft = (scroller.scrollWidth - scroller.clientWidth) / 2;
      };
      redrawFlow();
    }).catch(function (err) {
      mainRow.innerHTML = "";
      var errEl = document.createElement("p");
      errEl.className = "error";
      errEl.textContent = err.message;
      mainRow.appendChild(errEl);
    });
  }

  window.addEventListener("resize", function () {
    if (redrawFlow) redrawFlow();
  });

  function loadCalendarStatus(tenantId) {
    var statusEl = document.getElementById("calendarStatus");
    var errEl = document.getElementById("calendarError");
    errEl.textContent = "";
    statusEl.textContent = "Cargando...";
    api("/tenants/" + tenantId + "/calendar").then(function (data) {
      if (!data.connected) {
        statusEl.innerHTML = "";
        var connectBtn = document.createElement("button");
        connectBtn.textContent = "Conectar Google Calendar";
        connectBtn.onclick = function () {
          api("/tenants/" + tenantId + "/calendar/connect-url").then(function (urlData) {
            window.open(urlData.url, "_blank");
          });
        };
        statusEl.appendChild(connectBtn);
        return;
      }
      statusEl.innerHTML =
        "<span class='status-line'><span class='status-dot ok'></span>Conectado (" + data.provider +
        ", calendario: " + data.calendarId + ", desde " + data.connectedAt + ")</span>";
      var disconnectBtn = document.createElement("button");
      disconnectBtn.className = "secondary";
      disconnectBtn.style.marginLeft = "10px";
      disconnectBtn.textContent = "Desconectar";
      disconnectBtn.onclick = function () {
        api("/tenants/" + tenantId + "/calendar", { method: "DELETE" }).then(function () {
          loadCalendarStatus(tenantId);
        });
      };
      statusEl.appendChild(disconnectBtn);
    }).catch(function (err) { errEl.className = "error"; errEl.textContent = err.message; });
  }

  document.getElementById("closeDetailBtn").addEventListener("click", function () {
    showBotsList();
  });

  // Agencia ("Borrar cliente"): irreversible — exige teclear el id EXACTO
  // del tenant antes de habilitar el botón real, para que un clic
  // accidental nunca alcance a borrar nada. El servidor vuelve a validar
  // esto mismo (confirmId en el body), esta pantalla es solo la primera
  // capa, no la real.
  document.getElementById("deleteTenantOpenBtn").addEventListener("click", function () {
    document.getElementById("deleteTenantConfirm").style.display = "block";
  });

  document.getElementById("deleteTenantCancelBtn").addEventListener("click", function () {
    document.getElementById("deleteTenantConfirm").style.display = "none";
    document.getElementById("deleteTenantConfirmInput").value = "";
    document.getElementById("deleteTenantError").textContent = "";
  });

  document.getElementById("deleteTenantConfirmBtn").addEventListener("click", function () {
    var errEl = document.getElementById("deleteTenantError");
    var typed = document.getElementById("deleteTenantConfirmInput").value;
    if (typed !== currentDetailTenantId) {
      errEl.textContent = "El id no coincide.";
      return;
    }
    api("/tenants/" + currentDetailTenantId, { method: "DELETE", body: JSON.stringify({ confirmId: typed }) })
      .then(function () {
        showBotsList();
        loadTenants();
      })
      .catch(function (err) { errEl.textContent = err.message; });
  });

  // Acceso a la consola del cliente: solo correos; cada quien entra con
  // la cuenta de Google de ese correo.
  function copyToClipboard(value, btn, label) {
    navigator.clipboard.writeText(value).then(function () {
      var original = btn.textContent;
      btn.textContent = "¡Copiado!";
      setTimeout(function () { btn.textContent = label || original; }, 1500);
    });
  }

  function loadTenantUsers(tenantId) {
    return api("/tenants/" + tenantId + "/users").then(function (data) {
      var tbody = document.querySelector("#tenantUsersTable tbody");
      tbody.innerHTML = "";
      data.users.forEach(function (u) {
        var tr = document.createElement("tr");
        [u.email, u.createdAt].forEach(function (text) { var td = document.createElement("td"); td.textContent = text; tr.appendChild(td); });
        var actionsTd = document.createElement("td");
        var removeBtn = document.createElement("button");
        removeBtn.type = "button";
        removeBtn.className = "secondary";
        removeBtn.textContent = "Quitar acceso";
        removeBtn.addEventListener("click", function () {
          if (!confirm("¿Quitar el acceso de " + u.email + " a esta consola?")) return;
          api("/tenants/" + tenantId + "/users/" + u.id, { method: "DELETE" })
            .then(function () { loadTenantUsers(tenantId); })
            .catch(function (err) { var msgEl = document.getElementById("newTenantUserMsg"); msgEl.className = "error"; msgEl.textContent = err.message; });
        });
        actionsTd.appendChild(removeBtn);
        tr.appendChild(actionsTd);
        tbody.appendChild(tr);
      });
      document.getElementById("tenantUsersEmpty").style.display = data.users.length ? "none" : "block";
    });
  }

  document.getElementById("copyConsoleUrlBtn").addEventListener("click", function () {
    copyToClipboard(document.getElementById("consoleUrlDisplay").value, this, "Copiar URL");
  });

  var CLIENT_STORAGE_KEY = "radamantisClientToken";
  var CLIENT_STORAGE_TENANT = "radamantisClientTenant";

  document.getElementById("viewConsoleBtn").addEventListener("click", function () {
    var errEl = document.getElementById("viewConsoleError");
    errEl.textContent = "";
    api("/tenants/" + currentDetailTenantId + "/console-preview-token", { method: "POST" })
      .then(function (data) {
        consolePreviewPrevToken = localStorage.getItem(CLIENT_STORAGE_KEY);
        consolePreviewPrevTenant = localStorage.getItem(CLIENT_STORAGE_TENANT);
        localStorage.setItem(CLIENT_STORAGE_KEY, data.token);
        localStorage.setItem(CLIENT_STORAGE_TENANT, data.tenantId);
        document.getElementById("consolePreviewTenantLabel").textContent = data.tenantId;
        document.getElementById("consolePreviewFrame").src = "/console";
        document.getElementById("consolePreviewOverlay").style.display = "flex";
      })
      .catch(function (err) { errEl.textContent = err.message; });
  });

  document.getElementById("closeConsolePreviewBtn").addEventListener("click", function () {
    document.getElementById("consolePreviewOverlay").style.display = "none";
    document.getElementById("consolePreviewFrame").src = "about:blank";
    // Restaura lo que había antes de abrir la vista embebida — si Oscar
    // tenía una sesión real de /console abierta en otra pestaña, esto
    // evita que un refresh ahí la reemplace silenciosamente por el
    // tenant que acaba de ver aquí.
    if (consolePreviewPrevToken) { localStorage.setItem(CLIENT_STORAGE_KEY, consolePreviewPrevToken); } else { localStorage.removeItem(CLIENT_STORAGE_KEY); }
    if (consolePreviewPrevTenant) { localStorage.setItem(CLIENT_STORAGE_TENANT, consolePreviewPrevTenant); } else { localStorage.removeItem(CLIENT_STORAGE_TENANT); }
  });

  document.getElementById("newTenantUserForm").addEventListener("submit", function (e) {
    e.preventDefault();
    var msgEl = document.getElementById("newTenantUserMsg");
    var body = { email: document.getElementById("newTenantUserEmail").value };
    api("/tenants/" + currentDetailTenantId + "/users", { method: "POST", body: JSON.stringify(body) })
      .then(function () {
        msgEl.className = "success-msg";
        msgEl.textContent = "Listo. Ya puede entrar a la consola con Google usando ese correo.";
        document.getElementById("newTenantUserForm").reset();
        loadTenantUsers(currentDetailTenantId);
      })
      .catch(function (err) { msgEl.className = "error"; msgEl.textContent = err.message; });
  });

  document.getElementById("settingsForm").addEventListener("submit", function (e) {
    e.preventDefault();
    if (!currentDetailTenantId) return;
    var body = {
      tone: document.getElementById("settingsTone").value,
      language: document.getElementById("settingsLanguage").value,
      currency: document.getElementById("settingsCurrency").value,
      timezone: document.getElementById("settingsTimezone").value,
      businessHours: readBusinessHoursFromForm(),
      promptOverride: document.getElementById("settingsPromptOverride").value,
    };
    var msgEl = document.getElementById("settingsError");
    api("/tenants/" + currentDetailTenantId + "/settings", { method: "PUT", body: JSON.stringify(body) })
      .then(function () { msgEl.className = "success-msg"; msgEl.textContent = "Guardado."; })
      .catch(function (err) { msgEl.className = "error"; msgEl.textContent = err.message; });
  });

  document.getElementById("kbForm").addEventListener("submit", function (e) {
    e.preventDefault();
    if (!currentDetailTenantId) return;
    var msgEl = document.getElementById("kbError");
    var docs;
    try {
      docs = JSON.parse(document.getElementById("kbDocsInput").value);
    } catch (parseErr) {
      msgEl.className = "error";
      msgEl.textContent = "JSON inválido: " + parseErr.message;
      return;
    }
    msgEl.className = "";
    msgEl.textContent = "Cargando...";
    api("/tenants/" + currentDetailTenantId + "/kb", { method: "POST", body: JSON.stringify({ docs: docs }) })
      .then(function (data) {
        msgEl.className = "success-msg";
        msgEl.textContent = "Cargados " + data.count + " documentos.";
        document.getElementById("kbDocsInput").value = "";
      })
      .catch(function (err) { msgEl.className = "error"; msgEl.textContent = err.message; });
  });

  document.getElementById("authForm").addEventListener("submit", function (e) {
    e.preventDefault();
    localStorage.setItem(STORAGE_KEY, document.getElementById("adminKeyInput").value);
    localStorage.setItem(STORAGE_ROLE_KEY, "admin");
    api("/tenants").then(showApp).catch(function () { showAuthGate("Key inválida."); });
  });

  document.getElementById("logoutBtn").addEventListener("click", function () {
    localStorage.removeItem(STORAGE_KEY);
    localStorage.removeItem(STORAGE_ROLE_KEY);
    showAuthGate();
  });

  document.getElementById("teamForm").addEventListener("submit", function (e) {
    e.preventDefault();
    var msgEl = document.getElementById("teamError");
    var body = {
      email: document.getElementById("teamEmail").value,
      role: document.getElementById("teamRole").value,
    };
    api("/admin-users", { method: "POST", body: JSON.stringify(body) })
      .then(function () {
        msgEl.className = "success-msg";
        msgEl.textContent = "Miembro agregado.";
        document.getElementById("teamForm").reset();
        loadTeam();
      })
      .catch(function (err) { msgEl.className = "error"; msgEl.textContent = err.message; });
  });

  document.getElementById("tenantChannelChoice").addEventListener("change", function () {
    var valueInput = document.getElementById("tenantChannelValue");
    var choice = this.value;
    if (choice === "telegram") {
      valueInput.style.display = "block";
      valueInput.placeholder = "Token del bot (de BotFather)";
    } else if (choice === "web") {
      valueInput.style.display = "block";
      valueInput.placeholder = "Dominio permitido (ej. misitio.com)";
    } else {
      valueInput.style.display = "none";
      valueInput.value = "";
    }
  });

  // Agencia (preguntas mínimas de alta): en vez de un endpoint nuevo que
  // duplique lógica, el wizard solo ENCADENA llamadas a endpoints que ya
  // existían y ya están probados (crear tenant, guardar settings, vincular
  // canal, guardar staff) — D9, cero lógica nueva del lado del servidor
  // salvo el endpoint de staff que sí faltaba para /admin.
  document.getElementById("tenantForm").addEventListener("submit", function (e) {
    e.preventDefault();
    var errEl = document.getElementById("tenantError");
    if (!selectedVerticalId) { errEl.textContent = "Elige un giro primero."; return; }
    var newTenantId = document.getElementById("tenantId").value;
    var body = {
      id: newTenantId,
      name: document.getElementById("tenantName").value,
      verticalId: selectedVerticalId,
    };
    var kbSuggestion = (VERTICAL_KB_SCHEMAS[selectedVerticalId] || []).join(", ");
    var timezone = document.getElementById("tenantTimezone").value.trim() || "America/Mexico_City";
    var channelChoice = document.getElementById("tenantChannelChoice").value;
    var channelValue = document.getElementById("tenantChannelValue").value.trim();
    var staffMembers = document.getElementById("tenantStaffInput").value
      .split(",").map(function (s) { return s.trim(); }).filter(Boolean);

    api("/tenants", { method: "POST", body: JSON.stringify(body) })
      .then(function () {
        var notes = [];
        var steps = [];

        if (timezone !== "America/Mexico_City") {
          steps.push(
            api("/tenants/" + newTenantId + "/settings", { method: "PUT", body: JSON.stringify({ timezone: timezone }) })
              .then(function () { notes.push("Zona horaria: " + timezone + " ✓"); })
              .catch(function () { notes.push("No se pudo guardar la zona horaria, ajústala en Config."); })
          );
        }

        if (channelChoice && channelValue) {
          steps.push(
            api("/tenants/" + newTenantId + "/channels", { method: "POST", body: JSON.stringify({ channel: channelChoice, externalId: channelValue }) })
              .then(function () { notes.push("Canal " + channelChoice + " vinculado ✓"); })
              .catch(function (err) { notes.push("Canal no vinculado (" + err.message + ") — hazlo en Conectores."); })
          );
        } else {
          notes.push("Canal: pendiente, vincúlalo aquí abajo.");
        }

        if (staffMembers.length > 0) {
          steps.push(
            api("/tenants/" + newTenantId + "/staff-members", { method: "PUT", body: JSON.stringify({ staffMembers: staffMembers }) })
              .then(function () { notes.push("Personal (" + staffMembers.join(", ") + ") ✓"); })
              .catch(function () { notes.push("No se pudo guardar el personal, ajústalo desde su consola (Salud)."); })
          );
        }

        if (selectedVerticalId === "padel") {
          var padelMode = document.getElementById("tenantPadelModeInput").value;
          steps.push(
            api("/tenants/" + newTenantId + "/padel-settings", { method: "PUT", body: JSON.stringify({ defaultRegistrationMode: padelMode }) })
              .then(function () { notes.push("Modalidad por defecto: " + (padelMode === "pareja" ? "torneo de parejas" : "reta americana") + " ✓"); })
              .catch(function () { notes.push("No se pudo guardar la modalidad por defecto, ajústala desde su consola (Torneos → Reglas)."); })
          );
        }

        return Promise.all(steps).then(function () { return notes; });
      })
      .then(function (notes) {
        document.getElementById("tenantForm").reset();
        document.getElementById("tenantChannelValue").style.display = "none";
        updateOnboardingExtras();
        errEl.textContent = "";
        loadTenants();
        // Onboarding: aterriza directo en el detalle del cliente nuevo —
        // los siguientes pasos (Conectores, KB) viven ahí, no en esta vista.
        openTenantDetail(newTenantId).then(function () {
          showPane("conectores");
          var channelMsg = document.getElementById("channelError");
          if (channelMsg) {
            channelMsg.className = "success-msg";
            channelMsg.textContent = "Cliente creado. " + notes.join(" · ") +
              (kbSuggestion ? " · KB sugerido: " + kbSuggestion + "." : ".");
          }
        });
      })
      .catch(function (err) { errEl.textContent = err.message; });
  });

  // Agencia (conectores Facebook/Instagram): íconos REALES de cada
  // producto (Simple Icons, no logos de Forja) — Oscar pidió explícitamente
  // que se pudieran identificar de un vistazo. CHANNEL_CONFIG define los
  // campos que pide cada canal: Telegram/Sitio web necesitan uno solo,
  // Facebook/Instagram necesitan dos (el Page Access Token que se le pasa
  // a ChannelProvider.sendMessage, y un routeKey — Page ID o Instagram
  // Business Account ID — que solo sirve para resolver el tenant cuando
  // llega un evento al webhook COMPARTIDO de Meta, ver src/index.ts).
  var CHANNEL_ICONS = window.RadIcons;

  var CHANNEL_CONFIG = {
    telegram: {
      name: "Telegram",
      fields: [{ key: "externalId", label: "Bot token", placeholder: "token del bot", hint: "El bot token que te da @BotFather en Telegram." }],
    },
    web: {
      name: "Sitio web",
      fields: [{ key: "externalId", label: "Dominio permitido", placeholder: "https://minegocio.com", hint: "El dominio exacto donde vas a poner el widget — es lo único que autoriza las peticiones, debe coincidir exacto." }],
    },
    facebook: {
      name: "Facebook Messenger",
      oauth: true,
      oauthNote: "Selecciona el tenant y conecta con Facebook — detecta tu Página automáticamente (y tu Instagram, si está vinculado a la misma Página).",
      fields: [],
    },
    instagram: {
      name: "Instagram",
      oauth: true,
      oauthNote: "Instagram se conecta con el mismo botón de Facebook — tu cuenta debe estar vinculada a una Página. Si ya conectaste Facebook para este tenant y tu Instagram estaba vinculado, ya quedó conectado también.",
      fields: [],
    },
    // El dueño conecta su propio número con un enlace; escribir los datos a
    // mano queda para cuentas que ya comparten su WABA como socio.
    whatsapp: {
      name: "WhatsApp",
      link: true,
      note:
        "Solo si el cliente ya te agregó como socio en Meta Business Suite (Configuración del negocio, Socios). " +
        "El Phone Number ID y el WABA ID están en WhatsApp Manager; el token es el de tu usuario del sistema.",
      fields: [
        { key: "phoneNumberId", label: "Phone Number ID", placeholder: "1234567890", hint: "El id del número de WhatsApp del cliente, no el número telefónico en sí." },
        { key: "wabaId", label: "WABA ID", placeholder: "9876543210", hint: "El id de su WhatsApp Business Account." },
        { key: "accessToken", label: "Tu System User Access Token", placeholder: "token de tu Business Manager", hint: "El mismo token para todos tus clientes — se genera una sola vez en tu propio Business Manager." },
      ],
    },
    // Prueba no oficial: vincula el teléfono como WhatsApp Web, con el
    // gateway propio (carpeta gateway/). Distinto del enlace oficial de arriba.
    whatsapp_qr: { name: "WhatsApp por QR (prueba)", qr: true, fields: [] },
  };

  var CHANNEL_ORDER = ["telegram", "web", "facebook", "instagram", "whatsapp", "whatsapp_qr"];
  var selectedChannel = "telegram";
  var connectedChannels = []; // del bot abierto

  function renderConnectorGrid() {
    var grid = document.getElementById("connectorGrid");
    grid.innerHTML = "";
    CHANNEL_ORDER.forEach(function (channel) {
      var cfg = CHANNEL_CONFIG[channel];
      var connected = connectedChannels.indexOf(channel) !== -1;
      var card = connectorCard(CHANNEL_ICONS[channel], cfg.name, channel === selectedChannel, connected ? el("span", "state ok", "Activo") : el("span", "connector-status", "Sin conectar"));
      card.addEventListener("click", function () {
        selectedChannel = channel;
        renderConnectorGrid();
        renderChannelFields();
      });
      grid.appendChild(card);
    });
  }

  function renderChannelFields() {
    var container = document.getElementById("channelFieldsContainer");
    container.innerHTML = "";
    var cfg = CHANNEL_CONFIG[selectedChannel];
    var submitBtn = document.querySelector("#channelForm button[type=submit]");

    if (cfg.qr) {
      submitBtn.style.display = "none";
      var qrTenant = currentDetailTenantId;
      window.RadWaQr.connector(container, {
        api: api,
        tenantId: qrTenant,
        isCurrent: function (id) { return id === currentDetailTenantId && selectedChannel === "whatsapp_qr"; },
        onConnected: function () {
          Promise.resolve(openTenantDetail(qrTenant)).then(function () {
            if (qrTenant !== currentDetailTenantId) return;
            selectedChannel = "whatsapp_qr";
            renderConnectorGrid();
            renderChannelFields();
          });
          loadTenants();
        },
      });
      return;
    }

    // Agencia (conectores Facebook/Instagram, autoservicio real): en vez de
    // pedir Page ID/token a mano, un botón abre el login real de Facebook
    // — el callback (index.ts) detecta la Página y el Instagram vinculado
    // solo. Nada que pegar, nada que buscar en el Graph API Explorer.
    if (cfg.oauth) {
      submitBtn.style.display = "none";
      var note = document.createElement("p");
      note.style.cssText = "font-size:0.8rem;color:var(--text-muted);margin:2px 0 8px;flex-basis:100%";
      note.textContent = cfg.oauthNote;
      var connectBtn = document.createElement("button");
      connectBtn.type = "button";
      connectBtn.textContent = "Conectar con Facebook";
      connectBtn.onclick = function () {
        var msgEl = document.getElementById("channelError");
        if (!currentDetailTenantId) { msgEl.className = "error"; msgEl.textContent = "Abre un tenant primero."; return; }
        msgEl.textContent = "";
        api("/tenants/" + currentDetailTenantId + "/channels/meta/connect-url").then(function (data) {
          window.open(data.url, "_blank");
        }).catch(function (err) { msgEl.className = "error"; msgEl.textContent = err.message; });
      };
      container.appendChild(note);
      container.appendChild(connectBtn);
      return;
    }

    if (cfg.link) {
      submitBtn.style.display = "none";
      container.appendChild(connectLinkBox());
      var manual = el("details");
      manual.style.flexBasis = "100%";
      var summary = el("summary", null, "Opción avanzada: escribir los datos de Meta");
      summary.style.cssText = "cursor:pointer;font-size:0.8rem;color:var(--text-muted);margin-top:6px";
      var manualFields = el("div");
      manualFields.style.cssText = "display:flex;gap:8px;flex-wrap:wrap;align-items:flex-end;margin-top:10px";
      manual.append(summary, manualFields);
      container.appendChild(manual);
      container = manualFields;
    } else {
      submitBtn.style.display = "";
    }
    if (cfg.note) {
      var noteEl = document.createElement("p");
      noteEl.style.cssText = "font-size:0.8rem;color:var(--text-muted);margin:2px 0 10px;flex-basis:100%";
      noteEl.textContent = cfg.note;
      container.appendChild(noteEl);
    }
    cfg.fields.forEach(function (field) {
      var group = document.createElement("div");
      group.className = "channel-field-group";
      var label = document.createElement("label");
      label.textContent = field.label;
      var input = document.createElement("input");
      input.dataset.fieldKey = field.key;
      input.placeholder = field.placeholder;
      input.title = field.hint;
      input.required = true;
      group.appendChild(label);
      group.appendChild(input);
      container.appendChild(group);
    });
    if (cfg.link) {
      var manualSubmit = el("button", "secondary", "Vincular con estos datos");
      manualSubmit.type = "submit";
      container.appendChild(manualSubmit);
    }
  }

  // Enlace y QR para que el dueño conecte su WhatsApp desde su teléfono.
  function connectLinkBox() {
    var box = el("div");
    box.style.cssText = "flex-basis:100%;display:grid;gap:12px;justify-items:start";
    var intro = el("p", null, "Mándale un enlace a tu cliente. Lo abre en su teléfono, entra con su Facebook y conecta el número que ya usa, sin darte contraseñas ni datos técnicos.");
    intro.style.cssText = "font-size:0.85rem;color:var(--text-muted);margin:0;max-width:62ch";
    var create = el("button", null, "Crear enlace para mi cliente");
    create.type = "button";
    var out = el("div");
    out.style.cssText = "display:flex;gap:16px;flex-wrap:wrap;align-items:flex-start;width:100%";
    create.onclick = function () {
      var tenantId = currentDetailTenantId;
      var msgEl = document.getElementById("channelError");
      msgEl.textContent = "";
      create.disabled = true;
      api("/tenants/" + encodeURIComponent(tenantId) + "/connect-link", { method: "POST" })
        .then(function (link) {
          if (tenantId === currentDetailTenantId) showConnectLink(out, link);
        })
        .catch(function (err) { msgEl.className = "error"; msgEl.textContent = err.message; })
        .then(function () { create.disabled = false; });
    };
    box.append(intro, create, out);
    return box;
  }

  // Un mensaje para el cliente, con mandar por WhatsApp y copiar.
  function messageActions(title, hint, text) {
    var box = el("div");
    box.style.cssText = "display:grid;gap:6px;justify-items:start";
    var heading = el("strong", null, title);
    heading.style.fontSize = "0.88rem";
    var about = el("span", null, hint);
    about.style.cssText = "font-size:0.8rem;color:var(--text-muted)";
    var actions = el("div");
    actions.style.cssText = "display:flex;gap:8px;flex-wrap:wrap";
    var share = el("button", null, "Mandar por WhatsApp");
    share.type = "button";
    share.onclick = function () { window.open("https://wa.me/?text=" + encodeURIComponent(text), "_blank", "noopener"); };
    var copy = el("button", "secondary", "Copiar mensaje");
    copy.type = "button";
    copy.onclick = function () { navigator.clipboard.writeText(text).then(function () { copy.textContent = "Copiado"; }); };
    actions.append(share, copy);
    box.append(heading, about, actions);
    return box;
  }

  function showConnectLink(out, link) {
    var qr = el("div");
    qr.style.cssText = "width:190px;background:#fff;border-radius:10px;overflow:hidden;line-height:0";
    qr.innerHTML = link.qrSvg; // Lo genera nuestro servidor; no lleva texto ajeno.
    var side = el("div");
    side.style.cssText = "flex:1;min-width:240px;display:grid;gap:10px;justify-items:start";
    if (!link.ready) {
      var warn = el("p", "error", "Este enlace todavía no va a funcionar: falta la llave de Kapso o la app de Meta en la pestaña Plataforma.");
      warn.style.margin = "0";
      side.appendChild(warn);
    }
    var input = el("input");
    input.readOnly = true;
    input.value = link.url;
    input.setAttribute("aria-label", "Enlace para el cliente");
    input.style.cssText = "width:100%;font-family:'Fira Code',monospace;font-size:0.78rem";
    var linkText = "Conecta tu WhatsApp con tu asistente desde este enlace. Usas tu mismo número y toma unos 5 minutos: " + link.url;
    side.append(
      input,
      messageActions("Si usa WhatsApp normal", "Le explica cómo pasar su número a WhatsApp Business e incluye el enlace.", window.RadWaGuide.message(link.url)),
      messageActions("Si ya usa WhatsApp Business", "Va directo a conectar.", linkText)
    );
    var note = el("p", null, "Vence el " + new Date(link.expiresAt).toLocaleDateString("es-MX", { day: "numeric", month: "long" }) + ". Si están juntos, puede escanear el código con la cámara de su teléfono. Mándaselo solo al dueño del número.");
    note.style.cssText = "font-size:0.8rem;color:var(--text-muted);margin:0";
    side.append(note);
    out.replaceChildren(qr, side);
  }

  renderConnectorGrid();
  renderChannelFields();

  document.getElementById("channelForm").addEventListener("submit", function (e) {
    e.preventDefault();
    if (CHANNEL_CONFIG[selectedChannel].oauth) return;
    var msgEl = document.getElementById("channelError");
    if (!currentDetailTenantId) { msgEl.className = "error"; msgEl.textContent = "Abre un tenant primero."; return; }
    var tenantId = currentDetailTenantId;
    var body = { channel: selectedChannel };
    document.querySelectorAll("#channelFieldsContainer input").forEach(function (input) {
      body[input.dataset.fieldKey] = input.value;
    });
    api("/tenants/" + tenantId + "/channels", { method: "POST", body: JSON.stringify(body) })
      .then(function (data) {
        var channelType = selectedChannel;
        document.getElementById("channelForm").reset();
        if (channelType === "web") {
          var snippet = '<script src="' + window.location.origin + '/widget.js" data-tenant="' + tenantId + '"><\\/script>';
          msgEl.className = "success-msg";
          msgEl.innerHTML = "Canal vinculado. Pega esto antes de <code>&lt;/body&gt;</code> en el sitio del negocio:<br><code style='display:block;margin-top:6px;word-break:break-all;'></code>";
          msgEl.querySelector("code:last-child").textContent = snippet;
        } else if (data.webhookRegistered) {
          msgEl.className = "success-msg";
          msgEl.textContent = "Canal vinculado y webhook registrado.";
        } else if (data.webhookError) {
          msgEl.className = "error";
          msgEl.textContent = "Canal vinculado, pero el webhook falló: " + data.webhookError;
        } else {
          msgEl.className = "success-msg";
          msgEl.textContent = "Canal vinculado.";
        }
        openTenantDetail(tenantId);
        loadTenants();
      })
      .catch(function (err) { msgEl.className = "error"; msgEl.textContent = err.message; });
  });

  // Regreso de "Entrar con Google": la sesión llega en el fragmento (#...),
  // que nunca viaja al servidor. Se guarda y se borra de la barra.
  var loginHash = new URLSearchParams(location.hash.slice(1));
  var loginErrorFromGoogle = loginHash.get("loginError");
  if (loginHash.get("session")) {
    localStorage.setItem(STORAGE_KEY, loginHash.get("session"));
    localStorage.setItem(STORAGE_ROLE_KEY, loginHash.get("role") === "operador" ? "operador" : "admin");
  }
  if (loginHash.get("session") || loginErrorFromGoogle) history.replaceState(null, "", location.pathname + location.search);
  if (loginErrorFromGoogle) {
    showAuthGate();
    document.getElementById("loginError").textContent = loginErrorFromGoogle;
  } else if (adminKey()) { api("/tenants").then(showApp).catch(function () { showAuthGate(); }); }
  else { showAuthGate(); }
})();
</script>
</body>
</html>`;

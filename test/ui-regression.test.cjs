'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const source = fs.readFileSync(path.join(__dirname, '../client-source.cjs'), 'utf8');
test('session titles share the column of sibling folder icons, deeper levels advance 20px', () => {
  const sessionTitle = depth => 8 + 20 * depth + 16 + 4; // padding + status slot + label margin
  const folderIcon = depth => 8 + 20 * (depth + 1);
  for (let depth = 0; depth < 5; depth++) assert.equal(folderIcon(depth), sessionTitle(depth));
  assert.match(source, /paddingLeft: 8 \+ 20 \* \(row.depth \+ \(folder \? 1 : 0\)\)/);
  assert.match(source, /\.dsmgr-row\[data-kind=session\]\{gap:0\}\.dsmgr-row\[data-kind=session\]>\.dsmgr-label\{margin:0 6px 0 4px\}/);
});
test('delete dialog: Cancel + danger Delete in the footer, archiving is an opt-in checkbox', () => {
  assert.match(source, /h\(ui.Checkbox, \{ checked: dialog.archive === true/);
  assert.match(source, /removeFolder\(dialog.archive === true\)/);
  assert.match(source, /\.dsmgr-delete-danger,\.dsmgr-delete-danger:hover:not\(:disabled\)\{background:var\(--dsw-alias-state-error-primary\)/);
  assert.doesNotMatch(source, /dsmgr-delete-actions|archiveAll/);
});
test('row titles inherit native typography instead of forcing lighter weight', () => {
  const title = source.match(/\.dsmgr-label\{([^}]+)\}/)[1];
  assert.doesNotMatch(title, /font-weight|opacity|color:/);
  assert.match(title, /font-size:14px;line-height:20px/);
  assert.match(source, /\.dsmgr-row\{[^}]*color:var\(--dsw-alias-label-primary\)/);
  assert.match(source, /data-archived=true\]>\.dsmgr-label\{color:var\(--dsw-alias-label-caption\)/);
});
test('classes stay in the dsmgr namespace: plugin CSS is global and dsh-plugin-tool-management owns .dsm-*', () => {
  assert.doesNotMatch(source, /(?<![\w-])dsm-/);
  const styles = source.match(/const styles = `([\s\S]*?)`;/)[1];
  for (const name of styles.match(/\.-?[_a-zA-Z][\w-]*/g)) assert.match(name, /^\.dsmgr(-|$)/);
});
test('hover actions replace time and pin; size containment stays on summary rows and the header', () => {
  assert.match(source, /\.dsmgr-actions\{display:none;align-items:center;gap:15px;flex:none\}/);
  assert.match(source, /\.dsmgr-row:hover>\.dsmgr-time,\.dsmgr-row:hover>\.dsmgr-pin,/);
  assert.doesNotMatch(source, /\.dsmgr\{[^}]*container-type:/);
  assert.match(source, /\.dsmgr-row\[data-kind=folder\],\.dsmgr-workspace\{width:100%;container-type:inline-size\}\.dsmgr header\{container-type:inline-size\}/);
});
test('locate button matches native icon geometry (16px box, 1px stroke) and the heading can shrink', () => {
  assert.match(source, /strokeWidth: 1, strokeLinecap: 'round'/);
  assert.match(source, /h\('circle', \{ cx: 8, cy: 8, r: 5\.5 \}\)/);
  assert.match(source, /\.dsmgr-heading\{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap/);
  // One button helper for header icons: a node may be passed instead of an artwork name.
  assert.match(source, /typeof artwork === 'string' \? icon\(artwork\) : artwork/);
});
test('menus anchor with anchorPoint/anchor: getAnchorRect was removed in DSH rc.3 and is silently ignored', () => {
  assert.doesNotMatch(source, /getAnchorRect/);
  assert.match(source, /anchorPoint: point \? \{ x: point\.x, y: point\.y \} : undefined, anchor,/);
  assert.match(source, /anchor: null, anchorPoint: point/);
});
test('right-click opens the row action menu; tags stay a menu item, never the context menu itself', () => {
  // Issue #1: hijacking the session context menu made every other session menu item unreachable.
  const handler = source.match(/onContextMenu: \(event\) => \{([\s\S]*?)\n {12}\},/)[1];
  assert.doesNotMatch(handler, /openTags/);
  assert.match(handler, /setMenuAt\(\{ key, x: event\.clientX, y: event\.clientY \}\)/);
  assert.match(source, /point: menuAt\?\.key === key \? menuAt : null/);
  assert.match(source, /item\('tags', t\('tagsMenu'\)/);
});
test('settings owns native mode switch without footer registration; modal uses native primitives', () => {
  assert.match(source, /ctx.slots.inject\('settings.section'/);
  assert.match(source, /h\(ui.Switch, \{ checked: !native/);
  assert.doesNotMatch(source, /sidebar.footer.action|modeStyles|dsmgr-mode-toggle/);
  assert.match(source, /return h\(ui.Modal/);
  assert.doesNotMatch(source, /showModal\(|::backdrop|h\('dialog'/);
  assert.match(source, /'data-modal-autofocus': true/);
  assert.match(source, /h\(ui.Button, \{ key: 'save', variant: 'primary'/);
});

test('native shared context menus and row extension slots keep the old-shell fallback', () => {
  assert.match(source, /ctx\.get\?\.\('contextMenus'\)/);
  assert.match(source, /contextMenus\.register\(contribution\)/);
  assert.match(source, /menu\.getTriggerProps\(menuTarget/);
  assert.match(source, /renderFactorySlot\('contextMenu\.button'/);
  assert.match(source, /entriesOfSlot\(name\)/);
  for (const slot of ['sidebar.workspaces.session.row.action', 'sidebar.session.row.leading', 'sidebar.session.row.trailing', 'sidebar.session.row.hover']) {
    assert.ok(source.includes("'" + slot + "'"), `row slot ${slot} is rendered`);
  }
  assert.match(source, /NativeWorkspaceAction/);
  assert.match(source, /workspaceActionRequest/);
  assert.match(source, /ctx\.sessions\.searchStream\(\{ query: normalizedQuery, archived: searchArchived \}, controller\.signal\)/);
  assert.match(source, /if \(typeof rename !== 'function'\) return null;/);
  assert.match(source, /if \(request\.action !== 'delete'\) return null;/);
  // The plugin-owned menu path is still present when no shared context-menu service exists.
  assert.match(source, /h\(Actions, \{ label: t\('more'\)/);
});

test('pinned section stays inside the tree scroll area, never sticky, and its rows do not force a font weight', () => {
  const pinned = source.match(/\.dsmgr-pinned\{([^}]+)\}/)[1];
  assert.doesNotMatch(pinned, /position:|overflow:|max-height/);
  assert.match(source, /h\('div', \{ className: 'dsmgr-tree', role: 'tree'/);
  const toggle = source.match(/\.dsmgr-pinned-toggle\{([^}]+)\}/)[1];
  assert.doesNotMatch(toggle, /font-weight|color:\s*#/);
  assert.match(toggle, /color:var\(--dsw-alias-label-secondary\)/);
  assert.match(source, /\.dsmgr-pinned-divider\{[^}]*var\(--dsw-alias-border-l2\)/);
  assert.match(source, /\.dsmgr-row\.dsmgr-flash\{animation:dsmgr-flash 1\.2s ease-out\}/);
  assert.match(source, /@media\(prefers-reduced-motion:reduce\)\{\.dsmgr-row\.dsmgr-flash\{animation:none/);
  // The pinned section is the only place that marks rows data-pinned; tree rows keep their existing keys.
  assert.match(source, /const key = pinnedRow \? 'pinned:' \+ row\.id : keyOf\(row\)/);
});

test('the crosshair locate button lives only in pinned row hover actions, after More, and never in context menus', () => {
  const actions = source.match(/!row\.blank && h\('span', \{ className: 'dsmgr-actions'[\s\S]*?hasNativeRowActions && rowActions/)[0];
  assert.match(actions, /pinnedRow && !row\.archived && iconButton\(t\('locateInTree'\), h\(CrosshairIcon\), \(\) => locateInTree\(row\.id\)\)/);
  assert.ok(actions.indexOf('menu && renderFactorySlot') < actions.indexOf("iconButton(t('locateInTree')"));
  assert.equal((source.match(/iconButton\(t\('locateInTree'\)/g) || []).length, 1);
  assert.doesNotMatch(source, /dsmgr\.session\.locate/);
  assert.doesNotMatch(source, /item\('locateInTree'/);
  assert.doesNotMatch(source, /locateInTree:\s*\(id\)/);
  assert.match(source, /function locateInTree\(id\) \{/);
  assert.match(source, /\.dsmgr-row:hover>\.dsmgr-actions,\.dsmgr-row:focus-within>\.dsmgr-actions,\.dsmgr-actions:has\(\[aria-expanded=true\]\)\{display:inline-flex\}/);
});

test('workspace reordering delegates to the native registry and per-workspace access hook, keeping no plugin order', () => {
  // Order lives in the native workspace registry: the plugin calls insertBefore and stores nothing of its own.
  assert.match(source, /hook\(workspaceId, 'workspace\/insertBefore'\)/);
  assert.match(source, /const workspaceAccess = typeof useWorkspaceAccess === 'function' \? useWorkspaceAccess : null;/);
  assert.match(source, /typeof ctx\.workspaces\?\.insertBefore === 'function'/);
  assert.match(source, /ctx\.workspaces\.insertBefore\(id\) : ctx\.workspaces\.insertBefore\(id, beforeId\)/);
  assert.doesNotMatch(source, /WORKSPACE_ORDER_KEY|workspace-order|workspaceOrder/);
  // Workspace drags are separate from session/folder drags so they never reach model.moveItems.
  assert.match(source, /const workspaceDragProps = \(workspaceId, reorderable\) => \(\{/);
  assert.match(source, /application\/x-dsh-session-manager-workspace/);
  // A workspace drag targets the whole group, never the header's session/folder "move into" drop target.
  assert.match(source, /const workspaceGroupDropProps = \(group, canReorder\) => \{\s*if \(!group\.workspaceId\) return \{\};/);
  assert.match(source, /className: 'dsmgr-workspace-group', \.\.\.workspaceGroupDropProps\(group, canReorder\)/);
  assert.match(source, /if \(!workspaceDrag\) return;\s*const dragged = workspaceDrag, zone = workspaceZone\(event\);/);
  assert.doesNotMatch(source, /workspaceRowDropProps/);
  // The native access hook is called from its own component so the tree's hook order stays fixed.
  assert.match(source, /function WorkspaceAccess\(\{ hook, workspaceId, render \}\) \{\s*return render\(Boolean\(hook\(workspaceId, 'workspace\/insertBefore'\)\)\);\s*\}/);
});

test('dragging uses the native row preview when the shell exports it, and the arrow insertion line matches the native recipe', () => {
  assert.match(source, /const DRAG_PREVIEW_PROPERTIES = \['--dsh-sidebar-row-padding', '--dsh-sidebar-label-gap', '--dsh-sidebar-paint-inset'\];/);
  assert.match(source, /typeof ui\.useRowDragPreview === 'function'\s*\? ui\.useRowDragPreview\('dsmgr-drag-preview', DRAG_PREVIEW_PROPERTIES\) : null;/);
  // Only the native primitives hook is optional; writing drags without it keeps the browser's own preview.
  assert.equal((source.match(/dragPreview\?\.start\?\.\(event\)/g) || []).length, 3, 'tree/pinned rows, workspace headers');
  assert.equal((source.match(/dragPreview\?\.clear\?\.\(\)/g) || []).length, 5, 'drag end plus each drop path, whose source row may move before dragend');
  assert.match(source, /\.dsmgr-drag-preview\{pointer-events:none;position:fixed;top:0;background:var\(--dsw-specific-sidebar-fill\)\}/);
  const marker = source.match(/\.dsmgr-row\[data-drop-target=before\]::before,\.dsmgr-row\[data-drop-target=after\]::after,\.dsmgr-workspace-group\[data-drop-target=before\]::before,\.dsmgr-workspace-group\[data-drop-target=after\]::after\{([^}]+)\}/)[1];
  assert.match(marker, /height:12px/);
  assert.match(marker, /pointer-events:none/);
  assert.match(marker, /linear-gradient\(55deg,transparent calc\(50% - 1px\)/);
  assert.match(marker, /linear-gradient\(125deg,transparent calc\(50% - 1px\)/);
  assert.match(marker, /var\(--dsw-alias-state-business-primary\) 0 0\) 4px 5px\/calc\(100% - 4px\) 2px no-repeat/);
  assert.doesNotMatch(marker, /#[0-9a-f]{3,6}/i, 'marker uses theme variables only');
  assert.match(source, /\.dsmgr-row\[data-drop-target=before\]::before,\.dsmgr-workspace-group\[data-drop-target=before\]::before\{top:-6px\}\.dsmgr-row\[data-drop-target=after\]::after,\.dsmgr-workspace-group\[data-drop-target=after\]::after\{bottom:-6px\}/);
  assert.match(source, /\.dsmgr-workspace-group\[data-drop-target=before\]::before\{top:-8px\}\.dsmgr-workspace-group\[data-drop-target=after\]::after\{bottom:-8px\}/);
});

test('scope selector and current-session notice stay compact, themed, and in the dsmgr namespace', () => {
  assert.match(source, /h\(ScopeSelector, \{ scope: effectiveScope, workspaces: workspaces\.items/);
  assert.match(source, /const selectedLabel = selected \? labelOf\(selected\) : t\('scopeAll'\);/);
  assert.match(source, /'aria-label': t\('scopeLabel'\) \+ ': ' \+ selectedLabel, 'aria-haspopup': 'menu', 'aria-expanded': open/);
  assert.match(source, /h\('span', \{ className: 'dsmgr-scope-prefix' \}, t\('scopePrefix'\)\)/);
  assert.match(source, /h\('span', \{ className: 'dsmgr-scope-name' \}, selectedLabel\)/);
  assert.match(source, /className: 'dsmgr-scope-notice', role: 'status'/);
  assert.match(source, /className: 'dsmgr-scope-switch'/);
  assert.match(source, /\.dsmgr-scope\{[^}]*min-width:0/);
  assert.match(source, /\.dsmgr-scope-name\{[^}]*text-overflow:ellipsis;white-space:nowrap/);
  assert.match(source, /\.dsmgr-scope-notice\{[^}]*var\(--dsw-alias-label-secondary\)/);
  assert.match(source, /\.dsmgr-scope-switch\{[^}]*var\(--dsw-alias-state-business-primary\)/);
});

test('narrow header hides only static labels and keeps the filter chip, clear action, scope name, and controls', () => {
  assert.match(source, /\.dsmgr header\{container-type:inline-size\}/);
  assert.match(source, /h\('span', \{ className: 'dsmgr-heading-label' \}, t\('workspace'\)\)/);
  assert.match(source, /className: 'dsmgr-filter-chip'/);
  assert.match(source, /iconButton\(t\('clearFilter'\), 'CloseOutline', \(\) => setTagFilter\(null\)\)/);
  const narrow = source.match(/@container\(max-width:380px\)\{((?:[^{}]*\{[^{}]*\})*)\}/);
  assert.ok(narrow, 'Expected a 380px header container rule');
  const rules = narrow[1];
  assert.match(rules, /\.dsmgr-heading-label,\.dsmgr-scope-prefix\{display:none\}/);
  assert.match(rules, /\.dsmgr-heading\{flex:0 1 auto\}/);
  assert.match(rules, /\.dsmgr-scope\{[^}]*max-width:140px/);
  assert.doesNotMatch(rules, /\.dsmgr-filter-chip|\.dsmgr-heading(?!-label)[^{]*\{[^}]*display:none|\.dsmgr-icon-button|\.dsmgr-search|\.dsmgr-actions/);
});

test('scope IDs use a named prefix and effects read the rendered scope snapshot', () => {
  assert.match(source, /const WORKSPACE_SCOPE_PREFIX = 'workspace:';/);
  assert.match(source, /function workspaceIdFromScopeItem\(id\)/);
  assert.doesNotMatch(source, /workspaceId: id\.slice\(10\)/);
  assert.match(source, /const renderedScope = scope\.scope;/);
  assert.match(source, /if \(!scope\.failed && renderedScope\.mode === 'workspace'/);
});

test('duplicate scope labels disambiguate by path and search gives the input full header width', () => {
  assert.match(source, /const duplicateTitles = new Set\(titles\.filter/);
  assert.match(source, /return duplicateTitles\.has\(title\) && item\.path/);
  assert.match(source, /h\('header', \{ 'data-search-open': searchOpen \|\| undefined \}/);
  assert.match(source, /\.dsmgr header\[data-search-open=true\]\{[^}]*height:64px;min-height:64px;flex-wrap:wrap/);
  assert.match(source, /\.dsmgr header\[data-search-open=true\] \.dsmgr-scope\{[^}]*max-width:96px/);
  assert.match(source, /\.dsmgr header\[data-search-open=true\] \.dsmgr-scope-prefix\{display:none\}/);
  assert.match(source, /\.dsmgr header\[data-search-open=true\] \.dsmgr-search\{order:10;flex:1 1 100%;width:100%;height:28px\}/);
  assert.match(source, /disabled: currentScope\.scope\.mode === 'workspace'/);
});

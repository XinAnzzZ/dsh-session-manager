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
  // The plugin-owned menu path is still present when no shared context-menu service exists.
  assert.match(source, /h\(Actions, \{ label: t\('more'\)/);
});

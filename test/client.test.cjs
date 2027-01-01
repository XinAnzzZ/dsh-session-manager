'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const createPlugin = require('../client-source.cjs');
const model = require('../model.cjs');
const persistence = require('../storage.cjs');

const KEY = 'dsh.session-manager.v1';
const SCOPE_KEY = 'dsh.session-manager.scope.v1';
const WORKSPACES = 'sidebar.workspaces';
const MENU = WORKSPACES + '.session.menu.item';
const ROW_ACTION = WORKSPACES + '.session.row.action';
const flush = () => new Promise(resolve => setImmediate(resolve));
const event = options => ({
  ctrlKey: false, metaKey: false, shiftKey: false, detail: 1,
  stopPropagation() {}, preventDefault() {},
  dataTransfer: { setData() {} }, clientY: 16, currentTarget: { getBoundingClientRect: () => ({ top: 0, height: 32 }) }, ...options,
});

// This harness runs hook state/effect lifetimes, not browser layout or React reconciliation.
function renderer(calls = []) {
  const instances = new Map();
  let current, index;
  const pending = [];
  const React = {
    createElement(type, props, ...children) { return { type, props: { ...props, children }, children }; },
    useState(initial) {
      const owner = current, slot = index++;
      if (!(slot in owner)) owner[slot] = typeof initial === 'function' ? initial() : initial;
      return [owner[slot], value => { owner[slot] = typeof value === 'function' ? value(owner[slot]) : value; }];
    },
    useRef(initial) {
      const [ref] = React.useState(() => ({ current: initial }));
      return ref;
    },
    useEffect(effect, deps) {
      const owner = current, slot = index++, previous = owner[slot];
      if (previous && deps && deps.length === previous.deps?.length && deps.every((value, i) => Object.is(value, previous.deps[i]))) return;
      pending.push(() => {
        previous?.cleanup?.();
        owner[slot] = { deps, cleanup: effect() };
      });
    },
    useSyncExternalStore(subscribe, getSnapshot) {
      React.useEffect(() => subscribe(() => {}), [subscribe]);
      return getSnapshot();
    },
  };
  function resolve(node, path) {
    if (Array.isArray(node)) return node.flatMap((child, i) => resolve(child, path + '.' + i));
    if (node === null || node === undefined || typeof node === 'boolean') return [];
    if (typeof node !== 'object') return [node];
    if (typeof node.type === 'function') {
      const id = path + ':' + node.type.name + ':' + (node.props.key ?? '');
      if (!instances.has(id)) instances.set(id, []);
      const previous = current, previousIndex = index;
      current = instances.get(id); index = 0;
      const output = node.type(node.props);
      current = previous; index = previousIndex;
      return resolve(output, id);
    }
    const host = { ...node, children: resolve(node.children, path + '.children') };
    host.props.ref && (host.props.ref.current = {
      showModal() {}, close() {}, focus() {}, querySelectorAll() { return []; }, querySelector(selector) {
        return { getBoundingClientRect() { return { left: 0, bottom: 0 }; }, focus() { calls.push(['focus', selector]); },
          scrollIntoView(options) { calls.push(['scroll', selector, options]); } };
      },
    });
    return [host];
  }
  return {
    React,
    render(component, props) {
      const result = resolve(React.createElement(component, props), 'root')[0];
      while (pending.length) pending.shift()();
      return result;
    },
    unmount() {
      for (const hooks of instances.values()) for (const hook of hooks) hook?.cleanup?.();
      instances.clear();
    },
  };
}

function nodes(root, predicate) {
  if (!root || typeof root !== 'object') return [];
  return [...(predicate(root) ? [root] : []), ...root.children.flatMap(child => nodes(child, predicate))];
}
const text = node => typeof node === 'object' && node ? node.children.map(text).join('') : String(node ?? '');
function button(root, label) {
  const match = nodes(root, node => node.type === 'button' && (node.props['aria-label'] ?? text(node)) === label)[0];
  if (match) return match;
  const menu = nodes(root, node => node.type === 'native-menu' && node.props.items.some(item => item.label === label))[0];
  assert.ok(menu, `Expected button or native menu item ${label}`);
  const item = menu.props.items.find(item => item.label === label);
  return { props: { disabled: item.disabled, onClick: () => menu.props.onSelect(item.id) } };
}
// Delete dialog: optional "also archive" checkbox, then the single danger Delete button.
async function confirmDelete(app, archive) {
  let tree = app.render();
  if (archive) { nodes(tree, node => node.type === 'native-checkbox')[0].props.onChange(true); tree = app.render(); }
  await app.click(nodes(tree, node => node.type === 'button' && text(node) === 'Delete')[0]);
}
function row(root, key) {
  const match = nodes(root, node => node.props['data-dsm-key'] === key)[0];
  assert.ok(match, `Expected row ${key}`);
  return match;
}
function source(value) {
  const listeners = new Set();
  const set = next => { value = next; for (const listener of [...listeners]) listener(); };
  return { value, listeners, set, list: {
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
    getSnapshot: () => value,
  } };
}
function fixtureState() {
  let state = model.initialState();
  state = model.createFolder(state, { id: 'a', workspaceId: 'w', name: 'Alpha' });
  state = model.createFolder(state, { id: 'b', workspaceId: 'w', name: 'Beta' });
  return state;
}

function setup(t, { state = fixtureState(), raw = JSON.stringify(state), compatible = true, mode = null,
  legacyArchive = true, uiArchive = true, contextMenus = false, workspaceActions = false, workspaceRename = true, dragPreview = true,
  preferences = {} } = {}) {
  const previousWindow = global.window;
  const previousError = console.error, previousWarn = console.warn;
  const errors = [], warnings = [], calls = [], effects = [], windowListeners = new Map();
  const previewCalls = [];
  console.error = (...args) => errors.push(args);
  console.warn = (...args) => warnings.push(args);
  const MODE = 'dsh.session-manager.tree-view';
  const storage = { raw, writes: 0, mode, other: { ...preferences },
    getItem: key => key === KEY ? storage.raw : key === MODE ? storage.mode : storage.other[key] ?? null,
    setItem(key, value) { if (key === MODE) { storage.mode = value; return; } if (key !== KEY) { storage.other[key] = value; return; } storage.raw = value; storage.writes++; },
    removeItem(key) { delete storage.other[key]; },
    // Host storage surface: subscribers hear keys another shell (or a rejected write) changed.
    listeners: new Set(),
    subscribe(listener) { storage.listeners.add(listener); return () => storage.listeners.delete(listener); },
    refresh() { calls.push(['refresh']); },
    emit(key, failure) { for (const listener of [...storage.listeners]) listener(key, failure); } };
  const listen = {
    addEventListener(name, callback) { if (!windowListeners.has(name)) windowListeners.set(name, new Set()); windowListeners.get(name).add(callback); },
    removeEventListener(name, callback) { windowListeners.get(name)?.delete(callback); },
  };
  const previousDocument = global.document;
  global.window = { ...listen };
  global.document = { ...listen, visibilityState: 'visible', baseURI: 'http://127.0.0.1/' };
  const sessions = source({ phase: 'ready', ids: ['s1', 's2', 'blank', 'archived', 'orphan'], byId: {
    s1: { id: 's1', title: '  First  ', displayTitle: 'First', updatedAt: 20, running: false },
    s2: { id: 's2', title: 'Second', displayTitle: 'Second', updatedAt: 10, running: false },
    blank: { id: 'blank', displayTitle: 'New session', blank: true, retainedBy: { mainView: 1 }, updatedAt: 30 },
    archived: { id: 'archived', title: 'Old', updatedAt: 0 },
    orphan: { id: 'orphan', title: 'Ungrouped session', updatedAt: 0 },
  } });
  const workspaces = source({ phase: 'ready', items: [{ workspaceId: 'w', path: 'E:/work', title: 'Work', sessionIds: ['s1', 's2', 'blank', 'archived'] }],
    archivedSessionIds: ['archived'], pinnedSessionIds: ['s2'] });
  sessions.create = async input => { calls.push(['createSession', input]); return 'created'; };
  sessions.search = async (query, signal) => { calls.push(['searchContent', query, signal]); return { ok: true, value: { items: [], hasMore: false } }; };
  const shortcuts = source({ searchRequest: 0 });
  const requestSearch = () => { calls.push(['search']); shortcuts.value.searchRequest++; for (const listener of shortcuts.listeners) listener(); };
  const workspaceActionRequest = source(null);
  const native = { options: { priority: 0 }, inject: () => ({ requestSessionRename: (...args) => calls.push(['rename', ...args]),
    requestSearch, hooks: { workspaceShortcuts: shortcuts.list },
    ...(workspaceActions ? {
      ...(workspaceRename ? { renameWorkspace: async (id, title) => calls.push(['renameWorkspace', id, title]) } : {}),
      deleteWorkspace: async id => { calls.push(['deleteWorkspace', id]);
        workspaces.value.items = workspaces.value.items.filter(row => row.workspaceId !== id);
        for (const listener of workspaces.listeners) listener(); },
      settleWorkspaceAction: () => calls.push(['settleWorkspaceAction']),
      hooks: { workspaceShortcuts: shortcuts.list, workspaceActionRequest: workspaceActionRequest.list },
    } : {}) }) };
  const archive = { options: { id: 'archive' }, inject: () => ({ archiveSession: id => calls.push(['archive-native', id]) }) };
  const entries = new Map([[WORKSPACES, compatible ? [native] : []], [legacyArchive ? MENU : ROW_ACTION, [archive]]]);
  const subscriptions = new Map();
  const emit = key => { for (const listener of [...(subscriptions.get(key) || [])]) listener(); };
  const slots = {
    inject: (key, action) => action(),
    entries: key => entries.get(key) || [],
    entriesOfSlot: key => entries.get(key) || [],
    subscribe(key, listener) {
      if (!subscriptions.has(key)) subscriptions.set(key, new Set());
      subscriptions.get(key).add(listener);
      return () => subscriptions.get(key).delete(listener);
    },
    register(options, component) {
      const entry = { options, component };
      if (!entries.has(options.name)) entries.set(options.name, []);
      entries.get(options.name).push(entry); emit(options.name);
      calls.push(['register', options.name, options.priority]);
      return () => {
        entries.set(options.name, entries.get(options.name).filter(value => value !== entry));
        calls.push(['dispose', options.name, options.priority]); emit(options.name);
      };
    },
  };
  const uiWorkspace = Object.fromEntries(['openSession', 'pinSession', 'unpinSession', 'unarchiveSession']
    .map(name => [name, id => { calls.push([name, id]); }]));
  if (uiArchive) uiWorkspace.archiveSession = id => { calls.push(['archiveSession', id]); };
  uiWorkspace.openWorkspace = async (workspaceId, beforeOpen) => {
    calls.push(['openWorkspace', workspaceId]); beforeOpen('created');
  };
  let dictionaries;
  const menuContributions = [];
  const menuService = contextMenus ? {
    registeredKinds: source(['workspace', 'session', 'dsmgr-folder']).list,
    register(contribution) {
      menuContributions.push(contribution);
      return () => { const index = menuContributions.indexOf(contribution); if (index >= 0) menuContributions.splice(index, 1); };
    },
  } : undefined;
  const menuBindings = contextMenus ? {
    getTriggerProps(target, handlers = {}, opener) {
      return { ...handlers, onContextMenu(event) { event.preventDefault(); event.stopPropagation();
        calls.push(['openMenu', target, opener, event.clientX, event.clientY]); } };
    },
  } : undefined;
  const ctx = { slots, sessions, workspaces, uiWorkspace,
    ...(menuService ? { get: name => name === 'contextMenus' ? menuService : undefined } : {}),
    locale: {
      register(namespace, value) { dictionaries = value; calls.push(['locale', namespace]); return () => calls.push(['locale-dispose', namespace]); },
      bind: () => (key, values = {}) => dictionaries.en[key]?.replace(/\{(\w+)\}/g, (_, name) => values[name]),
    },
    effect(action) { const cleanup = action(); if (typeof cleanup === 'function') effects.push(cleanup); },
  };
  const view = renderer(calls);
  let tree;
  const ui = new Proxy({
    Modal: props => view.React.createElement('native-modal', props, props.children, props.footer),
    Button: props => view.React.createElement('button', props, props.children),
    Menu: props => view.React.createElement('native-menu', props, props.anchor, props.open && props.children),
    HoverCard: props => view.React.createElement('native-hovercard', props, props.anchor),
    StateDot: props => view.React.createElement('native-state-dot', props),
    Switch: props => view.React.createElement('native-switch', props),
    Toast: props => view.React.createElement('native-toast', props, props.text),
    Input: props => view.React.createElement('input', props),
    Checkbox: props => view.React.createElement('native-checkbox', props, props.label),
    relativeTime: () => ({ unit: 'minutes', n: 1 }),
    // The real primitives hook clones the dragged row into an offscreen drag image; the harness records its usage only.
    useRowDragPreview: dragPreview ? (className, properties) => {
      previewCalls.push(['use', className, properties]);
      return { start: dragEvent => { previewCalls.push(['start', dragEvent]); },
        clear: () => { previewCalls.push(['clear']); return true; } };
    } : undefined,
  }, { get: (target, key) => key in target ? target[key] : (props => view.React.createElement('native-icon', { ...props, name: key })) });
  // Synchronous stand-in for the host fetch so apply() finishes before the test renders.
  const hostPersistence = { ...persistence, openHostStorage(url) {
    calls.push(['open', url]);
    return { then(resolve) {
      try { resolve(storage); } catch (error) { return { catch(handle) { handle(error); } }; }
      return { catch() {} };
    } };
  } };
  const plugin = createPlugin(view.React, model, hostPersistence, ui);
  plugin.apply(ctx);
  function render(props = {}) {
    const registered = entries.get(WORKSPACES).find(entry => entry.options.priority === -10);
    assert.ok(registered, 'Expected custom tree registration');
    tree = view.render(registered.component, { wide: true, expandSidebar() { calls.push(['expand']); },
      useSessionStatus: selector => { assert.equal(typeof selector, 'function'); return selector(new Map()); },
      usePanelInfo: selector => { assert.equal(typeof selector, 'function'); return selector({ activePanelId: null }); },
      useWorkspaceAccess: () => true,
      renderFactorySlot: (name, owner, options) => view.React.createElement('native-factory', { name, ...owner, options }),
      ...(menuBindings ? { useContextMenu: () => menuBindings } : {}), ...props });
    return tree;
  }
  async function click(target, options) { assert.notEqual(target.props.disabled, true); target.props.onClick(event(options)); await flush(); }
  const cleanup = () => { view.unmount(); while (effects.length) effects.pop()(); };
  t.after(() => { cleanup(); global.window = previousWindow; global.document = previousDocument; console.error = previousError; console.warn = previousWarn; });
  return { plugin, ctx, slots, entries, native, archive, calls, errors, warnings, storage, subscriptions, sessions, workspaces,
    workspaceActionRequest, menuContributions, menuService, menuBindings, previewCalls,
    setWorkspaceAction: value => workspaceActionRequest.set(value),
    windowListeners, render, click, emit, cleanup, renderSettings: () => view.render(entries.get('settings.section')[0].component, {}), renderToggle: () => nodes(view.render(entries.get('settings.section')[0].component, {}), node => node.type === 'native-switch')[0], get tree() { return tree; } };
}

test('folder summary uses native icons, hides zero groups, and updates while collapsed without storage writes', t => {
  const state = { ...fixtureState(), sessionFolders: { s1: 'a', s2: 'a', archived: 'a' }, expanded: { 'folder:a': false } };
  const app = setup(t, { state });
  const statuses = new Map([['s1', { pendingInteraction: { kind: 'approval' }, running: true }], ['s2', { completionUnread: true }], ['archived', { running: true }]]);
  const render = () => app.render({ useSessionStatus: selector => selector(statuses) });
  let tree = render();
  let folder = row(tree, 'folder:a');
  assert.equal(folder.props['aria-expanded'], false);
  assert.equal(nodes(folder, n => n.props['data-activity'] === 'pending').length, 1);
  assert.equal(nodes(folder, n => n.props['data-activity'] === 'running').length, 0);
  assert.equal(nodes(folder, n => n.props['data-activity'] === 'unread').length, 1);
  assert.ok(nodes(folder, n => n.props.name === 'IconWarningOutlineRegular').length);
  assert.ok(nodes(folder, n => n.props.name === 'IconCheckCircleOutlineRegular').length);
  assert.equal(nodes(folder, n => n.type === 'native-hovercard').length, 0);
  const pendingMenu = nodes(folder, n => n.type === 'native-menu' && n.props.className === 'dsmgr-folder-count')[0];
  assert.equal(pendingMenu.props.anchor.props['aria-label'], 'Needs attention: 1, show');
  assert.equal(pendingMenu.props.footer[0].text, 'Includes subfolders · Idle 0 · Unarchived sessions 2');
  statuses.set('s1', { running: true });
  folder = row(render(), 'folder:a');
  assert.ok(nodes(folder, n => n.type === 'native-state-dot' && n.props.state === 'ongoing' && n.props.size === 14).length);
  statuses.clear();
  folder = row(render(), 'folder:a');
  assert.equal(nodes(folder, n => n.props.className === 'dsmgr-folder-summary').length, 0);
  assert.equal(app.storage.writes, 0);
});

test('activity counts jump to their sessions: one opens directly, several open a menu, collapsed parents expand', async t => {
  const state = { ...fixtureState(), sessionFolders: { s1: 'a', s2: 'a' }, expanded: { 'folder:a': false, 'workspace:"w"': false } };
  const app = setup(t, { state });
  const statuses = new Map([['s1', { pendingInteraction: { kind: 'approval' } }], ['s2', { pendingInteraction: { kind: 'input' } }], ['orphan', { completionUnread: true }]]);
  const render = () => app.render({ useSessionStatus: selector => selector(statuses) });
  const count = (root, kind) => nodes(root, n => n.type === 'native-menu' && n.props.className === 'dsmgr-folder-count' && n.props.anchor.props['data-activity'] === kind)[0];
  const header = () => nodes(render(), n => n.type === 'header')[0];
  await app.click(count(header(), 'pending').props.anchor);
  const menu = count(header(), 'pending');
  assert.equal(menu.props.open, true);
  assert.deepEqual(menu.props.items.map(item => item.id), ['s1', 's2']);
  menu.props.onSelect('s2');
  await flush();
  assert.deepEqual(app.calls.at(-1), ['openSession', 's2']);
  assert.deepEqual(JSON.parse(app.storage.raw).expanded, { 'folder:a': true, 'workspace:"w"': true });
  await app.click(count(header(), 'unread').props.anchor);
  assert.deepEqual(app.calls.at(-1), ['openSession', 'orphan']);
});

test('workspace menu uses the native workspace picker and preserves draft on selection', async t => {
  const app = setup(t);
  app.ctx.uiWorkspace.startSession = (id, options) => app.calls.push(['startSession', id, options]);
  await app.click(button(app.render(), 'Add workspace…'));
  let picker = nodes(app.render(), node => node.type === 'native-factory')[0];
  assert.equal(picker.props.name, 'workspace.picker');
  assert.equal(picker.props.open, true);
  assert.ok(picker.props.anchorRef.current);
  assert.equal(picker.props.selectedId, 'w');
  assert.equal(picker.props.options.fallback.props.role, 'alert');
  picker.props.onPick('new-workspace');
  assert.deepEqual(app.calls.at(-1), ['startSession', 'new-workspace', { clearPreviousDraft: false }]);
  picker = nodes(app.render(), node => node.type === 'native-factory')[0];
  assert.equal(picker.props.open, false);
});

test('locate is the first header action, using a crosshair instead of a menu item', t => {
  const app = setup(t);
  const header = nodes(app.render(), node => node.type === 'header')[0];
  const locate = nodes(header, node => node.type === 'button')[0];
  assert.equal(locate.props['aria-label'], 'Locate current session');
  assert.equal(nodes(locate, node => node.type === 'svg' && node.props['aria-hidden'] === true).length, 1);
  const menu = nodes(header, node => node.type === 'native-menu' && node.props.anchor?.props['aria-label'] === 'More actions')[0];
  assert.equal(menu.props.items.some(item => item.id === 'locateCurrent'), false);
});

test('locate current clears filters, expands ancestors, and reveals a session beyond 50 without opening it', async t => {
  const state = { ...fixtureState(), sessionFolders: { s1: 'a' }, expanded: { 'folder:a': false, 'workspace:"w"': false } };
  for (let i = 0; i < 55; i++) state.sessionFolders['more' + i] = 'a';
  const app = setup(t, { state });
  app.sessions.value.byId.blank.retainedBy.mainView = 0;
  app.sessions.value.byId.s1.retainedBy = { mainView: 1 };
  for (let i = 0; i < 55; i++) {
    const id = 'more' + i;
    app.sessions.value.ids.push(id);
    app.sessions.value.byId[id] = { id, title: id, updatedAt: 100 + i };
    app.workspaces.value.items[0].sessionIds.push(id);
  }
  const tagFilter = nodes(app.render(), node => node.type === 'native-menu' && node.props.anchor?.props['aria-label'] === 'Filter by tag')[0];
  tagFilter.props.onSelect('todo');
  await app.click(button(app.render(), 'Search sessions'));
  const input = nodes(app.render(), node => node.type === 'input' && node.props['aria-label'] === 'Search sessions')[0];
  input.props.onChange({ target: { value: 'not found' } });
  await app.click(button(app.render(), 'Locate current session'));
  const tree = app.render();
  assert.ok(row(tree, 'session:s1'));
  assert.deepEqual(JSON.parse(app.storage.raw).expanded, { 'folder:a': true, 'workspace:"w"': true });
  assert.equal(nodes(tree, node => node.props.className === 'dsmgr-filter-chip').length, 0);
  assert.equal(app.calls.some(call => call[0] === 'openSession'), false);
  assert.ok(app.calls.some(call => call[0] === 'scroll' && call[1].includes('session:s1')));
  assert.ok(app.calls.some(call => call[0] === 'focus' && call[1].includes('session:s1')));
  const scrolls = app.calls.filter(call => call[0] === 'scroll').length;
  await app.click(button(tree, 'Locate current session'));
  app.render();
  assert.equal(app.calls.filter(call => call[0] === 'scroll').length, scrolls + 1);
});

test('locate is unavailable for a panel and resolves hidden subagent rows to their parent', async t => {
  const app = setup(t);
  app.sessions.value.byId.blank.retainedBy.mainView = 0;
  app.sessions.value.ids.push('child');
  app.sessions.value.byId.child = { id: 'child', origin: 'subagent', parentId: 's1', retainedBy: { mainView: 1 } };
  let tree = app.render({ usePanelInfo: selector => selector({ activePanelId: 'settings' }) });
  assert.equal(button(tree, 'Locate current session').props.disabled, true);
  tree = app.render();
  await app.click(button(tree, 'Locate current session'));
  app.render();
  assert.ok(app.calls.some(call => call[0] === 'scroll' && call[1].includes('session:s1')));
});

test('locate reports a current session absent from the list', async t => {
  const app = setup(t);
  app.sessions.value.byId.blank.retainedBy.mainView = 0;
  app.sessions.value.byId.missing = { id: 'missing', retainedBy: { mainView: 1 } };
  await app.click(button(app.render(), 'Locate current session'));
  assert.match(text(app.render()), /Current session is not in the list/);
  assert.equal(app.calls.some(call => call[0] === 'scroll'), false);
});

test('workspace rows and the header show the same summary, including ungrouped sessions in the header total', t => {
  const state = { ...fixtureState(), expanded: { 'workspace:"w"': false } };
  const app = setup(t, { state });
  const statuses = new Map([['s1', { running: true }], ['orphan', { completionUnread: true }]]);
  const tree = app.render({ useSessionStatus: selector => selector(statuses) });
  const summaries = root => nodes(root, n => n.props.className === 'dsmgr-folder-summary');
  const workspace = nodes(tree, n => n.props.className === 'dsmgr-row dsmgr-workspace').find(n => text(n).includes('Work'));
  assert.equal(workspace.props['aria-expanded'], false);
  const [own] = summaries(workspace);
  const menus = root => nodes(root, n => n.type === 'native-menu' && n.props.className === 'dsmgr-folder-count');
  assert.deepEqual(menus(own).map(m => m.props.anchor.props['aria-label']), ['Running: 1, show']);
  assert.equal(menus(own)[0].props.footer[0].text, 'Includes all folders in this workspace · Idle 1 · Unarchived sessions 2');
  const header = nodes(tree, n => n.type === 'header')[0];
  const [all] = summaries(header);
  assert.deepEqual(menus(all).map(m => m.props.anchor.props['data-activity']), ['running', 'unread']);
  assert.equal(menus(all)[0].props.footer[0].text, 'All workspaces, including ungrouped · Idle 1 · Unarchived sessions 3');
});

test('factory declares dependencies and apply shadows native using options metadata, then cleans up', t => {
  const app = setup(t);
  assert.deepEqual(app.plugin.inject, ['slots', 'sessions', 'workspaces', 'uiWorkspace', 'locale']);
  assert.deepEqual(app.calls.filter(call => call[0] === 'register' && call[1] === WORKSPACES), [['register', WORKSPACES, -10]]);
  assert.equal(app.entries.get(WORKSPACES).includes(app.native), true);
  app.render();
  assert.deepEqual(app.calls.find(call => call[0] === 'open'), ['open', 'http://127.0.0.1/dsh-session-manager/storage']);
  assert.equal(app.storage.listeners.size, 2);
  assert.equal(app.windowListeners.get('focus').size, 1);
  assert.equal(app.windowListeners.get('visibilitychange').size, 1);
  assert.equal(app.sessions.listeners.size, 1);
  app.cleanup();
  assert.deepEqual(app.entries.get(WORKSPACES), [app.native]);
  assert.equal(app.subscriptions.get(WORKSPACES).size, 0);
  assert.equal(app.subscriptions.get(MENU).size, 0);
  assert.equal(app.storage.listeners.size, 0);
  assert.equal(app.windowListeners.get('focus').size, 0);
  assert.equal(app.windowListeners.get('visibilitychange').size, 0);
  assert.equal(app.sessions.listeners.size, 0);
  assert.ok(app.calls.some(call => call[0] === 'locale-dispose'));
});

test('incompatible native API retains original list and hot registration changes reconcile', t => {
  const app = setup(t, { compatible: false, legacyArchive: false, uiArchive: false });
  assert.equal(app.entries.get(WORKSPACES).length, 0);
  app.entries.get(WORKSPACES).push(app.native); app.emit(WORKSPACES);
  assert.equal(app.entries.get(WORKSPACES).length, 2);
  app.entries.set(ROW_ACTION, []); app.emit(ROW_ACTION);
  assert.deepEqual(app.entries.get(WORKSPACES), [app.native]);
  assert.equal(app.warnings.length, 1);
  app.entries.set(ROW_ACTION, [app.archive]); app.emit(ROW_ACTION);
  assert.equal(app.entries.get(WORKSPACES).length, 2);
});

// DSH 0.2.2 moved Archive out of the session menu into a row action and exposed it on uiWorkspace.
test('a 0.2.2 shell without the legacy session menu still registers the tree', async t => {
  const app = setup(t, { legacyArchive: false });
  assert.equal(app.entries.get(WORKSPACES).length, 2);
  const tree = app.render();
  await app.click(button(row(tree, 'session:s1'), 'Archive'));
  assert.deepEqual(app.calls.at(-1), ['archive-native', 's1']);
});

test('archive falls back to uiWorkspace when no slot entry injects it', async t => {
  const app = setup(t, { legacyArchive: false, uiArchive: true });
  app.entries.set(ROW_ACTION, []); app.emit(ROW_ACTION);
  assert.equal(app.entries.get(WORKSPACES).length, 2);
  const tree = app.render();
  await app.click(button(row(tree, 'session:s1'), 'Archive'));
  assert.deepEqual(app.calls.at(-1), ['archiveSession', 's1']);
});

test('corrupt persistence preserves native list and bytes without writing', t => {
  const app = setup(t, { raw: '{broken' });
  assert.deepEqual(app.entries.get(WORKSPACES), [app.native]);
  assert.equal(app.storage.raw, '{broken');
  assert.equal(app.storage.writes, 0);
  assert.equal(app.errors.length, 1);
});

test('narrow sidebar expands instead of rendering tree', async t => {
  const app = setup(t);
  const tree = app.render({ wide: false });
  assert.equal(tree.type, 'button');
  tree.props.onClick();
  assert.deepEqual(app.calls.at(-1), ['expand']);
});

test('session opening, raw-title double-click rename, pin and native archive delegation', async t => {
  const app = setup(t);
  let tree = app.render();
  await app.click(row(tree, 'session:s1'));
  assert.deepEqual(app.calls.at(-1), ['openSession', 's1']);
  tree = app.render();
  row(tree, 'session:s1').props.onDoubleClick(event());
  assert.deepEqual(app.calls.at(-1), ['rename', 's1', 'First']);
  row(tree, 'session:blank').props.onDoubleClick(event());
  assert.equal(app.calls.filter(call => call[0] === 'rename').length, 1);
  await app.click(button(row(tree, 'session:s1'), 'Pin'));
  assert.deepEqual(app.calls.at(-1), ['pinSession', 's1']);
  tree = app.render();
  await app.click(button(row(tree, 'session:s2'), 'Unpin'));
  assert.deepEqual(app.calls.at(-1), ['unpinSession', 's2']);
  tree = app.render();
  await app.click(button(row(tree, 'session:s1'), 'Archive'));
  assert.deepEqual(app.calls.at(-1), ['archive-native', 's1']);
  assert.equal(app.storage.writes, 0);
});

test('folders keep a title hint; sessions show title and age in a native row hover card', t => {
  const tree = setup(t).render();
  assert.equal(nodes(row(tree, 'folder:a'), n => n.props.className === 'dsmgr-label')[0].props.title, 'Alpha');
  assert.equal(nodes(row(tree, 'session:s1'), n => n.props.className === 'dsmgr-label')[0].props.title, undefined);
  const card = nodes(tree, n => n.type === 'native-hovercard' && n.props.anchor?.props['data-dsm-key'] === 'session:s1')[0];
  assert.ok(card);
  const content = card.props.content;
  assert.equal(content.props.className, 'dsmgr-hover');
  assert.deepEqual(content.children.filter(Boolean).map(child => child.children.join('')), ['First', '1m ago']);
});

test('session navigation remains available while another sidebar action is pending', async t => {
  const app = setup(t);
  let finish;
  app.ctx.uiWorkspace.pinSession = () => new Promise(resolve => { finish = resolve; });
  await app.click(button(row(app.render(), 'session:s1'), 'Pin'));
  await app.click(row(app.render(), 'session:s2'));
  assert.deepEqual(app.calls.at(-1), ['openSession', 's2']);
  finish();
  await flush();
});

test('session navigation failures are visible without blocking the next click', async t => {
  const app = setup(t);
  app.ctx.uiWorkspace.openSession = () => Promise.reject(new Error('navigation failed'));
  await app.click(row(app.render(), 'session:s1'));
  assert.match(text(app.render()), /Operation failed: navigation failed/);
  app.ctx.uiWorkspace.openSession = id => app.calls.push(['openSession', id]);
  await app.click(row(app.render(), 'session:s2'));
  assert.deepEqual(app.calls.at(-1), ['openSession', 's2']);
});

test('archived list restores through uiWorkspace without opening or regrouping', async t => {
  const app = setup(t);
  let tree = app.render();
  assert.equal(nodes(tree, node => node.props['data-dsm-key'] === 'session:archived').length, 0);
  await app.click(button(tree, 'Archived'));
  tree = app.render();
  const archived = row(tree, 'session:archived');
  await app.click(button(archived, 'Restore'));
  assert.deepEqual(app.calls.at(-1), ['unarchiveSession', 'archived']);
  assert.equal(app.storage.writes, 0);
  assert.equal(nodes(tree, node => node.type === 'native-modal').length, 0);
  await app.click(button(tree, 'Hide archived'));
  tree = app.render();
  assert.equal(nodes(tree, node => node.props.className === 'dsmgr-archived-list').length, 0);
});

test('new session creates fresh identity and persists folder before native navigation', async t => {
  const app = setup(t);
  app.ctx.uiWorkspace.openSession = id => {
    assert.equal(JSON.parse(app.storage.raw).sessionFolders[id], 'a');
    app.calls.push(['openSession', id]);
  };
  const tree = app.render();
  await app.click(button(row(tree, 'folder:a'), 'New session'));
  assert.deepEqual(app.calls.slice(-2), [['createSession', { workspaceId: 'w' }], ['openSession', 'created']]);
  assert.equal(app.calls.some(call => call[0] === 'openWorkspace'), false);
  assert.equal(JSON.parse(app.storage.raw).sessionFolders.created, 'a');
  assert.equal(app.storage.writes, 1);
  assert.equal(app.errors.length, 0);
});

test('Ctrl multi-selection drags to folder atomically and undo restores mappings', async t => {
  const app = setup(t);
  let tree = app.render();
  await app.click(row(tree, 'session:s1'), { ctrlKey: true });
  tree = app.render();
  await app.click(row(tree, 'session:s2'), { ctrlKey: true });
  tree = app.render();
  assert.equal(row(tree, 'session:s1').props['aria-selected'], true);
  assert.equal(row(tree, 'session:s2').props['aria-selected'], true);
  row(tree, 'session:s1').props.onDragStart(event());
  row(tree, 'folder:a').props.onDrop(event());
  assert.deepEqual(JSON.parse(app.storage.raw).sessionFolders, { s1: 'a', s2: 'a' });
  assert.equal(app.storage.writes, 1);
  tree = app.render();
  tree.props.onKeyDown(event({ ctrlKey: true, key: 'z', target: { closest: () => null } }));
  await flush();
  assert.deepEqual(JSON.parse(app.storage.raw).sessionFolders, {});
  assert.equal(app.storage.writes, 2);
  tree = app.render();
  assert.match(text(tree), /Move undone/);
  assert.equal(nodes(tree, node => node.type === 'native-menu').flatMap(node => node.props.items).some(item => item.id === 'undo'), false);
});

test('Shift selection uses visible row order without opening native session', async t => {
  const app = setup(t);
  let tree = app.render();
  await app.click(row(tree, 'session:s2'), { ctrlKey: true });
  tree = app.render();
  await app.click(row(tree, 'session:s1'), { shiftKey: true });
  tree = app.render();
  for (const id of ['s1', 's2', 'blank']) assert.equal(row(tree, 'session:' + id).props['aria-selected'], true);
  assert.equal(app.calls.some(call => call[0] === 'openSession'), false);
});

test('folder move rejects descendant cycle without persistence change', t => {
  const state = model.createFolder(fixtureState(), { id: 'child', workspaceId: 'w', parentId: 'a', name: 'Child' });
  const app = setup(t, { state });
  const tree = app.render();
  row(tree, 'folder:a').props.onDragStart(event());
  row(tree, 'folder:child').props.onDrop(event());
  assert.equal(app.storage.writes, 0);
  assert.equal(app.errors.length, 1);
  assert.match(text(app.render()), /Operation cancelled/);
  assert.doesNotMatch(text(app.render()), /Operation failed|Cannot move a folder/);
  // Dropping on a descendant's top/bottom edge takes the placeItems path and gets the same cancelled copy.
  row(app.render(), 'folder:a').props.onDragStart(event());
  row(app.render(), 'folder:child').props.onDrop(event({ clientY: 2 }));
  assert.equal(app.storage.writes, 0);
  assert.equal(app.errors.length, 2);
  assert.match(text(app.render()), /Operation cancelled/);
  assert.doesNotMatch(text(app.render()), /Operation failed|Cannot move a folder/);
});

test('drop failures other than an invalid target still show the error detail', t => {
  const app = setup(t);
  app.storage.setItem = () => { throw new Error('Quota exceeded'); };
  const tree = app.render();
  row(tree, 'session:s1').props.onDragStart(event());
  row(tree, 'folder:a').props.onDrop(event());
  assert.equal(app.storage.writes, 0);
  assert.equal(app.errors.length, 1);
  assert.match(text(app.render()), /Operation failed: Quota exceeded/);
});

test('folder creation and rename dialog save through model and storage', async t => {
  const app = setup(t);
  let tree = app.render();
  const workspace = nodes(tree, node => node.props.className === 'dsmgr-row dsmgr-workspace')[0];
  await app.click(button(workspace, 'New folder'));
  tree = app.render();
  let input = nodes(tree, node => node.type === 'input')[0];
  input.props.onChange({ target: { value: '  Created folder  ' } });
  tree = app.render();
  nodes(tree, node => node.type === 'form')[0].props.onSubmit(event());
  const created = JSON.parse(app.storage.raw).folders.find(folder => folder.name === 'Created folder');
  assert.ok(created);
  assert.equal(created.parentId, null);
  tree = app.render();
  await app.click(button(row(tree, 'folder:' + created.id), 'Rename'));
  tree = app.render();
  input = nodes(tree, node => node.type === 'input')[0];
  input.props.onChange({ target: { value: 'Renamed folder' } });
  tree = app.render();
  nodes(tree, node => node.type === 'form')[0].props.onSubmit(event());
  assert.equal(JSON.parse(app.storage.raw).folders.find(folder => folder.id === created.id).name, 'Renamed folder');
});

test('folder delete-to-root removes subtree mappings without native archival', async t => {
  let state = model.createFolder(fixtureState(), { id: 'child', workspaceId: 'w', parentId: 'a', name: 'Child' });
  state = { ...state, sessionFolders: { s1: 'a', s2: 'child', archived: 'a' } };
  const app = setup(t, { state });
  let tree = app.render();
  await app.click(button(row(tree, 'folder:a'), 'Delete folder'));
  tree = app.render();
  await confirmDelete(app, false);
  const persisted = JSON.parse(app.storage.raw);
  assert.deepEqual(persisted.folders.map(folder => folder.id), ['b']);
  assert.deepEqual(persisted.sessionFolders, {});
  assert.equal(app.calls.some(call => call[0] === 'archiveSession' || call[0] === 'archive-native'), false);
});

test('archive-and-delete uses native safety controller, skips already archived sessions', async t => {
  const state = { ...fixtureState(), sessionFolders: { s1: 'a', archived: 'a' } };
  const app = setup(t, { state });
  let tree = app.render();
  await app.click(button(row(tree, 'folder:a'), 'Delete folder'));
  tree = app.render();
  await confirmDelete(app, true);
  assert.deepEqual(app.calls.filter(call => call[0] === 'archiveSession'), [['archiveSession', 's1']]);
  assert.deepEqual(JSON.parse(app.storage.raw).folders.map(folder => folder.id), ['b']);
});

test('host change from another shell reloads folder state and clears drag undo', t => {
  const app = setup(t);
  let tree = app.render();
  row(tree, 'session:s1').props.onDragStart(event());
  row(tree, 'folder:a').props.onDrop(event());
  const external = model.renameFolder(fixtureState(), 'b', 'Other window');
  app.storage.raw = JSON.stringify(external);
  app.storage.emit('dsh.session-manager.unrelated', null);
  assert.match(text(app.render()), /Moved/);
  app.storage.emit(KEY, null);
  tree = app.render();
  assert.equal(nodes(tree, node => node.type === 'native-menu').flatMap(node => node.props.items).some(item => item.id === 'undo'), false);
  assert.match(text(row(tree, 'folder:b')), /Other window/);
  tree.props.onKeyDown(event({ ctrlKey: true, key: 'z', target: { closest: () => null } }));
  assert.equal(app.storage.writes, 1);
  assert.match(text(tree), /Another window updated folders/);
});

test('plain sync from another shell reloads silently when there is no undo to lose', t => {
  const app = setup(t);
  app.render();
  app.storage.raw = JSON.stringify(model.renameFolder(fixtureState(), 'b', 'Other window'));
  app.storage.emit(KEY, null);
  const tree = app.render();
  assert.match(text(row(tree, 'folder:b')), /Other window/);
  assert.doesNotMatch(text(tree), /Another window updated folders/);
});

test('corrupt host change reports error and keeps rendered last-valid folders', t => {
  const app = setup(t);
  app.render();
  app.storage.raw = '{bad';
  app.storage.emit(KEY, null);
  const tree = app.render();
  assert.ok(row(tree, 'folder:a'));
  assert.equal(app.errors.length, 1);
  assert.equal(app.storage.raw, '{bad');
  assert.equal(app.storage.writes, 0);
});

test('ungrouped workspace can collapse with a valid persisted empty-id key', async t => {
  const app = setup(t);
  let tree = app.render();
  const ungrouped = nodes(tree, node => node.props.className === 'dsmgr-row dsmgr-workspace').find(node => text(node).includes('Ungrouped'));
  assert.ok(ungrouped);
  await app.click(ungrouped);
  tree = app.render();
  assert.equal(JSON.parse(app.storage.raw).expanded['workspace:""'], false);
  assert.equal(nodes(tree, node => node.props['data-dsm-key'] === 'session:orphan').length, 0);
  assert.equal(app.errors.length, 0);
});

test('current-session marker follows mainView retention and active native panel', t => {
  const app = setup(t);
  let tree = app.render();
  assert.equal(row(tree, 'session:blank').props['aria-current'], 'page');
  assert.equal(row(tree, 'session:s1').props['aria-current'], undefined);
  tree = app.render({ usePanelInfo: selector => selector({ activePanelId: 'settings' }) });
  assert.equal(row(tree, 'session:blank').props['aria-current'], undefined);
});

test('running state comes from native status selector, overriding stale list summary', t => {
  const app = setup(t);
  const tree = app.render({ useSessionStatus: selector => selector(new Map([['s1', { running: true }]])) });
  assert.equal(nodes(row(tree, 'session:s1'), node => node.props.className === 'dsmgr-status dsmgr-running').length, 1);
});

test('archive rejection keeps folder assignments and dialog available', async t => {
  const state = { ...fixtureState(), sessionFolders: { s1: 'a' } };
  const app = setup(t, { state });
  app.ctx.uiWorkspace.archiveSession = async () => { throw new Error('Session is running'); };
  let tree = app.render();
  await app.click(button(row(tree, 'folder:a'), 'Delete folder'));
  tree = app.render();
  await confirmDelete(app, true);
  assert.deepEqual(JSON.parse(app.storage.raw), state);
  assert.equal(app.storage.writes, 0);
  assert.match(text(app.render()), /Session is running/);
  assert.equal(nodes(app.tree, node => node.type === 'native-checkbox')[0].props.checked, true);
});

test('partially completed bulk archive retains all folder metadata for recovery', async t => {
  const state = { ...fixtureState(), sessionFolders: { s1: 'a', s2: 'a', archived: 'a' } };
  const app = setup(t, { state });
  const archived = [];
  app.ctx.uiWorkspace.archiveSession = async id => {
    if (id === 's2') throw new Error('Second session is running');
    archived.push(id);
  };
  let tree = app.render();
  await app.click(button(row(tree, 'folder:a'), 'Delete folder'));
  tree = app.render();
  await confirmDelete(app, true);
  assert.deepEqual(archived, ['s1']);
  assert.deepEqual(JSON.parse(app.storage.raw), state);
  assert.equal(app.storage.writes, 0);
  assert.match(text(app.render()), /Second session is running/);
});

test('failed folder persistence never navigates freshly created session', async t => {
  const app = setup(t);
  app.storage.setItem = () => { throw new Error('Quota exceeded'); };
  const tree = app.render();
  await app.click(button(row(tree, 'folder:a'), 'New session'));
  assert.ok(app.calls.some(call => call[0] === 'createSession'));
  assert.equal(app.calls.some(call => call[0] === 'openSession'), false);
  assert.equal(app.storage.writes, 0);
  assert.match(text(app.render()), /Quota exceeded/);
});

test('search button and native shortcut keep folder mode, merge local and content matches, and cancel stale queries', async t => {
  const app = setup(t);
  await app.click(button(app.render(), 'Search sessions'));
  let tree = app.render();
  let input = nodes(tree, node => node.type === 'input' && node.props['aria-label'] === 'Search sessions')[0];
  assert.ok(input);
  app.sessions.search = async (query, signal) => { app.calls.push(['searchContent', query, signal]); return { ok: true,
    value: { items: [{ sessionId: 's2', snippet: '<unsafe> body match' }], hasMore: true } }; };
  input.props.onChange({ target: { value: 'First' } });
  tree = app.render();
  assert.ok(row(tree, 'session:s1'));
  assert.equal(nodes(tree, node => node.props['data-dsm-key'] === 'session:s2').length, 0);
  await new Promise(resolve => setTimeout(resolve, 280));
  tree = app.render();
  assert.ok(row(tree, 'session:s2'));
  assert.match(text(tree), /<unsafe> body match/);
  assert.match(text(tree), /Refine your search/);
  assert.ok(app.entries.get(WORKSPACES).some(entry => entry.options.priority === -10));
  const signal = app.calls.find(call => call[0] === 'searchContent')[2];
  input = nodes(tree, node => node.type === 'input')[0];
  input.props.onKeyDown(event({ key: 'Escape' }));
  tree = app.render();
  assert.equal(signal.aborted, true);
  assert.ok(row(tree, 'folder:a'));
  app.native.inject().requestSearch();
  app.render();
  tree = app.render();
  assert.ok(nodes(tree, node => node.type === 'input').length);
  assert.ok(app.entries.get(WORKSPACES).some(entry => entry.options.priority === -10));
  assert.equal(app.storage.writes, 0);
});

test('disabled content search shows native-style empty result instead of backend error', async t => {
  const app = setup(t);
  const message = 'session search is disabled: openAt never';
  app.sessions.search = async () => ({ ok: false, error: { message } });
  await app.click(button(app.render(), 'Search sessions'));
  nodes(app.render(), node => node.type === 'input')[0].props.onChange({ target: { value: 'no-local-match' } });
  app.render();
  await new Promise(resolve => setTimeout(resolve, 280));
  const tree = app.render();
  assert.match(text(tree), /No matching sessions/);
  assert.doesNotMatch(text(tree), /session search is disabled|openAt/);
  assert.equal(nodes(tree, node => node.props.role === 'alert').length, 0);
});

test('native search shortcut expands narrow sidebar without changing mode', t => {
  const app = setup(t);
  app.render({ wide: false });
  app.native.inject().requestSearch();
  app.render({ wide: false });
  assert.ok(app.calls.some(call => call[0] === 'expand'));
  const tree = app.render({ wide: true });
  assert.ok(nodes(tree, node => node.type === 'input').length);
  assert.ok(app.entries.get(WORKSPACES).some(entry => entry.options.priority === -10));
});

test('search failures stay in logs, local matches survive, stale replies ignored and query input is bounded', async t => {
  const app = setup(t);
  let finish;
  app.sessions.search = () => new Promise(resolve => { finish = resolve; });
  await app.click(button(app.render(), 'Search sessions'));
  let tree = app.render();
  let input = nodes(tree, node => node.type === 'input')[0];
  input.props.onChange({ target: { value: 'First' } });
  app.render();
  await new Promise(resolve => setTimeout(resolve, 280));
  tree = app.render();
  input = nodes(tree, node => node.type === 'input')[0];
  input.props.onChange({ target: { value: 'Second' } });
  app.render();
  finish({ ok: true, value: { items: [{ sessionId: 'orphan', snippet: 'STALE' }], hasMore: false } });
  await flush();
  assert.doesNotMatch(text(app.render()), /STALE/);
  app.sessions.search = async () => ({ ok: false, error: { message: 'Search unavailable' } });
  await new Promise(resolve => setTimeout(resolve, 280));
  tree = app.render();
  assert.doesNotMatch(text(tree), /Search unavailable/);
  assert.equal(nodes(tree, node => node.props.role === 'alert').length, 0);
  assert.ok(app.errors.some(args => args.some(value => value?.message === 'Search unavailable')));
  assert.ok(row(tree, 'session:s2'));
  input = nodes(tree, node => node.type === 'input')[0];
  input.props.onChange({ target: { value: '\0' + 'x'.repeat(499) + '😀' } });
  tree = app.render();
  const value = nodes(tree, node => node.type === 'input')[0].props.value;
  assert.equal(value.length, 499);
  assert.equal(value.includes('\0'), false);
  assert.equal(app.storage.writes, 0);
});

test('DSH 0.4 searchStream renders partial batches, filters archived host-side, and clears loading on done', async t => {
  const app = setup(t);
  app.sessions.search = () => { throw new Error('The removed unary search must not run when searchStream exists'); };
  const requests = [];
  let signal, release;
  const gate = new Promise(resolve => { release = resolve; });
  app.sessions.searchStream = async function* (given, givenSignal) {
    requests.push(given); signal = givenSignal;
    yield { type: 'matches', items: [{ sessionId: 's2', snippet: '<unsafe> body match' }] };
    if (requests.length === 1) await gate;
    if (given.archived === 'include') {
      yield { type: 'matches', items: [{ sessionId: 'archived', snippet: 'ARCHIVED BODY' }] };
    }
    yield { type: 'done', hasMore: true, available: true, complete: true };
  };
  await app.click(button(app.render(), 'Search sessions'));
  nodes(app.render(), node => node.type === 'input')[0].props.onChange({ target: { value: 'First' } });
  app.render();
  await new Promise(resolve => setTimeout(resolve, 280));
  await flush();
  let tree = app.render();
  assert.deepEqual(requests[0], { query: 'First', archived: 'exclude' });
  assert.ok(signal instanceof AbortSignal);
  assert.equal(signal.aborted, false);
  assert.ok(row(tree, 'session:s2'));
  assert.match(text(tree), /<unsafe> body match/);
  assert.match(text(tree), /Loading…/);
  assert.doesNotMatch(text(tree), /Refine your search/);
  assert.equal(nodes(tree, node => node.props['data-dsm-key'] === 'session:archived').length, 0);
  release();
  await flush();
  tree = app.render();
  assert.ok(row(tree, 'session:s1'));
  assert.doesNotMatch(text(tree), /Loading…/);
  assert.match(text(tree), /Refine your search/);
  assert.doesNotMatch(text(tree), /ARCHIVED BODY/);
  // Toggling archived re-queries searchStream with archived: 'include' so archived hits never crowd out the 20-hit page when hidden.
  await app.click(button(tree, 'Archived'));
  app.render();
  await new Promise(resolve => setTimeout(resolve, 280));
  await flush();
  tree = app.render();
  assert.deepEqual(requests[1], { query: 'First', archived: 'include' });
  assert.ok(row(tree, 'session:archived'));
  assert.match(text(tree), /ARCHIVED BODY/);
  await app.click(button(tree, 'Hide archived'));
  app.render();
  await new Promise(resolve => setTimeout(resolve, 280));
  await flush();
  tree = app.render();
  assert.deepEqual(requests[2], { query: 'First', archived: 'exclude' });
  assert.equal(nodes(tree, node => node.props['data-dsm-key'] === 'session:archived').length, 0);
  assert.equal(app.storage.writes, 0);
});

test('DSH 0.4 searchStream aborts on supersede and Escape, ignores late batches, and keeps local matches on mid-stream failure', async t => {
  const app = setup(t);
  const signals = [], release = [];
  app.sessions.searchStream = async function* (request, signal) {
    signals.push(signal);
    const index = signals.length - 1;
    if (index === 0) yield { type: 'matches', items: [{ sessionId: 's2', snippet: 'OLD STREAM' }] };
    await new Promise(resolve => release[index] = resolve);
    yield { type: 'matches', items: [{ sessionId: 'orphan', snippet: 'STALE STREAM' }] };
    yield { type: 'done', hasMore: false, available: true, complete: true };
  };
  await app.click(button(app.render(), 'Search sessions'));
  let tree = app.render();
  nodes(tree, node => node.type === 'input')[0].props.onChange({ target: { value: 'First' } });
  app.render();
  await new Promise(resolve => setTimeout(resolve, 280));
  await flush();
  tree = app.render();
  assert.match(text(tree), /OLD STREAM/);
  nodes(tree, node => node.type === 'input')[0].props.onChange({ target: { value: 'Second' } });
  tree = app.render();
  assert.equal(signals[0].aborted, true);
  release[0]();
  await flush();
  tree = app.render();
  assert.doesNotMatch(text(tree), /STALE STREAM|OLD STREAM/);
  await new Promise(resolve => setTimeout(resolve, 280));
  await flush();
  tree = app.render();
  assert.equal(signals.length, 2);
  assert.equal(signals[1].aborted, false);
  assert.match(text(tree), /Loading…/);
  nodes(tree, node => node.type === 'input')[0].props.onKeyDown(event({ key: 'Escape' }));
  tree = app.render();
  assert.equal(signals[1].aborted, true);
  assert.ok(row(tree, 'folder:a'));
  release[1]();
  await flush();
  tree = app.render();
  assert.doesNotMatch(text(tree), /STALE STREAM/);

  // A stream can fail after already delivering hits; local and partial matches remain visible and the error is logged.
  app.sessions.searchStream = async function* () {
    yield { type: 'matches', items: [{ sessionId: 'orphan', snippet: 'PARTIAL HIT' }] };
    throw new Error('Search unavailable');
  };
  await app.click(button(tree, 'Search sessions'));
  tree = app.render();
  nodes(tree, node => node.type === 'input')[0].props.onChange({ target: { value: 'Second' } });
  app.render();
  await new Promise(resolve => setTimeout(resolve, 280));
  await flush();
  tree = app.render();
  assert.ok(row(tree, 'session:s2'));
  assert.ok(row(tree, 'session:orphan'));
  assert.match(text(tree), /PARTIAL HIT/);
  assert.doesNotMatch(text(tree), /Loading…|Search unavailable/);
  assert.equal(nodes(tree, node => node.props.role === 'alert').length, 0);
  assert.ok(app.errors.some(args => args.some(value => value?.message === 'Search unavailable')));
  assert.equal(app.storage.writes, 0);
});

test('DSH 0.4 searchStream treats unavailable full-text index as an empty result, not an error', async t => {
  const app = setup(t);
  app.sessions.search = () => { throw new Error('The removed unary search must not run when searchStream exists'); };
  app.sessions.searchStream = async function* () {
    yield { type: 'done', hasMore: false, available: false, complete: false };
  };
  await app.click(button(app.render(), 'Search sessions'));
  nodes(app.render(), node => node.type === 'input')[0].props.onChange({ target: { value: 'no-local-match' } });
  app.render();
  await new Promise(resolve => setTimeout(resolve, 280));
  await flush();
  const tree = app.render();
  assert.match(text(tree), /No matching sessions/);
  assert.doesNotMatch(text(tree), /Loading…/);
  assert.equal(nodes(tree, node => node.props.role === 'alert').length, 0);
  assert.equal(app.errors.length, 0);
});

test('folder rename uses native modal close handling, selects draft and keeps input undo local', async t => {
  const app = setup(t);
  let tree = app.render();
  row(tree, 'folder:a').props.onDoubleClick(event());
  tree = app.render();
  const modal = nodes(tree, node => node.type === 'native-modal')[0];
  assert.equal(modal.props.open, true);
  assert.equal(modal.props.closeLabel, 'Close');
  const input = nodes(modal, node => node.type === 'input')[0];
  assert.equal(input.props['data-modal-autofocus'], true);
  let selected = false;
  input.props.onFocus({ target: { select() { selected = true; } } });
  assert.equal(selected, true);
  modal.props.onClose();
  assert.equal(nodes(app.render(), node => node.type === 'native-modal').length, 0);
  assert.equal(app.storage.writes, 0);
});

test('settings switch persists native mode and returns to tree without losing folders or registering footer', async t => {
  const app = setup(t);
  assert.equal(app.entries.has('sidebar.footer.action'), false);
  assert.equal(app.entries.get('settings.section')[0].options.label(), 'Session Manager');
  let toggle = app.renderToggle();
  assert.equal(toggle.props.label, 'Use tree view');
  assert.equal(toggle.props.checked, true);
  toggle.props.onChange(false);
  assert.equal(app.storage.mode, 'false');
  assert.deepEqual(app.entries.get(WORKSPACES), [app.native]);
  app.emit(WORKSPACES);
  assert.deepEqual(app.entries.get(WORKSPACES), [app.native]);
  toggle = app.renderToggle();
  assert.equal(toggle.props.checked, false);
  toggle.props.onChange(true);
  assert.equal(app.storage.mode, 'true');
  assert.ok(app.entries.get(WORKSPACES).some(entry => entry.options.priority === -10));
  assert.match(text(row(app.render(), 'folder:a')), /Alpha/);
  assert.equal(app.storage.writes, 0);
  app.cleanup();
  assert.deepEqual(app.entries.get('settings.section'), []);
});

test('saved native mode survives initialization and cross-window changes restore tree', t => {
  const app = setup(t, { mode: 'false' });
  assert.deepEqual(app.entries.get(WORKSPACES), [app.native]);
  assert.equal(app.renderToggle().props.checked, false);
  app.storage.mode = 'true';
  app.storage.emit('dsh.session-manager.tree-view', null);
  assert.ok(app.entries.get(WORKSPACES).some(entry => entry.options.priority === -10));
  assert.equal(app.renderToggle().props.checked, true);
});
test('mode write failure leaves tree and saved preference unchanged', t => {
  const app = setup(t);
  app.storage.setItem = () => { throw new Error('Storage unavailable'); };
  app.renderToggle().props.onChange(false);
  assert.equal(app.renderToggle().props.checked, true);
  assert.equal(app.storage.mode, null);
  assert.ok(app.entries.get(WORKSPACES).some(entry => entry.options.priority === -10));
  assert.ok(app.errors.length);
});

test('pending interaction wins over running and unread status presentation', t => {
  const app = setup(t);
  const tree = app.render({ useSessionStatus: selector => selector(new Map([['s1', {
    pendingInteraction: { kind: 'approval' }, running: true, completionUnread: true,
  }]])) });
  const indicator = nodes(row(tree, 'session:s1'), node => node.props.className === 'dsmgr-status dsmgr-pending')[0];
  assert.ok(indicator);
  assert.equal(indicator.props['aria-label'], 'Needs attention: approval');
  assert.equal(nodes(indicator, node => node.type === 'native-state-dot')[0].props.state, 'warning');
});

test('unread completion uses native done dot and accessible label, absent on ordinary session', t => {
  const app = setup(t);
  const tree = app.render({ useSessionStatus: selector => selector(new Map([['s1', { running: false, completionUnread: true }]])) });
  const unread = nodes(row(tree, 'session:s1'), node => node.props['aria-label'] === 'Unread completion')[0];
  assert.ok(unread);
  assert.equal(nodes(unread, node => node.type === 'native-state-dot')[0].props.state, 'done');
  assert.equal(nodes(row(tree, 'session:s2'), node => node.props['aria-label'] === 'Unread completion').length, 0);
});

test('parent subagent count uses direct native catalog, live status precedence and list fallback', t => {
  const app = setup(t);
  Object.assign(app.sessions.value.byId, {
    childLive: { id: 'childLive', running: false },
    childStopped: { id: 'childStopped', running: true },
    childFallback: { id: 'childFallback', running: true },
    unrelated: { id: 'unrelated', parentId: 's1', running: true },
  });
  app.sessions.value.projectionsBySession = { s1: { values: { subagentCatalog: [
    { id: 'childLive' }, { id: 'childStopped' }, { id: 'childFallback' },
  ] } } };
  const statuses = new Map([
    ['s1', { running: false }], ['childLive', { running: true }], ['childStopped', { running: false }],
  ]);
  let tree = app.render({ useSessionStatus: selector => selector(statuses) });
  // The count lives in the status slot label instead of an inline "+N".
  const label = key => nodes(row(tree, key), node => String(node.props.className).startsWith('dsmgr-status'))[0].props['aria-label'];
  assert.equal(label('session:s1'), 'Running · 2 running subagents');
  assert.equal(nodes(tree, node => node.type === 'small').length, 0);
  assert.equal(label('session:s2'), undefined);
  app.sessions.value.projectionsBySession.s1.values.subagentCatalog = [];
  tree = app.render({ useSessionStatus: selector => selector(statuses) });
  assert.equal(label('session:s1'), undefined);
});

test('host change uses the latest stored value, a failed write reverts and is shown, and a cleared key resets', t => {
  const app = setup(t);
  app.render();
  const latest = model.renameFolder(fixtureState(), 'a', 'Latest state');
  app.storage.raw = JSON.stringify(latest);
  app.storage.emit(KEY, null);
  assert.match(text(row(app.render(), 'folder:a')), /Latest state/);
  assert.equal(app.errors.length, 0);
  app.storage.raw = JSON.stringify(fixtureState());
  app.storage.emit(KEY, new Error('Changed in another window'));
  assert.match(text(app.render()), /Operation failed: Changed in another window/);
  assert.match(text(row(app.render(), 'folder:a')), /Alpha/);
  assert.equal(app.errors.length, 1);
  app.storage.raw = null;
  app.storage.emit(KEY, null);
  assert.equal(nodes(app.render(), node => node.props['data-dsm-key'] === 'folder:a').length, 0);
  assert.equal(app.storage.writes, 0);
});

test('native UI primitives replace glyphs, use themed 14px rows and contain icon-only controls', t => {
  const app = setup(t);
  const tree = app.render();
  assert.equal(nodes(row(tree, 'session:s1'), node => node.type === 'native-state-dot').length, 0);
  assert.ok(nodes(row(tree, 'session:s2'), node => node.type === 'native-icon' && node.props.name === 'IconPinFillRegular').length);
  const css = text(nodes(tree, node => node.type === 'style')[0]);
  assert.match(css, /font:inherit/);
  assert.match(css, /data-archived=true\]>\.dsmgr-label\{color:var\(--dsw-alias-label-caption\)/);
  assert.match(css, /--dsw-alias-label-primary/);
  assert.doesNotMatch(text(tree), /Ctrl-click select|Shift-click range/);
  assert.equal(text(button(row(tree, 'folder:a'), 'New session')), '');
  assert.equal(text(nodes(row(tree, 'session:s1'), node => node.props.className === 'dsmgr-time')[0]), '1m');
});

test('nested folder icons cycle tones by depth and native menu exposes new, rename and delete actions', t => {
  const state = model.createFolder(fixtureState(), { id: 'child', parentId: 'a', workspaceId: 'w', name: 'Child' });
  const app = setup(t, { state });
  const tree = app.render();
  const tone = key => nodes(row(tree, key), node => node.props.className === 'dsmgr-folder-icon')[0].props['data-tone'];
  assert.deepEqual([tone('folder:a'), tone('folder:child')], [0, 1]);
  const menus = nodes(row(tree, 'folder:a'), node => node.type === 'native-menu');
  assert.deepEqual(menus[0].props.items.map(item => item.id), ['folder', 'session', 'rename', 'delete']);
  assert.equal(menus[0].props.portal, true);
});

test('right-clicking a row opens its action menu at the cursor; drafts keep the browser default', async t => {
  const app = setup(t);
  let prevented = false;
  row(app.render(), 'folder:a').props.onContextMenu(event({ clientX: 40, clientY: 90, preventDefault() { prevented = true; } }));
  assert.equal(prevented, true);
  let menu = nodes(row(app.render(), 'folder:a'), node => node.type === 'native-menu')[0];
  assert.equal(menu.props.open, true);
  assert.deepEqual(menu.props.anchorPoint, { x: 40, y: 90 });
  menu.props.onClose();
  menu = nodes(row(app.render(), 'folder:a'), node => node.type === 'native-menu')[0];
  assert.equal(menu.props.open, false);
  assert.equal(menu.props.anchorPoint, undefined);
  let draftPrevented = false;
  row(app.tree, 'session:blank').props.onContextMenu(event({ preventDefault() { draftPrevented = true; } }));
  assert.equal(draftPrevented, false);
  let sessionPrevented = false;
  row(app.render(), 'session:s1').props.onContextMenu(event({ clientX: 10, clientY: 20, preventDefault() { sessionPrevented = true; } }));
  assert.equal(sessionPrevented, true);
  menu = nodes(row(app.render(), 'session:s1'), node => node.type === 'native-menu')[0];
  assert.equal(menu.props.open, true);
  assert.deepEqual(menu.props.anchorPoint, { x: 10, y: 20 });
  assert.deepEqual(menu.props.items.map(item => item.id), ['pin', 'rename', 'tags', 'archive']);
  menu.props.onClose();
  assert.equal(nodes(row(app.render(), 'session:s1'), node => node.type === 'native-menu')[0].props.open, false);
  // Archived rows sit behind the Archived toggle; they get the same cursor menu with their single Restore action.
  await app.click(button(app.render(), 'Archived'));
  row(app.render(), 'session:archived').props.onContextMenu(event({ clientX: 5, clientY: 6, preventDefault() {} }));
  menu = nodes(row(app.render(), 'session:archived'), node => node.type === 'native-menu')[0];
  assert.deepEqual(menu.props.items.map(item => item.id), ['restore']);
  assert.deepEqual(menu.props.anchorPoint, { x: 5, y: 6 });
});

test('session rows have a quick archive button; archived rows get quick restore; drafts get neither', async t => {
  const app = setup(t);
  let tree = app.render();
  const quick = key => nodes(row(tree, key), node => node.type === 'button' && node.props.className === 'dsmgr-icon-button' && node.props['aria-label'] !== 'More actions');
  await app.click(quick('session:s1')[0]);
  assert.deepEqual(app.calls.at(-1), ['archive-native', 's1']);
  assert.equal(quick('session:blank').length, 0);
  await app.click(button(app.render(), 'Archived'));
  tree = app.render();
  assert.equal(quick('session:archived')[0].props['aria-label'], 'Restore');
});

test('custom folder colors persist, tint the tree through CSS variables and reset to theme defaults', t => {
  const app = setup(t);
  const COLORS = 'dsh.session-manager.folder-colors';
  const pickers = () => nodes(app.renderSettings(), node => node.type === 'button' && node.props.className === 'dsmgr-color');
  assert.equal(pickers().length, 3);
  assert.equal(nodes(app.renderSettings(), node => node.type === 'input' && node.props.type === 'color').length, 0);
  pickers()[1].props.onClick(event());
  const preset = nodes(app.renderSettings(), node => node.props.className === 'dsmgr-picker-preset' && node.props['aria-label'] === '#0ea5e9')[0];
  preset.props.onClick();
  assert.deepEqual(JSON.parse(app.storage.other[COLORS]), [null, '#0ea5e9', null]);
  const pressed = nodes(app.renderSettings(), node => node.props.className === 'dsmgr-picker-preset' && node.props['aria-pressed'] === true);
  assert.deepEqual(pressed.map(node => node.props['aria-label']), ['#0ea5e9'], 'the picker stays open and marks the new color');
  const hex = nodes(app.renderSettings(), node => node.type === 'input' && node.props['aria-label'] === 'Hex')[0];
  hex.props.onChange({ target: { value: '12345' } });
  assert.deepEqual(JSON.parse(app.storage.other[COLORS]), [null, '#0ea5e9', null], 'incomplete hex is kept as a draft');
  hex.props.onChange({ target: { value: '123456' } });
  assert.deepEqual(JSON.parse(app.storage.other[COLORS]), [null, '#123456', null]);
  const red = nodes(app.renderSettings(), node => node.type === 'input' && node.props['aria-label'] === 'R')[0];
  assert.equal(red.props.value, '18');
  assert.deepEqual(app.render().props.style, { '--dsmgr-tone-1': '#123456' });
  const reset = nodes(app.renderSettings(), node => node.type === 'button' && text(node) === 'Reset')[0];
  reset.props.onClick();
  assert.equal(app.storage.other[COLORS], undefined);
  assert.deepEqual(app.render().props.style, {});
  assert.equal(app.storage.writes, 0);
});

test('archived toggle mixes gray rows into normal ordering and folder, without a separate list or pin priority', async t => {
  const state = { ...fixtureState(), sessionFolders: { archived: 'a', s1: 'a' } };
  const app = setup(t, { state });
  app.sessions.value.byId.archived.updatedAt = 21;
  app.workspaces.value.pinnedSessionIds.push('archived');
  let tree = app.render();
  await app.click(button(tree, 'Archived'));
  tree = app.render();
  const archived = row(tree, 'session:archived');
  assert.equal(archived.props['data-archived'], true);
  assert.equal(archived.props.style.paddingLeft, row(tree, 'session:s1').props.style.paddingLeft);
  const order = nodes(tree, node => node.props['data-dsm-key']).map(node => node.props['data-dsm-key']);
  assert.ok(order.indexOf('session:archived') < order.indexOf('session:s1'));
  assert.equal(nodes(archived, node => node.props.className === 'dsmgr-pin').length, 0);
  assert.equal(nodes(tree, node => node.props.className === 'dsmgr-archived-list').length, 0);
  await app.click(archived);
  assert.equal(app.calls.some(call => call[0] === 'openSession'), false);
  assert.match(text(app.render()), /Restore this archived session/);
  await app.click(button(archived, 'Restore'));
  assert.deepEqual(app.calls.at(-1), ['unarchiveSession', 'archived']);
  await app.click(button(app.render(), 'Hide archived'));
  assert.equal(nodes(app.render(), node => node.props['data-dsm-key'] === 'session:archived').length, 0);
  assert.deepEqual(JSON.parse(app.storage.raw), state);
});

test('rendered pagination grows by five and shift selection excludes hidden sessions', async t => {
  const app = setup(t);
  for (let i = 0; i < 12; i++) {
    const id = 'extra' + i;
    app.sessions.value.ids.push(id);
    app.sessions.value.byId[id] = { id, title: id, updatedAt: 100 - i };
    app.workspaces.value.items[0].sessionIds.push(id);
  }
  let tree = app.render();
  const extras = () => nodes(tree, node => node.props['data-dsm-key']?.startsWith('session:extra')).length;
  assert.equal(extras(), 4); // The pinned s2 takes the first seat; blank does not consume one.
  assert.equal(nodes(tree, node => node.type === 'native-menu').flatMap(node => node.props.items).some(item => item.id === 'undo'), false);
  const more = nodes(tree, node => node.props.className === 'dsmgr-overflow')[0];
  await app.click(more);
  tree = app.render();
  assert.equal(extras(), 9);
  await app.click(row(tree, 'session:extra0'), { ctrlKey: true });
  tree = app.render();
  await app.click(row(tree, 'session:extra8'), { shiftKey: true });
  tree = app.render();
  assert.equal(nodes(tree, node => node.props['data-dsm-key'] === 'session:extra9').length, 0);
});

test('tags: checklist toggles persist, rows show dots, header filter narrows the tree, one-shot tags clear on open', async t => {
  const app = setup(t);
  const TAGS = 'dsh.session-manager.tags';
  const saved = () => JSON.parse(app.storage.other[TAGS]).sessions;
  const tagMenu = () => nodes(app.render(), node => node.type === 'native-menu' && node.props.anchor === null)[0];
  // Right-click opens the row's action menu; Tags… is one of its items.
  const openFor = key => {
    row(app.render(), key).props.onContextMenu(event({ clientX: 1, clientY: 2 }));
    nodes(row(app.render(), key), node => node.type === 'native-menu' && node.props.items.some(item => item.id === 'tags'))[0].props.onSelect('tags');
  };
  openFor('session:s1');
  assert.deepEqual(tagMenu().props.items.filter(item => item.id && !item.type).map(item => item.id).slice(0, 2), ['todo', 'revisit']);
  tagMenu().props.onSelect('todo');
  tagMenu().props.onSelect('revisit');
  assert.deepEqual(saved(), { s1: ['todo', 'revisit'] });
  assert.deepEqual(tagMenu().props.selectedIds, ['todo', 'revisit']);
  tagMenu().props.onClose();
  let tree = app.render();
  assert.equal(nodes(row(tree, 'session:s1'), node => node.props.className === 'dsmgr-tag-dot').length, 2);
  assert.equal(nodes(row(tree, 'session:s2'), node => node.props.className === 'dsmgr-tags').length, 0);
  const filter = nodes(tree, node => node.type === 'native-menu' && node.props.anchor?.props['aria-label'] === 'Filter by tag')[0];
  filter.props.onSelect('todo');
  tree = app.render();
  assert.equal(nodes(tree, node => node.props['data-dsm-key'] === 'session:s2').length, 0);
  assert.ok(nodes(tree, node => node.props.className === 'dsmgr-filter-chip').length);
  await app.click(row(tree, 'session:s1'));
  assert.deepEqual(saved(), { s1: ['todo'] });
  assert.deepEqual(app.calls.at(-1), ['openSession', 's1']);
});

test('dragging folders: row edges place before/after, a session row places after its parent level', t => {
  const app = setup(t);
  let tree = app.render();
  row(tree, 'folder:b').props.onDragStart(event());
  row(tree, 'folder:a').props.onDragOver(event({ clientY: 2, dataTransfer: {} }));
  assert.equal(row(app.render(), 'folder:a').props['data-drop-target'], 'before');
  row(app.render(), 'folder:a').props.onDrop(event({ clientY: 2 }));
  assert.deepEqual(JSON.parse(app.storage.raw).folders.map(folder => folder.id), ['b', 'a']);
  tree = app.render();
  row(tree, 'folder:b').props.onDragStart(event());
  row(tree, 'session:s1').props.onDrop(event());
  assert.deepEqual(JSON.parse(app.storage.raw).folders.map(folder => folder.id), ['a', 'b']);
  assert.equal(app.storage.writes, 2);
});

test('dropping into a collapsed folder opens it, and an open target is left alone', t => {
  const app = setup(t, { state: { ...fixtureState(), expanded: { 'folder:a': false } } });
  let tree = app.render();
  row(tree, 'folder:b').props.onDragStart(event());
  row(tree, 'folder:a').props.onDrop(event());
  let saved = JSON.parse(app.storage.raw);
  assert.equal(saved.expanded['folder:a'], true);
  assert.equal(saved.folders.find(folder => folder.id === 'b').parentId, 'a');
  const writes = app.storage.writes;
  // The target is already open now: a second drop must not add another expansion write.
  tree = app.render();
  row(tree, 'session:s1').props.onDragStart(event());
  row(tree, 'folder:a').props.onDrop(event());
  saved = JSON.parse(app.storage.raw);
  assert.equal(saved.sessionFolders.s1, 'a');
  assert.equal(app.storage.writes, writes + 1);
});

test('native context menus: contributions register, row triggers and the native More button target them, plugin actions run', async t => {
  const app = setup(t, { contextMenus: true });
  const tree = app.render();
  assert.deepEqual(app.menuContributions.map(c => c.id).sort(), [
    'dsmgr.folder.delete', 'dsmgr.folder.newFolder', 'dsmgr.folder.newSession', 'dsmgr.folder.rename',
    'dsmgr.session.tags', 'dsmgr.workspace.newFolder', 'dsmgr.workspace.newSession',
  ]);
  const byId = id => app.menuContributions.find(c => c.id === id);
  assert.equal(byId('dsmgr.workspace.newFolder').target, 'workspace');
  assert.equal(byId('dsmgr.workspace.newSession').order, 20);
  const folderTarget = byId('dsmgr.folder.newFolder').resolve({ folderId: 'a', workspaceId: 'w', displayTitle: 'Alpha' });
  assert.equal(folderTarget.length, 1);
  assert.equal(folderTarget[0].label, 'New folder');
  assert.equal(byId('dsmgr.folder.delete').resolve({ folderId: 'a', workspaceId: 'w', displayTitle: 'Alpha' })[0].danger, true);
  // Native session tags contribution only appears for live, non-archived rows.
  assert.equal(byId('dsmgr.session.tags').resolve({ sessionId: 'archived', displayTitle: 'Old' }).length, 0);
  assert.equal(byId('dsmgr.session.tags').resolve({ sessionId: 's1', displayTitle: 'First' }).length, 1);

  // Folder and session rows open the shared menu via useContextMenu; the More button uses the native factory.
  row(tree, 'folder:a').props.onContextMenu(event({ clientX: 30, clientY: 40 }));
  assert.deepEqual(app.calls.find(call => call[0] === 'openMenu'), ['openMenu',
    { kind: 'dsmgr-folder', value: { folderId: 'a', workspaceId: 'w', displayTitle: 'Alpha' } }, 'dsmgr:folder:a', 30, 40]);
  row(tree, 'session:s1').props.onContextMenu(event({ clientX: 5, clientY: 6 }));
  assert.deepEqual(app.calls.at(-1), ['openMenu',
    { kind: 'session', value: { sessionId: 's1', displayTitle: 'First' } }, 'dsmgr:session:s1', 5, 6]);
  const factory = nodes(row(tree, 'session:s1'), node => node.type === 'native-factory')[0];
  assert.equal(factory.props.name, 'contextMenu.button');
  assert.equal(factory.props.target.kind, 'session');
  assert.equal(factory.props.size, 'row');

  // Running a folder rename contribution opens the plugin's own dialog.
  byId('dsmgr.folder.rename').resolve({ folderId: 'a', workspaceId: 'w', displayTitle: 'Alpha' })[0].run();
  let modal = nodes(app.render(), node => node.type === 'native-modal')[0];
  assert.equal(modal.props.title, 'Rename');
  modal.props.onClose();
  // Running workspace new folder opens the create dialog.
  byId('dsmgr.workspace.newFolder').resolve({ workspaceId: 'w' })[0].run();
  modal = nodes(app.render(), node => node.type === 'native-modal')[0];
  assert.equal(modal.props.title, 'New folder');
  modal.props.onClose();
  // Running session tags opens the tag checklist.
  byId('dsmgr.session.tags').resolve({ sessionId: 's1', displayTitle: 'First' })[0].run();
  const tagMenu = nodes(app.render(), node => node.type === 'native-menu' && node.props.anchor === null)[0];
  assert.deepEqual(tagMenu.props.items.filter(item => item.id && !item.type).map(item => item.id).slice(0, 2), ['todo', 'revisit']);
  tagMenu.props.onClose();
});

test('native workspace actions: the tree hosts the rename and delete dialogs requested by native menus', async t => {
  const app = setup(t, { workspaceActions: true });
  app.workspaces.value.items.push({ workspaceId: 'w2', path: 'E:/other', title: 'Other', sessionIds: [] });
  app.setWorkspaceAction({ action: 'rename', workspaceId: 'w', displayTitle: 'Work', storedTitle: 'Work' });
  let tree = app.render();
  let modal = nodes(tree, node => node.type === 'native-modal')[0];
  assert.equal(modal.props.title, 'Rename workspace');
  let input = nodes(modal, node => node.type === 'input')[0];
  assert.equal(input.props.value, 'Work');
  const save = () => nodes(modal, node => node.type === 'button' && text(node) === 'Rename')[0];
  assert.equal(save().props.disabled, true);
  // Duplicate names are blocked with an alert, distinct names are saved and settled.
  input.props.onChange({ target: { value: 'Other' } });
  tree = app.render();
  modal = nodes(tree, node => node.type === 'native-modal')[0];
  assert.ok(nodes(modal, node => node.props.role === 'alert').some(node => text(node).includes('Other')));
  input = nodes(modal, node => node.type === 'input')[0];
  input.props.onChange({ target: { value: 'Renamed' } });
  tree = app.render();
  modal = nodes(tree, node => node.type === 'native-modal')[0];
  await app.click(nodes(modal, node => node.type === 'button' && text(node) === 'Rename')[0]);
  assert.deepEqual(app.calls.find(call => call[0] === 'renameWorkspace'), ['renameWorkspace', 'w', 'Renamed']);
  assert.equal(app.calls.filter(call => call[0] === 'settleWorkspaceAction').length, 1);

  app.setWorkspaceAction({ action: 'delete', workspaceId: 'w', displayTitle: 'Work', storedTitle: 'Work' });
  tree = app.render();
  modal = nodes(tree, node => node.type === 'native-modal')[0];
  assert.equal(modal.props.title, 'Delete workspace');
  assert.match(text(modal), /Work/);
  await app.click(nodes(modal, node => node.type === 'button' && text(node) === 'Delete workspace')[0]);
  assert.deepEqual(app.calls.find(call => call[0] === 'deleteWorkspace'), ['deleteWorkspace', 'w']);
  // The dialog stays open until the list projection drops the deleted Workspace, then settles.
  assert.equal(app.calls.filter(call => call[0] === 'settleWorkspaceAction').length, 1);
  tree = app.render();
  assert.equal(app.calls.filter(call => call[0] === 'settleWorkspaceAction').length, 2);
});

test('DSH 0.4 native workspace delete confirmation works without the removed rename callback', async t => {
  const app = setup(t, { workspaceActions: true, workspaceRename: false });
  assert.equal('renameWorkspace' in app.native.inject(), false);
  const tree = app.render();
  assert.ok(nodes(tree, node => node.props.className?.includes?.('dsmgr-workspace') && text(node).includes('Work')).length);
  assert.ok(app.entries.get(WORKSPACES).some(entry => entry.options.priority === -10));
  app.setWorkspaceAction({ action: 'delete', workspaceId: 'w', displayTitle: 'Work' });
  let modal = nodes(app.render(), node => node.type === 'native-modal')[0];
  assert.equal(modal.props.title, 'Delete workspace');
  assert.match(text(modal), /Work/);
  await app.click(nodes(modal, node => node.type === 'button' && text(node) === 'Cancel')[0]);
  assert.equal(app.calls.some(call => call[0] === 'deleteWorkspace'), false);
  assert.ok(app.calls.some(call => call[0] === 'settleWorkspaceAction'));
  app.setWorkspaceAction({ action: 'delete', workspaceId: 'w', displayTitle: 'Work' });
  modal = nodes(app.render(), node => node.type === 'native-modal')[0];
  await app.click(nodes(modal, node => node.type === 'button' && text(node) === 'Delete workspace')[0]);
  assert.deepEqual(app.calls.find(call => call[0] === 'deleteWorkspace'), ['deleteWorkspace', 'w']);
  const settled = app.calls.filter(call => call[0] === 'settleWorkspaceAction').length;
  app.render();
  assert.equal(app.calls.filter(call => call[0] === 'settleWorkspaceAction').length, settled + 1);
  // An old-style rename request without its callback or an unknown action must not crash or fall through to Delete.
  app.setWorkspaceAction({ action: 'rename', workspaceId: 'w', displayTitle: 'Work', storedTitle: 'Work' });
  assert.equal(nodes(app.render(), node => node.type === 'native-modal').length, 0);
  app.setWorkspaceAction({ action: 'unknown', workspaceId: 'w', displayTitle: 'Work' });
  assert.equal(nodes(app.render(), node => node.type === 'native-modal').length, 0);
  assert.equal(app.errors.length, 0);
});

test('native session row slots render alongside rows with bound injected hooks, locale and fallback quick actions', async t => {
  const app = setup(t, { legacyArchive: false });
  const archived = source(new Set(['s2']));
  const actionEntry = {
    options: { id: 'test-action', order: 50 }, locale: 'workspace',
    inject: () => ({ hooks: { archived: archived.list }, mute: id => app.calls.push(['mute', id]) }),
    component: props => ({ type: 'test-native-row-action', props: {
      sessionId: props.sessionId, displayTitle: props.displayTitle, archived: props.useArchived(set => set.has(props.sessionId)),
      hasT: typeof props.t === 'function', mute: props.mute } }),
  };
  const leadingEntry = {
    options: { id: 'test-leading', order: 20 },
    component: props => ({ type: 'test-native-leading', props: { sessionId: props.sessionId } }),
  };
  const trailingEntry = {
    options: { id: 'test-trailing', order: 10 },
    component: props => ({ type: 'test-native-trailing', props: { sessionId: props.sessionId } }),
  };
  const hoverEntry = {
    options: { id: 'test-hover', order: 10 },
    inject: () => ({ label: 'Hover extra' }),
    component: props => ({ type: 'test-native-hover', props: { sessionId: props.sessionId, label: props.label } }),
  };
  app.entries.set(ROW_ACTION, [...app.entries.get(ROW_ACTION), actionEntry]);
  app.entries.set('sidebar.session.row.leading', [leadingEntry]);
  app.entries.set('sidebar.session.row.trailing', [trailingEntry]);
  app.entries.set('sidebar.session.row.hover', [hoverEntry]);
  const tree = app.render();
  const s1 = row(tree, 'session:s1');
  const action = nodes(s1, node => node.type === 'test-native-row-action')[0];
  assert.equal(action.props.sessionId, 's1');
  assert.equal(action.props.displayTitle, 'First');
  assert.equal(action.props.archived, false);
  assert.equal(action.props.hasT, true);
  action.props.mute('s1');
  assert.deepEqual(app.calls.at(-1), ['mute', 's1']);
  assert.equal(nodes(s1, node => node.type === 'test-native-leading').length, 1);
  assert.equal(nodes(s1, node => node.type === 'test-native-trailing' && node.props.sessionId === 's1').length, 1);
  assert.ok(nodes(s1, node => node.props.className === 'dsmgr-native-trailing').length);
  // The native row.action entries replace the plugin's duplicate quick archive button.
  assert.equal(nodes(s1, node => node.type === 'button' && node.props['aria-label'] === 'Archive').length, 0);
  // Hover card section is rendered inside the card (raw content slot node until the card resolves it).
  const card = nodes(tree, node => node.type === 'native-hovercard' && node.props.anchor?.props['data-dsm-key'] === 'session:s1')[0];
  const hoverNodes = card.props.content.children.at(-1);
  assert.equal(Array.isArray(hoverNodes), true);
  assert.equal(hoverNodes[0].props.entry, hoverEntry);
  assert.equal(hoverNodes[0].props.owner.sessionId, 's1');
  assert.equal(hoverNodes[0].props.standard.useContextMenu, app.menuBindings);
  // Leading slot yields to the plugin's status dot while the session is running.
  const statuses = new Map([['s1', { running: true }]]);
  const busyTree = app.render({ useSessionStatus: selector => selector(statuses) });
  assert.equal(nodes(row(busyTree, 'session:s1'), node => node.type === 'test-native-leading').length, 0);
  // Archived and blank rows omit row action entries.
  await app.click(button(app.render(), 'Archived'));
  const archivedTree = app.render();
  assert.equal(nodes(row(archivedTree, 'session:archived'), node => node.type === 'test-native-row-action').length, 1);
  assert.equal(nodes(row(archivedTree, 'session:blank'), node => node.type === 'test-native-row-action').length, 0);
});

// ---------------------------------------------------------------------------
// Pinned section (docs/prd-pinned-section.md)
// ---------------------------------------------------------------------------
const PINNED_KEY = 'dsh.session-manager.pinned';
const TAGS_KEY = 'dsh.session-manager.tags';
const pinnedRowsIn = tree => nodes(tree, node => node.props['data-dsm-key']?.startsWith?.('pinned:'));
const pinnedKeys = tree => pinnedRowsIn(tree).map(node => node.props['data-dsm-key']);
const pinnedBlock = tree => nodes(tree, node => node.props.className === 'dsmgr-pinned')[0];
const pinnedPrefs = app => JSON.parse(app.storage.other[PINNED_KEY]);

test('pinned section lists unarchived pinned sessions flat across workspaces, independent of collapse, and never duplicates counts', t => {
  const state = { ...fixtureState(), sessionFolders: { s1: 'a', s2: 'b' }, expanded: { 'workspace:"w"': false, 'folder:a': false } };
  const app = setup(t, { state });
  const statuses = new Map([['s1', { running: true }], ['orphan', { completionUnread: true }]]);
  const render = (props = {}) => app.render({ useSessionStatus: selector => selector(statuses), ...props });
  app.workspaces.value.pinnedSessionIds = ['s2', 's1', 'orphan', 'archived', 'blank'];
  let tree = render();
  assert.deepEqual(pinnedKeys(tree), ['pinned:s2', 'pinned:s1', 'pinned:orphan']);
  const block = pinnedBlock(tree);
  assert.ok(block);
  assert.equal(block.props.role, 'group');
  assert.equal(block.props['aria-label'], 'Pinned');
  assert.equal(nodes(block, node => node.props.className === 'dsmgr-pinned-title')[0].children[0], 'Pinned');
  assert.equal(nodes(block, node => node.props.className === 'dsmgr-pinned-count')[0].children[0], 3);
  // The workspace is collapsed, so no tree session rows exist, yet the pinned copies are visible.
  assert.equal(nodes(tree, node => node.props['data-dsm-key'] === 'session:s1').length, 0);
  const rowS2 = row(tree, 'pinned:s2');
  assert.equal(rowS2.props['data-kind'], 'session');
  assert.equal(rowS2.props['data-pinned'], true);
  assert.equal(rowS2.props['aria-level'], 1);
  assert.equal(rowS2.props['aria-selected'], undefined);
  assert.equal(rowS2.props.className.includes('dsmgr-pinned-row'), true);
  assert.deepEqual(rowS2.props.style, { paddingLeft: 8 });
  // No folder icon, no "pinned" pin marker inside the pinned section itself.
  assert.equal(nodes(rowS2, node => node.props.className === 'dsmgr-folder-icon').length, 0);
  assert.equal(nodes(rowS2, node => node.props.className === 'dsmgr-pin').length, 0);
  assert.equal(text(nodes(rowS2, node => node.props.className === 'dsmgr-label')[0]), 'Second');
  // Activity summaries still count real membership only (s1, s2, orphan) - not the pinned duplicates.
  const headerMenus = nodes(nodes(tree, node => node.type === 'header')[0], node => node.type === 'native-menu' && node.props.className === 'dsmgr-folder-count');
  assert.equal(headerMenus[0].props.footer[0].text, 'All workspaces, including ungrouped · Idle 1 · Unarchived sessions 3');
  // Expanding the workspace shows the same session in the tree too, with its pin marker and original folder position.
  app.workspaces.value.items[0].sessionIds = ['s1', 's2', 'blank', 'archived', 'orphan'];
  app.storage.raw = JSON.stringify({ ...JSON.parse(app.storage.raw), expanded: { 'workspace:"w"': true } });
  app.storage.emit(KEY, null);
  tree = render();
  assert.ok(row(tree, 'session:s1'));
  assert.ok(row(tree, 'session:s2'));
  assert.ok(row(tree, 'pinned:s1'));
  assert.ok(nodes(row(tree, 'session:s2'), node => node.props.className === 'dsmgr-pin').length);
  assert.equal(nodes(tree, node => node.props.className === 'dsmgr-pinned-count')[0].children[0], 3);
  // No pins at all: no block, no heading, no divider.
  app.workspaces.value.pinnedSessionIds = [];
  tree = render();
  assert.equal(pinnedBlock(tree), undefined);
  assert.equal(nodes(tree, node => node.props.className === 'dsmgr-pinned-divider').length, 0);
});

test('native list mode never renders the pinned section or writes pinned preferences', t => {
  const app = setup(t, { mode: 'false' });
  assert.equal(app.entries.get(WORKSPACES).some(entry => entry.options.priority === -10), false);
  assert.equal(app.storage.other[PINNED_KEY], undefined);
});

test('pinned hover card adds the workspace/folder location; ungrouped and workspace-root sessions show the right text', t => {
  let state = fixtureState();
  state = model.createFolder(state, { id: 'child', parentId: 'a', workspaceId: 'w', name: 'Child' });
  state = { ...state, sessionFolders: { s1: 'child' } };
  const app = setup(t, { state });
  app.workspaces.value.pinnedSessionIds = ['s1', 's2', 'orphan'];
  const tree = app.render();
  const hoverCard = key => nodes(tree, node => node.type === 'native-hovercard' && node.props.anchor?.props['data-dsm-key'] === key)[0];
  const location = key => {
    const child = hoverCard(key).props.content.children.filter(Boolean).find(node => node.props.className === 'dsmgr-hover-location');
    return child.children.join('');
  };
  assert.equal(location('pinned:s1'), 'Work / Alpha / Child');
  assert.equal(location('pinned:s2'), 'Work');
  assert.equal(location('pinned:orphan'), 'Ungrouped');
  // The tree copy keeps the existing hover content without an extra location line.
  assert.equal(hoverCard('session:s1').props.content.children.filter(Boolean).some(node => node.props.className === 'dsmgr-hover-location'), false);
});

test('pinned section collapses, remembers the state, and never touches the folder store or its undo history', async t => {
  const app = setup(t);
  let tree = app.render();
  const toggle = () => nodes(pinnedBlock(app.render()), node => node.props.className === 'dsmgr-pinned-toggle')[0];
  assert.equal(toggle().props['aria-expanded'], true);
  assert.equal(toggle().props['aria-label'], 'Collapse pinned section');
  await app.click(toggle());
  assert.deepEqual(pinnedPrefs(app), { version: 1, collapsed: true, order: [] });
  assert.equal(app.storage.writes, 0);
  tree = app.render();
  assert.equal(nodes(tree, node => node.props.className === 'dsmgr-pinned-toggle')[0].props['aria-expanded'], false);
  assert.equal(pinnedKeys(tree).length, 0);
  assert.equal(nodes(tree, node => node.props.className === 'dsmgr-pinned-count')[0].children[0], 1);
  assert.ok(row(tree, 'session:s2'));
  assert.equal(nodes(tree, node => node.props.className === 'dsmgr-pinned-divider').length, 1);
  await app.click(nodes(pinnedBlock(tree), node => node.props.className === 'dsmgr-pinned-toggle')[0]);
  assert.equal(pinnedPrefs(app).collapsed, false);
  assert.equal(pinnedKeys(app.render()).length, 1);
  // Other windows' changes arrive through the host subscription.
  app.storage.other[PINNED_KEY] = JSON.stringify({ version: 1, collapsed: true, order: [] });
  app.storage.emit(PINNED_KEY, null);
  assert.equal(pinnedKeys(app.render()).length, 0);
  app.storage.other[PINNED_KEY] = JSON.stringify({ version: 1, collapsed: false, order: [] });
  app.storage.emit(PINNED_KEY, null);
  assert.deepEqual(pinnedKeys(app.render()), ['pinned:s2']);
  assert.equal(app.storage.writes, 0);
  // Turning the tree off in settings returns to the native list and keeps both preference files intact.
  app.renderToggle().props.onChange(false);
  assert.equal(app.entries.get(WORKSPACES).some(entry => entry.options.priority === -10), false);
  assert.equal(app.storage.writes, 0);
  assert.ok(app.storage.other[PINNED_KEY]);
});

test('pinned drag reorders one row with an insertion line, keeps tree order and undo untouched, and new pins go first', async t => {
  const app = setup(t);
  app.workspaces.value.pinnedSessionIds = ['s1', 's2', 'orphan'];
  let tree = app.render();
  assert.deepEqual(pinnedKeys(tree), ['pinned:s1', 'pinned:s2', 'pinned:orphan']);
  const treeOrder = () => nodes(app.render(), node => node.props['data-dsm-key']?.startsWith?.('session:')).map(node => node.props['data-dsm-key']);
  const before = treeOrder();
  // Drag s2 to the top half of s1: insertion line above s1, drop places s2 before s1.
  row(tree, 'pinned:s2').props.onDragStart(event());
  row(tree, 'pinned:s1').props.onDragOver(event({ clientY: 2, dataTransfer: {} }));
  tree = app.render();
  assert.equal(row(tree, 'pinned:s1').props['data-drop-target'], 'before');
  assert.equal(row(tree, 'pinned:s2').props['data-drop-target'], undefined);
  row(tree, 'pinned:s1').props.onDrop(event({ clientY: 2 }));
  assert.deepEqual(pinnedPrefs(app), { version: 1, collapsed: false, order: ['s2', 's1', 'orphan'] });
  assert.equal(app.storage.writes, 0, 'pinned ordering must not write the folder store');
  tree = app.render();
  assert.deepEqual(pinnedKeys(tree), ['pinned:s2', 'pinned:s1', 'pinned:orphan']);
  assert.deepEqual(treeOrder(), before, 'tree order is unaffected by pinned ordering');
  // Drag s2 below orphan (bottom half): placed at the end.
  row(tree, 'pinned:s2').props.onDragStart(event());
  row(tree, 'pinned:orphan').props.onDragOver(event({ clientY: 30, dataTransfer: {} }));
  assert.equal(row(app.render(), 'pinned:orphan').props['data-drop-target'], 'after');
  row(app.render(), 'pinned:orphan').props.onDrop(event({ clientY: 30 }));
  assert.deepEqual(pinnedPrefs(app).order, ['s1', 'orphan', 's2']);
  // Dropping on itself, on an unknown target, or cancelling never changes the order.
  tree = app.render();
  const stored = app.storage.other[PINNED_KEY];
  row(tree, 'pinned:s1').props.onDragStart(event());
  row(tree, 'pinned:s1').props.onDragOver(event({ clientY: 2, dataTransfer: {} }));
  row(tree, 'pinned:s1').props.onDrop(event({ clientY: 2 }));
  row(tree, 'pinned:s1').props.onDragEnd(event());
  assert.equal(app.storage.other[PINNED_KEY], stored);
  // Ctrl+Z after pinned ordering does not undo it.
  row(app.render(), 'pinned:s1').props.onDragStart(event());
  row(app.render(), 'pinned:s2').props.onDrop(event({ clientY: 30 }));
  assert.deepEqual(pinnedPrefs(app).order, ['orphan', 's2', 's1']);
  const afterDrag = app.storage.other[PINNED_KEY];
  app.tree.props.onKeyDown({ key: 'z', ctrlKey: true, metaKey: false, shiftKey: false, target: { closest: () => null }, preventDefault() {}, stopPropagation() {} });
  assert.equal(app.storage.other[PINNED_KEY], afterDrag);
  assert.equal(app.storage.writes, 0);
  // A newly pinned session (first in the native set, absent from the manual order) goes to the front.
  app.sessions.value.byId.fresh = { id: 'fresh', title: 'Fresh', displayTitle: 'Fresh', updatedAt: 1 };
  app.sessions.value.ids.push('fresh');
  app.workspaces.value.items[0].sessionIds.push('fresh');
  app.workspaces.value.pinnedSessionIds = ['fresh', 's1', 'orphan', 's2'];
  tree = app.render();
  assert.deepEqual(pinnedKeys(tree), ['pinned:fresh', 'pinned:orphan', 'pinned:s2', 'pinned:s1']);
  assert.deepEqual(pinnedPrefs(app).order, ['orphan', 's2', 's1'], 'viewing a new pin does not rewrite the manual record');
});

test('pinned membership changes prune unpinned and archived records, keep unknown ids, and re-pinning puts the session first', t => {
  const app = setup(t);
  app.workspaces.value.pinnedSessionIds = ['s1', 's2', 'orphan'];
  app.storage.other[PINNED_KEY] = JSON.stringify({ version: 1, collapsed: false, order: ['gone', 's1', 's2', 'orphan'] });
  app.storage.emit(PINNED_KEY, null);
  assert.deepEqual(pinnedKeys(app.render()), ['pinned:s1', 'pinned:s2', 'pinned:orphan']);
  assert.equal(app.storage.other[PINNED_KEY].includes('gone'), true, 'unknown ids are not cleaned up');
  // Unpinning s2 removes its record; the unknown id stays.
  app.workspaces.value.pinnedSessionIds = ['s1', 'orphan'];
  let tree = app.render();
  assert.deepEqual(pinnedPrefs(app).order, ['gone', 's1', 'orphan']);
  assert.deepEqual(pinnedKeys(tree), ['pinned:s1', 'pinned:orphan']);
  // Re-pinning treats s2 as new: first, ahead of the retained manual order.
  app.workspaces.value.pinnedSessionIds = ['s2', 's1', 'orphan'];
  tree = app.render();
  assert.deepEqual(pinnedKeys(tree), ['pinned:s2', 'pinned:s1', 'pinned:orphan']);
  assert.equal(app.storage.other[PINNED_KEY].includes('"s2"'), false, 'a new pin is not written into the manual order until a drag');
  // Archiving removes the record as well (native archive also unpins).
  app.workspaces.value.archivedSessionIds = ['archived', 'orphan'];
  app.workspaces.value.pinnedSessionIds = ['s2', 's1'];
  tree = app.render();
  assert.deepEqual(pinnedKeys(tree), ['pinned:s2', 'pinned:s1']);
  assert.deepEqual(pinnedPrefs(app).order, ['gone', 's1']);
  assert.equal(app.storage.writes, 0);
});

test('pinned section follows the tag filter, hides while searching or without matches, and ignores show-archived', async t => {
  const app = setup(t);
  app.workspaces.value.pinnedSessionIds = ['s1', 's2'];
  app.storage.other[TAGS_KEY] = JSON.stringify({ version: 1, tags: [
    { id: 'todo', name: 'TODO', color: '#6366f1', once: false }, { id: 'later', name: 'Later', color: '#ef4444', once: false },
  ], sessions: { s1: ['todo'], orphan: ['later'] } });
  app.storage.emit(TAGS_KEY, null);
  let tree = app.render();
  const filter = () => nodes(app.render(), node => node.type === 'native-menu' && node.props.anchor?.props['aria-label'] === 'Filter by tag')[0];
  assert.deepEqual(pinnedKeys(tree), ['pinned:s1', 'pinned:s2']);
  filter().props.onSelect('todo');
  tree = app.render();
  assert.deepEqual(pinnedKeys(tree), ['pinned:s1']);
  assert.equal(nodes(pinnedBlock(tree), node => node.props.className === 'dsmgr-pinned-count')[0].children[0], 1);
  // Filter active: pinned rows are not draggable and drag start is refused.
  assert.equal(row(tree, 'pinned:s1').props.draggable, false);
  let prevented = false;
  row(tree, 'pinned:s1').props.onDragStart(event({ preventDefault() { prevented = true; } }));
  assert.equal(prevented, true);
  // A filter with no pinned match hides the whole block (no title, placeholder or divider).
  filter().props.onSelect('later');
  tree = app.render();
  assert.equal(pinnedBlock(tree), undefined);
  assert.ok(row(tree, 'session:orphan'));
  // Clearing the filter restores the section and its full count.
  await app.click(button(tree, 'Clear tag filter'));
  tree = app.render();
  assert.deepEqual(pinnedKeys(tree), ['pinned:s1', 'pinned:s2']);
  // Opening search hides the pinned section even before any query is typed; closing brings it back.
  await app.click(button(tree, 'Search sessions'));
  tree = app.render();
  assert.equal(pinnedBlock(tree), undefined);
  const input = nodes(tree, node => node.type === 'input' && node.props['aria-label'] === 'Search sessions')[0];
  input.props.onChange({ target: { value: 'Second' } });
  assert.equal(pinnedBlock(app.render()), undefined);
  await app.click(button(app.render(), 'Close'));
  assert.deepEqual(pinnedKeys(app.render()), ['pinned:s1', 'pinned:s2']);
  // Showing archived only affects the tree.
  await app.click(button(app.render(), 'Archived'));
  tree = app.render();
  assert.deepEqual(pinnedKeys(tree), ['pinned:s1', 'pinned:s2']);
  assert.ok(row(tree, 'session:archived'));
});

test('clicking a pinned row opens the session, clears tree multi-selection, and its menu exposes the session actions', async t => {
  const app = setup(t);
  let tree = app.render();
  // Ctrl-click two tree rows to build a tree multi-selection.
  row(tree, 'session:s1').props.onClick(event({ ctrlKey: true }));
  row(app.render(), 'session:s2').props.onClick(event({ ctrlKey: true }));
  tree = app.render();
  assert.ok(nodes(tree, node => node.props.className?.includes?.('dsmgr-selected')).length > 1);
  await app.click(row(tree, 'pinned:s2'), { ctrlKey: true });
  assert.deepEqual(app.calls.at(-1), ['openSession', 's2']);
  tree = app.render();
  assert.equal(nodes(tree, node => node.props.className?.includes?.('dsmgr-selected')).length, 0);
  // Pinned row's own "More actions" menu offers the session actions in the PRD order.
  const menu = nodes(row(tree, 'pinned:s2'), node => node.type === 'native-menu')[0];
  assert.deepEqual(menu.props.items.map(item => item.id), ['unpin', 'rename', 'tags', 'archive']);
  // Rename and archive delegate to the native adapter with the same session id.
  menu.props.onSelect('rename');
  assert.deepEqual(app.calls.find(call => call[0] === 'rename'), ['rename', 's2', 'Second']);
  await app.click(button(app.render(), 'Archive'));
  assert.deepEqual(app.calls.find(call => call[0] === 'archive-native'), ['archive-native', 's2']);
  // Unpin goes through the native uiWorkspace.
  tree = app.render();
  nodes(row(tree, 'pinned:s2'), node => node.type === 'native-menu')[0].props.onSelect('unpin');
  await flush();
  assert.deepEqual(app.calls.find(call => call[0] === 'unpinSession'), ['unpinSession', 's2']);
});

test('only pinned rows offer a hover crosshair button, placed right of More, that locates the tree copy without opening the session', async t => {
  const app = setup(t, { contextMenus: true });
  app.workspaces.value.pinnedSessionIds = ['s2', 's1'];
  let tree = app.render();
  const locateButton = (root, key) => nodes(row(root, key), node => node.type === 'button' && node.props['aria-label'] === 'Locate in tree')[0];
  assert.ok(locateButton(tree, 'pinned:s2'), 'pinned rows have a crosshair');
  assert.equal(locateButton(tree, 'pinned:s2').props.title, 'Locate in tree');
  assert.equal(locateButton(tree, 'pinned:s2').props.type, 'button');
  // It sits right after the native More trigger and ahead of the plugin's quick archive button.
  const actions = nodes(row(tree, 'pinned:s2'), node => node.props.className === 'dsmgr-actions')[0];
  assert.deepEqual(actions.children.filter(Boolean).map(node => node.type === 'native-factory' ? node.props.name : node.props['aria-label']),
    ['contextMenu.button', 'Locate in tree', 'Archive']);
  // The tree copy, including a search result, never repeats the button.
  assert.equal(locateButton(tree, 'session:s2'), undefined);
  assert.equal(nodes(tree, node => node.props['aria-label'] === 'Locate in tree' && node.props['data-dsm-key'] !== undefined).length, 0);
  // Drafts, archived rows and folders get no crosshair.
  assert.equal(nodes(row(tree, 'session:blank'), node => node.props['aria-label'] === 'Locate in tree').length, 0);
  await app.click(button(app.render(), 'Archived'));
  tree = app.render();
  assert.equal(nodes(row(tree, 'session:archived'), node => node.props['aria-label'] === 'Locate in tree').length, 0);
  assert.equal(nodes(row(tree, 'folder:a'), node => node.props['aria-label'] === 'Locate in tree').length, 0);
  await app.click(button(tree, 'Hide archived'));
  // With a tag filter active the pinned crosshair clears the filter, reveals the tree row, and never opens the session.
  app.storage.other[TAGS_KEY] = JSON.stringify({ version: 1, tags: [{ id: 'todo', name: 'TODO', color: '#6366f1', once: false }], sessions: { s2: ['todo'] } });
  app.storage.emit(TAGS_KEY, null);
  tree = app.render();
  nodes(tree, node => node.type === 'native-menu' && node.props.anchor?.props['aria-label'] === 'Filter by tag')[0].props.onSelect('todo');
  tree = app.render();
  assert.deepEqual(pinnedKeys(tree), ['pinned:s2']);
  await app.click(locateButton(tree, 'pinned:s2'));
  tree = app.render();
  assert.equal(app.calls.some(call => call[0] === 'openSession'), false, 'locating must not open the session');
  assert.equal(nodes(tree, node => node.props.className === 'dsmgr-filter-chip').length, 0);
  assert.ok(app.calls.some(call => call[0] === 'scroll' && call[1].includes('session:s2')));
  assert.equal(app.calls.filter(call => call[0] === 'focus').at(-1)[1], '[data-dsm-key="session:s2"]');
  assert.equal(row(tree, 'session:s2').props.className.includes('dsmgr-flash'), true);
  assert.equal(row(tree, 'pinned:s2').props.className.includes('dsmgr-flash'), false);
  // With search open and typing, the pinned section hides; its crosshair still targets the tree copy.
  await app.click(button(tree, 'Search sessions'));
  nodes(app.render(), node => node.type === 'input' && node.props['aria-label'] === 'Search sessions')[0].props.onChange({ target: { value: 'Second' } });
  tree = app.render();
  assert.equal(pinnedBlock(tree), undefined);
  assert.equal(nodes(tree, node => node.type === 'button' && node.props['aria-label'] === 'Locate in tree').length, 0);
});

test('locate in tree clears search and tag filter, expands ancestors and pagination, scrolls, focuses and briefly highlights without opening', async t => {
  let state = fixtureState();
  const sessionFolders = { s2: 'a' };
  for (let i = 1; i <= 6; i++) sessionFolders['p' + i] = 'a';
  state = { ...state, sessionFolders, expanded: { 'workspace:"w"': false, 'folder:a': false, 'folder:b': false } };
  const app = setup(t, { state });
  // Seven pinned sessions share folder a: s2 is the oldest, so it sits beyond the default five-seat page.
  for (let i = 1; i <= 6; i++) {
    const id = 'p' + i;
    app.sessions.value.ids.push(id);
    app.sessions.value.byId[id] = { id, title: id, displayTitle: id, updatedAt: 100 - i };
    app.workspaces.value.items[0].sessionIds.push(id);
  }
  app.sessions.value.byId.s2.updatedAt = 1;
  app.workspaces.value.pinnedSessionIds = ['p1', 'p2', 'p3', 'p4', 'p5', 'p6', 's2'];
  app.storage.other[TAGS_KEY] = JSON.stringify({ version: 1, tags: [{ id: 'todo', name: 'TODO', color: '#6366f1', once: false }], sessions: { s2: ['todo'] } });
  app.storage.emit(TAGS_KEY, null);
  let tree = app.render();
  assert.equal(nodes(tree, node => node.props['data-dsm-key'] === 'session:s2').length, 0, 's2 starts beyond the first page');
  // Activate the tag filter: only the tagged pinned session remains in the section.
  nodes(tree, node => node.type === 'native-menu' && node.props.anchor?.props['aria-label'] === 'Filter by tag')[0].props.onSelect('todo');
  tree = app.render();
  assert.deepEqual(pinnedKeys(tree), ['pinned:s2']);
  // Hold the pinned row's crosshair button, then open search and type a query (the pinned section hides).
  const pinnedLocate = nodes(row(tree, 'pinned:s2'), node => node.type === 'button' && node.props['aria-label'] === 'Locate in tree')[0];
  assert.ok(pinnedLocate);
  await app.click(button(tree, 'Search sessions'));
  nodes(app.render(), node => node.type === 'input' && node.props['aria-label'] === 'Search sessions')[0].props.onChange({ target: { value: 'Second' } });
  tree = app.render();
  assert.equal(pinnedBlock(tree), undefined);
  // Locating clears both the open search and the tag filter, expands ancestors and the page, and reveals the tree copy.
  await app.click(pinnedLocate);
  tree = app.render();
  assert.equal(app.calls.some(call => call[0] === 'openSession'), false);
  assert.deepEqual(JSON.parse(app.storage.raw).expanded, { 'workspace:"w"': true, 'folder:a': true, 'folder:b': false });
  assert.equal(nodes(tree, node => node.props.className === 'dsmgr-filter-chip').length, 0);
  assert.equal(nodes(tree, node => node.type === 'input' && node.props['aria-label'] === 'Search sessions').length, 0);
  assert.ok(app.calls.some(call => call[0] === 'scroll' && call[1].includes('session:s2')));
  assert.ok(app.calls.some(call => call[0] === 'focus' && call[1].includes('session:s2')));
  assert.equal(row(tree, 'session:s2').props.className.includes('dsmgr-flash'), true);
  assert.equal(row(tree, 'pinned:s2').props.className.includes('dsmgr-flash'), false);
  // Locate missing: a pinned session absent from the tree reports the dedicated message and does not open.
  app.sessions.value.byId.ghost = { id: 'ghost', title: 'Ghost', displayTitle: 'Ghost', updatedAt: 1 };
  app.workspaces.value.pinnedSessionIds = ['ghost'];
  tree = app.render();
  const scrolls = app.calls.filter(call => call[0] === 'scroll').length;
  await app.click(nodes(row(tree, 'pinned:ghost'), node => node.type === 'button' && node.props['aria-label'] === 'Locate in tree')[0]);
  tree = app.render();
  assert.match(text(tree), /Session not found in the tree/);
  assert.equal(app.calls.filter(call => call[0] === 'scroll').length, scrolls);
  assert.equal(app.calls.some(call => call[0] === 'openSession'), false);
});

test('native context menus no longer expose locate-in-tree, and the native row opener targets the pinned copy', async t => {
  const app = setup(t, { contextMenus: true });
  let tree = app.render();
  assert.equal(app.menuContributions.some(contribution => contribution.id === 'dsmgr.session.locate'), false);
  const sessionContributions = app.menuContributions.filter(contribution => contribution.target === 'session');
  assert.deepEqual(sessionContributions.map(contribution => contribution.id), ['dsmgr.session.tags']);
  for (const contribution of sessionContributions) {
    const items = contribution.resolve({ sessionId: 's1', displayTitle: 'First' });
    assert.equal(items.some(item => item.id === 'locateInTree' || /locate/i.test(item.label)), false);
  }
  row(tree, 'pinned:s2').props.onMouseDown(event());
  row(tree, 'pinned:s2').props.onContextMenu(event({ clientX: 12, clientY: 34 }));
  assert.deepEqual(app.calls.find(call => call[0] === 'openMenu'), ['openMenu', { kind: 'session', value: { sessionId: 's2', displayTitle: 'Second' } }, 'dsmgr:pinned:s2', 12, 34]);
  // The native More button on a pinned row uses the factory with the pinned opener.
  const factory = nodes(row(tree, 'pinned:s2'), node => node.type === 'native-factory')[0];
  assert.equal(factory.props.name, 'contextMenu.button');
  assert.equal(factory.props.opener, 'dsmgr:pinned:s2');
  assert.equal(factory.props.target.kind, 'session');
});

test('unpinning moves focus to the next pinned row, then the previous one, and back to the tree row when the section disappears', async t => {
  const app = setup(t);
  app.workspaces.value.pinnedSessionIds = ['s1', 's2', 'orphan'];
  let tree = app.render();
  const focusCalls = () => app.calls.filter(call => call[0] === 'focus').map(call => call[1]);
  // Middle row: next row wins.
  row(tree, 'pinned:s2').props.onFocus();
  nodes(row(tree, 'pinned:s2'), node => node.type === 'native-menu')[0].props.onSelect('unpin');
  await flush();
  app.workspaces.value.pinnedSessionIds = ['s1', 'orphan'];
  tree = app.render();
  assert.equal(focusCalls().at(-1), '[data-dsm-key="pinned:orphan"]');
  // Last row: previous row wins.
  row(tree, 'pinned:orphan').props.onFocus();
  nodes(row(tree, 'pinned:orphan'), node => node.type === 'native-menu')[0].props.onSelect('unpin');
  await flush();
  app.workspaces.value.pinnedSessionIds = ['s1'];
  tree = app.render();
  assert.equal(focusCalls().at(-1), '[data-dsm-key="pinned:s1"]');
  // Sole pinned row: the section disappears and focus falls back to the tree copy.
  row(tree, 'pinned:s1').props.onFocus();
  nodes(row(tree, 'pinned:s1'), node => node.type === 'native-menu')[0].props.onSelect('unpin');
  await flush();
  app.workspaces.value.pinnedSessionIds = [];
  tree = app.render();
  assert.equal(pinnedBlock(tree), undefined);
  assert.equal(focusCalls().at(-1), '[data-dsm-key="session:s1"]');
  // A pin-set change that leaves the focused row pinned does not move focus.
  app.workspaces.value.pinnedSessionIds = ['s1', 's2'];
  tree = app.render();
  row(tree, 'pinned:s1').props.onFocus();
  const count = focusCalls().length;
  app.workspaces.value.pinnedSessionIds = ['s1', 's2', 'orphan'];
  app.render();
  assert.equal(focusCalls().length, count);
  // Focus parked in an unrelated widget (the composer) is never pulled into the sidebar by a remote unpin.
  row(app.render(), 'pinned:s1').props.onFocus();
  const previousActive = global.document.activeElement;
  global.document.activeElement = { tagName: 'TEXTAREA', closest: () => null };
  try {
    app.workspaces.value.pinnedSessionIds = ['s2'];
    app.render();
    assert.equal(focusCalls().length, count);
  } finally { global.document.activeElement = previousActive; }
  // Archiving from the pinned menu moves focus to the surviving neighbor, never revealing the archived tree copy.
  app.workspaces.value.pinnedSessionIds = ['s1', 's2'];
  tree = app.render();
  row(tree, 'pinned:s1').props.onFocus();
  nodes(row(tree, 'pinned:s1'), node => node.type === 'native-menu')[0].props.onSelect('archive');
  await flush();
  app.workspaces.value.pinnedSessionIds = ['s2'];
  app.workspaces.value.archivedSessionIds = ['archived', 's1'];
  app.render();
  assert.equal(focusCalls().length, count + 1);
  assert.equal(focusCalls().at(-1), '[data-dsm-key="pinned:s2"]');
});

test('corrupt pinned preferences fall back to native order, expanded, pause writes, and report the problem', async t => {
  const app = setup(t);
  app.workspaces.value.pinnedSessionIds = ['s2', 's1'];
  app.storage.other[PINNED_KEY] = '{broken';
  app.storage.emit(PINNED_KEY, null);
  assert.equal(app.errors.length, 1);
  let tree = app.render();
  assert.ok(nodes(tree, node => node.props.role === 'alert' && text(node).includes('Pinned section preferences could not be read')).length);
  assert.deepEqual(pinnedKeys(tree), ['pinned:s2', 'pinned:s1'], 'native pin order, default expanded');
  // Collapse and drag are refused without overwriting the corrupt value.
  await app.click(nodes(pinnedBlock(tree), node => node.props.className === 'dsmgr-pinned-toggle')[0]);
  assert.equal(app.storage.other[PINNED_KEY], '{broken');
  assert.match(text(app.render()), /Operation failed: Pinned section preferences could not be read/);
  row(app.render(), 'pinned:s2').props.onDragStart(event());
  row(app.render(), 'pinned:s1').props.onDrop(event({ clientY: 30 }));
  assert.equal(app.storage.other[PINNED_KEY], '{broken');
  // A structurally invalid value is treated the same way.
  app.storage.other[PINNED_KEY] = JSON.stringify({ version: 1, collapsed: 'yes', order: [] });
  app.storage.emit(PINNED_KEY, null);
  tree = app.render();
  assert.ok(nodes(tree, node => node.props.role === 'alert' && text(node).includes('Pinned section preferences could not be read')).length);
  // A later valid value from another window restores normal operation.
  app.storage.other[PINNED_KEY] = JSON.stringify({ version: 1, collapsed: true, order: ['s1', 's2'] });
  app.storage.emit(PINNED_KEY, null);
  tree = app.render();
  assert.equal(nodes(tree, node => node.props.role === 'alert' && text(node).includes('Pinned section preferences could not be read')).length, 0);
  assert.equal(pinnedKeys(tree).length, 0);
  assert.equal(app.storage.writes, 0);
});

test('keyboard navigation runs continuously from pinned rows into the tree; F2 renames and Enter opens pinned sessions', async t => {
  const app = setup(t);
  app.workspaces.value.pinnedSessionIds = ['s2', 's1'];
  const tree = app.render();
  const root = tree.props.ref.current;
  const keys = ['pinned:s2', 'pinned:s1', 'workspace', 'session:s1'];
  const elements = keys.map(key => ({ dataset: { dsmKey: key }, focused: 0, clicked: 0,
    focus() { this.focused++; app.calls.push(['focusEl', key]); },
    click() { this.clicked++; if (key.startsWith('pinned:')) row(app.tree, key).props.onClick(event()); },
    closest(selector) { return selector === '[role=treeitem]' || selector === '[data-dsm-key]' ? this : null; } }));
  root.querySelectorAll = () => elements;
  const key = (name, index, extra = {}) => tree.props.onKeyDown({ key: name, target: elements[index],
    ctrlKey: false, metaKey: false, shiftKey: false, preventDefault() {}, stopPropagation() {}, ...extra });
  key('ArrowDown', 0); assert.equal(elements[1].focused, 1);
  key('ArrowDown', 1); assert.equal(elements[2].focused, 1);
  key('End', 0); assert.equal(elements[3].focused, 1);
  key('Home', 3); assert.equal(elements[0].focused, 1);
  key('ArrowUp', 0); assert.equal(elements[0].focused, 2, 'clamped at the first row');
  // F2 on a pinned row renames the same session via the native adapter.
  key('F2', 0);
  assert.deepEqual(app.calls.find(call => call[0] === 'rename'), ['rename', 's2', 'Second']);
  // Enter activates the focused pinned row, which opens the session.
  key('Enter', 1);
  await flush();
  assert.deepEqual(app.calls.at(-1), ['openSession', 's1']);
});

// Workspace ordering is owned by the native registry: these tests mock ctx.workspaces.insertBefore only.
const wsRow = (tree, path) => {
  const match = nodes(tree, node => node.props.className === 'dsmgr-row dsmgr-workspace' && node.props.title === path)[0];
  assert.ok(match, `Expected workspace row ${path}`);
  return match;
};
// The whole workspace group (header + its rows) is the drop target: the native row shows one insertion line for the block.
const wsGroup = (tree, path) => {
  const header = wsRow(tree, path);
  const match = nodes(tree, node => node.props.role === 'group' && Array.isArray(node.children) && node.children[0] === header)[0];
  assert.ok(match, `Expected workspace group ${path}`);
  return match;
};
const threeWorkspaces = app => {
  app.workspaces.value.items = [
    { workspaceId: 'a', path: 'E:/a', title: 'Alpha', sessionIds: [] },
    { workspaceId: 'b', path: 'E:/b', title: 'Beta', sessionIds: ['s1'] },
    { workspaceId: 'c', path: 'E:/c', title: 'Gamma', sessionIds: ['s2'] },
  ];
};

test('workspace drag reorders through ctx.workspaces.insertBefore with before/after anchors and no plugin writes', async t => {
  const app = setup(t);
  threeWorkspaces(app);
  const reorders = [];
  app.workspaces.insertBefore = async (...args) => { reorders.push(args); };
  let tree = app.render();
  assert.equal(wsRow(tree, 'E:/a').props.draggable, true);
  // Drop on the top half: insertion line above the target. Dropping a before b is already its position: no call.
  wsRow(tree, 'E:/a').props.onDragStart(event());
  wsGroup(tree, 'E:/b').props.onDragOver(event({ clientY: 2, dataTransfer: {} }));
  tree = app.render();
  assert.equal(wsGroup(tree, 'E:/b').props['data-drop-target'], 'before');
  assert.equal(wsGroup(tree, 'E:/a').props['data-drop-target'], undefined);
  assert.equal(wsRow(tree, 'E:/b').props['data-drop-target'], undefined, 'the insertion line sits on the whole group, not the header row');
  wsGroup(tree, 'E:/b').props.onDrop(event({ clientY: 2 }));
  await flush();
  assert.deepEqual(reorders, [], 'dropping in place is a no-op');
  // Bottom half of b: a moves after b, anchored on the next real workspace c.
  tree = app.render();
  wsRow(tree, 'E:/a').props.onDragStart(event());
  wsGroup(tree, 'E:/b').props.onDragOver(event({ clientY: 30, dataTransfer: {} }));
  tree = app.render();
  assert.equal(wsGroup(tree, 'E:/b').props['data-drop-target'], 'after');
  wsGroup(tree, 'E:/b').props.onDrop(event({ clientY: 30 }));
  await flush();
  assert.deepEqual(reorders, [['a', 'c']]);
  assert.equal(app.storage.writes, 0, 'native workspace ordering must not write the folder store');
  assert.deepEqual(Object.keys(app.storage.other), [], 'the plugin keeps no second workspace order');
  // After the last workspace the native call gets no anchor (append).
  reorders.length = 0;
  tree = app.render();
  wsRow(tree, 'E:/a').props.onDragStart(event());
  wsGroup(tree, 'E:/c').props.onDragOver(event({ clientY: 30, dataTransfer: {} }));
  wsGroup(tree, 'E:/c').props.onDrop(event({ clientY: 30 }));
  await flush();
  assert.deepEqual(reorders, [['a']]);
  // Before the first workspace: plain before anchor.
  reorders.length = 0;
  tree = app.render();
  wsRow(tree, 'E:/c').props.onDragStart(event());
  wsGroup(tree, 'E:/a').props.onDragOver(event({ clientY: 2, dataTransfer: {} }));
  wsGroup(tree, 'E:/a').props.onDrop(event({ clientY: 2 }));
  await flush();
  assert.deepEqual(reorders, [['c', 'a']]);
  // The rendered order follows the native list order; the plugin never reorders it locally.
  const [a, b, c] = app.workspaces.value.items;
  app.workspaces.set({ ...app.workspaces.value, items: [b, c, a] });
  tree = app.render();
  assert.deepEqual(nodes(tree, node => node.props.className === 'dsmgr-row dsmgr-workspace' && node.props.title).map(node => node.props.title),
    ['E:/b', 'E:/c', 'E:/a']);
  // Same-row drop, dropping without a preceding drag, and cancelling with drag end never call the command.
  reorders.length = 0;
  wsRow(tree, 'E:/a').props.onDragStart(event());
  wsGroup(tree, 'E:/a').props.onDragOver(event({ clientY: 30, dataTransfer: {} }));
  wsGroup(tree, 'E:/a').props.onDrop(event({ clientY: 30 }));
  wsRow(tree, 'E:/a').props.onDragEnd(event());
  wsGroup(tree, 'E:/c').props.onDrop(event({ clientY: 2 }));
  await flush();
  assert.deepEqual(reorders, []);
  // Hover then cancel: the insertion line disappears and nothing is persisted.
  wsRow(tree, 'E:/b').props.onDragStart(event());
  wsGroup(tree, 'E:/c').props.onDragOver(event({ clientY: 2, dataTransfer: {} }));
  tree = app.render();
  assert.equal(wsGroup(tree, 'E:/c').props['data-drop-target'], 'before');
  wsRow(tree, 'E:/b').props.onDragEnd(event());
  tree = app.render();
  assert.equal(wsGroup(tree, 'E:/c').props['data-drop-target'], undefined);
  assert.deepEqual(reorders, []);
  assert.equal(app.errors.length, 0);
  assert.equal(app.storage.writes, 0);
});

test('session drags still move into workspace rows; workspace drags never move sessions and ignore ungrouped', async t => {
  const app = setup(t, { state: { ...fixtureState(), sessionFolders: { s1: 'a' } } });
  const reorders = [];
  app.workspaces.insertBefore = async (...args) => { reorders.push(args); };
  let tree = app.render();
  // A session dragged onto the workspace row still moves to that workspace's root (existing dropProps path).
  row(tree, 'session:s1').props.onDragStart(event());
  wsRow(tree, 'E:/work').props.onDragOver(event({ clientY: 2, dataTransfer: {} }));
  tree = app.render();
  assert.equal(wsRow(tree, 'E:/work').props['data-drop-target'], 'into');
  wsRow(tree, 'E:/work').props.onDrop(event({ clientY: 2 }));
  assert.deepEqual(JSON.parse(app.storage.raw).sessionFolders, {});
  assert.equal(app.storage.writes, 1);
  assert.deepEqual(reorders, []);
  // A workspace drag over a folder or session row does not move anything and does not call the native command.
  tree = app.render();
  wsRow(tree, 'E:/work').props.onDragStart(event());
  row(tree, 'folder:a').props.onDragOver(event({ clientY: 2, dataTransfer: {} }));
  row(tree, 'folder:a').props.onDrop(event({ clientY: 2 }));
  wsGroup(tree, 'E:/work').props.onDragOver(event({ clientY: 20, dataTransfer: {} }));
  wsGroup(tree, 'E:/work').props.onDrop(event({ clientY: 20 }));
  assert.equal(app.storage.writes, 1);
  assert.deepEqual(JSON.parse(app.storage.raw).sessionFolders, {});
  assert.deepEqual(reorders, []);
  // The ungrouped bucket is not a real workspace: never a workspace drag source or reorder target.
  const ungrouped = nodes(tree, node => node.props.className === 'dsmgr-row dsmgr-workspace' && !node.props.title)[0];
  assert.ok(ungrouped);
  assert.equal(ungrouped.props.draggable, undefined);
  const ungroupedGroup = nodes(tree, node => node.props.role === 'group' && Array.isArray(node.children) && node.children[0] === ungrouped)[0];
  assert.ok(ungroupedGroup);
  assert.equal(ungroupedGroup.props.onDragOver, undefined);
  assert.equal(ungroupedGroup.props.onDrop, undefined);
  ungrouped.props.onDragOver(event({ clientY: 2, dataTransfer: {} }));
  ungrouped.props.onDrop(event({ clientY: 2 }));
  assert.deepEqual(reorders, []);
  wsRow(tree, 'E:/work').props.onDragEnd(event());
  assert.equal(app.errors.length, 0);
});

test('workspace rows reorder only when native insertBefore and per-workspace access allow it', async t => {
  const app = setup(t);
  threeWorkspaces(app);
  const reorders = [];
  app.workspaces.insertBefore = async (...args) => { reorders.push(args); };
  // No access hook in this shell: rows are not draggable and drag start is refused.
  let tree = app.render({ useWorkspaceAccess: undefined });
  for (const path of ['E:/a', 'E:/b', 'E:/c']) assert.equal(wsRow(tree, path).props.draggable, false);
  let prevented = false;
  wsRow(tree, 'E:/a').props.onDragStart(event({ preventDefault() { prevented = true; } }));
  assert.equal(prevented, true);
  wsGroup(tree, 'E:/b').props.onDrop(event({ clientY: 2 }));
  wsGroup(tree, 'E:/b').props.onDragOver(event({ clientY: 2, dataTransfer: {} }));
  await flush();
  assert.deepEqual(reorders, []);
  // Hook present but command missing (older shell): still disabled.
  delete app.workspaces.insertBefore;
  tree = app.render({ useWorkspaceAccess: () => true });
  assert.equal(wsRow(tree, 'E:/a').props.draggable, false);
  // Per-workspace access: the native hook decides which rows can be dragged.
  app.workspaces.insertBefore = async (...args) => { reorders.push(args); };
  const asked = [];
  tree = app.render({ useWorkspaceAccess: (id, action) => { asked.push([id, action]); return id !== 'a'; } });
  assert.deepEqual(asked.sort(), [['a', 'workspace/insertBefore'], ['b', 'workspace/insertBefore'], ['c', 'workspace/insertBefore']]);
  assert.equal(wsRow(tree, 'E:/a').props.draggable, false);
  assert.equal(wsRow(tree, 'E:/b').props.draggable, true);
  assert.equal(wsRow(tree, 'E:/c').props.draggable, true);
  // A denied row cannot start a drag; dropping onto another row does nothing.
  prevented = false;
  wsRow(tree, 'E:/a').props.onDragStart(event({ preventDefault() { prevented = true; } }));
  assert.equal(prevented, true);
  wsGroup(tree, 'E:/c').props.onDragOver(event({ clientY: 30, dataTransfer: {} }));
  wsGroup(tree, 'E:/c').props.onDrop(event({ clientY: 30 }));
  // A denied workspace row inside an allowed group keeps the same group-level drop target; the denied row itself never starts a drag.
  wsRow(tree, 'E:/b').props.onDragStart(event());
  wsGroup(tree, 'E:/c').props.onDragOver(event({ clientY: 30, dataTransfer: {} }));
  wsGroup(tree, 'E:/c').props.onDrop(event({ clientY: 30 }));
  await flush();
  assert.deepEqual(reorders, [['b']]);
});

test('workspace reordering is disabled while filtering or searching and reports native rejections', async t => {
  const app = setup(t);
  threeWorkspaces(app);
  app.storage.other[TAGS_KEY] = JSON.stringify({ version: 1,
    tags: [{ id: 'todo', name: 'TODO', color: '#6366f1', once: false }], sessions: { s1: ['todo'] } });
  app.storage.emit(TAGS_KEY, null);
  let reject = false;
  app.workspaces.insertBefore = async () => { if (reject) throw new Error('reorder rejected'); };
  let tree = app.render();
  // Search mode: workspace dragging is off.
  await app.click(button(tree, 'Search sessions'));
  tree = app.render();
  assert.equal(wsRow(tree, 'E:/a').props.draggable, false);
  await app.click(button(tree, 'Close'));
  // Tag filter: only the matching workspace remains, and it cannot be dragged.
  const filter = () => nodes(app.render(), node => node.type === 'native-menu' && node.props.anchor?.props['aria-label'] === 'Filter by tag')[0];
  filter().props.onSelect('todo');
  tree = app.render();
  assert.equal(wsRow(tree, 'E:/b').props.draggable, false);
  filter().props.onSelect('todo');
  tree = app.render();
  assert.equal(wsRow(tree, 'E:/b').props.draggable, true);
  // A rejected native call is reported and shown, and the tree recovers for the next drag.
  reject = true;
  wsRow(tree, 'E:/a').props.onDragStart(event());
  wsGroup(tree, 'E:/b').props.onDrop(event({ clientY: 30 }));
  await flush();
  assert.equal(app.errors.length, 1);
  assert.match(text(app.render()), /Operation failed: reorder rejected/);
  reject = false;
  tree = app.render();
  assert.equal(wsRow(tree, 'E:/a').props.draggable, true);
});

test('a pending native workspace reorder locks further workspace drags until it settles', async t => {
  const app = setup(t);
  threeWorkspaces(app);
  const calls = [];
  let release;
  app.workspaces.insertBefore = (...args) => { calls.push(args); return new Promise(resolve => { release = resolve; }); };
  let tree = app.render();
  wsRow(tree, 'E:/a').props.onDragStart(event());
  wsGroup(tree, 'E:/c').props.onDrop(event({ clientY: 30 }));
  assert.equal(calls.length, 1);
  tree = app.render();
  assert.equal(wsRow(tree, 'E:/a').props.draggable, false);
  assert.equal(wsRow(tree, 'E:/b').props.draggable, false);
  let prevented = false;
  wsRow(tree, 'E:/a').props.onDragStart(event({ preventDefault() { prevented = true; } }));
  assert.equal(prevented, true);
  wsGroup(tree, 'E:/c').props.onDrop(event({ clientY: 30 }));
  assert.equal(calls.length, 1, 'no second reorder while one is in flight');
  release();
  await flush();
  await flush();
  tree = app.render();
  assert.equal(wsRow(tree, 'E:/a').props.draggable, true);
});

test('row drags draw the native drag preview through the primitives hook and clear it on drag end', t => {
  const app = setup(t);
  app.workspaces.value.pinnedSessionIds = ['s1', 's2'];
  app.workspaces.value.items.push({ workspaceId: 'w2', path: 'E:/w2', title: 'Work2', sessionIds: [] });
  app.workspaces.insertBefore = async () => {};
  let tree = app.render();
  const preview = () => app.previewCalls.filter(call => call[0] !== 'use');
  assert.deepEqual(app.previewCalls.find(call => call[0] === 'use'),
    ['use', 'dsmgr-drag-preview', ['--dsh-sidebar-row-padding', '--dsh-sidebar-label-gap', '--dsh-sidebar-paint-inset']]);
  // Tree session and folder rows share one handler.
  let start = event();
  row(tree, 'session:s1').props.onDragStart(start);
  assert.deepEqual(preview(), [['start', start]]);
  row(tree, 'session:s1').props.onDragEnd(event());
  assert.deepEqual(preview().map(call => call[0]), ['start', 'clear']);
  // Pinned rows have their own handler.
  tree = app.render();
  start = event();
  row(tree, 'pinned:s2').props.onDragStart(start);
  assert.deepEqual(preview().at(-1), ['start', start]);
  row(tree, 'pinned:s2').props.onDragEnd(event());
  assert.equal(preview().at(-1)[0], 'clear');
  // Workspace headers too.
  tree = app.render();
  start = event();
  wsRow(tree, 'E:/work').props.onDragStart(start);
  assert.deepEqual(preview().at(-1), ['start', start]);
  wsRow(tree, 'E:/work').props.onDragEnd(event());
  assert.equal(preview().at(-1)[0], 'clear');
  // A successful drop retires the preview itself: the source row can re-render before dragend fires.
  const clears = () => preview().filter(call => call[0] === 'clear').length;
  let before = clears();
  tree = app.render();
  row(tree, 'pinned:s2').props.onDragStart(event());
  row(tree, 'pinned:s1').props.onDrop(event({ clientY: 2 }));
  assert.equal(clears(), before + 1, 'pinned drop clears its preview');
  tree = app.render();
  before = clears();
  row(tree, 'session:s1').props.onDragStart(event());
  row(tree, 'folder:a').props.onDrop(event({ clientY: 2 }));
  assert.equal(clears(), before + 1, 'session/folder drop clears its preview');
  tree = app.render();
  before = clears();
  wsRow(tree, 'E:/work').props.onDragStart(event());
  wsGroup(tree, 'E:/w2').props.onDrop(event({ clientY: 30 }));
  assert.equal(clears(), before + 1, 'workspace drop clears its preview');
  // A refused drag start never asks the hook to draw; a stray drag end may still clear.
  const starts = preview().filter(call => call[0] === 'start').length;
  tree = app.render({ useWorkspaceAccess: undefined });
  wsRow(tree, 'E:/work').props.onDragStart(event());
  wsRow(tree, 'E:/work').props.onDragEnd(event());
  assert.equal(preview().filter(call => call[0] === 'start').length, starts);
  assert.equal(app.errors.length, 0);
});

test('older shells without the drag preview hook fall back to the browser preview and still reorder', async t => {
  const app = setup(t, { dragPreview: false });
  threeWorkspaces(app);
  const reorders = [];
  app.workspaces.insertBefore = async (...args) => { reorders.push(args); };
  const tree = app.render();
  assert.deepEqual(app.previewCalls, []);
  wsRow(tree, 'E:/a').props.onDragStart(event());
  wsGroup(tree, 'E:/c').props.onDragOver(event({ clientY: 30, dataTransfer: {} }));
  wsGroup(tree, 'E:/c').props.onDrop(event({ clientY: 30 }));
  await flush();
  assert.deepEqual(reorders, [['a']]);
  assert.equal(app.errors.length, 0);
});

// ---------------------------------------------------------------------------
// Workspace scope selector regression coverage
// ---------------------------------------------------------------------------
const scopeMenu = tree => nodes(tree, node => node.type === 'native-menu' &&
  String(node.props.anchor?.props.className).split(' ').includes('dsmgr-scope'))[0];
const twoScopeWorkspaces = app => {
  app.workspaces.value.items.push({ workspaceId: 'w2', path: 'E:/second', title: 'Second', sessionIds: ['t1', 't2'] });
  Object.assign(app.sessions.value.byId, {
    t1: { id: 't1', title: 'Other one', displayTitle: 'Other one', updatedAt: 15, running: false },
    t2: { id: 't2', title: 'Other two', displayTitle: 'Other two', updatedAt: 5, running: false },
  });
  app.sessions.value.ids.push('t1', 't2');
};

test('scope selector defaults to all and persists the selected Workspace under the versioned key', async t => {
  const app = setup(t);
  twoScopeWorkspaces(app);
  let tree = app.render();
  let menu = scopeMenu(tree);
  assert.ok(menu);
  assert.equal(menu.props.anchor.props['aria-haspopup'], 'menu');
  assert.equal(menu.props.anchor.props['aria-label'], 'Workspace scope: All workspaces');
  assert.equal(menu.props.selectedId, 'all');
  assert.equal(menu.props.anchor.props['aria-expanded'], false);
  assert.deepEqual(menu.props.items.map(item => item.label), ['All workspaces', 'Work', 'Second']);
  assert.ok(row(tree, 'session:orphan'));
  await app.click(menu.props.anchor);
  tree = app.render();
  menu = scopeMenu(tree);
  assert.equal(menu.props.open, true);
  assert.equal(menu.props.anchor.props['aria-expanded'], true);
  menu.props.onSelect('workspace:w2');
  await flush();
  assert.equal(app.storage.other[SCOPE_KEY], JSON.stringify({ version: 1, mode: 'workspace', workspaceId: 'w2' }));
  tree = app.render();
  menu = scopeMenu(tree);
  assert.equal(menu.props.selectedId, 'workspace:w2');
  assert.equal(menu.props.anchor.props['aria-label'], 'Workspace scope: Second');
  assert.equal(menu.props.open, false);
  assert.doesNotMatch(text(tree), /Ungrouped|First/);
  assert.equal(nodes(tree, node => ['session:s1', 'session:orphan'].includes(node.props['data-dsm-key'])).length, 0);
  assert.ok(row(tree, 'session:t1'));
  assert.equal(app.calls.some(call => ['createSession', 'openSession', 'startSession', 'openWorkspace'].includes(call[0])), false);
});

test('duplicate Workspace titles add path context while selection keeps stable IDs', async t => {
  const app = setup(t);
  app.workspaces.value.items = [
    { workspaceId: 'a', path: 'E:/alpha', title: 'Same name', sessionIds: [] },
    { workspaceId: 'b', path: 'E:/beta', title: 'Same name', sessionIds: [] },
    { workspaceId: 'c', path: 'E:/unique', title: 'Unique', sessionIds: [] },
  ];
  const menu = scopeMenu(app.render());
  assert.deepEqual(menu.props.items.map(item => item.label), [
    'All workspaces', 'Same name (E:/alpha)', 'Same name (E:/beta)', 'Unique',
  ]);
  assert.deepEqual(menu.props.items.map(item => item.id), ['all', 'workspace:a', 'workspace:b', 'workspace:c']);
  menu.props.onSelect('workspace:b');
  await flush();
  const selectedMenu = scopeMenu(app.render());
  assert.equal(selectedMenu.props.selectedId, 'workspace:b');
  assert.equal(selectedMenu.props.anchor.props.title, 'Same name (E:/beta)');
  assert.equal(selectedMenu.props.anchor.props['aria-label'], 'Workspace scope: Same name (E:/beta)');
  assert.equal(app.storage.other[SCOPE_KEY], JSON.stringify({ version: 1, mode: 'workspace', workspaceId: 'b' }));
});

test('corrupt scope preference falls back to all and preserves saved bytes', async t => {
  const app = setup(t, { preferences: { [SCOPE_KEY]: '{broken' } });
  twoScopeWorkspaces(app);
  assert.equal(app.errors.length, 1);
  let tree = app.render();
  assert.equal(scopeMenu(tree).props.selectedId, 'all');
  assert.match(text(tree), /Workspace display scope could not be read/);
  assert.ok(row(tree, 'session:orphan'));
  scopeMenu(tree).props.onSelect('workspace:w2');
  await flush();
  assert.equal(app.storage.other[SCOPE_KEY], '{broken');
  assert.equal(app.storage.writes, 0);
  assert.equal(app.calls.some(call => ['createSession', 'openSession', 'startSession', 'openWorkspace'].includes(call[0])), false);
  tree = app.render();
  assert.match(text(tree), /Workspace display scope could not be read/);
  assert.equal(scopeMenu(tree).props.selectedId, 'all');
  assert.equal(app.storage.other[SCOPE_KEY], '{broken');
});

test('scope preference syncs from another shell and a rejected write restores the Host value', async t => {
  const app = setup(t);
  twoScopeWorkspaces(app);
  app.render();
  scopeMenu(app.render()).props.onSelect('workspace:w');
  await flush();
  const saved = JSON.stringify({ version: 1, mode: 'workspace', workspaceId: 'w' });
  assert.equal(app.storage.other[SCOPE_KEY], saved);
  // A focused-window refresh picks up another shell's stored scope, including the full key===null refresh.
  const external = JSON.stringify({ version: 1, mode: 'workspace', workspaceId: 'w2' });
  app.storage.other[SCOPE_KEY] = external;
  app.storage.emit(null, null);
  let tree = app.render();
  assert.equal(scopeMenu(tree).props.selectedId, 'workspace:w2');
  assert.ok(row(tree, 'session:t1'));
  assert.equal(nodes(tree, node => node.props['data-dsm-key'] === 'session:s1').length, 0);
  // A rejected write restores the latest Host scope (not the attempted selection) and reports the failure.
  app.storage.other[SCOPE_KEY] = external;
  app.storage.emit(SCOPE_KEY, new Error('Changed in another window'));
  tree = app.render();
  assert.equal(scopeMenu(tree).props.selectedId, 'workspace:w2');
  assert.ok(row(tree, 'session:t1'));
  assert.match(text(tree), /Changed in another window/);
  const originalSetItem = app.storage.setItem;
  app.storage.setItem = (key, value) => {
    if (key === SCOPE_KEY) {
      app.storage.other[SCOPE_KEY] = saved;
      app.storage.emit(SCOPE_KEY, new Error('Scope changed in another window'));
      return;
    }
    originalSetItem(key, value);
  };
  scopeMenu(app.render()).props.onSelect('workspace:w2');
  await flush();
  tree = app.render();
  assert.equal(scopeMenu(tree).props.selectedId, 'workspace:w');
  assert.match(text(tree), /Scope changed in another window/);
  assert.ok(row(tree, 'session:s1'));
  assert.equal(nodes(tree, node => node.props['data-dsm-key'] === 'session:t1').length, 0);
  assert.equal(app.storage.writes, 0);
});

test('scope write failure with corrupt recovery pauses later writes and preserves corrupt bytes', async t => {
  const app = setup(t, { preferences: { [SCOPE_KEY]: JSON.stringify({ version: 1, mode: 'all', workspaceId: null }) } });
  twoScopeWorkspaces(app);
  app.render();
  const originalSetItem = app.storage.setItem;
  let scopeWrites = 0;
  app.storage.setItem = (key, value) => {
    if (key === SCOPE_KEY) {
      scopeWrites++;
      app.storage.other[SCOPE_KEY] = '{broken-after-write}';
      throw new Error('Scope write failed');
    }
    originalSetItem(key, value);
  };
  scopeMenu(app.render()).props.onSelect('workspace:w2');
  await flush();
  let tree = app.render();
  assert.equal(scopeWrites, 1);
  assert.equal(app.storage.other[SCOPE_KEY], '{broken-after-write}');
  assert.equal(scopeMenu(tree).props.selectedId, 'all');
  assert.match(text(tree), /Workspace display scope could not be read/);
  scopeMenu(tree).props.onSelect('workspace:w');
  await flush();
  tree = app.render();
  assert.equal(scopeWrites, 1);
  assert.equal(app.storage.other[SCOPE_KEY], '{broken-after-write}');
  assert.equal(scopeMenu(tree).props.selectedId, 'all');
});

test('selected Workspace scope filters tree, pinned rows, summaries, and search results', async t => {
  let state = fixtureState();
  state = { ...state, sessionFolders: { s1: 'a', s2: 'b', orphan: 'a', t1: 'b2' },
    expanded: { 'workspace:"w2"': true } };
  state = model.createFolder(state, { id: 'b2', workspaceId: 'w2', name: 'Other folder' });
  const app = setup(t, { state });
  twoScopeWorkspaces(app);
  app.workspaces.value.pinnedSessionIds = ['s2', 't2', 'orphan', 's1'];
  const nativePinsBefore = [...app.workspaces.value.pinnedSessionIds];
  const storeBefore = app.storage.raw;
  const statuses = new Map([
    ['s1', { pendingInteraction: { kind: 'approval' } }],
    ['t1', { running: true }],
    ['t2', { completionUnread: true }],
    ['orphan', { completionUnread: true }],
  ]);
  const render = () => app.render({ useSessionStatus: selector => selector(statuses) });
  scopeMenu(render()).props.onSelect('workspace:w');
  await flush();
  let tree = render();
  // Tree: only w; w2 and ungrouped are absent.
  assert.ok(row(tree, 'folder:a'));
  assert.ok(row(tree, 'folder:b'));
  assert.ok(row(tree, 'session:s1'));
  for (const key of ['folder:b2', 'session:t1', 'session:t2', 'session:orphan']) {
    assert.equal(nodes(tree, node => node.props['data-dsm-key'] === key).length, 0, key + ' is outside scope');
  }
  // Pinned rows: only in-scope pins remain, and native pinned members plus the folder store are untouched.
  assert.deepEqual(pinnedKeys(tree), ['pinned:s2', 'pinned:s1']);
  assert.deepEqual(app.workspaces.value.pinnedSessionIds, nativePinsBefore);
  assert.equal(app.storage.raw, storeBefore);
  // Activity total and workspace summary count only in-scope sessions and never the pinned copies.
  const header = nodes(tree, node => node.type === 'header')[0];
  const totalMenu = nodes(header, node => node.type === 'native-menu' && node.props.className === 'dsmgr-folder-count')[0];
  assert.equal(totalMenu.props.footer[0].text, 'Includes all folders in this workspace · Idle 1 · Unarchived sessions 2');
  const workspace = nodes(tree, node => node.props.className === 'dsmgr-row dsmgr-workspace' && text(node).includes('Work'))[0];
  const workspaceMenu = nodes(workspace, node => node.type === 'native-menu' && node.props.className === 'dsmgr-folder-count')[0];
  assert.equal(workspaceMenu.props.footer[0].text, 'Includes all folders in this workspace · Idle 1 · Unarchived sessions 2');
  // Location lookup stays strictly scoped: no fallback to another or the ungrouped group.
  const hiddenOrphan = app.sessions.value.byId.orphan;
  app.workspaces.value.pinnedSessionIds = ['t2', 's2'];
  tree = render();
  assert.deepEqual(pinnedKeys(tree), ['pinned:s2']);
  const location = key => {
    const card = nodes(tree, node => node.type === 'native-hovercard' && node.props.anchor?.props['data-dsm-key'] === key)[0];
    return card.props.content.children.filter(Boolean).find(node => node.props.className === 'dsmgr-hover-location').children.join('');
  };
  assert.equal(location('pinned:s2'), 'Work / Beta');
  assert.equal(hiddenOrphan.id, 'orphan');
  // Local search matches only visible sessions, even when the out-of-scope session title matches.
  const requests = [];
  app.sessions.searchStream = async function* (request, signal) {
    requests.push({ request, signal });
    yield { type: 'matches', items: [{ sessionId: 't1', snippet: 'OTHER WORKSPACE BODY' }, { sessionId: 's1', snippet: 'VISIBLE BODY' }] };
    yield { type: 'done', hasMore: false, available: true, complete: true };
  };
  await app.click(button(tree, 'Search sessions'));
  tree = app.render();
  nodes(tree, node => node.type === 'input')[0].props.onChange({ target: { value: 'Other' } });
  app.render();
  await new Promise(resolve => setTimeout(resolve, 280));
  await flush();
  tree = render();
  // Request shape is unchanged from DSH 0.4: query + archived only.
  assert.deepEqual(requests[0].request, { query: 'Other', archived: 'exclude' });
  assert.ok(requests[0].signal instanceof AbortSignal);
  assert.doesNotMatch(text(tree), /Other one|Other two|OTHER WORKSPACE BODY/);
  assert.match(text(tree), /VISIBLE BODY/);
  // Now query something matching a visible session title; host results outside scope are discarded.
  nodes(tree, node => node.type === 'input')[0].props.onChange({ target: { value: 'First' } });
  app.render();
  await new Promise(resolve => setTimeout(resolve, 280));
  await flush();
  tree = render();
  assert.deepEqual(requests[1].request, { query: 'First', archived: 'exclude' });
  assert.ok(row(tree, 'session:s1'));
  assert.match(text(tree), /VISIBLE BODY/);
  assert.doesNotMatch(text(tree), /OTHER WORKSPACE BODY|Other one/);
  // Switching scope aborts the running stream and ignores any late out-of-scope matches or done frames.
  nodes(tree, node => node.type === 'input')[0].props.onChange({ target: { value: 'Second query' } });
  app.render();
  await new Promise(resolve => setTimeout(resolve, 280));
  await flush();
  tree = render();
  let release, secondSignal;
  app.sessions.searchStream = async function* (request, signal) {
    secondSignal = signal;
    yield { type: 'matches', items: [{ sessionId: 's1', snippet: 'OLD SCOPE BODY' }] };
    await new Promise(resolve => release = resolve);
    yield { type: 'matches', items: [{ sessionId: 't1', snippet: 'LATE OTHER BODY' }] };
    yield { type: 'done', hasMore: true, available: true, complete: true };
  };
  nodes(tree, node => node.type === 'input')[0].props.onChange({ target: { value: 'Third query' } });
  app.render();
  await new Promise(resolve => setTimeout(resolve, 280));
  await flush();
  tree = app.render();
  assert.match(text(tree), /OLD SCOPE BODY/);
  scopeMenu(tree).props.onSelect('workspace:w2');
  await flush();
  tree = app.render();
  assert.equal(secondSignal.aborted, true);
  release();
  await flush();
  tree = render();
  assert.doesNotMatch(text(tree), /LATE OTHER BODY|OLD SCOPE BODY|VISIBLE BODY/);
  await app.click(button(tree, 'Close'));
  tree = render();
  assert.ok(row(tree, 'session:t1'));
  assert.equal(nodes(tree, node => node.props['data-dsm-key'] === 'session:s1').length, 0);
  // Nothing wrote the folder store; only the scope key changed.
  assert.equal(app.storage.raw, storeBefore);
  assert.equal(app.storage.writes, 0);
});

test('active scoped search stream uses the latest Workspace membership', async t => {
  const app = setup(t);
  twoScopeWorkspaces(app);
  let release;
  app.sessions.searchStream = async function* () {
    yield { type: 'matches', items: [{ sessionId: 's1', snippet: 'first visible batch' }] };
    await new Promise(resolve => { release = resolve; });
    yield { type: 'matches', items: [
      { sessionId: 'fresh', snippet: 'freshly moved into scope' },
      { sessionId: 't1', snippet: 'other Workspace must stay hidden' },
    ] };
    yield { type: 'done', hasMore: false, available: true, complete: true };
  };
  scopeMenu(app.render()).props.onSelect('workspace:w');
  await flush();
  let tree = app.render();
  await app.click(button(tree, 'Search sessions'));
  tree = app.render();
  nodes(tree, node => node.type === 'input' && node.props['aria-label'] === 'Search sessions')[0]
    .props.onChange({ target: { value: 'stream' } });
  app.render();
  await new Promise(resolve => setTimeout(resolve, 280));
  await flush();
  tree = app.render();
  assert.match(text(tree), /first visible batch/);
  app.sessions.value.byId.fresh = { id: 'fresh', title: 'Fresh', displayTitle: 'Fresh', updatedAt: 25, running: false };
  app.sessions.value.ids.push('fresh');
  app.sessions.set({ ...app.sessions.value });
  app.workspaces.value.items[0].sessionIds.push('fresh');
  app.workspaces.set({ ...app.workspaces.value });
  app.render();
  release();
  await flush();
  tree = app.render();
  assert.match(text(tree), /freshly moved into scope/);
  assert.doesNotMatch(text(tree), /other Workspace must stay hidden/);
});

test('scoped search can show the global Host hasMore hint without a visible hit', async t => {
  const app = setup(t);
  twoScopeWorkspaces(app);
  app.sessions.searchStream = async function* () {
    yield { type: 'done', hasMore: true, available: true, complete: true };
  };
  scopeMenu(app.render()).props.onSelect('workspace:w');
  await flush();
  let tree = app.render();
  await app.click(button(tree, 'Search sessions'));
  tree = app.render();
  nodes(tree, node => node.type === 'input' && node.props['aria-label'] === 'Search sessions')[0]
    .props.onChange({ target: { value: 'global-limit' } });
  app.render();
  await new Promise(resolve => setTimeout(resolve, 280));
  await flush();
  tree = app.render();
  assert.match(text(tree), /No matching sessions/);
  assert.match(text(tree), /More results available\. Refine your search\./);
});

test('out-of-scope current session stays hidden until the explicit switch action', async t => {
  const app = setup(t);
  twoScopeWorkspaces(app);
  app.sessions.value.byId.blank.retainedBy.mainView = 0;
  // The current session lives in w2's "Secret Workspace / private/path"; scope starts at w.
  app.workspaces.value.items[1].title = 'Secret Workspace';
  app.workspaces.value.items[1].path = 'E:/private/path';
  app.workspaces.value.byId = app.sessions.value.byId;
  app.sessions.value.byId.t1.retainedBy = { mainView: 1 };
  scopeMenu(app.render()).props.onSelect('workspace:w');
  await flush();
  let tree = app.render();
  assert.equal(scopeMenu(tree).props.selectedId, 'workspace:w');
  assert.match(text(tree), /The current session is outside the displayed scope/);
  assert.doesNotMatch(text(tree), /Secret Workspace|private\/path/);
  const switchButton = button(tree, 'Switch to current session');
  assert.ok(switchButton);
  assert.equal(app.calls.some(call => ['createSession', 'openSession', 'startSession', 'openWorkspace'].includes(call[0])), false);
  // Nothing changes until the user explicitly clicks the switch action.
  tree = app.render();
  assert.equal(scopeMenu(tree).props.selectedId, 'workspace:w');
  assert.equal(app.storage.other[SCOPE_KEY], JSON.stringify({ version: 1, mode: 'workspace', workspaceId: 'w' }));
  await app.click(button(app.render(), 'Switch to current session'));
  tree = app.render();
  assert.equal(scopeMenu(tree).props.selectedId, 'workspace:w2');
  assert.equal(app.storage.other[SCOPE_KEY], JSON.stringify({ version: 1, mode: 'workspace', workspaceId: 'w2' }));
  assert.equal(nodes(tree, node => node.props.className === 'dsmgr-scope-notice').length, 0);
  assert.ok(row(tree, 'session:t1'));
  // An ungrouped current session switches explicitly to all instead of selecting a fake Workspace.
  app.sessions.value.byId.t1.retainedBy.mainView = 0;
  app.sessions.value.byId.orphan.retainedBy = { mainView: 1 };
  tree = app.render();
  assert.match(text(tree), /The current session is outside the displayed scope/);
  await app.click(button(tree, 'Switch to current session'));
  tree = app.render();
  assert.equal(scopeMenu(tree).props.selectedId, 'all');
  assert.equal(app.storage.other[SCOPE_KEY], JSON.stringify({ version: 1, mode: 'all', workspaceId: null }));
  assert.ok(row(tree, 'session:orphan'));
  assert.equal(app.calls.some(call => call[0] === 'openSession'), false);
});

test('out-of-scope locate preserves search, tag, and archive state', async t => {
  const app = setup(t, { preferences: { [TAGS_KEY]: JSON.stringify({ version: 1,
    tags: [{ id: 'todo', name: 'TODO', color: '#6366f1', once: false }], sessions: { s1: ['todo'] } }) } });
  twoScopeWorkspaces(app);
  app.sessions.value.byId.blank.retainedBy.mainView = 0;
  app.sessions.value.byId.t1.retainedBy = { mainView: 1 };
  let tree = app.render();
  scopeMenu(tree).props.onSelect('workspace:w');
  await flush();
  tree = app.render();
  const tagFilter = nodes(tree, node => node.type === 'native-menu' && node.props.anchor?.props['aria-label'] === 'Filter by tag')[0];
  assert.ok(tagFilter);
  tagFilter.props.onSelect('todo');
  await flush();
  tree = app.render();
  assert.match(text(tree), /The current session is outside the displayed scope/);
  const more = button(tree, 'Archived');
  await app.click(more);
  tree = app.render();
  await app.click(button(tree, 'Search sessions'));
  tree = app.render();
  const input = nodes(tree, node => node.type === 'input' && node.props['aria-label'] === 'Search sessions')[0];
  input.props.onChange({ target: { value: 'keep this query' } });
  tree = app.render();
  const queryInput = nodes(tree, node => node.type === 'input' && node.props['aria-label'] === 'Search sessions')[0];
  assert.equal(queryInput.props.value, 'keep this query');
  assert.ok(button(tree, 'Hide archived'));
  await app.click(button(tree, 'Locate current session'));
  tree = app.render();
  const currentInput = nodes(tree, node => node.type === 'input' && node.props['aria-label'] === 'Search sessions')[0];
  assert.ok(currentInput);
  assert.equal(currentInput.props.value, 'keep this query');
  assert.ok(button(tree, 'Hide archived'));
  await app.click(button(tree, 'Close'));
  tree = app.render();
  assert.equal(nodes(tree, node => node.props.className === 'dsmgr-filter-chip').length, 1);
  assert.match(text(tree), /The current session is outside the displayed scope/);
});

test('deleted selected Workspace falls back to all and preserves folder mappings', async t => {
  let state = fixtureState();
  state = { ...state, sessionFolders: { s1: 'a', orphan: 'b' }, expanded: { 'folder:a': false } };
  const app = setup(t, { state });
  twoScopeWorkspaces(app);
  app.workspaces.set({ ...app.workspaces.value });
  const foldersBefore = JSON.stringify(JSON.parse(app.storage.raw).folders);
  const mappingsBefore = JSON.stringify(JSON.parse(app.storage.raw).sessionFolders);
  // Use the selector to pick the registered w2, then delete it from the native snapshot.
  scopeMenu(app.render()).props.onSelect('workspace:w2');
  await flush();
  assert.equal(scopeMenu(app.render()).props.selectedId, 'workspace:w2');
  app.workspaces.value.items = app.workspaces.value.items.filter(item => item.workspaceId !== 'w2');
  app.workspaces.set({ ...app.workspaces.value });
  app.render();
  let tree = app.render();
  tree = app.render();
  assert.equal(scopeMenu(tree).props.selectedId, 'all');
  assert.match(text(tree), /The selected workspace is no longer available/);
  assert.ok(row(tree, 'folder:a'));
  assert.ok(row(tree, 'session:orphan'));
  assert.equal(app.storage.other[SCOPE_KEY], JSON.stringify({ version: 1, mode: 'workspace', workspaceId: 'w2' }));
  assert.equal(JSON.stringify(JSON.parse(app.storage.raw).folders), foldersBefore);
  assert.equal(JSON.stringify(JSON.parse(app.storage.raw).sessionFolders), mappingsBefore);
  assert.equal(app.storage.writes, 0);
});

test('scope change clears stale selection before tag actions can touch hidden sessions', async t => {
  const app = setup(t);
  twoScopeWorkspaces(app);
  app.storage.other[TAGS_KEY] = JSON.stringify({ version: 1, tags: [
    { id: 'todo', name: 'TODO', color: '#6366f1', once: false },
  ], sessions: {} });
  app.storage.emit(TAGS_KEY, null);
  let tree = app.render();
  await app.click(row(tree, 'session:s1'), { ctrlKey: true });
  tree = app.render();
  await app.click(row(tree, 'session:s2'), { ctrlKey: true });
  tree = app.render();
  assert.ok(nodes(tree, node => node.props.className?.includes?.('dsmgr-selected')).length > 1);
  assert.ok(row(tree, 'session:s1'));
  // Select Workspace w2 only; s1 and s2 are now hidden and must not carry their selection into a later tag action.
  scopeMenu(tree).props.onSelect('workspace:w2');
  await flush();
  tree = app.render();
  assert.equal(nodes(tree, node => node.props['data-dsm-key'] === 'session:s1').length, 0);
  assert.equal(nodes(tree, node => node.props['data-dsm-key'] === 'session:s2').length, 0);
  assert.equal(nodes(tree, node => node.props.className?.includes?.('dsmgr-selected')).length, 0);
  assert.ok(row(tree, 'session:t1'));
  // Open the tag checklist from visible t1; hidden s1/s2 must not ride along from the old multi-selection.
  row(tree, 'session:t1').props.onContextMenu(event({ clientX: 1, clientY: 2 }));
  tree = app.render();
  const menu = nodes(row(tree, 'session:t1'), node => node.type === 'native-menu' && node.props.items.some(item => item.id === 'tags'))[0];
  assert.ok(menu);
  menu.props.onSelect('tags');
  tree = app.render();
  const tagMenu = nodes(tree, node => node.type === 'native-menu' && node.props.anchor === null)[0];
  assert.ok(tagMenu);
  tagMenu.props.onSelect('todo');
  await flush();
  const saved = JSON.parse(app.storage.other[TAGS_KEY]);
  assert.deepEqual(saved.sessions, { t1: ['todo'] });
  assert.equal(saved.sessions.s1, undefined);
  assert.equal(saved.sessions.s2, undefined);
  // The old multi-selection was cleared, not merely hidden: returning to all must not reselect s1/s2.
  scopeMenu(tree).props.onSelect('all');
  await flush();
  tree = app.render();
  assert.ok(row(tree, 'session:s1'));
  assert.ok(row(tree, 'session:s2'));
  assert.equal(nodes(tree, node => node.props.className?.includes?.('dsmgr-selected')).length, 0);
});

test('scope change closes an open tag menu that targets now-hidden sessions', async t => {
  const app = setup(t);
  twoScopeWorkspaces(app);
  app.storage.other[TAGS_KEY] = JSON.stringify({ version: 1, tags: [
    { id: 'todo', name: 'TODO', color: '#6366f1', once: false },
  ], sessions: {} });
  app.storage.emit(TAGS_KEY, null);
  let tree = app.render();
  await app.click(row(tree, 'session:s1'), { ctrlKey: true });
  tree = app.render();
  await app.click(row(tree, 'session:s2'), { ctrlKey: true });
  tree = app.render();
  row(tree, 'session:s1').props.onContextMenu(event({ clientX: 1, clientY: 2 }));
  tree = app.render();
  nodes(row(tree, 'session:s1'), node => node.type === 'native-menu' && node.props.items.some(item => item.id === 'tags'))[0].props.onSelect('tags');
  tree = app.render();
  assert.ok(nodes(tree, node => node.type === 'native-menu' && node.props.anchor === null)[0]);
  scopeMenu(tree).props.onSelect('workspace:w2');
  await flush();
  app.render();
  tree = app.render();
  assert.equal(nodes(tree, node => node.type === 'native-menu' && node.props.anchor === null).length, 0);
  assert.equal(nodes(tree, node => node.props.className?.includes?.('dsmgr-selected')).length, 0);
});

test('single Workspace scope prevents native list mode from revealing all Workspaces', async t => {
  const app = setup(t);
  twoScopeWorkspaces(app);
  scopeMenu(app.render()).props.onSelect('workspace:w');
  await flush();
  // Turning off tree view is blocked with an explanation while the scope is one Workspace.
  let settingsTree = app.renderSettings();
  assert.match(text(settingsTree), /Turn off tree view only after selecting All workspaces/);
  assert.equal(app.renderToggle().props.disabled, true);
  app.renderToggle().props.onChange(false);
  let tree = app.render();
  assert.equal(app.storage.mode, null);
  assert.ok(app.entries.get(WORKSPACES).some(entry => entry.options.priority === -10));
  // Selecting all allows the native list again; preferences and folders stay intact.
  scopeMenu(tree).props.onSelect('all');
  await flush();
  app.renderToggle().props.onChange(false);
  assert.equal(app.storage.mode, 'false');
  assert.deepEqual(app.entries.get(WORKSPACES), [app.native]);
  assert.deepEqual(JSON.parse(app.storage.raw).folders.map(folder => folder.id), ['a', 'b']);
  assert.equal(app.storage.other[SCOPE_KEY], JSON.stringify({ version: 1, mode: 'all', workspaceId: null }));
});

test('saved native mode is restored to tree mode when a single Workspace scope is active', async t => {
  const app = setup(t, { mode: 'false', preferences: { [SCOPE_KEY]: JSON.stringify({ version: 1, mode: 'workspace', workspaceId: 'w' }) } });
  twoScopeWorkspaces(app);
  assert.ok(app.entries.get(WORKSPACES).some(entry => entry.options.priority === -10));
  const toggle = app.renderToggle();
  assert.equal(toggle.props.checked, true);
  assert.equal(toggle.props.disabled, true);
  assert.match(text(app.renderSettings()), /Turn off tree view only after selecting All workspaces/);
});

test('native mode reconciles a deleted scoped Workspace before tree view remounts', async t => {
  const app = setup(t, { compatible: false, mode: 'false', preferences: {
    [SCOPE_KEY]: JSON.stringify({ version: 1, mode: 'workspace', workspaceId: 'w2' }),
  } });
  twoScopeWorkspaces(app);
  app.workspaces.value.items = app.workspaces.value.items.filter(item => item.workspaceId !== 'w2');
  app.emit(WORKSPACES);
  app.storage.mode = 'true';
  app.storage.emit('dsh.session-manager.tree-view', null);
  app.entries.set(WORKSPACES, [app.native]);
  app.emit(WORKSPACES);
  app.render();
  const tree = app.render();
  assert.equal(scopeMenu(tree).props.selectedId, 'all');
  assert.match(text(tree), /The selected workspace is no longer available/);
});

test('single Workspace scope disables pinned drags and preserves the global pinned preference', async t => {
  const pinnedRaw = JSON.stringify({ version: 1, collapsed: false, order: ['t1', 's1', 't2', 's2'] });
  const app = setup(t, { preferences: { [PINNED_KEY]: pinnedRaw } });
  twoScopeWorkspaces(app);
  // Native pin order interleaves w2 (t1, t2) with w (s1, s2).
  app.workspaces.value.pinnedSessionIds = ['t1', 's1', 't2', 's2'];
  let tree = app.render();
  assert.deepEqual(pinnedKeys(tree), ['pinned:t1', 'pinned:s1', 'pinned:t2', 'pinned:s2']);
  assert.equal(app.storage.other[PINNED_KEY], pinnedRaw);
  scopeMenu(tree).props.onSelect('workspace:w');
  await flush();
  tree = app.render();
  assert.deepEqual(pinnedKeys(tree), ['pinned:s1', 'pinned:s2']);
  for (const key of ['pinned:s1', 'pinned:s2']) {
    assert.equal(row(tree, key).props.draggable, false);
    assert.equal(row(tree, key).props.onDragOver, undefined);
    assert.equal(row(tree, key).props.onDrop, undefined);
  }
  let prevented = false;
  row(tree, 'pinned:s2').props.onDragStart(event({ preventDefault() { prevented = true; } }));
  assert.equal(prevented, true);
  row(tree, 'pinned:s1').props.onDragOver?.(event({ clientY: 2, dataTransfer: {} }));
  row(tree, 'pinned:s1').props.onDrop?.(event({ clientY: 2 }));
  await flush();
  assert.equal(app.storage.other[PINNED_KEY], pinnedRaw);
  assert.equal(app.storage.writes, 0);
  // Returning to all must show the original interleaved global order, untouched by the scoped drag attempt.
  scopeMenu(app.render()).props.onSelect('all');
  await flush();
  tree = app.render();
  assert.deepEqual(pinnedKeys(tree), ['pinned:t1', 'pinned:s1', 'pinned:t2', 'pinned:s2']);
  assert.equal(app.storage.other[PINNED_KEY], pinnedRaw);
});

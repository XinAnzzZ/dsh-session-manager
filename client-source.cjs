'use strict';

module.exports = function createPlugin(React, model, persistence, ui) {
  const h = React.createElement;
  const KEY = 'dsh.session-manager.v1';
  const MODE_KEY = 'dsh.session-manager.tree-view';
  const COLOR_KEY = 'dsh.session-manager.folder-colors';
  const TAG_KEY = 'dsh.session-manager.tags';
  const PINNED_KEY = 'dsh.session-manager.pinned';
  const SCOPE_KEY = 'dsh.session-manager.scope.v1';
  const NEW_TAG = '\0new-tag';
  // Host route registered by index.js; relative so it resolves against the page's base URL.
  const ROUTE = 'dsh-session-manager/storage';
  // Light-theme defaults per nesting level; the stylesheet carries the dark-theme pair.
  const TONES = ['#8b5cf6', '#0d9488', '#db2777'];
  // Quick picks shared by folder levels and tags; includes both sets of defaults.
  const PRESETS = ['#ef4444', '#f97316', '#f59e0b', '#eab308', '#84cc16', '#22c55e', '#0d9488', '#06b6d4',
    '#0ea5e9', '#3b82f6', '#6366f1', '#8b5cf6', '#a855f7', '#db2777', '#f43f5e', '#64748b'];
  const HEX = /^#[0-9a-f]{6}$/i;
  // Sidebar layout values the native row-drag preview carries into its offscreen clone.
  const DRAG_PREVIEW_PROPERTIES = ['--dsh-sidebar-row-padding', '--dsh-sidebar-label-gap', '--dsh-sidebar-paint-inset'];
  const rgbOf = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  const hexOf = (rgb) => '#' + rgb.map((n) => Math.round(n).toString(16).padStart(2, '0')).join('');
  function hsvOf(hex) {
    const [r, g, b] = rgbOf(hex).map((n) => n / 255), max = Math.max(r, g, b), d = max - Math.min(r, g, b);
    const h = d === 0 ? 0 : max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
    return { h: h * 60, s: max ? d / max : 0, v: max };
  }
  function hexOfHsv({ h, s, v }) {
    const f = (n) => { const k = (n + h / 60) % 6; return 255 * (v - v * s * Math.max(0, Math.min(k, 4 - k, 1))); };
    return hexOf([f(5), f(3), f(1)]);
  }
  const NS = 'dsh-session-manager';
  const dictionaries = {
    zh: {
      summary: '含子文件夹', workspaceSummary: '含工作区内所有文件夹', totalSummary: '所有工作区（含未分组）', total: '未归档会话', idle: '空闲',
      title: '会话管理', folder: '新建文件夹', session: '新建会话', addWorkspace: '新建工作区…', locateCurrent: '定位当前会话', locateMissing: '当前会话不在列表中', pickerMissing: '工作区选择器不可用', rename: '重命名', remove: '删除文件夹',
      pin: '置顶', unpin: '取消置顶', archive: '归档', restore: '恢复', archived: '已归档',
      cancel: '取消', save: '保存', delete: '删除', archiveSessions: '同时归档其中会话',
      deleteMessage: '将删除此文件夹及子文件夹，其中会话（包括已归档会话的分组记录）移至工作区根目录。正在运行的会话不会被强制停止。',
      subagents: '{n} 个子代理运行中', 'time.ago': '{t}前',
      undo: '撤销移动', empty: '暂无会话', ungrouped: '未分组', name: '名称', loading: '正在加载…',
      incompatible: 'Session Manager 与当前 DSH 接口不兼容，已保留原生列表。',
      storageError: '分组数据无法读取；已保留原生列表，未覆盖已保存数据。',
      changed: '其他窗口更新了分组；撤销历史已清空。', moved: '移动完成，可按 Ctrl+Z 撤销', moveCancelled: '已取消操作',
      noMatches: '没有匹配的会话', refineSearch: '结果较多，请缩小搜索范围', restoreFirst: '已归档会话请先恢复后查看',
      search: '搜索会话', hideArchived: '隐藏已归档', more: '更多操作', noUndo: '暂无可撤销的移动', undone: '已撤销移动', noArchived: '暂无已归档会话',
      showMore: '展开其余 {n} 个会话', collapse: '收起会话', restored: '已恢复到原位置',
      'time.now': '刚刚', 'time.minutes': '{n}分钟', 'time.hours': '{n}小时', 'time.days': '{n}天', 'time.months': '{n}个月', 'time.years': '{n}年',
      failed: '操作失败', close: '关闭', selected: '已选择', workspace: '工作区',
      renameWorkspace: '重命名工作区', deleteWorkspace: '删除工作区', workspaceName: '工作区名称',
      workspaceDeleteMessage: '将把“{name}”从工作区列表中移除。文件夹与会话记录会保留，其会话将显示在“未分组”下。',
      workspaceConflict: '已存在名为“{name}”的工作区。',
      treeView: '使用树状列表', viewDescription: '关闭后使用原生列表，文件夹分组数据保留。', running: '运行中', pending: '等待处理', unread: '完成未读',
      folderColors: '文件夹颜色', folderColorsDescription: '从左到右对应第 1、2、3 级，更深层级循环使用。默认颜色随深浅色主题调整，自定义后两种主题使用同一颜色。',
      level: '第 {n} 级', resetColors: '恢复默认', jump: '{label} {n} 个，查看',
      defaultReview: '待回看', tagsMenu: '标签…', newTag: '新建标签…', newTagTitle: '新建标签', tagName: '标签名称', tagColor: '标签颜色',
      tagOnce: '从侧栏打开会话后自动清除此标签', onceBadge: '一次性', filterTags: '按标签筛选', clearFilter: '清除标签筛选',
      noTags: '暂无标签，可在会话的「更多操作」中新建', noTagged: '没有带此标签的会话', tagSettings: '会话标签',
      tagSettingsDescription: '在会话的「更多操作」或右键菜单中添加标签，多选后可批量添加；一次性标签在从侧栏打开会话后自动清除。',
      editTag: '编辑标签', deleteTag: '删除标签', deleteTagMessage: '将删除标签「{name}」，并从 {n} 个会话移除。', tagUsage: '{n} 个会话',
      tagStorageError: '标签数据无法读取，已停止写入以免覆盖已保存数据。',
      presetColors: '标准色', hue: '色相',
      pinnedTitle: '置顶', pinnedCollapse: '折叠置顶区', pinnedExpand: '展开置顶区',
      locateInTree: '在树中定位', locateMissingTree: '在树中找不到该会话',
      pinnedStorageError: '置顶区偏好无法读取，已按原生顺序显示并暂停写入，以免覆盖已保存数据。',
      scopeLabel: '显示范围', scopeAll: '全部工作区', scopePrefix: '工作区：',
      scopeStorageError: '显示范围数据无法读取，已回退到全部工作区并暂停写入，以免覆盖已保存数据。',
      scopeMissing: '所选工作区已不存在，已回退到全部工作区。',
      scopeCurrentMissing: '当前会话不在显示范围内', scopeSwitchCurrent: '切换到当前会话',
      scopeNativeBlocked: '指定工作区范围下不能关闭树状列表；请先选择“全部工作区”。',
    },
    en: {
      summary: 'Includes subfolders', workspaceSummary: 'Includes all folders in this workspace', totalSummary: 'All workspaces, including ungrouped', total: 'Unarchived sessions', idle: 'Idle',
      title: 'Session Manager', folder: 'New folder', session: 'New session', addWorkspace: 'Add workspace…', locateCurrent: 'Locate current session', locateMissing: 'Current session is not in the list', pickerMissing: 'Workspace picker is unavailable', rename: 'Rename', remove: 'Delete folder',
      pin: 'Pin', unpin: 'Unpin', archive: 'Archive', restore: 'Restore', archived: 'Archived',
      cancel: 'Cancel', save: 'Save', delete: 'Delete', archiveSessions: 'Also archive its sessions',
      deleteMessage: 'Delete this folder and its subfolders. Their sessions, including archived assignments, move to the workspace root. Running sessions will not be forcibly stopped.',
      subagents: '{n} running subagents', 'time.ago': '{t} ago',
      undo: 'Undo move', empty: 'No sessions', ungrouped: 'Ungrouped', name: 'Name', loading: 'Loading…',
      incompatible: 'Session Manager is incompatible with this DSH interface. The native list was retained.',
      storageError: 'Folder data could not be read. The native list and saved data were retained.',
      changed: 'Another window updated folders; undo history was cleared.', moved: 'Moved. Press Ctrl+Z to undo.', moveCancelled: 'Operation cancelled',
      noMatches: 'No matching sessions', refineSearch: 'More results available. Refine your search.', restoreFirst: 'Restore this archived session before opening it.',
      search: 'Search sessions', hideArchived: 'Hide archived', more: 'More actions', noUndo: 'No moves to undo', undone: 'Move undone', noArchived: 'No archived sessions',
      showMore: 'Show {n} more sessions', collapse: 'Collapse sessions', restored: 'Restored to original location',
      'time.now': 'Now', 'time.minutes': '{n}m', 'time.hours': '{n}h', 'time.days': '{n}d', 'time.months': '{n}mo', 'time.years': '{n}y',
      failed: 'Operation failed', close: 'Close', selected: 'Selected', workspace: 'Workspace',
      renameWorkspace: 'Rename workspace', deleteWorkspace: 'Delete workspace', workspaceName: 'Workspace name',
      workspaceDeleteMessage: 'This removes “{name}” from the workspace list. The folder and session logs will be kept. Its sessions will appear under Ungrouped.',
      workspaceConflict: 'A workspace named “{name}” already exists.',
      treeView: 'Use tree view', viewDescription: 'Turn off to use the native list. Folder assignments are retained.', running: 'Running', pending: 'Needs attention', unread: 'Unread completion',
      folderColors: 'Folder colors', folderColorsDescription: 'Levels 1, 2 and 3 from left to right; deeper levels repeat the cycle. Defaults adapt to light and dark themes; a custom color applies to both.',
      level: 'Level {n}', resetColors: 'Reset', jump: '{label}: {n}, show',
      defaultReview: 'Revisit', tagsMenu: 'Tags…', newTag: 'New tag…', newTagTitle: 'New tag', tagName: 'Tag name', tagColor: 'Tag color',
      tagOnce: 'Clear this tag when the session is opened from the sidebar', onceBadge: 'One-shot', filterTags: 'Filter by tag', clearFilter: 'Clear tag filter',
      noTags: 'No tags yet. Create one from a session\'s More actions menu.', noTagged: 'No sessions with this tag', tagSettings: 'Session tags',
      tagSettingsDescription: 'Add tags from a session\'s More actions or context menu, or to several selected sessions at once. One-shot tags clear when the session is opened from the sidebar.',
      editTag: 'Edit tag', deleteTag: 'Delete tag', deleteTagMessage: 'Delete tag "{name}" and remove it from {n} sessions.', tagUsage: '{n} sessions',
      tagStorageError: 'Tag data could not be read. Writes are paused so saved data is not overwritten.',
      presetColors: 'Standard colors', hue: 'Hue',
      pinnedTitle: 'Pinned', pinnedCollapse: 'Collapse pinned section', pinnedExpand: 'Expand pinned section',
      locateInTree: 'Locate in tree', locateMissingTree: 'Session not found in the tree',
      pinnedStorageError: 'Pinned section preferences could not be read. Native order is shown and writes are paused so saved data is not overwritten.',
      scopeLabel: 'Workspace scope', scopeAll: 'All workspaces', scopePrefix: 'Workspace: ',
      scopeStorageError: 'Workspace display scope could not be read. Showing all workspaces and pausing writes so saved data is not overwritten.',
      scopeMissing: 'The selected workspace is no longer available. Showing all workspaces.',
      scopeCurrentMissing: 'The current session is outside the displayed scope', scopeSwitchCurrent: 'Switch to current session',
      scopeNativeBlocked: 'Turn off tree view only after selecting All workspaces; a single-workspace scope cannot reveal every workspace.',
    },
  };
  const workspaceKey = (id) => 'workspace:' + JSON.stringify(id);
  const WORKSPACE_SCOPE_PREFIX = 'workspace:';
  const scopeItemId = (workspaceId) => WORKSPACE_SCOPE_PREFIX + workspaceId;
  function workspaceIdFromScopeItem(id) {
    return id.startsWith(WORKSPACE_SCOPE_PREFIX) ? id.slice(WORKSPACE_SCOPE_PREFIX.length) : id;
  }
  const workspaceTitleOf = (item, fallback) => item.title || item.path?.split(/[\\/]/).filter(Boolean).at(-1) || fallback;
  function useSource(source) {
    return React.useSyncExternalStore(source.subscribe, source.getSnapshot);
  }
  // Native row slots are declared by ui-workspace, so this tree cannot reach them through its own renderSlot.
  // Read their winning entries from the slot ledger and bind the same standard + injected props the renderer supplies.
  const nativeEntryFaces = new WeakMap(), nativeEntryKeys = new WeakMap(), nativeSourceHooks = new WeakMap();
  let nextNativeEntryKey = 0;
  function nativeEntryKey(entry) {
    let key = nativeEntryKeys.get(entry);
    if (key === undefined) { key = ++nextNativeEntryKey; nativeEntryKeys.set(entry, key); }
    return 'native:' + key;
  }
  function nativeSourceHook(source) {
    let hook = nativeSourceHooks.get(source);
    if (!hook) {
      const subscribe = (listener) => source.subscribe(listener);
      const getSnapshot = () => source.getSnapshot();
      hook = (selector) => {
        const snapshot = React.useSyncExternalStore(subscribe, getSnapshot);
        return typeof selector === 'function' ? selector(snapshot) : snapshot;
      };
      nativeSourceHooks.set(source, hook);
    }
    return hook;
  }
  const nativeEmptySource = { subscribe: () => () => {}, getSnapshot: () => undefined };
  function nativeKeyedHook(resolve) {
    return (keyOrSelector, second) => {
      const keyed = typeof keyOrSelector === 'string', selector = keyed ? (typeof second === 'string' ? undefined : second) : keyOrSelector;
      const source = keyed ? resolve(keyOrSelector, typeof second === 'string' ? second : undefined) : undefined;
      return nativeSourceHook(source || nativeEmptySource)(selector || ((value) => value));
    };
  }
  const NativeSlotBoundary = React.Component ? class extends React.Component {
    constructor(props) { super(props); this.state = { failed: false }; }
    static getDerivedStateFromError() { return { failed: true }; }
    componentDidCatch(error) { console.error('DSH Session Manager:', error); }
    render() { return this.state.failed ? null : this.props.children; }
  } : null;
  function NativeEntry({ entry, owner, standard, t }) {
    let face = nativeEntryFaces.get(entry);
    if (!face) {
      try { face = typeof entry.inject === 'function' ? entry.inject() : {}; }
      catch (error) { console.error('DSH Session Manager:', error); face = {}; }
      nativeEntryFaces.set(entry, face);
    }
    const props = { ...standard };
    if (t) props.t = t;
    if (face && typeof face === 'object') {
      const { hooks, keyedHooks, ...rest } = face;
      Object.assign(props, rest);
      if (hooks) for (const [name, source] of Object.entries(hooks)) {
        if (source && typeof source.subscribe === 'function' && typeof source.getSnapshot === 'function')
          props['use' + name[0].toUpperCase() + name.slice(1)] = nativeSourceHook(source);
      }
      if (keyedHooks) for (const [name, resolve] of Object.entries(keyedHooks)) {
        if (typeof resolve === 'function') props['use' + name[0].toUpperCase() + name.slice(1)] = nativeKeyedHook(resolve);
      }
    }
    return h(entry.component, { ...props, ...owner });
  }
  const icon = (name, props) => h(ui['Icon' + name + 'Regular'], { size: 16, ...props });
  // No crosshair artwork ships with the client primitives; this matches their 16px / 1px stroke geometry.
  const CrosshairIcon = () => h('svg', { width: 16, height: 16, viewBox: '0 0 16 16', fill: 'none', stroke: 'currentColor',
    strokeWidth: 1, strokeLinecap: 'round', 'aria-hidden': true },
  h('circle', { cx: 8, cy: 8, r: 5.5 }), h('path', { d: 'M8 2.5v3M8 10.5v3M2.5 8h3M10.5 8h3' }));
  // Nesting level tint cycles violet → teal → pink; hues avoid the native state colors (blue/amber/green/red).
  function FolderIcon({ depth, open = true }) {
    return h('span', { className: 'dsmgr-folder-icon', 'data-tone': depth === undefined ? undefined : depth % 3 }, icon(open ? 'FolderOpen' : 'FolderClose'));
  }
  // point: client-viewport coordinates of a right-click; the menu then opens at the cursor instead of under the button.
  // A point-anchored menu is anchored on the point itself, so the trigger button stays in the row.
  function Actions({ label, items, disabled = false, point = null, onPointClose, triggerRef }) {
    const [open, setOpen] = React.useState(false);
    const shown = open || point !== null;
    const close = () => { setOpen(false); onPointClose?.(); };
    const menu = (anchor, key) => h(ui.Menu, { key, open: shown, onClose: close, portal: true, align: point ? 'start' : 'end',
      anchorPoint: point ? { x: point.x, y: point.y } : undefined, anchor,
      items: items.map((item) => ({ ...item, disabled: disabled || item.disabled })),
      onSelect: (id) => { close(); items.find((item) => item.id === id)?.action(); } });
    const trigger = (onClick, key) => h('button', { key, ref: triggerRef, type: 'button', className: 'dsmgr-icon-button', title: label, 'aria-label': label,
      'aria-haspopup': 'menu', 'aria-expanded': shown, disabled, onClick: (event) => { event.stopPropagation(); onClick(); } }, icon('EllipsisOutline'));
    return point
      ? [trigger(close, 'trigger'), menu(null, 'menu')]
      : menu(trigger(() => setOpen(!open)), 'menu');
  }
  // One activity count. A single session opens directly; several open a native menu of them.
  function ActivityCount({ kind, count, label, stats, entries, onOpen }) {
    const [open, setOpen] = React.useState(false);
    return h(ui.Menu, { open, onClose: () => setOpen(false), portal: true, align: 'end', className: 'dsmgr-folder-count',
      items: open ? entries().map((entry) => ({ id: entry.id, label: h('span', { className: 'dsmgr-jump' },
        h('span', null, entry.title), entry.where && h('span', { className: 'dsmgr-jump-where' }, entry.where)) })) : [],
      footer: [{ type: 'label', id: 'stats', text: stats }],
      onSelect: (id) => { setOpen(false); onOpen(id); },
      anchor: h('button', { type: 'button', className: 'dsmgr-count-button', 'data-activity': kind, title: label, 'aria-label': label,
        'aria-haspopup': count > 1 ? 'menu' : undefined, 'aria-expanded': count > 1 ? open : undefined,
        onClick: (event) => { event.stopPropagation(); if (count > 1) setOpen(!open); else onOpen(entries()[0].id); } },
      kind === 'running' ? h(ui.StateDot, { state: 'ongoing', size: 14 }) : icon(kind === 'pending' ? 'WarningOutline' : 'CheckCircleOutline', { size: 14 }),
      h('span', null, count)) });
  }
  // Swatch button + popover: standard colors first, then saturation/value square, hue, RGB/Hex.
  // Every adjustment is reported through onChange immediately, so the tree previews while dragging.
  function ColorPicker({ value, label, t, onChange, className = 'dsmgr-color' }) {
    const [open, setOpen] = React.useState(false), [hsv, setHsv] = React.useState(() => hsvOf(value));
    const [text, setText] = React.useState(null);
    const hex = hexOfHsv(hsv);
    const pick = (next, keepText = false) => { setHsv(hsvOf(next)); if (!keepText) setText(null); onChange(next.toLowerCase()); };
    const hsvChange = (next) => { setHsv(next); setText(null); onChange(hexOfHsv(next)); };
    const fields = (color) => ({ hex: color, ...Object.fromEntries(['r', 'g', 'b'].map((key, i) => [key, String(rgbOf(color)[i])])) });
    const shown = text || fields(hex);
    // The edited field keeps the user's draft; the other fields follow once the value is valid.
    const edit = (key, raw) => {
      const next = { ...shown, [key]: raw };
      const candidate = key === 'hex' ? (raw.startsWith('#') ? raw : '#' + raw)
        : ['r', 'g', 'b'].every((k) => /^\d{1,3}$/.test(next[k]) && Number(next[k]) <= 255) ? hexOf(['r', 'g', 'b'].map((k) => Number(next[k]))) : '';
      if (!HEX.test(candidate)) { setText(next); return; }
      setText({ ...fields(candidate.toLowerCase()), [key]: raw });
      pick(candidate, true);
    };
    const drag = (event) => {
      if (event.type !== 'pointerdown' && !event.buttons) return;
      if (event.type === 'pointerdown') event.currentTarget.setPointerCapture?.(event.pointerId);
      const rect = event.currentTarget.getBoundingClientRect(), clamp = (n) => Math.min(1, Math.max(0, n));
      hsvChange({ h: hsv.h, s: clamp((event.clientX - rect.left) / rect.width), v: clamp(1 - (event.clientY - rect.top) / rect.height) });
    };
    const field = (key, name, size) => h('label', { key, className: 'dsmgr-picker-field' },
      h('input', { value: shown[key], size, spellCheck: false, 'aria-label': name, onChange: (event) => edit(key, event.target.value.trim()), onBlur: () => setText(null) }), name);
    return h(ui.Menu, { open, onClose: () => setOpen(false), portal: true, align: 'start', listClassName: 'dsmgr-picker',
      anchor: h('button', { type: 'button', className, title: label + ' ' + value, 'aria-label': label, 'aria-haspopup': 'menu', 'aria-expanded': open,
        style: { background: value }, onClick: (event) => { event.stopPropagation(); if (!open) { setHsv(hsvOf(value)); setText(null); } setOpen(!open); } }) },
      // The native menu walks its buttons on ArrowUp/Down/Home/End; keep those keys for the text and range inputs.
      open && h('div', { className: 'dsmgr-picker-panel', onKeyDown: (event) => { if (event.target.tagName === 'INPUT') event.stopPropagation(); } },
        h('div', { className: 'dsmgr-picker-presets', role: 'group', 'aria-label': t('presetColors') }, PRESETS.map((color) => h('button', {
          key: color, type: 'button', className: 'dsmgr-picker-preset', style: { background: color }, title: color, 'aria-label': color,
          'aria-pressed': color === value.toLowerCase(), onClick: () => pick(color) }))),
        h('div', { className: 'dsmgr-picker-sv', style: { backgroundColor: hexOfHsv({ h: hsv.h, s: 1, v: 1 }) },
          onPointerDown: drag, onPointerMove: drag },
          h('span', { className: 'dsmgr-picker-thumb', style: { left: hsv.s * 100 + '%', top: (1 - hsv.v) * 100 + '%' } })),
        // No eyedropper: DSH Desktop's Electron exposes window.EyeDropper, but on Windows open() only hides the cursor
        // and never picks (electron/electron#44917, closed unfixed), so the button would be a dead control.
        h('div', { className: 'dsmgr-picker-row' },
          h('span', { className: 'dsmgr-picker-preview', style: { background: hex } }),
          h('input', { type: 'range', className: 'dsmgr-picker-hue', min: 0, max: 359, value: Math.round(hsv.h), 'aria-label': t('hue'),
            onChange: (event) => hsvChange({ ...hsv, h: Number(event.target.value) }) })),
        h('div', { className: 'dsmgr-picker-row' }, field('r', 'R', 3), field('g', 'G', 3), field('b', 'B', 3), field('hex', 'Hex', 7))));
  }
  function Dialog({ title, children, footer, onClose, closeLabel }) {
    return h(ui.Modal, { open: true, title, onClose, closeLabel, footer }, children);
  }
  function NameDialog({ title, initial = '', t, onSave, onClose }) {
    const [name, setName] = React.useState(initial);
    const [error, setError] = React.useState('');
    return h(Dialog, { title, onClose, closeLabel: t('close'), footer: [
      h(ui.Button, { key: 'cancel', variant: 'outline', type: 'button', onClick: onClose }, t('cancel')),
      h(ui.Button, { key: 'save', variant: 'primary', type: 'submit', form: 'dsmgr-name-form', disabled: !name.trim() }, t('save')),
    ] }, h('form', { id: 'dsmgr-name-form', onSubmit: (event) => {
      event.preventDefault(); if (!name.trim()) return;
      try { onSave(name.trim()); onClose(); } catch (reason) { console.error('DSH Session Manager:', reason); setError(reason.message); }
    } }, h(ui.Input, { className: 'dsmgr-name-input', 'aria-label': t('name'), 'data-modal-autofocus': true,
      value: name, maxLength: 120, onFocus: (event) => event.target.select(),
      onChange: (event) => { setName(event.target.value); setError(''); }, onKeyDown: (event) => {
        if (event.key === 'Enter' && (event.nativeEvent?.isComposing || event.keyCode === 229)) event.preventDefault();
      } })), error && h('p', { className: 'dsmgr-name-error', role: 'alert' }, error));
  }
  // Native workspace menu actions ask the hidden WorkspaceBrowser to open its dialogs; render them here instead.
  function WorkspaceDialog({ request, workspaces, rename, remove, settle, t }) {
    const [draft, setDraft] = React.useState(request.displayTitle);
    const [busy, setBusy] = React.useState(false), [error, setError] = React.useState('');
    const [deleteCommittedId, setDeleteCommittedId] = React.useState(null);
    React.useEffect(() => {
      // Keep the confirm pending until the list projection no longer contains the removed Workspace,
      // like the native dialog; settling earlier leaves one stale frame behind.
      if (deleteCommittedId === null || workspaces.some((row) => row.workspaceId === deleteCommittedId)) return;
      setBusy(false); setDeleteCommittedId(null); settle?.();
    }, [deleteCommittedId, workspaces]);
    const close = () => { if (!busy) settle?.(); };
    const run = (action) => {
      if (busy) return;
      setBusy(true); setError('');
      Promise.resolve().then(action).then(() => { setBusy(false); settle?.(); }).catch((reason) => {
        setBusy(false); setError(reason instanceof Error ? reason.message : String(reason));
      });
    };
    const removeWorkspace = () => {
      if (busy) return;
      setBusy(true); setError('');
      Promise.resolve().then(() => remove(request.workspaceId)).then(() => setDeleteCommittedId(request.workspaceId)).catch((reason) => {
        setBusy(false); setError(reason instanceof Error ? reason.message : String(reason));
      });
    };
    if (request.action === 'rename') {
      if (typeof rename !== 'function') return null;
      const name = draft.trim();
      const duplicate = name !== '' && workspaces.some((row) => row.workspaceId !== request.workspaceId && row.title === name);
      const blocked = busy || name === '' || name === request.storedTitle || duplicate;
      const submit = () => { if (!blocked) run(() => rename(request.workspaceId, name)); };
      return h(Dialog, { title: t('renameWorkspace'), closeLabel: t('close'), onClose: close, footer: [
        h(ui.Button, { key: 'cancel', variant: 'outline', type: 'button', disabled: busy, onClick: close }, t('cancel')),
        h(ui.Button, { key: 'save', variant: 'primary', type: 'button', disabled: blocked, onClick: submit }, t('rename')),
      ] }, h(ui.Input, { className: 'dsmgr-name-input', 'aria-label': t('workspaceName'), 'data-modal-autofocus': true,
        value: draft, disabled: busy, onFocus: (event) => event.target.select(),
        onChange: (event) => { setDraft(event.target.value); setError(''); },
        onKeyDown: (event) => { if (event.key === 'Enter' && !(event.nativeEvent?.isComposing || event.keyCode === 229)) { event.preventDefault(); submit(); } },
      }), (duplicate || error) && h('p', { className: 'dsmgr-name-error', role: 'alert' }, error || t('workspaceConflict', { name })));
    }
    if (request.action !== 'delete') return null;
    return h(Dialog, { title: t('deleteWorkspace'), closeLabel: t('close'), onClose: close, footer: [
      h(ui.Button, { key: 'cancel', variant: 'outline', type: 'button', disabled: busy, onClick: close }, t('cancel')),
      h(ui.Button, { key: 'delete', variant: 'primary', type: 'button', className: 'dsmgr-delete-danger', disabled: busy,
        onClick: removeWorkspace }, t('deleteWorkspace')),
    ] }, h('p', { className: 'dsmgr-delete-message' }, t('workspaceDeleteMessage', { name: request.displayTitle })),
    error && h('p', { className: 'dsmgr-name-error', role: 'alert' }, error));
  }
  const tagDot = (tag) => h('span', { key: tag.id, className: 'dsmgr-tag-dot', style: { background: tag.color } });
  const tagLabel = (tag, count) => h('span', { className: 'dsmgr-tag-item' }, tagDot(tag), tag.name,
    count !== undefined && h('span', { className: 'dsmgr-tag-count' }, count));
  // Checklist of every tag for the target sessions; stays open so several tags can be toggled in one go.
  // point: client-viewport coordinates (event.clientX/clientY or a row rect), the native Menu anchor for pointer gestures.
  function TagMenu({ tags, ids, point, t, onToggle, onNew, onClose }) {
    const all = tags.tags.filter((tag) => ids.every((id) => tags.sessions[id]?.includes(tag.id))).map((tag) => tag.id);
    return h(ui.Menu, { open: true, portal: true, align: 'start', anchor: null, anchorPoint: point, onClose,
      selectedIds: all, selection: 'check',
      items: [...tags.tags.map((tag) => ({ id: tag.id, label: tagLabel(tag) })), ...(tags.tags.length ? [{ type: 'separator' }] : []),
        { id: NEW_TAG, label: t('newTag'), icon: icon('PlusOutline') }],
      onSelect: (id) => id === NEW_TAG ? onNew() : onToggle(id, !all.includes(id)) });
  }
  // Header filter: each tag with its session count; picking the active tag again clears the filter.
  function TagFilter({ tags, active, t, onPick }) {
    const [open, setOpen] = React.useState(false);
    const count = (id) => Object.values(tags.sessions).filter((list) => list.includes(id)).length;
    return h(ui.Menu, { open, onClose: () => setOpen(false), portal: true, align: 'end', selectedId: active, selection: 'check',
      items: tags.tags.length ? tags.tags.map((tag) => ({ id: tag.id, label: tagLabel(tag, count(tag.id)) }))
        : [{ type: 'label', id: 'empty', text: t('noTags') }],
      onSelect: (id) => { setOpen(false); onPick(id); },
      anchor: h('button', { type: 'button', className: 'dsmgr-icon-button', title: t('filterTags'), 'aria-label': t('filterTags'),
        'aria-haspopup': 'menu', 'aria-expanded': open, 'data-active': active ? true : undefined,
        onClick: (event) => { event.stopPropagation(); setOpen(!open); } }, icon('SlidersTwoOutline')) });
  }
  // Header scope selector: only changes which Workspace groups are shown; it never opens or creates a session.
  function ScopeSelector({ scope, workspaces, t, onPick }) {
    const [open, setOpen] = React.useState(false);
    const selectedId = scope.mode === 'all' ? 'all' : scopeItemId(scope.workspaceId);
    const titleOf = (item) => workspaceTitleOf(item, t('workspace'));
    const selected = workspaces.find((item) => scopeItemId(item.workspaceId) === selectedId);
    const titles = workspaces.map(titleOf);
    const duplicateTitles = new Set(titles.filter((title, index) => titles.indexOf(title) !== index));
    const labelOf = (item) => {
      const title = titleOf(item);
      return duplicateTitles.has(title) && item.path ? title + ' (' + item.path + ')' : title;
    };
    const items = [{ id: 'all', label: t('scopeAll') }, ...workspaces.map((item) => ({
      id: scopeItemId(item.workspaceId), label: labelOf(item),
    }))];
    const selectedLabel = selected ? labelOf(selected) : t('scopeAll');
    return h(ui.Menu, { open, onClose: () => setOpen(false), portal: true, align: 'start', selectedId, selection: 'check', items,
      onSelect: (id) => { setOpen(false); onPick(id); },
      anchor: h('button', { type: 'button', className: 'dsmgr-scope', title: selectedLabel,
        'aria-label': t('scopeLabel') + ': ' + selectedLabel, 'aria-haspopup': 'menu', 'aria-expanded': open,
        onClick: (event) => { event.stopPropagation(); setOpen(!open); } },
      h('span', { className: 'dsmgr-scope-prefix' }, t('scopePrefix')),
      h('span', { className: 'dsmgr-scope-name' }, selectedLabel),
      icon('TriangleRightFill', { className: 'dsmgr-scope-arrow' + (open ? ' dsmgr-scope-arrow-open' : '') })) });
  }
  function TagDialog({ title, initial = {}, t, onSave, onClose }) {
    const [name, setName] = React.useState(initial.name || ''), [color, setColor] = React.useState(initial.color || '#6366f1');
    const [once, setOnce] = React.useState(initial.once === true), [error, setError] = React.useState('');
    return h(Dialog, { title, onClose, closeLabel: t('close'), footer: [
      h(ui.Button, { key: 'cancel', variant: 'outline', type: 'button', onClick: onClose }, t('cancel')),
      h(ui.Button, { key: 'save', variant: 'primary', type: 'submit', form: 'dsmgr-tag-form', disabled: !name.trim() }, t('save')),
    ] }, h('form', { id: 'dsmgr-tag-form', className: 'dsmgr-tag-form', onSubmit: (event) => {
      event.preventDefault(); if (!name.trim()) return;
      try { onSave({ name: name.trim(), color, once }); onClose(); } catch (reason) { console.error('DSH Session Manager:', reason); setError(reason.message); }
    } }, h('div', { className: 'dsmgr-tag-fields' },
      h(ui.Input, { className: 'dsmgr-name-input', 'aria-label': t('tagName'), placeholder: t('tagName'), 'data-modal-autofocus': true,
        value: name, maxLength: 40, onChange: (event) => { setName(event.target.value); setError(''); }, onKeyDown: (event) => {
          if (event.key === 'Enter' && (event.nativeEvent?.isComposing || event.keyCode === 229)) event.preventDefault();
        } }),
      h(ColorPicker, { value: color, label: t('tagColor'), t, onChange: setColor, className: 'dsmgr-color dsmgr-color-large' })),
    h(ui.Checkbox, { checked: once, label: t('tagOnce'), onChange: setOnce })),
    error && h('p', { className: 'dsmgr-name-error', role: 'alert' }, error));
  }
  return {
    inject: ['slots', 'sessions', 'workspaces', 'uiWorkspace', 'locale'],
    apply(ctx) {
      ctx.effect(() => ctx.locale.register(NS, dictionaries), 'session-manager: locale');
      const t = ctx.locale.bind(NS);
      // Both are assigned once the host data has loaded (end of apply); nothing below reads them before that.
      let storage, store;
      const source = (service) => ({ subscribe: (listener) => service.list.subscribe(listener), getSnapshot: () => service.list.getSnapshot() });
      const sessionSource = source(ctx.sessions), workspaceSource = source(ctx.workspaces);
      let adapter, dragging = null, pinnedDrag = null, workspaceDrag = null, disposeTree;
      let searchRequest = 0;
      const searchListeners = new Set();
      const searchSource = { subscribe: (listener) => { searchListeners.add(listener); return () => searchListeners.delete(listener); },
        getSnapshot: () => searchRequest };
      const requestSearch = () => { searchRequest++; for (const listener of searchListeners) listener(); };
      function report(error) { console.error('DSH Session Manager:', error); }
      // Per-level custom folder colors; null keeps the theme-aware default from the stylesheet.
      let folderColors = [null, null, null];
      const colorListeners = new Set();
      const colorSource = { subscribe: (listener) => { colorListeners.add(listener); return () => colorListeners.delete(listener); },
        getSnapshot: () => folderColors };
      const setColors = (next) => { folderColors = next; for (const listener of colorListeners) listener(); };
      function readColors() {
        try {
          const saved = JSON.parse(storage.getItem(COLOR_KEY) || 'null');
          setColors(TONES.map((_, index) => /^#[0-9a-f]{6}$/i.test(saved?.[index]) ? saved[index] : null));
        } catch (error) { report(error); setColors([null, null, null]); }
      }
      // Session tags. Absent key = first run, so the default tags appear; deleting one persists the remaining list.
      // An unreadable value pauses writes (tagError) instead of overwriting what the user saved.
      const defaultTags = () => ({ version: 1, sessions: {}, tags: [
        { id: 'todo', name: 'TODO', color: '#6366f1', once: false },
        { id: 'revisit', name: t('defaultReview'), color: '#0ea5e9', once: true },
      ] });
      let tags = defaultTags(), tagError = null;
      const tagListeners = new Set();
      const tagSource = { subscribe: (listener) => { tagListeners.add(listener); return () => tagListeners.delete(listener); },
        getSnapshot: () => tags };
      const publishTags = (next) => { tags = next; for (const listener of tagListeners) listener(); };
      function readTags() {
        try {
          const raw = storage.getItem(TAG_KEY);
          tagError = null; publishTags(raw === null ? defaultTags() : model.validateTags(JSON.parse(raw)));
        } catch (error) { report(error); tagError = error; publishTags({ version: 1, tags: [], sessions: {} }); }
      }
      function changeTags(transform) {
        if (tagError) throw new Error(t('tagStorageError'));
        const next = model.validateTags(transform(tags));
        if (next === tags) return;
        storage.setItem(TAG_KEY, JSON.stringify(next));
        publishTags(next);
      }
      // Pinned section preferences (fold state and manual order); the native pin set stays the source of membership.
      // An unreadable value pauses writes and falls back to native order, like tags.
      let pinnedState = { prefs: model.initialPinned(), failed: false };
      const pinnedListeners = new Set();
      const pinnedSource = { subscribe: (listener) => { pinnedListeners.add(listener); return () => pinnedListeners.delete(listener); },
        getSnapshot: () => pinnedState };
      const publishPinned = (prefs, failed) => { pinnedState = { prefs, failed }; for (const listener of pinnedListeners) listener(); };
      function readPinned() {
        try {
          const raw = storage.getItem(PINNED_KEY);
          publishPinned(raw === null ? model.initialPinned() : model.validatePinned(JSON.parse(raw)), false);
        } catch (error) { report(error); publishPinned(model.initialPinned(), true); }
      }
      function changePinned(transform) {
        if (pinnedState.failed) throw new Error(t('pinnedStorageError'));
        const next = model.validatePinned(transform(pinnedState.prefs));
        if (next === pinnedState.prefs) return;
        storage.setItem(PINNED_KEY, JSON.stringify(next));
        publishPinned(next, false);
      }
      // Scope is a separate versioned Host preference. Corrupt data pauses writes and stays untouched;
      // a valid selection whose Workspace disappeared falls back in memory without rewriting saved scope or folders.
      let scopeState = { scope: model.initialScope(), failed: false };
      const scopeListeners = new Set();
      const scopeSource = { subscribe: (listener) => { scopeListeners.add(listener); return () => scopeListeners.delete(listener); },
        getSnapshot: () => scopeState };
      let scopeRevision = 0;
      const publishScope = (scope, failed) => { scopeRevision++; scopeState = { scope, failed }; for (const listener of scopeListeners) listener(); };
      let scopeMissingNotice = false;
      const scopeWorkspaces = () => ctx.workspaces.list.getSnapshot().items.map((item) => item.workspaceId);
      function readScope() {
        try {
          const raw = storage.getItem(SCOPE_KEY);
          const resolved = normalizeSavedScope(raw);
          publishScope(resolved.scope, false);
        } catch (error) { report(error); publishScope(model.initialScope(), true); }
      }
      function normalizeSavedScope(raw) {
        const saved = raw === null ? model.initialScope() : model.validateScope(JSON.parse(raw));
        if (ctx.workspaces.list.getSnapshot().phase !== 'ready') return { scope: saved, missingWorkspace: false };
        const resolved = model.resolveScope(saved, scopeWorkspaces());
        if (resolved.missingWorkspace) {
          scopeMissingNotice = true;
        }
        return resolved;
      }
      function writeScope(scope) {
        const next = model.validateScope(scope);
        const revision = scopeRevision;
        storage.setItem(SCOPE_KEY, JSON.stringify(next));
        if (scopeRevision === revision) publishScope(next, false);
      }
      function changeScope(scope) {
        if (scopeState.failed) throw new Error(t('scopeStorageError'));
        try { writeScope(scope); }
        catch (error) {
          try {
            const raw = storage.getItem(SCOPE_KEY);
            publishScope(normalizeSavedScope(raw).scope, false);
          } catch (reason) {
            report(reason);
            publishScope(model.initialScope(), true);
          }
          throw error;
        }
      }
      // shortcut: native dialog callbacks are introspected in 0.2.1-rc.2; use a public action API when DSH exposes one.
      // Archive moved out of the session-menu slot in DSH 0.2.2: uiWorkspace owns it now, and the slot entry lives in
      // sidebar.workspaces.session.row.action. Older shells only publish the menu entry, so fall back to the slot lookup.
      function discover() {
        const native = ctx.slots.entries('sidebar.workspaces').find((entry) => (entry.options?.priority ?? 0) === 0 && entry.inject);
        const face = native?.inject();
        const slotArchive = ['sidebar.workspaces.session.row.action', 'sidebar.workspaces.session.menu.item']
          .map((name) => ctx.slots.entries(name).find((entry) => entry.options?.id === 'archive')?.inject?.())
          .find((value) => typeof value?.archiveSession === 'function')?.archiveSession;
        const archive = slotArchive || (typeof ctx.uiWorkspace.archiveSession === 'function'
          ? ctx.uiWorkspace.archiveSession.bind(ctx.uiWorkspace) : undefined);
        if (typeof face?.requestSessionRename !== 'function' || typeof archive !== 'function'
          || typeof ctx.sessions.create !== 'function' || typeof ctx.uiWorkspace.openSession !== 'function') return null;
        return { rename: face.requestSessionRename, archive,
          renameWorkspace: typeof face.renameWorkspace === 'function' ? face.renameWorkspace : undefined,
          deleteWorkspace: face.deleteWorkspace,
          settleWorkspaceAction: face.settleWorkspaceAction,
          workspaceActionRequest: face?.hooks?.workspaceActionRequest };
      }
      // Native context-menu workspace actions open the hidden WorkspaceBrowser's dialog; host it here instead.
      function NativeWorkspaceAction({ source, workspaces, rename, remove, settle, t }) {
        const request = useSource(source);
        if (!request) return null;
        return h(WorkspaceDialog, { key: request.action + '/' + request.workspaceId, request, workspaces, rename, remove, settle, t });
      }
      // The native access hook is keyed by workspace id and reads a React store, so each row gets its own component
      // instance; calling it inside the Tree's list map would change the Tree's hook order when workspaces come and go.
      function WorkspaceAccess({ hook, workspaceId, render }) {
        return render(Boolean(hook(workspaceId, 'workspace/insertBefore')));
      }
      function Tree(props) {
        const { wide, expandSidebar, useSessionStatus, usePanelInfo, renderFactorySlot, useContextMenu, useWorkspaceAccess } = props;
        // Native row entries receive the root standard props the renderer supplied to this slot, without the plugin's own t.
        const standard = { ...props };
        delete standard.t;
        const state = useSource(store), sessions = useSource(sessionSource), workspaces = useSource(workspaceSource);
        const menu = typeof useContextMenu === 'function' ? useContextMenu() : null;
        // The public primitives hook draws the native row copy as the drag image; older shells fall back to the browser's own preview.
        // Whether the shell exports it is fixed for the plugin's lifetime, so hook order cannot change between renders.
        const dragPreview = typeof ui.useRowDragPreview === 'function'
          ? ui.useRowDragPreview('dsmgr-drag-preview', DRAG_PREVIEW_PROPERTIES) : null;
        const menuActions = React.useRef(null);
        const [, setNativeSlotsVersion] = React.useState(0);
        React.useEffect(() => {
          const slots = ctx.slots;
          if (typeof slots?.subscribe !== 'function') return;
          const changed = () => setNativeSlotsVersion((value) => value + 1);
          const names = ['sidebar.workspaces.session.row.action', 'sidebar.session.row.leading', 'sidebar.session.row.trailing', 'sidebar.session.row.hover'];
          const disposers = names.map((name) => slots.subscribe(name, changed));
          return () => { for (const dispose of disposers) dispose(); };
        }, []);
        const nativeSlot = (name, owner) => {
          const slots = ctx.slots;
          if (typeof slots?.entriesOfSlot !== 'function') return null;
          let entries;
          try { entries = [...slots.entriesOfSlot(name)]; } catch (error) { report(error); return null; }
          entries = entries.filter((entry) => entry?.component !== undefined && entry?.component !== null);
          if (!entries.length) return null;
          entries.sort((a, b) => (a.options?.order ?? 0) - (b.options?.order ?? 0));
          return entries.map((entry) => {
            const key = nativeEntryKey(entry);
            const props = { entry, owner, standard, t: entry.locale ? ctx.locale.bind(entry.locale) : undefined };
            return NativeSlotBoundary ? h(NativeSlotBoundary, { key }, h(NativeEntry, props)) : h(NativeEntry, { key, ...props });
          });
        };
        const statuses = useSessionStatus((value) => value);
        const panelActive = usePanelInfo((info) => info.activePanelId !== null);
        const [selection, setSelection] = React.useState({ selection: [], anchor: null });
        const [dialog, setDialog] = React.useState(null), [toast, setToast] = React.useState(null);
        const [dropTarget, setDropTarget] = React.useState(null), toastId = React.useRef(0);
        const colors = useSource(colorSource), [menuAt, setMenuAt] = React.useState(null);
        const tags = useSource(tagSource), [tagMenu, setTagMenu] = React.useState(null), [tagFilter, setTagFilter] = React.useState(null);
        const pinnedView = useSource(pinnedSource), pinnedPrefs = pinnedView.prefs;
        const scope = useSource(scopeSource);
        const pageWorkspaces = workspaces.items.map((item) => item.workspaceId);
        const selectedWorkspaceValid = !scope.failed && scope.scope.mode === 'workspace' && workspaces.phase === 'ready' &&
          pageWorkspaces.includes(scope.scope.workspaceId);
        const effectiveScope = !scope.failed && scope.scope.mode === 'workspace' && workspaces.phase === 'ready' &&
          !pageWorkspaces.includes(scope.scope.workspaceId) ? model.initialScope() : scope.scope;
        const pinnedReorderEnabled = effectiveScope.mode === 'all';
        const [pinnedDrop, setPinnedDrop] = React.useState(null);
        const focusedPinned = React.useRef(null);
        const filterTag = tags.tags.find((tag) => tag.id === tagFilter) || null;
        const renderedScope = scope.scope;
        // Each message remounts the native Toast so repeated text restarts its hold timer.
        const setMessage = (text) => setToast({ id: ++toastId.current, text });
        React.useEffect(() => {
          if (!scopeMissingNotice) return;
          scopeMissingNotice = false;
          setMessage(t('scopeMissing'));
        }, [scope]);
        React.useEffect(() => {
          if (!scope.failed && renderedScope.mode === 'workspace' && workspaces.phase === 'ready' && !scopeWorkspaces().includes(renderedScope.workspaceId)) {
            scopeMissingNotice = true;
            publishScope(model.initialScope(), false);
          }
        }, [scope, workspaces.phase, pageWorkspaces.join('\0')]);
        const [busy, setBusy] = React.useState(false), [showArchived, setShowArchived] = React.useState(false);
        const [limits, setLimits] = React.useState({});
        const [searchOpen, setSearchOpen] = React.useState(false), [query, setQuery] = React.useState('');
        const [remote, setRemote] = React.useState({ query: '', scope: '', items: [], hasMore: false });
        const searchRevision = useSource(searchSource), searchRef = React.useRef(null);
        const rootRef = React.useRef(null), pickerAnchor = React.useRef(null);
        const [pickerOpen, setPickerOpen] = React.useState(false);
        const normalizedQuery = query.trim(), q = normalizedQuery.toLowerCase();
        const [workspaceDrop, setWorkspaceDrop] = React.useState(null);
        const workspaceAccess = typeof useWorkspaceAccess === 'function' ? useWorkspaceAccess : null;
        // Workspace order belongs to the native registry: only reorder when both the command and the access hook exist.
        const canReorderWorkspaces = workspaceAccess !== null && typeof ctx.workspaces?.insertBefore === 'function';
        const workspaceReorderLocked = busy || filterTag !== null || searchOpen || q !== '';
        // Native context menus are contributed while this tree is mounted; the old shell keeps its own Actions menu.
        React.useEffect(() => {
          if (!menu) return;
          const contextMenus = ctx.get?.('contextMenus');
          if (!contextMenus || typeof contextMenus.register !== 'function') return;
          const handlers = () => menuActions.current;
          const contributions = [
            { id: 'dsmgr.workspace.newFolder', target: 'workspace', order: 10,
              resolve: ({ workspaceId }) => workspaceId ? [{
                id: 'newFolder', label: t('folder'),
                run: () => handlers()?.newFolder(workspaceId, null),
              }] : [] },
            { id: 'dsmgr.workspace.newSession', target: 'workspace', order: 20,
              resolve: ({ workspaceId }) => workspaceId ? [{
                id: 'newSession', label: t('session'),
                run: () => handlers()?.newSession(workspaceId, null),
              }] : [] },
            { id: 'dsmgr.session.tags', target: 'session', order: 350,
              resolve: ({ sessionId }) => {
                const row = handlers()?.sessionRow(sessionId);
                return row && !row.blank && !row.archived ? [{
                  id: 'tags', label: t('tagsMenu'),
                  run: () => handlers()?.openTags(sessionId),
                }] : [];
              } },
            { id: 'dsmgr.folder.newFolder', target: 'dsmgr-folder', order: 10,
              resolve: ({ workspaceId, folderId }) => [{
                id: 'newFolder', label: t('folder'),
                run: () => handlers()?.newFolder(workspaceId, folderId),
              }] },
            { id: 'dsmgr.folder.newSession', target: 'dsmgr-folder', order: 20,
              resolve: ({ workspaceId, folderId }) => [{
                id: 'newSession', label: t('session'),
                run: () => handlers()?.newSession(workspaceId, folderId),
              }] },
            { id: 'dsmgr.folder.rename', target: 'dsmgr-folder', order: 100,
              resolve: ({ folderId, displayTitle }) => [{
                id: 'rename', label: t('rename'), icon: { key: 'workspace.rename' },
                run: () => handlers()?.renameFolder(folderId, displayTitle),
              }] },
            { id: 'dsmgr.folder.delete', target: 'dsmgr-folder', order: 300,
              resolve: ({ folderId, displayTitle }) => [{
                id: 'delete', label: t('remove'), icon: { key: 'workspace.delete' },
                danger: true, separatorBefore: true,
                run: () => handlers()?.deleteFolder(folderId, displayTitle),
              }] },
          ];
          const disposers = [];
          for (const contribution of contributions) {
            try { disposers.push(contextMenus.register(contribution)); }
            catch (error) { report(error); }
          }
          return () => { for (const dispose of disposers) dispose(); };
        }, [menu]);
        React.useEffect(() => { if (searchRevision) { setSearchOpen(true); if (!wide) expandSidebar(); } }, [searchRevision]);
        React.useEffect(() => { if (searchOpen && wide) searchRef.current?.focus(); }, [searchOpen, searchRevision, wide]);
        const accounted = new Set(workspaces.items.flatMap((item) => item.sessionIds));
        const groups = [...workspaces.items, { workspaceId: '', title: t('ungrouped'), sessionIds: sessions.ids.filter((id) => !accounted.has(id)) }];
        // One scoped projection feeds the tree, pinned rows, summaries, local and Host search, and location lookup.
        const visibleGroups = model.visibleGroups(groups, effectiveScope);
        const visibleIds = new Set(visibleGroups.flatMap((group) => group.sessionIds));
        const visibleWorkspaceIds = new Set(visibleGroups.map((group) => group.workspaceId));
        const visibleSelectionKeys = new Set([...visibleIds].map((id) => 'session:' + id));
        for (const folder of state.folders) if (visibleWorkspaceIds.has(folder.workspaceId)) visibleSelectionKeys.add('folder:' + folder.id);
        const visibleSelectionSignature = [...visibleSelectionKeys].sort().join('\0');
        const scopeId = effectiveScope.mode === 'all' ? 'all' : 'workspace:' + effectiveScope.workspaceId;
        const hiddenGroup = { workspaceId: '', title: t('ungrouped'), path: undefined, sessionIds: [] };
        const groupOf = (id) => visibleGroups.find((group) => group.sessionIds.includes(id))
          || (scope.failed || effectiveScope.mode === 'all' ? groups.find((group) => group.sessionIds.includes(id)) : null) || hiddenGroup;
        React.useEffect(() => {
          setSelection((previous) => {
            const selection = previous.selection.filter((key) => visibleSelectionKeys.has(key));
            if (selection.length === previous.selection.length) return previous;
            return { selection, anchor: selection.includes(previous.anchor) ? previous.anchor : null };
          });
        }, [scopeId, visibleSelectionSignature]);
        React.useEffect(() => {
          if (effectiveScope.mode === 'all') return;
          if (tagMenu && tagMenu.ids.some((id) => !visibleIds.has(id))) setTagMenu(null);
          if (dialog?.type === 'tag' && dialog.ids.some((id) => !visibleIds.has(id))) setDialog(null);
        }, [scopeId, visibleSelectionSignature, tagMenu, dialog]);
        React.useEffect(() => {
          if (pinnedReorderEnabled) return;
          pinnedDrag = null; setPinnedDrop(null);
        }, [pinnedReorderEnabled]);
        const searchArchived = typeof ctx.sessions.searchStream === 'function'
          ? (showArchived ? 'include' : 'exclude') : undefined;
        React.useEffect(() => {
          if (!q) { setRemote({ query: '', scope: scopeId, items: [], hasMore: false }); return; }
          const controller = new AbortController();
          const key = q + '\0' + scopeId;
          setRemote({ query: q, scope: scopeId, items: [], hasMore: false, loading: true });
          const timer = setTimeout(async () => {
            try {
              if (controller.signal.aborted) return;
              if (typeof ctx.sessions.searchStream === 'function') {
                // DSH 0.4 streams a ranked first page (20 hits) as matches batches followed by one done frame.
                // Filter archived hits host-side so they do not crowd out active matches when showArchived is off.
                const frames = ctx.sessions.searchStream({ query: normalizedQuery, archived: searchArchived }, controller.signal);
                for await (const frame of frames) {
                  if (controller.signal.aborted) return;
                  if (frame.type === 'matches') {
                    setRemote((previous) => previous.query + '\0' + previous.scope !== key ? previous : { ...previous,
                      items: [...previous.items, ...frame.items] });
                  } else if (frame.type === 'done') {
                    setRemote((previous) => previous.query + '\0' + previous.scope !== key ? previous : { ...previous, hasMore: frame.hasMore === true, loading: false });
                  }
                }
                if (!controller.signal.aborted) setRemote((previous) => previous.query + '\0' + previous.scope !== key ? previous : { ...previous, loading: false });
              } else {
                const result = await ctx.sessions.search(normalizedQuery, controller.signal);
                if (controller.signal.aborted) return;
                if (!result.ok) throw new Error(result.error.message);
                setRemote({ query: q, scope: scopeId, ...result.value });
              }
            } catch (error) {
              if (!controller.signal.aborted) {
                report(error);
                setRemote((previous) => previous.query + '\0' + previous.scope === key ? { ...previous, loading: false } : previous);
              }
            }
          }, 250);
          return () => { clearTimeout(timer); controller.abort(); };
        }, [normalizedQuery, searchArchived, scopeId]);
        const archived = new Set(workspaces.archivedSessionIds), pinned = new Set(workspaces.pinnedSessionIds);
        const attention = (row) => {
          const status = statuses.get(row.id);
          return row.retainedBy?.mainView > 0 || (status?.running ?? row.running) || status?.pendingInteraction || status?.completionUnread;
        };
        // A tag filter shows only tagged sessions plus the folders on their paths, fully expanded and unpaged.
        const only = filterTag ? new Set(Object.keys(tags.sessions).filter((id) => tags.sessions[id].includes(filterTag.id))) : null;
        const groupsWithRows = visibleGroups.map((group) => {
          const rows = model.rowsForWorkspace(state, group.workspaceId, group.sessionIds.map((id) => sessions.byId[id]).filter(Boolean),
            { archivedIds: [...archived], pinnedIds: [...pinned], showArchived, only });
          return { ...group, rows: only ? rows : model.pageRows(rows, limits[group.workspaceId], attention) };
        }).filter((group) => !only || group.rows.length);
        const workspaceOpen = (group) => only !== null || state.expanded[workspaceKey(group.workspaceId)] !== false;
        const matches = new Map();
        const include = (session, group, snippet) => {
          if (!session || session.blank || session.origin === 'subagent' || (!showArchived && archived.has(session.id))) return;
          if (!matches.has(session.id)) matches.set(session.id, { ...session, kind: 'session', workspaceId: group.workspaceId,
            workspaceTitle: group.title || group.path, depth: 0, archived: archived.has(session.id), snippet });
          else if (snippet) matches.get(session.id).snippet = snippet;
        };
        if (q) {
          const local = visibleGroups.flatMap((group) => group.sessionIds.map((id) => ({ session: sessions.byId[id], group })))
            .filter(({ session, group }) => session && [session.displayTitle, session.title, group.title, group.path]
              .some((value) => value?.toLowerCase().includes(q)))
            .sort((a, b) => new Date(b.session.updatedAt).getTime() - new Date(a.session.updatedAt).getTime());
          for (const { session, group } of local) include(session, group);
          if (remote.query === q && remote.scope === scopeId) for (const hit of remote.items) {
            const group = visibleGroups.find((group) => group.sessionIds.includes(hit.sessionId));
            if (group) include(sessions.byId[hit.sessionId], group, hit.snippet);
          }
        }
        const visible = q ? [...matches.values()].slice(0, 20) : groupsWithRows.flatMap((group) => !workspaceOpen(group) ? [] : group.rows.filter((row) => row.kind !== 'overflow'));
        const keyOf = (row) => row.kind + ':' + row.id;
        // The pinned section is one flat list over every workspace (including ungrouped); archived, blank and
        // subagent sessions never appear. A tag filter narrows it to matching sessions, like the tree.
        const pinnedIds = model.pinnedOrder(workspaces.pinnedSessionIds, workspaces.archivedSessionIds, pinnedPrefs.order)
          .filter((id) => { const session = sessions.byId[id]; return session && !session.blank && session.origin !== 'subagent' &&
            (effectiveScope.mode === 'all' || visibleIds.has(id)); });
        const pinnedVisibleIds = only ? pinnedIds.filter((id) => only.has(id)) : pinnedIds;
        const pinnedRows = pinnedVisibleIds.map((id) => ({ ...sessions.byId[id], kind: 'session', id, pinned: true,
          workspaceId: groupOf(id).workspaceId, parentId: null, depth: 0, archived: false }));
        const pinnedReady = sessions.phase === 'ready' && workspaces.phase === 'ready';
        const showPinned = pinnedReady && !searchOpen && !q && pinnedVisibleIds.length > 0;
        const chosen = new Set(selection.selection.filter((key) => visibleSelectionKeys.has(key)));
        const safe = (action) => async () => {
          if (busy) return;
          setBusy(true);
          try { await action(); } catch (error) { report(error); setMessage(t('failed') + ': ' + error.message); }
          finally { setBusy(false); }
        };
        function change(transform, options) { store.update(transform, options); }
        function select(event, row) {
          setSelection((previous) => model.selectItems(previous.selection, previous.anchor, keyOf(row), visible.map(keyOf),
            { ctrl: event.ctrlKey || event.metaKey, shift: event.shiftKey }));
        }
        function rename(row) {
          if (row.kind === 'folder') setDialog({ type: 'rename', row });
          else if (!row.blank && !row.archived) adapter.rename(row.id, row.title?.trim() ?? '');
        }
        async function newSession(workspaceId, folderId) {
          const id = await ctx.sessions.create({ workspaceId });
          if (folderId) change((previous) => model.moveItems(previous, [{ kind: 'session', id, workspaceId }], { workspaceId, folderId }));
          ctx.uiWorkspace.openSession(id);
        }
        // Dropping into a collapsed folder (or workspace) opens it, so the moved rows are visible where they landed.
        function drop(event, transform, revealKey) {
          event.preventDefault(); event.stopPropagation();
          if (!dragging || busy) return;
          // The source row may be re-rendered by the move before dragend fires, so retire the native preview here too.
          dragPreview?.clear?.();
          try { const before = store.getSnapshot();
            // The target is opened in the same write, so the rows land visible; presentation-only, so undo is unaffected.
            change((previous) => {
              const next = transform(previous);
              return revealKey && previous.expanded[revealKey] === false ? model.setExpanded(next, revealKey, true) : next;
            }, { drag: true });
            setSelection({ selection: [], anchor: null });
            if (store.getSnapshot() !== before) setMessage(t('moved'));
          } catch (error) {
            report(error);
            // Dropping a folder into its own subtree is an ordinary cancelled drag, not a failure worth exposing as a model error.
            setMessage(error.code === 'FOLDER_CYCLE' ? t('moveCancelled') : t('failed') + ': ' + error.message);
          }
          dragging = null; setDropTarget(null);
        }
        // Where a drop lands: workspace rows and session-only drags move into; with folders dragged, a folder row's top/bottom
        // quarter places them before/after it, and a session row places all-folder drags after the session's parent folder.
        const zoneOf = (event, folderId, sessionParent) => {
          const folders = dragging.some((item) => item.kind === 'folder');
          if (sessionParent !== undefined) return folders && dragging.every((item) => item.kind === 'folder') ? 'after' : null;
          if (folderId === null || !folders) return 'into';
          const r = event.currentTarget.getBoundingClientRect(), y = event.clientY - r.top;
          return y < r.height / 4 ? 'before' : y > r.height * 3 / 4 ? 'after' : 'into';
        };
        // Rows accept drops only within the dragged items' workspace, matching model.moveItems.
        const dropProps = (target, workspaceId, { folderId = null, sessionParent } = {}) => ({
          'data-drop-target': dropTarget?.target === target ? dropTarget.zone : undefined,
          onDragOver: (event) => {
            if (!dragging) return;
            event.stopPropagation();
            const zone = zoneOf(event, folderId, sessionParent);
            if (!zone || !workspaceId || dragging.some((item) => item.workspaceId !== workspaceId)) { event.dataTransfer.dropEffect = 'none'; return; }
            event.preventDefault(); event.dataTransfer.dropEffect = 'move';
            setDropTarget((current) => current?.target === target && current.zone === zone ? current : { target, zone });
          },
          onDragLeave: (event) => { if (!event.currentTarget.contains(event.relatedTarget)) setDropTarget((current) => current?.target === target ? null : current); },
          onDrop: (event) => {
            if (!dragging) return;
            const zone = zoneOf(event, folderId, sessionParent);
            if (!zone) return;
            drop(event, (previous) => zone === 'into' ? model.moveItems(previous, dragging, { workspaceId, folderId })
              : model.placeItems(previous, dragging, { workspaceId, refId: sessionParent !== undefined ? sessionParent : folderId, after: zone === 'after' }),
            zone === 'into' ? (folderId === null ? workspaceKey(workspaceId) : 'folder:' + folderId) : null);
          },
        });
        function toggle(key, open) {
          try { change((previous) => model.setExpanded(previous, key, open)); }
          catch (error) { report(error); setMessage(t('failed') + ': ' + error.message); }
        }
        // Pinned order changes are UI preferences only: they never touch the folder store or its undo history.
        function movePinned(id, beforeId) {
          if (!pinnedReorderEnabled || effectiveScope.mode !== 'all') return;
          try { changePinned((previous) => model.reorderPinned(previous, pinnedVisibleIds, id, beforeId)); }
          catch (error) { report(error); setMessage(t('failed') + ': ' + error.message); }
        }
        function togglePinnedSection() {
          pinnedDrag = null; setPinnedDrop(null);
          try { changePinned((previous) => ({ ...previous, collapsed: !previous.collapsed })); }
          catch (error) { report(error); setMessage(t('failed') + ': ' + error.message); }
        }
        // Row-level drag handlers for pinned rows: single row only, insertion line before/after the hovered row.
        const pinnedDropProps = (id) => {
          if (!pinnedReorderEnabled) return {};
          const zoneAt = (event) => {
            const r = event.currentTarget.getBoundingClientRect();
            return event.clientY - r.top < r.height / 2 ? 'before' : 'after';
          };
          return {
            'data-drop-target': pinnedDrop?.id === id ? pinnedDrop.zone : undefined,
            onDragOver: (event) => {
              if (!pinnedDrag || pinnedDrag === id) return;
              event.stopPropagation();
              if (pinnedPrefs.collapsed || q || only || searchOpen) { event.dataTransfer.dropEffect = 'none'; return; }
              event.preventDefault(); event.dataTransfer.dropEffect = 'move';
              const zone = zoneAt(event);
              setPinnedDrop((current) => current?.id === id && current.zone === zone ? current : { id, zone });
            },
            onDragLeave: (event) => { if (!event.currentTarget.contains(event.relatedTarget)) setPinnedDrop((current) => current?.id === id ? null : current); },
            onDrop: (event) => {
              if (!pinnedDrag || pinnedDrag === id) return;
              if (pinnedPrefs.collapsed || q || only || searchOpen) return;
              event.preventDefault(); event.stopPropagation();
              const dragged = pinnedDrag, zone = zoneAt(event), at = pinnedVisibleIds.indexOf(id);
              const beforeId = zone === 'before' ? id : (pinnedVisibleIds[at + 1] ?? null);
              pinnedDrag = null; setPinnedDrop(null);
              dragPreview?.clear?.();
              movePinned(dragged, beforeId);
            },
          };
        };
        // Workspace ordering calls the native registry (ctx.workspaces.insertBefore); it never touches the folder store.
        // A workspace drag only computes a before/after anchor from the full native order, never from the filtered view.
        function moveWorkspace(id, beforeId) {
          if (busy) return;
          safe(() => beforeId === undefined ? ctx.workspaces.insertBefore(id) : ctx.workspaces.insertBefore(id, beforeId))();
        }
        const workspaceZone = (event) => {
          const r = event.currentTarget.getBoundingClientRect();
          return event.clientY - r.top < r.height / 2 ? 'before' : 'after';
        };
        // Like the native list, a workspace drag targets the whole group (header + children); the group's midline picks before/after.
        // Session and folder drags are not handled here: the workspace header keeps its own "move into" dropProps.
        const workspaceGroupDropProps = (group, canReorder) => {
          if (!group.workspaceId) return {};
          return {
            'data-drop-target': workspaceDrop?.id === group.workspaceId ? workspaceDrop.zone : undefined,
            onDragOver: (event) => {
              if (!workspaceDrag) return;
              if (!canReorder || workspaceDrag === group.workspaceId) {
                event.dataTransfer.dropEffect = 'none';
                setWorkspaceDrop(null);
                return;
              }
              event.preventDefault(); event.stopPropagation();
              event.dataTransfer.dropEffect = 'move';
              const zone = workspaceZone(event);
              setWorkspaceDrop((current) => current?.id === group.workspaceId && current.zone === zone ? current : { id: group.workspaceId, zone });
            },
            onDragLeave: (event) => { if (!event.currentTarget.contains?.(event.relatedTarget)) setWorkspaceDrop((current) => current?.id === group.workspaceId ? null : current); },
            onDrop: (event) => {
              if (!workspaceDrag) return;
              const dragged = workspaceDrag, zone = workspaceZone(event);
              workspaceDrag = null; setWorkspaceDrop(null);
              dragPreview?.clear?.();
              if (!canReorder) return;
              event.preventDefault(); event.stopPropagation();
              if (dragged === group.workspaceId) return;
              const order = workspaces.items.map((item) => item.workspaceId);
              const sourceIndex = order.indexOf(dragged), targetIndex = order.indexOf(group.workspaceId);
              if (sourceIndex === -1 || targetIndex === -1) return;
              // "After" anchors on the next real workspace; after the last one the native call appends (no anchor).
              const anchor = zone === 'before' ? group.workspaceId : order[targetIndex + 1];
              if (anchor === dragged) return;
              const anchorIndex = anchor === undefined ? order.length : order.indexOf(anchor);
              if (anchorIndex === sourceIndex || anchorIndex === sourceIndex + 1) return;
              moveWorkspace(dragged, anchor);
            },
          };
        };
        const workspaceDragProps = (workspaceId, reorderable) => ({
          draggable: reorderable,
          onDragStart: (event) => {
            if (!reorderable) { event.preventDefault(); return; }
            dragging = null; pinnedDrag = null; setDropTarget(null); setPinnedDrop(null);
            workspaceDrag = workspaceId;
            event.dataTransfer.effectAllowed = 'move';
            event.dataTransfer.setData('application/x-dsh-session-manager-workspace', workspaceId);
            dragPreview?.start?.(event);
          },
          onDragEnd: () => { workspaceDrag = null; setWorkspaceDrop(null); dragPreview?.clear?.(); },
        });
        const tagById = new Map(tags.tags.map((tag) => [tag.id, tag]));
        const sessionTags = (id) => (tags.sessions[id] || []).map((tagId) => tagById.get(tagId)).filter(Boolean);
        function editTags(transform) {
          try { changeTags(transform); } catch (error) { report(error); setMessage(t('failed') + ': ' + error.message); }
        }
        // Opening a session from the sidebar consumes its one-shot tags.
        function openFromSidebar(id) {
          if (sessionTags(id).some((tag) => tag.once)) editTags((previous) => model.clearOnceTags(previous, id));
          Promise.resolve().then(() => ctx.uiWorkspace.openSession(id)).catch((error) => { report(error); setMessage(t('failed') + ': ' + error.message); });
        }
        // Tags target the whole multi-selection when the row is part of it; the checklist opens at the cursor or under the row.
        function openTags(row, point) {
          const key = row.pinned ? 'pinned:' + row.id : keyOf(row);
          const ids = chosen.size > 1 && chosen.has(key) ? [...chosen].filter((item) => item.startsWith('session:')).map((item) => item.slice(8)) : [row.id];
          if (effectiveScope.mode !== 'all' && ids.some((id) => !visibleIds.has(id))) return;
          const r = point ? null : rootRef.current?.querySelector('[data-dsm-key=' + JSON.stringify(key) + ']')?.getBoundingClientRect() ?? null;
          // A point anchor is client-viewport coordinates; open under the row when the menu came from the row's own button.
          const anchor = point ? { x: point.x, y: point.y } : r && { x: r.left, y: r.bottom };
          setTagMenu({ ids, point: anchor ?? { x: 0, y: 0 } });
        }
        // Native context-menu contributions resolve callbacks from here; the ref stays current across renders.
        const findRow = (predicate) => visible.find(predicate) || groupsWithRows.flatMap((group) => group.rows).find(predicate) || pinnedRows.find(predicate);
        menuActions.current = {
          newFolder: (workspaceId, parentId) => setDialog({ type: 'create', workspaceId, parentId }),
          newSession: (workspaceId, folderId) => { safe(() => newSession(workspaceId, folderId))(); },
          sessionRow: (id) => findRow((row) => row.kind === 'session' && row.id === id),
          openTags: (id) => {
            // A native menu contribution carries only the session id; prefer the pinned copy when it was the one opened.
            const row = (focusedPinned.current === id && pinnedRows.find((row) => row.id === id)) || findRow((row) => row.kind === 'session' && row.id === id);
            if (row) openTags(row);
          },
          renameFolder: (id) => { const row = findRow((row) => row.kind === 'folder' && row.id === id); if (row) rename(row); },
          deleteFolder: (id) => { const row = findRow((row) => row.kind === 'folder' && row.id === id); if (row) setDialog({ type: 'delete', row }); },
        };
        // Another shell changed the folders (conflict or refresh), or a write failed and the store reverts to the host copy.
        React.useEffect(() => storage.subscribe((key, failure) => {
          if (key === PINNED_KEY) { if (failure) setMessage(t('failed') + ': ' + failure.message); return; }
          if (key === SCOPE_KEY) {
            if (failure) setMessage(t('failed') + ': ' + failure.message);
            return;
          }
          if (key !== KEY) return;
          if (failure) report(failure);
          // Plain cross-window sync stays silent; only speak up when a failure reverted us or undo history was lost.
          try {
            const hadUndo = store.canUndo();
            store.reload(storage.getItem(KEY));
            if (failure) setMessage(t('failed') + ': ' + failure.message);
            else if (hadUndo) setMessage(t('changed'));
          }
          catch (error) { report(error); setMessage(t('failed') + ': ' + error.message); }
        }), []);
        const button = (label, onClick, danger = false) => h(ui.Button, { key: label, variant: 'outline', type: 'button', className: danger ? 'dsmgr-delete-danger' : undefined, title: label, 'aria-label': label,
          disabled: busy, onClick: (event) => { event.stopPropagation(); onClick(event); } }, label);
        const iconButton = (label, artwork, onClick, disabled = false) => h('button', { type: 'button', className: 'dsmgr-icon-button',
          title: label, 'aria-label': label, disabled: disabled || busy,
          onClick: (event) => { event.stopPropagation(); onClick(event); } }, typeof artwork === 'string' ? icon(artwork) : artwork);
        const item = (id, label, artwork, action, disabled = false, danger = false) => ({ id, label, icon: icon(artwork), action, disabled, danger });
        const undo = () => { store.undo(); setMessage(t('undone')); };
        const activity = model.treeActivity(state, effectiveScope.mode === 'all' ? workspaces : { ...workspaces, items: visibleGroups },
          { ...sessions, ids: sessions.ids.filter((id) => visibleIds.has(id)) }, statuses);
        const workspaceTitle = (group) => workspaceTitleOf(group, t('workspace'));
        const [reveal, setReveal] = React.useState(null);
        React.useEffect(() => {
          if (!reveal) return;
          const row = rootRef.current?.querySelector('[data-dsm-key=' + JSON.stringify('session:' + reveal.id) + ']');
          row?.scrollIntoView({ block: 'nearest' });
          row?.focus();
          // Brief highlight only; the timer is cleared on re-reveal and unmount.
          const timer = setTimeout(() => setReveal((current) => current === reveal ? null : current), 1200);
          return () => clearTimeout(timer);
        }, [reveal]);
        // Jumping expands the workspace and every folder holding the session (persisted, like a manual expand), then scrolls to it.
        function revealSession(id, missingKey = 'locateMissing') {
          const group = visibleGroups.find((candidate) => candidate.sessionIds.includes(id));
          if (!group) { setMessage(t(currentOutsideScope && id === currentId ? 'scopeCurrentMissing' : missingKey)); return; }
          const keys = [workspaceKey(group.workspaceId), ...model.folderChain(state, id, group.workspaceId).map((folder) => 'folder:' + folder.id)];
          try {
            change((previous) => keys.reduce((next, key) => next.expanded[key] === false ? model.setExpanded(next, key, true) : next, previous));
            const rows = model.rowsForWorkspace(store.getSnapshot(), group.workspaceId, group.sessionIds.map((sessionId) => sessions.byId[sessionId]).filter(Boolean),
              { archivedIds: [...archived], pinnedIds: [...pinned], showArchived: true });
            const target = rows.find((row) => row.kind === 'session' && row.id === id);
            if (!target) { setMessage(t(missingKey)); return; }
            const key = target.parentId === null ? 'root' : 'folder:' + target.parentId;
            const count = rows.slice(0, rows.indexOf(target) + 1).filter((row) => row.kind === 'session' && row.parentId === target.parentId && !row.blank).length;
            setLimits((previous) => ({ ...previous, [group.workspaceId]: { ...previous[group.workspaceId],
              [key]: Math.max(previous[group.workspaceId]?.[key] || 5, count) } }));
          }
          catch (error) { report(error); setMessage(t('failed') + ': ' + error.message); return; }
          setReveal({ id });
        }
        // Locate from a pinned row: clear search and the tag filter, reveal the tree row without opening the session.
        function locateInTree(id) {
          setQuery(''); setSearchOpen(false); setTagFilter(null);
          if (archived.has(id)) setShowArchived(true);
          revealSession(id, 'locateMissingTree');
        }
        function jump(id) { revealSession(id); openFromSidebar(id); }
        // Pinned preferences: prune records of sessions that were unpinned or archived; unknown ids stay.
        const pinnedMembership = workspaces.pinnedSessionIds.join('\0') + '|' + workspaces.archivedSessionIds.join('\0');
        React.useEffect(() => {
          if (!pinnedReady || pinnedView.failed) return;
          const next = model.prunePinnedOrder(pinnedView.prefs, workspaces.pinnedSessionIds, workspaces.archivedSessionIds, sessions.ids);
          if (next === pinnedView.prefs) return;
          try { changePinned(() => next); } catch (error) { report(error); }
        }, [pinnedMembership, pinnedView, pinnedReady]);
        // Focus recovery when the focused pinned row is unpinned (or disappears): next pinned row, else previous, else the tree row.
        const pinnedFocus = React.useRef({ membership: pinnedMembership, visible: pinnedVisibleIds });
        if (pinnedFocus.current.membership === pinnedMembership) pinnedFocus.current.visible = pinnedVisibleIds;
        React.useEffect(() => {
          const before = pinnedFocus.current;
          if (before.membership === pinnedMembership) return;
          pinnedFocus.current = { membership: pinnedMembership, visible: pinnedVisibleIds };
          const id = focusedPinned.current;
          if (!id) return;
          // A pin-set change that left the remembered row pinned (e.g. a new pin arrived) must not steal focus later.
          if (pinned.has(id)) { focusedPinned.current = null; return; }
          focusedPinned.current = null;
          // Never pull focus away from an unrelated widget (e.g. the composer) when another window unpinned the row.
          const active = typeof document === 'undefined' ? null : document.activeElement;
          const section = rootRef.current;
          const ownsFocus = !active || active === document.body || section?.contains?.(active)
            || active.closest?.('[data-dsm-key]')?.dataset?.dsmKey === 'pinned:' + id;
          if (!ownsFocus) return;
          const order = before.visible.includes(id) ? before.visible : [...before.visible, id];
          const index = order.indexOf(id);
          const neighbor = [...order.slice(index + 1), ...order.slice(0, index).reverse()].find((item) => pinnedVisibleIds.includes(item));
          if (neighbor) {
            rootRef.current?.querySelector('[data-dsm-key=' + JSON.stringify('pinned:' + neighbor) + ']')?.focus();
            return;
          }
          // Archiving also removes the row, but the tree copy is hidden until "show archived" is on.
          if (archived.has(id)) return;
          const treeSelector = '[data-dsm-key=' + JSON.stringify('session:' + id) + ']';
          const target = rootRef.current?.querySelector(treeSelector);
          if (target) target.focus();
          else revealSession(id);
        }, [pinnedMembership]);
        let current = Object.values(sessions.byId).find((row) => row.retainedBy?.mainView > 0);
        const seen = new Set();
        while (current?.origin === 'subagent' && current.parentId && !seen.has(current.id)) {
          seen.add(current.id);
          current = sessions.byId[current.parentId];
        }
        const currentId = !panelActive && current?.origin !== 'subagent' ? current?.id : undefined;
        const currentOutsideScope = selectedWorkspaceValid && currentId !== undefined && !visibleIds.has(currentId);
        const currentWorkspaceId = currentId !== undefined && accounted.has(currentId) ? workspaces.items.find((item) => item.sessionIds.includes(currentId))?.workspaceId : '';
        // scope: dictionary key describing what the counts cover; folderId trims the location to paths below that folder.
        function activitySummary(counts, scope, { folderId = null, withWorkspace = false } = {}) {
          if (!counts || !(counts.pending || counts.running || counts.unread)) return null;
          const stats = t(scope) + ' · ' + t('idle') + ' ' + counts.idle + ' · ' + t('total') + ' ' + counts.total;
          const entries = (kind) => () => counts.ids[kind].map((id) => sessions.byId[id]).filter(Boolean)
            .sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()).map((session) => {
              const group = groupOf(session.id), chain = model.folderChain(state, session.id, group.workspaceId).reverse();
              const below = folderId ? chain.slice(chain.findIndex((folder) => folder.id === folderId) + 1) : chain;
              return { id: session.id, title: session.displayTitle || session.title || t('session'),
                where: [withWorkspace && workspaceTitle(group), ...below.map((folder) => folder.name)].filter(Boolean).join(' / ') };
            });
          return h('span', { className: 'dsmgr-folder-summary', draggable: false, onDragStart: (event) => event.preventDefault(),
            onDoubleClick: (event) => event.stopPropagation() },
          ['pending', 'running', 'unread'].filter((kind) => counts[kind]).map((kind) => h(ActivityCount, {
            key: kind, kind, count: counts[kind], label: t('jump', { label: t(kind), n: counts[kind] }), stats, entries: entries(kind), onOpen: jump })));
        }
        function rowView(row, options) {
          const pinnedRow = options?.pinned === true;
          if (row.kind === 'overflow') return h('button', { key: 'overflow:' + row.id, type: 'button', className: 'dsmgr-overflow',
            style: { paddingLeft: 28 + row.depth * 20 }, onClick: () => setLimits((previous) => ({ ...previous,
              [row.workspaceId]: { ...previous[row.workspaceId], [row.id]: row.hidden ? row.limit + 5 : 5 },
            })) }, row.hidden ? t('showMore', { n: row.hidden }) : t('collapse'));
          // Pinned rows are a second rendering of the same session: a distinct data key keeps them out of tree
          // selection/drag state, and `data-pinned` marks the flat shortcut copy.
          const key = pinnedRow ? 'pinned:' + row.id : keyOf(row);
          const folder = row.kind === 'folder', expanded = state.expanded['folder:' + row.id] !== false;
          const status = statuses.get(row.id);
          // Shared native context-menu target; folder rows use a plugin-owned kind, sessions reuse the native kind.
          const menuTarget = folder
            ? { kind: 'dsmgr-folder', value: { folderId: row.id, workspaceId: row.workspaceId, displayTitle: row.name } }
            : row.blank ? undefined
              : { kind: 'session', value: { sessionId: row.id, displayTitle: row.displayTitle || row.title || t('session') } };
          const { state: sessionState, runningChildren } = model.sessionActivity(row, statuses, sessions);
          const running = sessionState === 'running';
          const statusLabel = [status?.pendingInteraction ? t('pending') + ': ' + status.pendingInteraction.kind
            : running || runningChildren ? t('running') : status?.completionUnread ? t('unread') : '',
          runningChildren > 0 ? t('subagents', { n: runningChildren }) : ''].filter(Boolean).join(' · ');
          const title = folder ? row.name : row.displayTitle || row.title || t('session');
          const time = !folder && !row.blank ? ui.relativeTime(row.updatedAt, Date.now()) : null;
          const timeText = time && t('time.' + time.unit, { n: time.n });
          const rowTags = folder ? [] : sessionTags(row.id);
          const restoreSession = safe(async () => { await ctx.uiWorkspace.unarchiveSession(row.id); setMessage(t('restored')); });
          // Native session row extension slots: same owner shares and idle-only leading rule as ui-workspace's row.
          const rowActions = !folder && !row.blank
            ? nativeSlot('sidebar.workspaces.session.row.action', { sessionId: row.id, displayTitle: title }) : null;
          const hasNativeRowActions = Array.isArray(rowActions) && rowActions.length > 0;
          const rowTrailing = !folder && !row.blank
            ? nativeSlot('sidebar.session.row.trailing', { sessionId: row.id }) : null;
          // A lone click selects too; only a real multi-selection gets its own fill, the current session keeps the hover fill.
          const element = h('div', { key, role: 'treeitem', tabIndex: 0, className: 'dsmgr-row' + (pinnedRow ? ' dsmgr-pinned-row' : '') +
              (chosen.size > 1 && chosen.has(key) ? ' dsmgr-selected' : '') + (!pinnedRow && reveal?.id === row.id ? ' dsmgr-flash' : ''),
            'data-dsm-key': key, 'aria-level': pinnedRow ? 1 : row.depth + 2, 'aria-selected': pinnedRow ? undefined : chosen.has(key),
            'aria-current': !panelActive && !folder && row.retainedBy?.mainView > 0 ? 'page' : undefined,
            'aria-expanded': folder ? expanded : undefined,
            draggable: pinnedRow ? pinnedReorderEnabled && !busy && !pinnedPrefs.collapsed && !q && !only && !searchOpen : !busy && !row.archived,
            // Sessions outdent their 16px status slot so their title shares the column of sibling folder icons;
            // an empty slot would otherwise push idle titles under the previous subfolder's name.
            style: pinnedRow ? { paddingLeft: 8 } : { paddingLeft: 8 + 20 * (row.depth + (folder ? 1 : 0)) },
            'data-kind': row.kind, 'data-archived': !folder && row.archived || undefined, 'data-pinned': pinnedRow || undefined,
            ...(pinnedRow ? pinnedDropProps(row.id) : dropProps(key, row.workspaceId, folder ? { folderId: row.id } : { sessionParent: row.parentId })),
            ...(menu ? menu.getTriggerProps(menuTarget, undefined, 'dsmgr:' + key) : {
              // Right-click opens the row's own menu at the cursor, like the More actions button; drafts have no actions.
              onContextMenu: (event) => {
                if (!folder && row.blank) return;
                event.preventDefault(); event.stopPropagation();
                setMenuAt({ key, x: event.clientX, y: event.clientY });
              },
            }),
            // Track which copy of a session owns the interaction; the native shared menu reports only the session id.
            onMouseDown: () => { focusedPinned.current = pinnedRow ? row.id : null; },
            onFocus: () => { focusedPinned.current = pinnedRow ? row.id : null; },
            onClick: (event) => {
              if (pinnedRow) { setSelection({ selection: [], anchor: null }); openFromSidebar(row.id); return; }
              select(event, row);
              if (event.ctrlKey || event.metaKey || event.shiftKey) return;
              if (folder && event.detail < 2) toggle('folder:' + row.id, !expanded);
              else if (!folder) {
                if (row.archived) setMessage(t('restoreFirst'));
                else openFromSidebar(row.id);
              }
            },
            onDoubleClick: (event) => { event.stopPropagation(); if (!event.ctrlKey && !event.shiftKey && !event.metaKey) rename(row); },
            onDragStart: (event) => {
              if (pinnedRow) {
                if (!pinnedReorderEnabled || busy || pinnedPrefs.collapsed || q || only || searchOpen) { event.preventDefault(); return; }
                workspaceDrag = null; setWorkspaceDrop(null);
                pinnedDrag = row.id;
                event.dataTransfer.effectAllowed = 'move'; event.dataTransfer.setData('application/x-dsh-session-manager-pinned', row.id);
                dragPreview?.start?.(event);
                return;
              }
              workspaceDrag = null; setWorkspaceDrop(null);
              const keys = chosen.has(key) ? chosen : new Set([key]);
              dragging = visible.filter((item) => !item.archived && keys.has(keyOf(item))).map(({ kind, id, workspaceId }) => ({ kind, id, workspaceId }));
              setSelection({ selection: [...keys], anchor: key });
              event.dataTransfer.effectAllowed = 'move'; event.dataTransfer.setData('application/x-dsh-session-manager', 'move');
              dragPreview?.start?.(event);
            }, onDragEnd: () => {
              dragPreview?.clear?.();
              if (pinnedRow) { pinnedDrag = null; setPinnedDrop(null); return; }
              dragging = null; setDropTarget(null);
            },
          }, folder ? h(FolderIcon, { depth: row.depth, open: expanded }) : h('span', {
            className: 'dsmgr-status ' + (status?.pendingInteraction ? 'dsmgr-pending' : statusLabel ? 'dsmgr-running' : ''),
            title: statusLabel, 'aria-label': statusLabel || undefined }, !row.archived && statusLabel ? h(ui.StateDot, {
              state: status?.pendingInteraction ? 'warning' : running || runningChildren ? 'ongoing' : 'done',
            }) : !row.archived && !row.blank && nativeSlot('sidebar.session.row.leading', { sessionId: row.id })),
          folder ? h('span', { className: 'dsmgr-label', title }, title)
            : h('span', { className: 'dsmgr-label' }, title),
          folder && activitySummary(activity.folders.get(row.id), 'summary', { folderId: row.id }),
          // Up to two color dots, then "+n"; names are in the row hover card.
          !folder && rowTags.length > 0 && h('span', { className: 'dsmgr-tags', 'aria-label': rowTags.map((tag) => tag.name).join(', ') },
            rowTags.slice(0, 2).map(tagDot), rowTags.length > 2 && h('span', { className: 'dsmgr-tag-more' }, '+' + (rowTags.length - 2))),
          timeText && h('span', { className: 'dsmgr-time' }, timeText),
          rowTrailing && h('span', { className: 'dsmgr-native-trailing' }, rowTrailing),
          !pinnedRow && !folder && !row.archived && pinned.has(row.id) && h('span', { className: 'dsmgr-pin', 'aria-label': t('pin'), title: t('pin') }, icon('PinFill', { size: 14 })),
          !row.blank && h('span', { className: 'dsmgr-actions', onClick: (event) => event.stopPropagation(), onDoubleClick: (event) => event.stopPropagation(), draggable: false,
            onDragStart: (event) => event.preventDefault() },
          menu && renderFactorySlot
            ? (menuTarget && renderFactorySlot('contextMenu.button', { target: menuTarget, label: t('more'), size: 'row', opener: 'dsmgr:' + key }))
            : h(Actions, { label: t('more'), disabled: busy, point: menuAt?.key === key ? menuAt : null, onPointClose: () => setMenuAt(null), items: pinnedRow ? [
              item('unpin', t('unpin'), 'PinOutline', safe(() => { focusedPinned.current = row.id; return ctx.uiWorkspace.unpinSession(row.id); })),
              item('rename', t('rename'), 'EditOutline', () => rename(row)),
              item('tags', t('tagsMenu'), 'ChecklistOutline', () => openTags(row)),
              item('archive', t('archive'), 'ArchiveOutline', safe(() => adapter.archive(row.id))),
            ] : folder ? [
              item('folder', t('folder'), 'FolderClose', () => setDialog({ type: 'create', workspaceId: row.workspaceId, parentId: row.id })),
              item('session', t('session'), 'NewChatOutline', safe(() => newSession(row.workspaceId, row.id)), !row.workspaceId),
              item('rename', t('rename'), 'EditOutline', () => rename(row)),
              item('delete', t('remove'), 'TrashOutline', () => setDialog({ type: 'delete', row }), false, true),
            ] : row.archived ? [
              item('restore', t('restore'), 'UnarchiveOutline', restoreSession),
            ] : [
              item('pin', pinned.has(row.id) ? t('unpin') : t('pin'), 'PinOutline', safe(() => pinned.has(row.id) ? ctx.uiWorkspace.unpinSession(row.id) : ctx.uiWorkspace.pinSession(row.id))),
              item('rename', t('rename'), 'EditOutline', () => rename(row), row.blank),
              item('tags', t('tagsMenu'), 'ChecklistOutline', () => openTags(row), row.blank),
              item('archive', t('archive'), 'ArchiveOutline', safe(() => adapter.archive(row.id)), row.blank),
            ] }),
          // Only pinned rows get the crosshair: they are the duplicate shortcut, so this jumps back to the tree copy.
          pinnedRow && !row.archived && iconButton(t('locateInTree'), h(CrosshairIcon), () => locateInTree(row.id)),
          hasNativeRowActions && rowActions,
          folder && iconButton(t('session'), 'NewChatOutline', safe(() => newSession(row.workspaceId, row.id)), !row.workspaceId),
          // Native session rows put a quick archive/restore button beside the menu; prefer the native row.action entries.
          !folder && !row.blank && !hasNativeRowActions && (row.archived ? iconButton(t('restore'), 'UnarchiveOutline', restoreSession)
            : iconButton(t('archive'), 'ArchiveOutline', safe(() => adapter.archive(row.id))))));
          if (folder) return element;
          // Native session rows show the full title and age in a hover card anchored on the whole row.
          return h(ui.HoverCard, { key, anchor: element, content: h('div', { className: 'dsmgr-hover' },
            h('div', { className: 'dsmgr-hover-title' }, title),
            rowTags.length > 0 && h('div', { className: 'dsmgr-hover-tags' }, rowTags.map((tag) => h('span', { key: tag.id }, tagLabel(tag)))),
            timeText && h('div', { className: 'dsmgr-hover-time' }, time.unit === 'now' ? timeText : t('time.ago', { t: timeText })),
            pinnedRow && h('div', { className: 'dsmgr-hover-location' }, pinnedLocation(row.id)),
            nativeSlot('sidebar.session.row.hover', { sessionId: row.id })) });
        }
        // Pinned hover cards add where the session lives in the tree: workspace, then its folder chain; ungrouped shows its label.
        function pinnedLocation(id) {
          const group = groupOf(id);
          if (!group.workspaceId) return t('ungrouped');
          return [workspaceTitle(group), ...model.folderChain(state, id, group.workspaceId).reverse().map((folder) => folder.name)].join(' / ');
        }
        async function removeFolder(archive) {
          const id = dialog.row.id;
          if (archive) for (const sessionId of model.folderSessionIds(store.getSnapshot(), id)) {
            if (!archived.has(sessionId) && sessions.byId[sessionId]) await ctx.uiWorkspace.archiveSession(sessionId);
          }
          change((previous) => model.deleteFolder(previous, id)); setDialog(null);
        }
        function keyboard(event) {
          if (event.target.closest('input,textarea,dialog,button') || busy) return;
          if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'z' && !event.shiftKey) {
            if (store.canUndo()) { event.preventDefault(); event.stopPropagation(); safe(undo)(); } return;
          }
          const elements = [...rootRef.current.querySelectorAll('[role=treeitem]')];
          const index = elements.indexOf(event.target.closest('[role=treeitem]'));
          const dsmKey = event.target.closest('[data-dsm-key]')?.dataset.dsmKey;
          const row = dsmKey?.startsWith('pinned:') ? pinnedRows.find((item) => 'pinned:' + item.id === dsmKey)
            : visible.find((item) => keyOf(item) === dsmKey);
          if (event.key === 'F2' && row) { event.preventDefault(); rename(row); }
          if (event.key === 'Enter') { event.preventDefault(); event.target.click(); }
          if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
            event.preventDefault(); const next = event.key === 'Home' ? 0 : event.key === 'End' ? elements.length - 1
              : Math.max(0, Math.min(elements.length - 1, index + (event.key === 'ArrowDown' ? 1 : -1)));
            elements[next]?.focus();
          }
          if (row?.kind === 'folder' && ['ArrowLeft', 'ArrowRight'].includes(event.key)) {
            event.preventDefault(); toggle('folder:' + row.id, event.key === 'ArrowRight');
          }
        }
        if (!wide) return h('button', { type: 'button', className: 'dsmgr-expand', title: t('title'), onClick: expandSidebar }, h(FolderIcon, {}));
        return h('section', { className: 'dsmgr', ref: rootRef, onKeyDown: keyboard, 'aria-label': t('title'),
          onMouseDown: (event) => { if (!event.target?.closest?.('[data-pinned]')) focusedPinned.current = null; },
          style: Object.fromEntries(colors.flatMap((color, index) => color ? [['--dsmgr-tone-' + index, color]] : [])) },
          h('style', null, styles), h('header', { 'data-search-open': searchOpen || undefined }, !searchOpen && h('span', { className: 'dsmgr-heading' }, filterTag
              ? h('span', { className: 'dsmgr-filter-chip' }, tagDot(filterTag), h('span', { className: 'dsmgr-filter-name' }, filterTag.name),
                iconButton(t('clearFilter'), 'CloseOutline', () => setTagFilter(null)))
              : h('span', { className: 'dsmgr-heading-label' }, t('workspace'))),
            iconButton(t('locateCurrent'), h(CrosshairIcon), () => {
              if (currentOutsideScope) { setMessage(t('scopeCurrentMissing')); return; }
              setQuery(''); setSearchOpen(false); setTagFilter(null);
              if (archived.has(currentId)) setShowArchived(true);
              revealSession(currentId);
            }, !currentId),
            !searchOpen && !filterTag && activitySummary(activity.total, effectiveScope.mode === 'all' ? 'totalSummary' : 'workspaceSummary', { withWorkspace: true }),
            !searchOpen && h(TagFilter, { tags, active: tagFilter, t, onPick: (id) => setTagFilter((current) => current === id ? null : id) }),
            h(ScopeSelector, { scope: effectiveScope, workspaces: workspaces.items, t, onPick: (id) => {
              try { changeScope(id === 'all' ? model.initialScope() : { version: 1, mode: 'workspace', workspaceId: workspaceIdFromScopeItem(id) }); }
              catch (error) { report(error); setMessage(t('failed') + ': ' + error.message); }
            } }),
            searchOpen ? h('div', { className: 'dsmgr-search' }, icon('SearchOutline'),
              h('input', { ref: searchRef, type: 'text', value: query, maxLength: 500, 'aria-label': t('search'), placeholder: t('search'),
                onChange: (event) => { const value = event.target.value.replaceAll('\0', '');
                  setQuery(Array.from(value).reduce((text, char) => text.length + char.length <= 500 ? text + char : text, '')); },
                onKeyDown: (event) => { if (event.key === 'Escape') { event.stopPropagation(); setQuery(''); setSearchOpen(false); } } }),
              iconButton(t('close'), 'CloseOutline', () => { setQuery(''); setSearchOpen(false); }))
              : iconButton(t('search'), 'SearchOutline', () => setSearchOpen(true)),

            h(Actions, { label: t('more'), disabled: busy, triggerRef: pickerAnchor, items: [
              item('addWorkspace', t('addWorkspace'), 'ProjectAddOutline', () => setPickerOpen(true), !renderFactorySlot),
              item('archived', t(showArchived ? 'hideArchived' : 'archived'), 'ArchiveOutline', () => setShowArchived((shown) => !shown)),
            ] }),
            renderFactorySlot?.('workspace.picker', { open: pickerOpen, anchorRef: pickerAnchor,
              selectedId: currentId ? groupOf(currentId).workspaceId || undefined : undefined,
              onClose: () => setPickerOpen(false), onPick: (id) => { setPickerOpen(false); ctx.uiWorkspace.startSession(id, { clearPreviousDraft: false }); } },
            { fallback: pickerOpen && h('span', { role: 'alert' }, t('pickerMissing')) })),
          h('div', { className: 'dsmgr-tree', role: 'tree', 'aria-label': t('title'), 'aria-multiselectable': true },
            (sessions.phase !== 'ready' || workspaces.phase !== 'ready') && h('div', { role: 'status', 'aria-label': t('loading') },
              [0, 1, 2].map((index) => h('div', { key: index, className: 'dsmgr-skeleton-row' }, h('span', { className: 'dsmgr-skeleton-dot' }),
                h('span', { className: 'dsmgr-skeleton-bars' }, h('span', { className: 'dsmgr-skeleton-bar' }),
                  h('span', { className: 'dsmgr-skeleton-bar dsmgr-skeleton-bar-wide' }))))),
            pinnedView.failed && pinnedReady && h('p', { role: 'alert', className: 'dsmgr-hint' }, t('pinnedStorageError')),
            scope.failed && pinnedReady && h('p', { role: 'alert', className: 'dsmgr-hint' }, t('scopeStorageError')),
            currentOutsideScope && h('div', { className: 'dsmgr-scope-notice', role: 'status' },
              h('span', { className: 'dsmgr-scope-notice-text' }, t('scopeCurrentMissing')),
              h('button', { type: 'button', className: 'dsmgr-scope-switch', onClick: () => {
                try {
                  changeScope(currentWorkspaceId ? { version: 1, mode: 'workspace', workspaceId: currentWorkspaceId } : model.initialScope());
                } catch (error) { report(error); setMessage(t('failed') + ': ' + error.message); }
              } }, t('scopeSwitchCurrent'))),
            // The pinned section scrolls with the tree (no sticky positioning, no own scroll box) and shares the header.
            showPinned && h('div', { className: 'dsmgr-pinned', role: 'group', 'aria-label': t('pinnedTitle') },
              h('div', { className: 'dsmgr-pinned-head' },
                h('button', { type: 'button', className: 'dsmgr-pinned-toggle', 'aria-expanded': !pinnedPrefs.collapsed,
                  'aria-label': t(pinnedPrefs.collapsed ? 'pinnedExpand' : 'pinnedCollapse'),
                  title: t(pinnedPrefs.collapsed ? 'pinnedExpand' : 'pinnedCollapse'), onClick: togglePinnedSection },
                  h('span', { className: 'dsmgr-pinned-chevron' }, icon('TriangleRightFill', { className: 'dsmgr-arrow' + (pinnedPrefs.collapsed ? '' : ' dsmgr-arrow-open') })),
                  h('span', { className: 'dsmgr-pinned-title' }, t('pinnedTitle')),
                  h('span', { className: 'dsmgr-pinned-count' }, pinnedVisibleIds.length))),
              !pinnedPrefs.collapsed && pinnedRows.map((row) => rowView(row, { pinned: true })),
              h('div', { className: 'dsmgr-pinned-divider' })),
            q ? h('div', { className: 'dsmgr-search-results' }, [...matches.values()].slice(0, 20).map((row) => h('div', { key: row.id },
              rowView(row), h('div', { className: 'dsmgr-search-meta' }, row.workspaceTitle,
                row.snippet && h('span', null, row.snippet)))),
              remote.query === q && remote.scope === scopeId && remote.loading && h('p', { role: 'status', className: 'dsmgr-hint' }, t('loading')),
              !matches.size && !(remote.query === q && remote.scope === scopeId && remote.loading) && h('p', { className: 'dsmgr-hint' }, t('noMatches')),
              (matches.size > 20 || remote.query === q && remote.scope === scopeId && remote.hasMore) && h('p', { className: 'dsmgr-hint' }, t('refineSearch')))
              : only && !groupsWithRows.length ? h('p', { className: 'dsmgr-hint' }, t('noTagged'))
              : groupsWithRows.filter((group) => group.workspaceId || group.rows.length).map((group) => {
              const renderGroup = (accessAllowed) => {
                const open = workspaceOpen(group);
                const workspaceTarget = group.workspaceId && group.path !== undefined
                  ? { kind: 'workspace', value: { workspaceId: group.workspaceId, path: group.path, displayTitle: workspaceTitle(group) } }
                  : undefined;
                const canReorder = Boolean(group.workspaceId) && canReorderWorkspaces && !workspaceReorderLocked;
                return h('div', { key: group.workspaceId, role: 'group', className: 'dsmgr-workspace-group', ...workspaceGroupDropProps(group, canReorder) },
                  h('div', { role: 'treeitem', 'aria-level': 1, 'aria-expanded': open,
                  tabIndex: 0, className: 'dsmgr-row dsmgr-workspace', title: group.path,
                  ...(group.workspaceId ? workspaceDragProps(group.workspaceId, canReorder && accessAllowed) : {}),
                  onClick: () => toggle(workspaceKey(group.workspaceId), !open),
                  ...(menu ? menu.getTriggerProps(workspaceTarget, undefined, 'dsmgr:' + workspaceKey(group.workspaceId)) : {}),
                  ...dropProps(workspaceKey(group.workspaceId), group.workspaceId) },
                // Native project rows swap the folder for a rotating chevron on hover.
                h('span', { className: 'dsmgr-folder-icon dsmgr-workspace-folder' }, icon(open ? 'FolderOpen' : 'FolderClose')),
                h('span', { className: 'dsmgr-folder-icon dsmgr-chevron' }, icon('TriangleRightFill', { className: 'dsmgr-arrow' + (open ? ' dsmgr-arrow-open' : '') })),
                h('span', { className: 'dsmgr-label' }, group.title || group.path?.split(/[\\/]/).filter(Boolean).at(-1) || t('workspace')),
                activitySummary(activity.workspaces.get(group.workspaceId), 'workspaceSummary'),
                group.workspaceId && h('span', { className: 'dsmgr-actions', draggable: false, onDragStart: (event) => event.preventDefault() },
                  menu && renderFactorySlot
                    ? (workspaceTarget && renderFactorySlot('contextMenu.button', { target: workspaceTarget, label: t('more'), size: 'row', opener: 'dsmgr:' + workspaceKey(group.workspaceId) }))
                    : h(Actions, { label: t('more'), disabled: busy, items: [
                      item('folder', t('folder'), 'FolderClose', () => setDialog({ type: 'create', workspaceId: group.workspaceId, parentId: null })),
                      item('session', t('session'), 'NewChatOutline', safe(() => newSession(group.workspaceId, null))),
                    ] }), iconButton(t('session'), 'NewChatOutline', safe(() => newSession(group.workspaceId, null))))),
                open && group.rows.map(rowView), open && group.rows.length === 0 && h('p', { className: 'dsmgr-hint' }, t('empty')));
              };
              return canReorderWorkspaces && workspaceAccess && group.workspaceId
                ? h(WorkspaceAccess, { key: group.workspaceId, hook: workspaceAccess, workspaceId: group.workspaceId, render: renderGroup })
                : renderGroup(false);
            })),
          toast && h(ui.Toast, { key: toast.id, text: toast.text, onDone: () => setToast((current) => current?.id === toast.id ? null : current) }),
          typeof adapter?.workspaceActionRequest?.getSnapshot === 'function'
            && typeof adapter?.workspaceActionRequest?.subscribe === 'function'
            && typeof adapter?.deleteWorkspace === 'function'
            && typeof adapter?.settleWorkspaceAction === 'function' &&
            h(NativeWorkspaceAction, { source: adapter.workspaceActionRequest, workspaces: workspaces.items,
              rename: adapter.renameWorkspace, remove: adapter.deleteWorkspace, settle: adapter.settleWorkspaceAction, t }),
          tagMenu && h(TagMenu, { tags, ids: tagMenu.ids, point: tagMenu.point, t, onClose: () => setTagMenu(null),
            onToggle: (tagId, on) => editTags((previous) => model.setSessionTag(previous, tagMenu.ids, tagId, on)),
            onNew: () => { setTagMenu(null); setDialog({ type: 'tag', ids: tagMenu.ids }); } }),
          dialog && (dialog.type === 'tag' ? h(TagDialog, { key: 'tag', title: t('newTagTitle'), t, onClose: () => setDialog(null),
            onSave: (tag) => { const id = crypto.randomUUID();
              changeTags((previous) => model.setSessionTag(model.saveTag(previous, { id, ...tag }), dialog.ids, id, true)); } })
            : dialog.type === 'delete' ? h(Dialog, { title: t('remove'), closeLabel: t('close'), onClose: () => !busy && setDialog(null), footer: [
            h(ui.Button, { key: 'cancel', variant: 'outline', type: 'button', disabled: busy, onClick: () => setDialog(null) }, t('cancel')),
            h(ui.Button, { key: 'delete', variant: 'primary', type: 'button', className: 'dsmgr-delete-danger', disabled: busy,
              onClick: safe(() => removeFolder(dialog.archive === true)) }, t('delete')),
          ] }, h('p', { className: 'dsmgr-delete-message' }, t('deleteMessage')),
            h(ui.Checkbox, { checked: dialog.archive === true, disabled: busy, label: t('archiveSessions'),
              onChange: (checked) => setDialog((current) => ({ ...current, archive: checked })) }))
            : h(NameDialog, { key: dialog.type + (dialog.row?.id || ''), title: t(dialog.type === 'create' ? 'folder' : 'rename'),
              initial: dialog.row?.name, t, onClose: () => setDialog(null), onSave: (name) => change((previous) => dialog.type === 'create'
                ? model.createFolder(previous, { id: crypto.randomUUID(), workspaceId: dialog.workspaceId, parentId: dialog.parentId, name })
                : model.renameFolder(previous, dialog.row.id, name)) })));
      }
      // Load the shared host copy first; the tree, settings and listeners start once it is here.
      ctx.effect(() => {
        let disposed = false, stop;
        const url = typeof document === 'undefined' ? ROUTE : new URL(ROUTE, document.baseURI).toString();
        persistence.openHostStorage(url).then((loaded) => {
          if (disposed) return;
          storage = loaded;
          store = persistence.createStore(storage, KEY);
          readColors(); readTags(); readPinned(); readScope();
          stop = start();
        }).catch((error) => console.error(t('storageError'), error));
        return () => { disposed = true; stop?.(); };
      }, 'session-manager: sidebar tree');
      function start() {
        let reconciling = false;
        let nativeMode = storage.getItem(MODE_KEY) === 'false';
        const modeListeners = new Set();
        const modeSource = { subscribe: (listener) => { modeListeners.add(listener); return () => modeListeners.delete(listener); },
          getSnapshot: () => nativeMode };
          const reconcile = () => {
          if (reconciling) return; reconciling = true;
          try {
            if (!scopeState.failed && scopeState.scope.mode === 'workspace') {
              const resolved = model.resolveScope(scopeState.scope, scopeWorkspaces());
              if (resolved.missingWorkspace) {
                scopeMissingNotice = true;
                publishScope(resolved.scope, false);
              }
            }
            if (scopeState.scope.mode === 'workspace' && nativeMode) {
              nativeMode = false;
              try { storage.setItem(MODE_KEY, 'true'); }
              catch (error) { report(error); }
            }
            adapter = discover();
            if ((!adapter || nativeMode) && disposeTree) {
              const dispose = disposeTree; disposeTree = undefined; dispose();
              if (!adapter) console.warn(t('incompatible'));
            } else if (adapter && !nativeMode && !disposeTree) disposeTree = ctx.slots.register({ name: 'sidebar.workspaces', priority: -10, locale: NS }, Tree);
          } catch (error) { report(error); }
          finally { reconciling = false; }
        };
        const dispose = ctx.slots.subscribe('sidebar.workspaces', reconcile);
        const disposeMenu = ctx.slots.subscribe('sidebar.workspaces.session.menu.item', reconcile);
        const disposeRow = ctx.slots.subscribe('sidebar.workspaces.session.row.action', reconcile);
        const shortcuts = ctx.slots.entries('sidebar.workspaces').find((entry) => (entry.options?.priority ?? 0) === 0 && entry.inject)?.inject()?.hooks?.workspaceShortcuts;
        let lastSearchRequest = shortcuts?.getSnapshot().searchRequest;
        const disposeSearch = shortcuts?.subscribe(() => {
          const next = shortcuts.getSnapshot().searchRequest;
          if (next !== lastSearchRequest) { lastSearchRequest = next; if (!nativeMode) requestSearch(); }
        });

        function Settings() {
          const native = useSource(modeSource), currentScope = useSource(scopeSource), [error, setError] = React.useState('');
          // Same row shape as the native General settings toggles (title + description, switch on the right).
          return h('div', { className: 'dsmgr-setting' }, h('style', null, styles),
            h('div', null, h('div', { className: 'dsmgr-setting-title' }, t('treeView')),
              h('div', { className: 'dsmgr-setting-description' }, t('viewDescription')),
              !native && currentScope.scope.mode === 'workspace' && h('div', { role: 'alert', className: 'dsmgr-setting-description' }, t('scopeNativeBlocked')),
              error && h('div', { role: 'alert', className: 'dsmgr-name-error' }, error)),
            h(ui.Switch, { checked: !native, disabled: currentScope.scope.mode === 'workspace', label: t('treeView'), onChange: (checked) => {
              try {
                if (!checked && currentScope.scope.mode === 'workspace') {
                  if (native) setError('');
                  else { report(new Error(t('scopeNativeBlocked'))); setError(''); }
                  return;
                }
                storage.setItem(MODE_KEY, String(checked));
                nativeMode = !checked; reconcile(); for (const listener of modeListeners) listener(); setError('');
              } catch (reason) { report(reason); setError(reason.message); }
            } }));
        }
        function ColorSettings() {
          const colors = useSource(colorSource), [error, setError] = React.useState('');
          const save = (next) => {
            try {
              if (next.every((color) => color === null)) storage.removeItem(COLOR_KEY);
              else storage.setItem(COLOR_KEY, JSON.stringify(next));
              setColors(next); setError('');
            } catch (reason) { report(reason); setError(reason.message); }
          };
          return h('div', { className: 'dsmgr-setting' },
            h('div', null, h('div', { className: 'dsmgr-setting-title' }, t('folderColors')),
              h('div', { className: 'dsmgr-setting-description' }, t('folderColorsDescription')),
              error && h('div', { role: 'alert', className: 'dsmgr-name-error' }, error)),
            h('div', { className: 'dsmgr-colors' }, colors.map((color, index) => h(ColorPicker, {
              key: index, value: color || TONES[index], label: t('level', { n: index + 1 }), t,
              onChange: (next) => save(colors.map((value, i) => i === index ? next : value)),
            })), h(ui.Button, { variant: 'outline', size: 'sm', type: 'button', disabled: colors.every((color) => color === null),
              onClick: () => save([null, null, null]) }, t('resetColors'))));
        }
        // Tag management: edit name/color/one-shot, delete with the number of sessions it is removed from.
        function TagSettings() {
          const tags = useSource(tagSource), [dialog, setDialog] = React.useState(null), [error, setError] = React.useState('');
          const usage = (id) => Object.values(tags.sessions).filter((list) => list.includes(id)).length;
          const run = (transform) => {
            try { changeTags(transform); setError(''); } catch (reason) { report(reason); setError(reason.message); }
          };
          return h('div', { className: 'dsmgr-setting dsmgr-setting-block' },
            h('div', { className: 'dsmgr-setting-title' }, t('tagSettings')),
            h('div', { className: 'dsmgr-setting-description' }, t('tagSettingsDescription')),
            (error || tagError) && h('div', { role: 'alert', className: 'dsmgr-name-error' }, error || t('tagStorageError')),
            h('div', { className: 'dsmgr-tag-list' }, tags.tags.length ? tags.tags.map((tag) => h('div', { key: tag.id, className: 'dsmgr-tag-row' },
              tagLabel(tag), h('span', { className: 'dsmgr-tag-meta' }, [tag.once && t('onceBadge'), t('tagUsage', { n: usage(tag.id) })].filter(Boolean).join(' · ')),
              h('button', { type: 'button', className: 'dsmgr-icon-button', title: t('editTag'), 'aria-label': t('editTag'),
                onClick: () => setDialog({ type: 'edit', tag }) }, icon('EditOutline')),
              h('button', { type: 'button', className: 'dsmgr-icon-button', title: t('deleteTag'), 'aria-label': t('deleteTag'),
                onClick: () => setDialog({ type: 'delete', tag }) }, icon('TrashOutline'))))
              : h('div', { className: 'dsmgr-setting-description' }, t('noTags'))),
            dialog?.type === 'edit' && h(TagDialog, { key: dialog.tag.id, title: t('editTag'), initial: dialog.tag, t, onClose: () => setDialog(null),
              onSave: (tag) => changeTags((previous) => model.saveTag(previous, { id: dialog.tag.id, ...tag })) }),
            dialog?.type === 'delete' && h(Dialog, { title: t('deleteTag'), closeLabel: t('close'), onClose: () => setDialog(null), footer: [
              h(ui.Button, { key: 'cancel', variant: 'outline', type: 'button', onClick: () => setDialog(null) }, t('cancel')),
              h(ui.Button, { key: 'delete', variant: 'primary', type: 'button', className: 'dsmgr-delete-danger',
                onClick: () => { run((previous) => model.deleteTag(previous, dialog.tag.id)); setDialog(null); } }, t('delete')),
            ] }, h('p', { className: 'dsmgr-delete-message' }, t('deleteTagMessage', { name: dialog.tag.name, n: usage(dialog.tag.id) }))));
        }
        const disposeSettings = ctx.slots.inject('settings.section', () => ctx.slots.register({
          name: 'settings.section', id: NS, order: 50, locale: NS, label: () => t('title'),
        }, function SettingsSection() { return h('div', null, h(Settings), h(ColorSettings), h(TagSettings)); }));
        // Another shell (or a rejected write) changed a key; folders are handled by the tree itself.
        const disposeSync = storage.subscribe((key, failure) => {
          if (failure && key !== KEY) report(failure);
          if (key === null || key === COLOR_KEY) readColors();
          if (key === null || key === TAG_KEY) readTags();
          if (key === null || key === PINNED_KEY) readPinned();
          if (key === null || key === SCOPE_KEY) readScope();
          if (key !== null && key !== MODE_KEY && key !== SCOPE_KEY) return;
          nativeMode = storage.getItem(MODE_KEY) === 'false';
          reconcile(); for (const listener of modeListeners) listener();
        });
        // Changes from the other shell arrive when this window comes back into use.
        const refresh = () => { if (document.visibilityState !== 'hidden') storage.refresh(); };
        window.addEventListener('focus', refresh);
        document.addEventListener('visibilitychange', refresh);
        reconcile();
        return () => {
          dispose(); disposeMenu(); disposeRow(); disposeSearch?.(); disposeSettings(); disposeSync();
          window.removeEventListener('focus', refresh); document.removeEventListener('visibilitychange', refresh);
          disposeTree?.(); disposeTree = undefined;
        };
      }
    },
  };
};

const styles = `
.dsmgr{display:flex;flex-direction:column;min-height:0;font:inherit;color:var(--dsw-alias-label-primary);height:100%;padding-right:var(--dsh-sidebar-inline-padding,8px);box-sizing:border-box}
.dsmgr header{display:flex;align-items:center;gap:4px;height:36px;min-height:36px;margin:2px -4px 4px 0;padding-left:4px;color:var(--dsw-alias-label-tertiary)}.dsmgr-heading{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-weight:400}.dsmgr button,.dsmgr-dialog button{font:inherit;cursor:pointer}.dsmgr-tree{min-height:0;overflow:auto;flex:1;padding-bottom:16px}.dsmgr-row{box-sizing:border-box;display:flex;align-items:center;gap:6px;height:32px;padding:0 8px;border-radius:var(--dsw-radius-md);cursor:pointer;user-select:none;color:var(--dsw-alias-label-primary);flex-shrink:0}
.dsmgr-row:hover,.dsmgr-row[aria-current=page]{background:var(--dsw-alias-interactive-bg-hover)}.dsmgr-selected[aria-selected=true]{background:var(--dsw-alias-interactive-bg-active)}
.dsmgr-row[data-drop-target=into]{background:var(--dsw-alias-interactive-bg-hover-accent);box-shadow:inset 0 0 0 1px var(--dsw-alias-state-business-primary)}
.dsmgr-row[data-drop-target=before],.dsmgr-row[data-drop-target=after],.dsmgr-workspace-group[data-drop-target=before],.dsmgr-workspace-group[data-drop-target=after]{position:relative}
.dsmgr-row[data-drop-target=before]::before,.dsmgr-row[data-drop-target=after]::after,.dsmgr-workspace-group[data-drop-target=before]::before,.dsmgr-workspace-group[data-drop-target=after]::after{content:"";position:absolute;z-index:1;left:0;right:0;height:12px;pointer-events:none;background:linear-gradient(55deg,transparent calc(50% - 1px),var(--dsw-alias-state-business-primary) calc(50% - 1px) calc(50% + 1px),transparent calc(50% + 1px)) 0 0/5px 7px no-repeat,linear-gradient(125deg,transparent calc(50% - 1px),var(--dsw-alias-state-business-primary) calc(50% - 1px) calc(50% + 1px),transparent calc(50% + 1px)) 0 5px/5px 7px no-repeat,linear-gradient(var(--dsw-alias-state-business-primary) 0 0) 4px 5px/calc(100% - 4px) 2px no-repeat}
/* Rows sit flush, so -6px centres the 12px marker on the boundary; workspace groups keep the native -8px. */
.dsmgr-row[data-drop-target=before]::before,.dsmgr-workspace-group[data-drop-target=before]::before{top:-6px}.dsmgr-row[data-drop-target=after]::after,.dsmgr-workspace-group[data-drop-target=after]::after{bottom:-6px}
.dsmgr-workspace-group[data-drop-target=before]::before{top:-8px}.dsmgr-workspace-group[data-drop-target=after]::after{bottom:-8px}
.dsmgr-drag-preview{pointer-events:none;position:fixed;top:0;background:var(--dsw-specific-sidebar-fill)}
.dsmgr-drag-preview>:first-child{box-sizing:border-box;width:100%;height:100%;margin:0}
.dsmgr-chevron{display:none;color:var(--dsw-alias-label-caption)}.dsmgr-workspace:hover>.dsmgr-chevron{display:inline-flex}.dsmgr-workspace:hover>.dsmgr-workspace-folder{display:none}.dsmgr-arrow{transition:transform .15s var(--ds-ease-in-out)}.dsmgr-arrow-open{transform:rotate(90deg)}
.dsmgr-hover{display:flex;flex-direction:column;gap:8px}.dsmgr-hover-title{color:#fff;overflow-wrap:break-word;font-size:14px;line-height:20px}.dsmgr-hover-time{color:#cfd3d6;font-size:12px;line-height:16px}
.dsmgr-skeleton-row{box-sizing:border-box;display:flex;align-items:flex-start;gap:8px;min-height:48px;padding:6px 8px 7px}.dsmgr-skeleton-dot{flex:none;width:16px;height:16px;border-radius:50%}.dsmgr-skeleton-bars{display:flex;flex-direction:column;flex:1;gap:6px;min-width:0}.dsmgr-skeleton-dot,.dsmgr-skeleton-bar{background:var(--dsw-alias-bg-skeleton);animation:2s cubic-bezier(.36,0,.64,1) infinite dsmgr-pulse}.dsmgr-skeleton-bar{border-radius:var(--dsw-radius-xs);width:65%;height:16px}.dsmgr-skeleton-bar-wide{width:90%;height:13px}@keyframes dsmgr-pulse{50%{opacity:.4}}
@media(prefers-reduced-motion:reduce){.dsmgr-arrow{transition:none}.dsmgr-skeleton-dot,.dsmgr-skeleton-bar{animation:none}}
.dsmgr-workspace,.dsmgr-row[data-kind=folder]{height:34px}.dsmgr-workspace-group{position:relative;margin-top:8px}.dsmgr-label{font-size:14px;line-height:20px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0;flex:1}
.dsmgr-row[data-kind=session]{gap:0}.dsmgr-row[data-kind=session]>.dsmgr-label{margin:0 6px 0 4px}.dsmgr-status,.dsmgr-folder-icon{display:inline-flex;align-items:center;justify-content:center;width:16px;height:20px;flex:none;color:var(--dsw-alias-label-tertiary)}
.dsmgr-folder-icon[data-tone="0"]{color:var(--dsmgr-tone-0,#8b5cf6)}.dsmgr-folder-icon[data-tone="1"]{color:var(--dsmgr-tone-1,#0d9488)}.dsmgr-folder-icon[data-tone="2"]{color:var(--dsmgr-tone-2,#db2777)}body[data-ds-dark-theme] .dsmgr-folder-icon[data-tone="0"]{color:var(--dsmgr-tone-0,#a78bfa)}body[data-ds-dark-theme] .dsmgr-folder-icon[data-tone="1"]{color:var(--dsmgr-tone-1,#2dd4bf)}body[data-ds-dark-theme] .dsmgr-folder-icon[data-tone="2"]{color:var(--dsmgr-tone-2,#f472b6)}
.dsmgr-folder-summary{display:inline-flex;gap:8px;flex:none;font-size:12px;line-height:20px;color:var(--dsw-alias-label-secondary)}.dsmgr-folder-count{display:inline-flex}.dsmgr-count-button{display:inline-flex;align-items:center;gap:4px;padding:0 2px;margin:0 -2px;border:0;border-radius:var(--dsw-radius-xs);background:transparent;color:inherit;font:inherit;cursor:pointer}.dsmgr-count-button:hover{color:var(--dsw-alias-label-primary);background:var(--dsw-alias-interactive-bg-hover)}.dsmgr-count-button[data-activity=pending]>svg{color:var(--dsw-alias-state-warn-primary)}.dsmgr-count-button[data-activity=unread]>svg{color:var(--dsw-alias-state-success-primary)}
.dsmgr-jump{display:flex;flex-direction:column;min-width:0}.dsmgr-jump>span{overflow:hidden;text-overflow:ellipsis}.dsmgr-jump-where{font-size:12px;line-height:16px;color:var(--dsw-alias-label-secondary)}
.dsmgr-row[data-kind=folder],.dsmgr-workspace{width:100%;container-type:inline-size}.dsmgr header{container-type:inline-size}@container(max-width:260px){.dsmgr-folder-count~.dsmgr-folder-count{display:none}}
.dsmgr-time{font-size:10px;line-height:16px;flex:none;color:var(--dsw-alias-label-tertiary)}.dsmgr-pin{display:inline-flex;align-items:center;justify-content:center;width:16px;height:20px;margin-left:6px;flex:none;color:var(--dsw-alias-label-caption)}
.dsmgr-actions{display:none;align-items:center;gap:15px;flex:none}.dsmgr-row:hover>.dsmgr-actions,.dsmgr-row:focus-within>.dsmgr-actions,.dsmgr-actions:has([aria-expanded=true]){display:inline-flex}.dsmgr-row:hover>.dsmgr-time,.dsmgr-row:hover>.dsmgr-pin,.dsmgr-row:focus-within>.dsmgr-time,.dsmgr-row:focus-within>.dsmgr-pin{display:none}
.dsmgr-native-trailing{display:inline-flex;align-items:center;gap:4px;flex:none}.dsmgr-row:hover>.dsmgr-native-trailing,.dsmgr-row:focus-within>.dsmgr-native-trailing{display:none}
.dsmgr-icon-button{display:inline-flex;align-items:center;justify-content:center;width:16px;height:16px;flex:none;padding:0;border:0;border-radius:var(--dsw-radius-xs);background:transparent;color:var(--dsw-alias-label-tertiary);cursor:pointer}.dsmgr header .dsmgr-icon-button{width:28px;height:28px}.dsmgr-icon-button:hover{color:var(--dsw-alias-label-primary)}.dsmgr header .dsmgr-icon-button:hover{background:var(--dsw-alias-interactive-bg-hover)}
.dsmgr button:disabled,.dsmgr-dialog button:disabled{opacity:.4;cursor:default}.dsmgr button:focus-visible,.dsmgr-row:focus-visible{outline:var(--dsw-focus-ring-width,2px) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));outline-offset:-2px}
.dsmgr-overflow{display:block;text-align:left;font-size:12px!important;line-height:20px;color:var(--dsw-alias-label-tertiary);background:transparent;border:0;padding:4px 8px}.dsmgr-overflow:hover{color:var(--dsw-alias-label-primary)}.dsmgr-hint{font-size:12px;padding:2px 10px;color:var(--dsw-alias-label-secondary);overflow-wrap:anywhere}
.dsmgr-delete-danger,.dsmgr-delete-danger:hover:not(:disabled){background:var(--dsw-alias-state-error-primary);color:#fff}.dsmgr-delete-message{margin:0 0 16px;font-size:14px;line-height:22px;overflow-wrap:anywhere}
.dsmgr-setting{display:flex;justify-content:space-between;align-items:center;gap:24px;padding:16px 0;border-bottom:.5px solid var(--dsw-alias-border-l2)}.dsmgr-setting-title{font-size:14px;line-height:20px}.dsmgr-setting-description{margin-top:4px;font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary)}.dsmgr-colors{display:flex;align-items:center;gap:8px;flex:none}.dsmgr-color{width:28px;height:28px;padding:0;border:.5px solid var(--dsw-alias-border-l4);border-radius:var(--dsw-radius-sm);background:transparent;cursor:pointer}
.dsmgr-name-input{box-sizing:border-box;width:100%;height:44px;padding:0 14px;border-radius:var(--dsw-radius-lg)}.dsmgr-name-error{color:var(--dsw-alias-state-error-primary);margin-top:8px;font-size:12px;line-height:18px}
.dsmgr-row[data-archived=true]>.dsmgr-label{color:var(--dsw-alias-label-caption)}
.dsmgr-tag-dot{display:inline-block;width:8px;height:8px;border-radius:50%;flex:none}.dsmgr-tag-item{display:inline-flex;align-items:center;gap:6px;min-width:0}.dsmgr-tag-count{margin-left:auto;padding-left:12px;font-size:12px;color:var(--dsw-alias-label-tertiary)}
.dsmgr-tags{display:inline-flex;align-items:center;gap:3px;margin-right:6px;flex:none}.dsmgr-tag-more{font-size:10px;line-height:16px;color:var(--dsw-alias-label-tertiary)}
.dsmgr-hover-tags{display:flex;flex-wrap:wrap;gap:4px 10px;font-size:12px;line-height:16px;color:#cfd3d6}
.dsmgr-filter-chip{display:inline-flex;align-items:center;gap:6px;max-width:100%;min-width:0;color:var(--dsw-alias-label-primary)}.dsmgr-filter-name{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.dsmgr header .dsmgr-filter-chip .dsmgr-icon-button{width:16px;height:16px}.dsmgr header .dsmgr-icon-button[data-active=true]{color:var(--dsw-alias-state-business-primary)}
 .dsmgr-scope{display:inline-flex;align-items:center;gap:4px;min-width:0;max-width:180px;height:28px;padding:0 6px;border:0;border-radius:var(--dsw-radius-xs);background:transparent;color:var(--dsw-alias-label-secondary);font-size:12px;line-height:16px;text-align:left}.dsmgr-scope:hover,.dsmgr-scope[aria-expanded=true]{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}.dsmgr-scope-prefix{flex:none;color:var(--dsw-alias-label-tertiary)}.dsmgr-scope-name{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.dsmgr-scope-arrow{flex:none;width:10px;height:10px;color:var(--dsw-alias-label-tertiary);transition:transform .15s var(--ds-ease-in-out)}.dsmgr-scope-arrow-open{transform:rotate(90deg)}.dsmgr header[data-search-open=true]{height:64px;min-height:64px;flex-wrap:wrap;align-content:flex-start;row-gap:4px}.dsmgr header[data-search-open=true] .dsmgr-scope{max-width:96px;flex:none}.dsmgr header[data-search-open=true] .dsmgr-scope-prefix{display:none}.dsmgr header[data-search-open=true] .dsmgr-search{order:10;flex:1 1 100%;width:100%;height:28px}
.dsmgr-scope-notice{display:flex;align-items:center;gap:8px;margin:4px 8px;padding:6px 8px;border-radius:var(--dsw-radius-sm);background:var(--dsw-alias-interactive-bg-hover);font-size:12px;line-height:16px;color:var(--dsw-alias-label-secondary)}.dsmgr-scope-notice-text{min-width:0;flex:1;overflow-wrap:anywhere}.dsmgr-scope-switch{flex:none;padding:0 4px;border:0;border-radius:var(--dsw-radius-xs);background:transparent;color:var(--dsw-alias-state-business-primary);font:inherit;cursor:pointer}.dsmgr-scope-switch:hover{background:var(--dsw-alias-interactive-bg-hover-accent)}
@container(max-width:380px){.dsmgr-heading-label,.dsmgr-scope-prefix{display:none}.dsmgr-heading{flex:0 1 auto}.dsmgr-scope{flex:1 1 0;max-width:140px}}
.dsmgr-tag-form{display:flex;flex-direction:column;gap:12px}.dsmgr-tag-fields{display:flex;align-items:center;gap:8px}.dsmgr-tag-fields>:first-child{flex:1;min-width:0}.dsmgr-color-large{width:44px;height:44px;flex:none}
.dsmgr-picker-panel{display:flex;flex-direction:column;gap:10px;width:224px;padding:8px}.dsmgr-picker-presets{display:grid;grid-template-columns:repeat(8,20px);justify-content:space-between;row-gap:8px}.dsmgr-picker-preset,.dsmgr-picker-preview{width:20px;height:20px;padding:0;border:0;border-radius:50%;flex:none;cursor:pointer;box-shadow:inset 0 0 0 .5px rgba(0,0,0,.15)}.dsmgr-picker-preset[aria-pressed=true]{box-shadow:0 0 0 2px var(--dsw-alias-bg-layer-2),0 0 0 3.5px var(--dsw-alias-state-business-primary)}
.dsmgr-picker-sv{position:relative;height:140px;border-radius:var(--dsw-radius-sm);background-image:linear-gradient(to top,#000,transparent),linear-gradient(to right,#fff,transparent);cursor:crosshair;touch-action:none}.dsmgr-picker-thumb{position:absolute;box-sizing:border-box;width:12px;height:12px;margin:-6px 0 0 -6px;border:2px solid #fff;border-radius:50%;box-shadow:0 0 0 1px rgba(0,0,0,.3);pointer-events:none}
.dsmgr-picker-row{display:flex;align-items:center;gap:8px}.dsmgr-picker-preview{cursor:default}.dsmgr-picker-hue{flex:1;min-width:0;height:10px;margin:0;border-radius:5px;appearance:none;background:linear-gradient(to right,#f00,#ff0,#0f0,#0ff,#00f,#f0f,#f00);cursor:pointer}.dsmgr-picker-hue::-webkit-slider-thumb{appearance:none;width:14px;height:14px;border:2px solid #fff;border-radius:50%;background:transparent;box-shadow:0 0 0 1px rgba(0,0,0,.3)}
.dsmgr-picker-field{display:flex;flex-direction:column;align-items:center;gap:2px;flex:1;min-width:0;font-size:11px;line-height:14px;color:var(--dsw-alias-label-tertiary)}.dsmgr-picker-field:last-child{flex:2}.dsmgr-picker-field input{box-sizing:border-box;width:100%;height:24px;padding:0 4px;text-align:center;font:inherit;font-size:12px;color:var(--dsw-alias-label-primary);background:transparent;border:.5px solid var(--dsw-alias-border-l4);border-radius:var(--dsw-radius-xs);outline:none}.dsmgr-picker-field input:focus{border-color:var(--dsw-alias-state-business-primary)}
.dsmgr-tag-list{display:flex;flex-direction:column;margin-top:8px}.dsmgr-tag-row{display:flex;align-items:center;gap:8px;min-height:32px;font-size:14px;line-height:20px}.dsmgr-tag-row>.dsmgr-tag-item{flex:1}.dsmgr-tag-meta{font-size:12px;color:var(--dsw-alias-label-tertiary);flex:none}.dsmgr-tag-row .dsmgr-icon-button{width:28px;height:28px}
.dsmgr-search{display:flex;align-items:center;gap:4px;min-width:0;flex:1;color:var(--dsw-alias-label-secondary)}.dsmgr-search input{font:inherit;color:var(--dsw-alias-label-primary);background:transparent;border:0;outline:none;min-width:0;width:100%}.dsmgr-search:focus-within{outline:var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));border-radius:var(--dsw-radius-sm)}
.dsmgr-search-meta{display:flex;gap:6px;margin:0 8px 4px 28px;font-size:12px;line-height:17px;color:var(--dsw-alias-label-tertiary)}.dsmgr-search-meta span{color:var(--dsw-alias-label-secondary);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.dsmgr-expand{background:transparent;border:0;color:inherit;cursor:pointer;padding:12px}
.dsmgr-setting-block{display:block}
.dsmgr-pinned{display:flex;flex-direction:column;flex-shrink:0}
.dsmgr-pinned-head{display:flex;align-items:center;min-height:28px}
.dsmgr-pinned-toggle{display:flex;align-items:center;gap:6px;flex:1;min-width:0;height:28px;padding:0 8px;border:0;border-radius:var(--dsw-radius-md);background:transparent;color:var(--dsw-alias-label-secondary);font-size:12px;line-height:18px;text-align:left}
.dsmgr-pinned-toggle:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}
.dsmgr-pinned-chevron{display:inline-flex;align-items:center;justify-content:center;width:16px;height:16px;flex:none;color:var(--dsw-alias-label-tertiary)}
.dsmgr-pinned-title{flex:none}
.dsmgr-pinned-count{flex:none;margin-left:2px;color:var(--dsw-alias-label-tertiary);font-variant-numeric:tabular-nums}
.dsmgr-pinned-divider{flex:none;border-top:.5px solid var(--dsw-alias-border-l2);margin:4px 8px 0}
.dsmgr-hover-location{color:#cfd3d6;font-size:12px;line-height:16px;overflow-wrap:anywhere}
.dsmgr-row.dsmgr-flash{animation:dsmgr-flash 1.2s ease-out}
@keyframes dsmgr-flash{0%,35%{background:var(--dsw-alias-interactive-bg-active);box-shadow:inset 0 0 0 1px var(--dsw-alias-state-business-primary)}100%{background:transparent;box-shadow:none}}
@media(prefers-reduced-motion:reduce){.dsmgr-row.dsmgr-flash{animation:none;background:var(--dsw-alias-interactive-bg-active);box-shadow:inset 0 0 0 1px var(--dsw-alias-state-business-primary)}.dsmgr-scope-arrow{transition:none}}
`;

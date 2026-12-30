'use strict';

const record = value => value !== null && typeof value === 'object' &&
  (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null);
const text = value => typeof value === 'string' && value.trim().length > 0;
const own = (object, key) => Object.prototype.hasOwnProperty.call(object, key);

function requireText(value, label) {
  if (!text(value)) throw new Error(`${label} must be a non-empty string`);
}

function requireName(name) {
  requireText(name, 'Folder name');
  if (name.trim().length > 120) throw new Error('Folder name must be at most 120 characters');
}

function initialState() {
  return { version: 1, folders: [], sessionFolders: {}, expanded: {} };
}

// Pinned-section preferences are UI metadata only; the native pin set remains the membership source.
function initialPinned() {
  return { version: 1, collapsed: false, order: [] };
}

// Scope preferences control sidebar visibility only; invalid data is rejected, never normalized.
function initialScope() {
  return { version: 1, mode: 'all', workspaceId: null };
}

function validateScope(value) {
  if (!record(value) || Object.keys(value).sort().join(',') !== 'mode,version,workspaceId' ||
      value.version !== 1 || !['all', 'workspace'].includes(value.mode) ||
      (value.mode === 'all' ? value.workspaceId !== null : !text(value.workspaceId))) {
    throw new Error('Invalid workspace scope');
  }
  return value;
}

// A selected Workspace missing from the current snapshot falls back to all; the saved value is never rewritten here.
function resolveScope(value, workspaceIds) {
  const scope = validateScope(value);
  const missingWorkspace = scope.mode === 'workspace' && !new Set(workspaceIds).has(scope.workspaceId);
  return missingWorkspace ? { scope: initialScope(), missingWorkspace } : { scope, missingWorkspace };
}

function visibleGroups(groups, scope) {
  const current = validateScope(scope);
  return current.mode === 'all' ? [...groups] : groups.filter(group => group.workspaceId === current.workspaceId);
}

function validatePinned(value) {
  if (!record(value) || Object.keys(value).sort().join(',') !== 'collapsed,order,version' || value.version !== 1 ||
      typeof value.collapsed !== 'boolean' || !Array.isArray(value.order) ||
      value.order.some(id => !text(id)) || new Set(value.order).size !== value.order.length) {
    throw new Error('Invalid or unsupported pinned-section state');
  }
  return value;
}

// Native pins are most recently pinned first. Pins missing from the manual order are new and go to the front.
function pinnedOrder(nativeIds, archivedIds, order) {
  const archived = new Set(archivedIds), seen = new Set(), live = [];
  for (const id of nativeIds) if (!seen.has(id) && !archived.has(id)) { seen.add(id); live.push(id); }
  const known = new Set(order), active = new Set(live);
  return [...live.filter(id => !known.has(id)), ...order.filter(id => active.has(id))];
}

// Moves one visible pinned session before beforeId (null: to the end); records outside the visible set stay as they were.
function reorderPinned(prefs, visibleIds, id, beforeId) {
  if (!visibleIds.includes(id) || id === beforeId) return prefs;
  const without = visibleIds.filter(item => item !== id);
  const at = beforeId === null ? without.length : without.indexOf(beforeId);
  if (at < 0) return prefs;
  const next = [...without.slice(0, at), id, ...without.slice(at)];
  if (next.every((item, index) => item === visibleIds[index])) return prefs;
  return { ...prefs, order: [...next, ...prefs.order.filter(item => !visibleIds.includes(item))] };
}

// Unpinned or archived sessions leave the manual order; ids that are no longer known (deleted or temporarily absent) stay.
function prunePinnedOrder(prefs, pinnedIds, archivedIds, existingIds) {
  const pinned = new Set(pinnedIds), archived = new Set(archivedIds), existing = new Set(existingIds);
  const order = prefs.order.filter(id => !archived.has(id) && (pinned.has(id) || !existing.has(id)));
  return order.length === prefs.order.length ? prefs : { ...prefs, order };
}

// Persistence boundary: invalid data is an error, never an instruction to reset storage.
function validateState(value) {
  if (!record(value) || Object.keys(value).sort().join(',') !== 'expanded,folders,sessionFolders,version' ||
      value.version !== 1 || !Array.isArray(value.folders) ||
      !record(value.sessionFolders) || !record(value.expanded)) {
    throw new Error('Invalid or unsupported session-folder state');
  }
  const folders = new Map();
  for (const folder of value.folders) {
    if (!record(folder) || Object.keys(folder).sort().join(',') !== 'id,name,parentId,workspaceId' ||
        !text(folder.id) || !text(folder.workspaceId) || !text(folder.name) || folder.name.trim().length > 120 ||
        (folder.parentId !== null && !text(folder.parentId)) || folders.has(folder.id)) {
      throw new Error('Invalid or duplicate folder');
    }
    folders.set(folder.id, folder);
  }
  for (const folder of folders.values()) {
    const seen = new Set([folder.id]);
    let parentId = folder.parentId;
    while (parentId !== null) {
      const parent = folders.get(parentId);
      if (!parent || parent.workspaceId !== folder.workspaceId || seen.has(parentId)) {
        throw new Error('Invalid folder parent, workspace, or cycle');
      }
      seen.add(parentId);
      parentId = parent.parentId;
    }
  }
  for (const [id, folderId] of Object.entries(value.sessionFolders)) {
    if (!text(id) || !text(folderId) || !folders.has(folderId)) {
      throw new Error('Invalid session-folder mapping');
    }
  }
  for (const [key, expanded] of Object.entries(value.expanded)) {
    if (!/^(folder|workspace):.+$/.test(key) || typeof expanded !== 'boolean' ||
        (key.startsWith('folder:') && !folders.has(key.slice(7)))) {
      throw new Error('Invalid expansion entry');
    }
  }
  return value;
}

function getFolder(state, id) {
  requireText(id, 'Folder id');
  const folder = state.folders.find(folder => folder.id === id);
  if (!folder) throw new Error(`Unknown folder: ${id}`);
  return folder;
}

function createFolder(state, { id, workspaceId, parentId = null, name }) {
  requireText(id, 'Folder id');
  requireText(workspaceId, 'Workspace id');
  requireName(name);
  if (state.folders.some(folder => folder.id === id)) throw new Error(`Duplicate folder: ${id}`);
  if (parentId !== null && getFolder(state, parentId).workspaceId !== workspaceId) {
    throw new Error('Cannot create a folder across workspaces');
  }
  return { ...state, folders: [...state.folders, { id, workspaceId, parentId, name: name.trim() }] };
}

function renameFolder(state, id, name) {
  getFolder(state, id);
  requireName(name);
  return { ...state, folders: state.folders.map(folder => folder.id === id ? { ...folder, name: name.trim() } : folder) };
}

function setExpanded(state, key, expanded) {
  if (typeof key !== 'string' || !/^(folder|workspace):.+$/.test(key) || typeof expanded !== 'boolean') {
    throw new Error('Invalid expansion entry');
  }
  if (key.startsWith('folder:')) getFolder(state, key.slice(7));
  return { ...state, expanded: { ...state.expanded, [key]: expanded } };
}

function subtreeIds(state, id) {
  getFolder(state, id);
  const children = new Map();
  for (const folder of state.folders) {
    if (!children.has(folder.parentId)) children.set(folder.parentId, []);
    children.get(folder.parentId).push(folder.id);
  }
  const result = new Set();
  const pending = [id];
  while (pending.length) {
    const current = pending.pop();
    if (result.has(current)) continue;
    result.add(current);
    pending.push(...(children.get(current) || []));
  }
  return result;
}

function moveItems(state, items, target) {
  if (!record(target) || !Array.isArray(items)) throw new Error('Invalid move');
  requireText(target.workspaceId, 'Target workspace id');
  if (target.folderId !== null && getFolder(state, target.folderId).workspaceId !== target.workspaceId) {
    throw new Error('Cannot move across workspaces');
  }
  const folders = new Map(state.folders.map(folder => [folder.id, folder]));
  const selectedFolders = new Set();
  for (const item of items) {
    if (!record(item) || !['folder', 'session'].includes(item.kind)) throw new Error('Invalid move item');
    requireText(item.id, 'Item id');
    if (item.workspaceId !== target.workspaceId) throw new Error('Cannot move across workspaces');
    if (item.kind === 'folder') {
      if (getFolder(state, item.id).workspaceId !== target.workspaceId) throw new Error('Cannot move across workspaces');
      selectedFolders.add(item.id);
    } else {
      const current = own(state.sessionFolders, item.id) ? folders.get(state.sessionFolders[item.id]) : null;
      if (current && current.workspaceId !== target.workspaceId) throw new Error('Cannot move across workspaces');
    }
  }
  const hasSelectedAncestor = id => {
    while (id !== null && folders.has(id)) {
      if (selectedFolders.has(id)) return true;
      id = folders.get(id).parentId;
    }
    return false;
  };
  if (hasSelectedAncestor(target.folderId)) {
    throw Object.assign(new Error('Cannot move a folder into itself or its descendant'), { code: 'FOLDER_CYCLE' });
  }
  const sessionFolders = { ...state.sessionFolders };
  for (const item of items) {
    if (item.kind !== 'session' || hasSelectedAncestor(own(sessionFolders, item.id) ? sessionFolders[item.id] : null)) continue;
    if (target.folderId === null) delete sessionFolders[item.id];
    else Object.defineProperty(sessionFolders, item.id, { value: target.folderId, enumerable: true, configurable: true, writable: true });
  }
  return {
    ...state,
    folders: state.folders.map(folder => selectedFolders.has(folder.id) && !hasSelectedAncestor(folder.parentId)
      ? { ...folder, parentId: target.folderId } : folder),
    sessionFolders,
  };
}

// Folder order is the order of state.folders among siblings. Moves items next to sibling folder refId (refId null: after
// the last root folder); dragged folders keep their relative order. Sessions just land in refId's parent.
function placeItems(state, items, { workspaceId, refId, after = true }) {
  const ref = refId === null ? null : getFolder(state, refId);
  if (ref && ref.workspaceId !== workspaceId) throw new Error('Cannot move across workspaces');
  const parentId = ref ? ref.parentId : null;
  const ids = new Set(items.filter(item => item.kind === 'folder').map(item => item.id));
  if (ids.has(refId)) return state;
  const next = moveItems(state, items, { workspaceId, folderId: parentId });
  const moved = next.folders.filter(folder => ids.has(folder.id) && folder.parentId === parentId);
  const rest = next.folders.filter(folder => !moved.includes(folder));
  const at = ref ? rest.findIndex(folder => folder.id === refId) + (after ? 1 : 0) : rest.length;
  return { ...next, folders: [...rest.slice(0, at), ...moved, ...rest.slice(at)] };
}

function deleteFolder(state, id) {
  const removed = subtreeIds(state, id);
  return {
    ...state,
    folders: state.folders.filter(folder => !removed.has(folder.id)),
    sessionFolders: Object.fromEntries(Object.entries(state.sessionFolders).filter(([, folderId]) => !removed.has(folderId))),
    expanded: Object.fromEntries(Object.entries(state.expanded).filter(([key]) => !removed.has(key.startsWith('folder:') ? key.slice(7) : null))),
  };
}

function folderSessionIds(state, id) {
  const folders = subtreeIds(state, id);
  return Object.entries(state.sessionFolders).filter(([, folderId]) => folders.has(folderId)).map(([sessionId]) => sessionId);
}

// only: when set, a filter view — just those sessions, the folders on their paths, all expanded.
function rowsForWorkspace(state, workspaceId, sessions, { archivedIds = [], pinnedIds = [], showArchived = false, only = null } = {}) {
  const archived = new Set(archivedIds);
  const pinned = new Set(pinnedIds.filter(id => !archived.has(id)));
  const folders = state.folders.filter(folder => folder.workspaceId === workspaceId);
  const folderIds = new Set(folders.map(folder => folder.id));
  const children = new Map();
  const add = (parentId, row) => {
    if (!children.has(parentId)) children.set(parentId, []);
    children.get(parentId).push(row);
  };
  const visible = sessions.filter(session => (showArchived || !archived.has(session.id)) &&
    session.origin !== 'subagent' && !(session.blank && !(session.retainedBy?.mainView > 0)) && (!only || only.has(session.id)));
  const onPath = new Set();
  if (only) for (const session of visible) for (const folder of folderChain(state, session.id, workspaceId)) onPath.add(folder.id);
  for (const folder of folders) if (!only || onPath.has(folder.id)) add(folder.parentId, { ...folder, kind: 'folder' });
  const timestamp = session => typeof session.updatedAt === 'number' ? session.updatedAt : (Date.parse(session.updatedAt) || 0);
  visible.sort((a, b) => Number(pinned.has(b.id)) - Number(pinned.has(a.id)) || timestamp(b) - timestamp(a) ||
    (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  for (const session of visible) {
    const mapped = own(state.sessionFolders, session.id) ? state.sessionFolders[session.id] : null;
    const parentId = folderIds.has(mapped) ? mapped : null;
    add(parentId, { ...session, kind: 'session', workspaceId, parentId, archived: archived.has(session.id) });
  }
  const rows = [];
  const stack = (children.get(null) || []).map(row => ({ ...row, depth: 0 })).reverse();
  while (stack.length) {
    const row = stack.pop();
    rows.push(row);
    if (row.kind === 'folder' && (only || state.expanded[`folder:${row.id}`] !== false)) {
      const nested = children.get(row.id) || [];
      for (let index = nested.length - 1; index >= 0; index--) stack.push({ ...nested[index], depth: row.depth + 1 });
    }
  }
  return rows;
}

// Folder rows are never paged; each sibling session list has its own five-row watermark.
function pageRows(rows, limits = {}, attention = () => false) {
  const buckets = new Map();
  for (const row of rows) if (row.kind === 'session') {
    const key = row.parentId === null ? 'root' : 'folder:' + row.parentId;
    if (!buckets.has(key)) buckets.set(key, { total: 0, required: 5 });
    const bucket = buckets.get(key);
    if (!row.blank) {
      bucket.total++;
      if (bucket.total <= 50 && attention(row)) bucket.required = Math.max(bucket.required, bucket.total);
    }
    bucket.last = row;
  }
  const result = [];
  for (const row of rows) {
    if (row.kind !== 'session') { result.push(row); continue; }
    const key = row.parentId === null ? 'root' : 'folder:' + row.parentId;
    const bucket = buckets.get(key), limit = Math.max(limits[key] || 5, bucket.required);
    bucket.seen = (bucket.seen || 0) + (row.blank ? 0 : 1);
    if (row.blank || bucket.seen <= limit) result.push(row);
    if (row === bucket.last && bucket.total > 5) result.push({
      kind: 'overflow', id: key, workspaceId: row.workspaceId, depth: row.depth,
      hidden: Math.max(0, bucket.total - limit), limit,
    });
  }
  return result;
}

function selectItems(selection, anchor, key, visibleKeys, { ctrl = false, shift = false } = {}) {
  if (!/^(folder|session):.+$/.test(key) || !visibleKeys.includes(key)) throw new Error('Invalid or invisible selection key');
  if (shift && visibleKeys.includes(anchor)) {
    const start = visibleKeys.indexOf(anchor);
    const end = visibleKeys.indexOf(key);
    const range = visibleKeys.slice(Math.min(start, end), Math.max(start, end) + 1);
    return { selection: ctrl ? [...new Set([...selection, ...range])] : range, anchor };
  }
  if (ctrl) {
    return { selection: selection.includes(key) ? selection.filter(item => item !== key) : [...new Set([...selection, key])], anchor: key };
  }
  return { selection: [key], anchor: key };
}

function sessionActivity(session, statuses, sessions) {
  const status = statuses.get(session.id);
  const runningChildren = sessions.projectionsBySession?.[session.id]?.values.subagentCatalog?.filter(child =>
    (statuses.get(child.id)?.running ?? sessions.byId[child.id]?.running) === true).length || 0;
  return { runningChildren, state: status?.pendingInteraction ? 'pending'
    : (status?.running ?? session.running) || runningChildren ? 'running' : status?.completionUnread ? 'unread' : 'idle' };
}

// Folders holding a session inside its workspace, innermost first.
function folderChain(state, id, workspaceId) {
  const folderById = new Map(state.folders.map(folder => [folder.id, folder]));
  const chain = [];
  for (let folder = folderById.get(state.sessionFolders[id]); folder?.workspaceId === workspaceId; folder = folderById.get(folder.parentId)) chain.push(folder);
  return chain;
}

// Aggregate actual membership, not the expanded/paginated row projection. Sessions outside every
// workspace form the '' (ungrouped) workspace, matching the tree; the total covers all workspaces.
// ids lists the non-idle sessions behind each count so the summary can jump to them.
function treeActivity(state, workspaces, sessions, statuses) {
  const empty = () => ({ pending: 0, running: 0, unread: 0, idle: 0, total: 0, ids: { pending: [], running: [], unread: [] } });
  const result = { folders: new Map(state.folders.map(folder => [folder.id, empty()])), workspaces: new Map(), total: empty() };
  const archived = new Set(workspaces.archivedSessionIds);
  const seen = new Set();
  for (const { workspaceId, sessionIds } of [...workspaces.items, { workspaceId: '', sessionIds: sessions.ids || [] }]) {
    const workspace = empty();
    result.workspaces.set(workspaceId, workspace);
    for (const id of sessionIds) {
      const session = sessions.byId[id];
      if (seen.has(id) || !session || session.blank || session.origin === 'subagent' || archived.has(id)) continue;
      seen.add(id);
      const activity = sessionActivity(session, statuses, sessions).state;
      const add = summary => { summary.total++; summary[activity]++; summary.ids[activity]?.push(id); };
      add(result.total); add(workspace);
      for (const folder of folderChain(state, id, workspaceId)) add(result.folders.get(folder.id));
    }
  }
  return result;
}

// Session tags live in their own storage key: { version: 1, tags: [{ id, name, color, once }], sessions: { sessionId: [tagId] } }.
// once: the tag clears itself the next time its session is opened.
function validateTags(value) {
  if (!record(value) || value.version !== 1 || !Array.isArray(value.tags) || !record(value.sessions)) throw new Error('Invalid session-tag state');
  const ids = new Set();
  for (const tag of value.tags) {
    if (!record(tag) || !text(tag.id) || ids.has(tag.id) || !text(tag.name) || tag.name.trim().length > 40 ||
        !/^#[0-9a-f]{6}$/i.test(tag.color) || typeof tag.once !== 'boolean') throw new Error('Invalid or duplicate tag');
    ids.add(tag.id);
  }
  for (const [id, list] of Object.entries(value.sessions)) {
    if (!text(id) || !Array.isArray(list) || !list.length || new Set(list).size !== list.length || list.some(tagId => !ids.has(tagId))) {
      throw new Error('Invalid session-tag mapping');
    }
  }
  return value;
}

function saveTag(state, { id, name, color, once }) {
  requireText(id, 'Tag id');
  requireText(name, 'Tag name');
  if (name.trim().length > 40) throw new Error('Tag name must be at most 40 characters');
  if (state.tags.some(tag => tag.id !== id && tag.name.toLowerCase() === name.trim().toLowerCase())) throw new Error(`Duplicate tag: ${name.trim()}`);
  const tag = { id, name: name.trim(), color, once };
  const tags = state.tags.some(item => item.id === id) ? state.tags.map(item => item.id === id ? tag : item) : [...state.tags, tag];
  return validateTags({ ...state, tags });
}

// Rewrites each session's tag list; sessions left without tags are dropped from the mapping.
function mapSessionTags(state, sessionIds, transform) {
  const sessions = { ...state.sessions };
  for (const id of sessionIds) {
    const list = transform(sessions[id] || []);
    if (list.length) sessions[id] = list; else delete sessions[id];
  }
  return { ...state, sessions };
}

function deleteTag(state, id) {
  return mapSessionTags({ ...state, tags: state.tags.filter(tag => tag.id !== id) }, Object.keys(state.sessions), list => list.filter(tagId => tagId !== id));
}

function setSessionTag(state, sessionIds, tagId, on) {
  if (!state.tags.some(tag => tag.id === tagId)) throw new Error(`Unknown tag: ${tagId}`);
  return mapSessionTags(state, sessionIds, list => on ? [...new Set([...list, tagId])] : list.filter(id => id !== tagId));
}

function clearOnceTags(state, sessionId) {
  const once = new Set(state.tags.filter(tag => tag.once).map(tag => tag.id));
  const list = state.sessions[sessionId] || [];
  return list.some(id => once.has(id)) ? mapSessionTags(state, [sessionId], ids => ids.filter(id => !once.has(id))) : state;
}

module.exports = {
  initialState, initialPinned, validatePinned, pinnedOrder, reorderPinned, prunePinnedOrder,
  initialScope, validateScope, resolveScope, visibleGroups,
  validateState, createFolder, renameFolder, setExpanded, moveItems, placeItems,
  deleteFolder, folderSessionIds, rowsForWorkspace, pageRows, selectItems, sessionActivity, treeActivity, folderChain,
  validateTags, saveTag, deleteTag, setSessionTag, clearOnceTags,
};

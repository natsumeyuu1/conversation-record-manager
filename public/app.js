'use strict';

const state = {
  threads: [],
  projects: [],
  sharedMemoryGroups: [],
  selected: new Set(),
  anchorId: null,
  query: '',
  loading: false,
  deleting: false,
  stopping: false,
  refreshingChatGpt: false,
  lastRefreshedAt: null,
  workspaceBusy: false,
};

const elements = {
  content: document.querySelector('#content'),
  summary: document.querySelector('#summary'),
  search: document.querySelector('#search'),
  refresh: document.querySelector('#refreshButton'),
  refreshChatGpt: document.querySelector('#refreshChatGptButton'),
  stop: document.querySelector('#stopButton'),
  delete: document.querySelector('#deleteButton'),
  assign: document.querySelector('#assignButton'),
  memory: document.querySelector('#memoryButton'),
  projects: document.querySelector('#projectsButton'),
  selectionStatus: document.querySelector('#selectionStatus'),
  connectionStatus: document.querySelector('#connectionStatus'),
  contextMenu: document.querySelector('#contextMenu'),
  contextStop: document.querySelector('#contextStop'),
  contextDelete: document.querySelector('#contextDelete'),
  contextAssign: document.querySelector('#contextAssign'),
  contextMemory: document.querySelector('#contextMemory'),
  stopDialog: document.querySelector('#stopDialog'),
  stopDialogTitle: document.querySelector('#stopDialogTitle'),
  stopDialogDescription: document.querySelector('#stopDialogDescription'),
  stopDialogList: document.querySelector('#stopDialogList'),
  stopDialogError: document.querySelector('#stopDialogError'),
  confirmStop: document.querySelector('#confirmStop'),
  dialog: document.querySelector('#deleteDialog'),
  dialogTitle: document.querySelector('#dialogTitle'),
  dialogDescription: document.querySelector('#dialogDescription'),
  dialogList: document.querySelector('#dialogList'),
  dialogError: document.querySelector('#dialogError'),
  forceDeleteWarning: document.querySelector('#forceDeleteWarning'),
  forceDelete: document.querySelector('#forceDelete'),
  confirmDelete: document.querySelector('#confirmDelete'),
  toast: document.querySelector('#toast'),
  assignDialog: document.querySelector('#assignDialog'),
  assignDescription: document.querySelector('#assignDescription'),
  assignProject: document.querySelector('#assignProject'),
  newProjectName: document.querySelector('#newProjectName'),
  assignError: document.querySelector('#assignError'),
  confirmAssign: document.querySelector('#confirmAssign'),
  projectsDialog: document.querySelector('#projectsDialog'),
  mergeProjects: document.querySelector('#mergeProjects'),
  mergeName: document.querySelector('#mergeName'),
  confirmMerge: document.querySelector('#confirmMerge'),
  splitParent: document.querySelector('#splitParent'),
  splitChildren: document.querySelector('#splitChildren'),
  splitAssignments: document.querySelector('#splitAssignments'),
  confirmSplit: document.querySelector('#confirmSplit'),
  projectsError: document.querySelector('#projectsError'),
  memoryGroups: document.querySelector('#memoryGroups'),
  memoryGroupsManage: document.querySelector('#memoryGroupsManage'),
  memoryDialog: document.querySelector('#memoryDialog'),
  memoryName: document.querySelector('#memoryName'),
  memoryProjects: document.querySelector('#memoryProjects'),
  memoryThreads: document.querySelector('#memoryThreads'),
  memoryThreadHint: document.querySelector('#memoryThreadHint'),
  confirmMemory: document.querySelector('#confirmMemory'),
  memoryError: document.querySelector('#memoryError'),
};

function escapeHtml(value) {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#039;');
}

function formatDate(timestamp) {
  const date = new Date(timestamp * 1000);
  const today = new Date();
  const sameDay = date.toDateString() === today.toDateString();
  return new Intl.DateTimeFormat('zh-CN', sameDay
    ? { hour: '2-digit', minute: '2-digit' }
    : { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }
  ).format(date);
}

function filteredThreads() {
  const query = state.query.trim().toLocaleLowerCase('zh-CN');
  if (!query) return state.threads;
  return state.threads.filter((thread) => [thread.title, thread.project, thread.cwd]
    .filter(Boolean)
    .some((value) => value.toLocaleLowerCase('zh-CN').includes(query)));
}

function visibleIds() {
  return [...document.querySelectorAll('.thread-row')].map((row) => row.dataset.id);
}

function groupThreads(threads) {
  const pinned = threads.filter((thread) => thread.pinned);
  const recent = threads.filter((thread) => !thread.pinned && !thread.project);
  const projects = new Map();
  for (const thread of threads.filter((item) => !item.pinned && item.project)) {
    if (!projects.has(thread.project)) projects.set(thread.project, []);
    projects.get(thread.project).push(thread);
  }
  return { pinned, projects, recent };
}

function threadRow(thread) {
  const selected = state.selected.has(thread.id);
  return `
    <li class="thread-row${selected ? ' selected' : ''}${(state.deleting || state.stopping) && selected ? ' busy' : ''}"
        data-id="${escapeHtml(thread.id)}" tabindex="0" aria-selected="${selected}">
      <input class="thread-check" type="checkbox" tabindex="-1" ${selected ? 'checked' : ''} aria-label="选择 ${escapeHtml(thread.title)}">
      <div class="thread-main">
        <div class="thread-title" title="${escapeHtml(thread.title)}">${escapeHtml(thread.title)}</div>
        <div class="thread-path" title="${escapeHtml(thread.cwd)}">${escapeHtml(thread.cwd || '无工作目录')}</div>
      </div>
      <div class="thread-meta">
        <span class="thread-state ${thread.status === 'active' ? 'active' : ''}" title="${thread.status === 'active' ? '活动中' : '空闲'}"></span>
        <time>${formatDate(thread.updatedAt)}</time>
      </div>
    </li>`;
}

function basicGroup(title, threads) {
  if (!threads.length) return '';
  return `
    <section class="group" aria-label="${escapeHtml(title)}">
      <div class="group-header"><h2>${escapeHtml(title)}</h2><span>${threads.length}</span></div>
      <ul class="thread-list">${threads.map(threadRow).join('')}</ul>
    </section>`;
}

function render() {
  const threads = filteredThreads();
  const groups = groupThreads(threads);
  const projectCount = [...groups.projects.values()].reduce((sum, list) => sum + list.length, 0);
  const projects = projectCount ? `
    <section class="group" aria-label="项目">
      <div class="group-header"><h2>项目</h2><span>${projectCount}</span></div>
      ${[...groups.projects.entries()].map(([name, list]) => `
        <div class="project-block">
          <h3 class="project-title">${escapeHtml(name)}</h3>
          <ul class="thread-list">${list.map(threadRow).join('')}</ul>
        </div>`).join('')}
    </section>` : '';

  if (!threads.length) {
    elements.content.innerHTML = `<div class="empty-state"><strong>${state.query ? '没有匹配的对话' : '没有可显示的对话'}</strong></div>`;
  } else {
    elements.content.innerHTML = basicGroup('置顶', groups.pinned) + projects + basicGroup('最近', groups.recent);
  }

  elements.summary.textContent = `${state.threads.length} 条本机对话`;
  elements.selectionStatus.textContent = state.selected.size ? `已选择 ${state.selected.size} 条` : '未选择任务';
  elements.stop.disabled = state.selected.size === 0 || state.stopping || state.deleting;
  elements.delete.disabled = state.selected.size === 0 || state.deleting || state.stopping;
  elements.assign.disabled = state.selected.size === 0 || state.workspaceBusy || state.deleting || state.stopping;
  elements.memory.disabled = state.workspaceBusy || state.deleting || state.stopping;
  elements.projects.disabled = state.workspaceBusy || state.deleting || state.stopping;
  elements.refresh.disabled = state.loading || state.deleting || state.stopping || state.refreshingChatGpt;
  elements.refreshChatGpt.disabled = state.loading || state.deleting || state.stopping || state.refreshingChatGpt;
  elements.refresh.classList.toggle('is-loading', state.loading);
  elements.refresh.setAttribute('aria-busy', String(state.loading));
}

function showToast(message) {
  elements.toast.textContent = message;
  elements.toast.hidden = false;
  clearTimeout(showToast.timer);
  showToast.timer = setTimeout(() => { elements.toast.hidden = true; }, 3200);
}

function refreshedAtLabel() {
  if (!state.lastRefreshedAt) return '本机连接';
  const time = new Intl.DateTimeFormat('zh-CN', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).format(state.lastRefreshedAt);
  return `本机连接 · ${time} 已刷新`;
}

async function loadThreads({ notify = false } = {}) {
  if (state.loading) return;
  state.loading = true;
  elements.connectionStatus.textContent = '正在刷新';
  render();
  let failed = false;
  try {
    const response = await fetch('/api/threads', { cache: 'no-store' });
    const payload = await response.json();
    if (!response.ok) throw new Error(payload.error || '读取失败');
    state.threads = payload.threads;
    state.projects = payload.projects || [];
    state.sharedMemoryGroups = payload.sharedMemoryGroups || [];
    state.lastRefreshedAt = new Date();
    const valid = new Set(state.threads.map((thread) => thread.id));
    state.selected = new Set([...state.selected].filter((id) => valid.has(id)));
    elements.connectionStatus.textContent = payload.mock ? '演示数据' : refreshedAtLabel();
    if (notify) showToast(`列表已刷新，共 ${state.threads.length} 条对话`);
  } catch (error) {
    failed = true;
    elements.content.innerHTML = `<div class="error-state"><strong>无法读取对话记录</strong><span>${escapeHtml(error.message)}</span></div>`;
    elements.connectionStatus.textContent = '连接失败';
    if (notify) showToast(`刷新失败：${error.message}`);
  } finally {
    state.loading = false;
    elements.refresh.disabled = state.deleting;
    elements.refresh.classList.remove('is-loading');
    elements.refresh.setAttribute('aria-busy', 'false');
  }
  if (failed) return;
  render();
}

function selectRow(id, event) {
  const ids = visibleIds();
  if (event.shiftKey && state.anchorId && ids.includes(state.anchorId)) {
    const start = ids.indexOf(state.anchorId);
    const end = ids.indexOf(id);
    if (!event.ctrlKey && !event.metaKey) state.selected.clear();
    for (const item of ids.slice(Math.min(start, end), Math.max(start, end) + 1)) state.selected.add(item);
  } else if (event.ctrlKey || event.metaKey) {
    if (state.selected.has(id)) state.selected.delete(id);
    else state.selected.add(id);
    state.anchorId = id;
  } else {
    state.selected.clear();
    state.selected.add(id);
    state.anchorId = id;
  }
  render();
}

function showContextMenu(event, id) {
  event.preventDefault();
  if (!state.selected.has(id)) {
    state.selected.clear();
    state.selected.add(id);
    state.anchorId = id;
    render();
  }
  elements.contextMenu.hidden = false;
  const width = elements.contextMenu.offsetWidth;
  const height = elements.contextMenu.offsetHeight;
  elements.contextMenu.style.left = `${Math.min(event.clientX, window.innerWidth - width - 8)}px`;
  elements.contextMenu.style.top = `${Math.min(event.clientY, window.innerHeight - height - 8)}px`;
  elements.contextDelete.focus();
}

function openDeleteDialog() {
  if (!state.selected.size || state.deleting || state.stopping) return;
  const selectedThreads = state.threads.filter((thread) => state.selected.has(thread.id));
  elements.dialogTitle.textContent = selectedThreads.length === 1 ? '永久删除这条对话？' : `永久删除 ${selectedThreads.length} 条对话？`;
  elements.dialogDescription.textContent = '此操作会删除本机对话内容，无法撤销。';
  const shown = selectedThreads.slice(0, 8);
  elements.dialogList.innerHTML = shown.map((thread) => `<div class="dialog-item">${escapeHtml(thread.title)}</div>`).join('')
    + (selectedThreads.length > shown.length ? `<div class="dialog-more">另有 ${selectedThreads.length - shown.length} 条</div>` : '');
  elements.dialogError.hidden = true;
  elements.dialogError.textContent = '';
  elements.forceDeleteWarning.hidden = true;
  elements.forceDelete.hidden = true;
  elements.confirmDelete.disabled = false;
  elements.confirmDelete.textContent = '永久删除';
  elements.contextMenu.hidden = true;
  elements.dialog.showModal();
}

function openStopDialog() {
  if (!state.selected.size || state.stopping || state.deleting) return;
  const selectedThreads = state.threads.filter((thread) => state.selected.has(thread.id));
  elements.stopDialogTitle.textContent = selectedThreads.length === 1
    ? '停止这条对话的活动任务？'
    : `停止 ${selectedThreads.length} 条对话的活动任务？`;
  elements.stopDialogDescription.textContent = '这会中断仍在运行的任务并释放管理器能够控制的后台占用，不会删除对话，也不会结束整个 ChatGPT 应用。';
  const shown = selectedThreads.slice(0, 8);
  elements.stopDialogList.innerHTML = shown.map((thread) => `<div class="dialog-item">${escapeHtml(thread.title)}</div>`).join('')
    + (selectedThreads.length > shown.length ? `<div class="dialog-more">另有 ${selectedThreads.length - shown.length} 条</div>` : '');
  elements.stopDialogError.hidden = true;
  elements.stopDialogError.textContent = '';
  elements.confirmStop.disabled = false;
  elements.confirmStop.textContent = '停止并释放占用';
  elements.contextMenu.hidden = true;
  elements.stopDialog.showModal();
}

async function confirmStopActivity() {
  if (state.stopping) return;
  const ids = [...state.selected];
  state.stopping = true;
  elements.confirmStop.disabled = true;
  elements.confirmStop.textContent = '正在停止';
  elements.stopDialogError.hidden = true;
  render();

  try {
    const response = await fetch('/api/stop', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ids }),
    });
    const payload = await response.json();
    if (!response.ok) throw new Error(payload.error || '停止失败');
    state.threads = payload.threads;
    if (payload.failed.length) {
      state.selected = new Set(payload.failed.map((item) => item.id));
      state.anchorId = payload.failed[0]?.id || null;
      elements.stopDialogError.textContent = `${payload.stopped.length} 条已处理，${payload.failed.length} 条失败：${payload.failed[0].message}`;
      elements.stopDialogError.hidden = false;
      elements.confirmStop.textContent = '重试失败项';
      elements.confirmStop.disabled = false;
    } else {
      const changed = payload.stopped.filter((item) => item.changed).length;
      const interrupted = payload.stopped.reduce((sum, item) => sum + item.interruptedTurns, 0);
      state.selected.clear();
      state.anchorId = null;
      elements.stopDialog.close();
      showToast(changed
        ? `已中断 ${interrupted} 个活动任务`
        : `当前连接未发现可停止的活动任务；其他后台仍可能持有写锁`);
    }
  } catch (error) {
    elements.stopDialogError.textContent = error.message;
    elements.stopDialogError.hidden = false;
    elements.confirmStop.textContent = '重试';
    elements.confirmStop.disabled = false;
  } finally {
    state.stopping = false;
    render();
  }
}

async function confirmDelete() {
  if (state.deleting) return;
  const ids = [...state.selected];
  state.deleting = true;
  elements.confirmDelete.disabled = true;
  elements.confirmDelete.textContent = '正在删除';
  elements.dialogError.hidden = true;
  render();

  try {
    const response = await fetch('/api/delete', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ids }),
    });
    const payload = await response.json();
    if (!response.ok) throw new Error(payload.error || '删除失败');
    state.threads = payload.threads;
    if (payload.failed.length) {
      state.selected = new Set(payload.failed.map((item) => item.id));
      state.anchorId = payload.failed[0]?.id || null;
      elements.dialogError.textContent = `${payload.deleted.length} 条已删除，${payload.failed.length} 条失败：${payload.failed[0].message}`;
      elements.dialogError.hidden = false;
      const hasActiveWriter = payload.failed.some((item) => /active writer/i.test(item.message));
      elements.forceDeleteWarning.hidden = !hasActiveWriter;
      elements.forceDelete.hidden = !hasActiveWriter;
      elements.confirmDelete.textContent = '重试失败项';
      elements.confirmDelete.disabled = false;
    } else {
      state.selected.clear();
      state.anchorId = null;
      elements.dialog.close();
      showToast(`已永久删除 ${payload.deleted.length} 条对话`);
    }
  } catch (error) {
    elements.dialogError.textContent = error.message;
    elements.dialogError.hidden = false;
    elements.confirmDelete.textContent = '重试';
    elements.confirmDelete.disabled = false;
  } finally {
    state.deleting = false;
    render();
  }
}

async function confirmForceDelete() {
  if (state.deleting) return;
  const ids = [...state.selected];
  state.deleting = true;
  elements.forceDelete.disabled = true;
  elements.forceDelete.textContent = '正在重启并删除';
  elements.confirmDelete.disabled = true;
  elements.dialogError.hidden = true;
  render();

  try {
    const response = await fetch('/api/force-delete', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ids }),
    });
    const payload = await response.json();
    if (!response.ok) throw new Error(payload.error || '强制删除失败');
    state.threads = payload.threads;
    if (payload.failed.length) {
      state.selected = new Set(payload.failed.map((item) => item.id));
      state.anchorId = payload.failed[0]?.id || null;
      elements.dialogError.textContent = `${payload.deleted.length} 条已删除，${payload.failed.length} 条失败：${payload.failed[0].message}`;
      elements.dialogError.hidden = false;
      elements.forceDelete.textContent = '再次重启后台并删除';
      elements.forceDelete.disabled = false;
      elements.confirmDelete.disabled = false;
    } else {
      state.selected.clear();
      state.anchorId = null;
      elements.dialog.close();
      showToast(`已重启 ChatGPT 后台并永久删除 ${payload.deleted.length} 条对话`);
    }
  } catch (error) {
    elements.dialogError.textContent = error.message;
    elements.dialogError.hidden = false;
    elements.forceDelete.textContent = '重试重启后台并删除';
    elements.forceDelete.disabled = false;
    elements.confirmDelete.disabled = false;
  } finally {
    state.deleting = false;
    render();
  }
}

async function apiAction(endpoint, body) {
  state.workspaceBusy = true;
  render();
  try {
    const response = await fetch(endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const payload = await response.json();
    if (!response.ok) throw new Error(payload.error || '保存失败');
    await loadThreads();
    return payload;
  } finally {
    state.workspaceBusy = false;
    render();
  }
}

function projectOptions(includeEmpty = false) {
  return (includeEmpty ? '<option value="">移出项目（放回最近）</option>' : '')
    + state.projects.map((project) => `<option value="${escapeHtml(project.id)}">${escapeHtml(project.name)} · ${project.count} 条</option>`).join('');
}

function openAssignDialog() {
  if (!state.selected.size || state.workspaceBusy) return;
  elements.assignProject.innerHTML = projectOptions(true);
  elements.newProjectName.value = '';
  elements.assignDescription.textContent = `将 ${state.selected.size} 条对话归入同一项目，也可以清空归属。`;
  elements.assignError.hidden = true;
  elements.contextMenu.hidden = true;
  elements.assignDialog.showModal();
}

async function confirmAssign() {
  const selectedCount = state.selected.size;
  const name = elements.newProjectName.value.trim();
  const projectId = elements.assignProject.value;
  if (!name && !projectId && !elements.assignProject.value) {
    // Empty target is a supported "move out" action.
  }
  elements.confirmAssign.disabled = true;
  elements.assignError.hidden = true;
  try {
    await apiAction('/api/project/assign', { ids: [...state.selected], projectId: name ? null : (projectId || null), projectName: name || null });
    state.selected.clear();
    elements.assignDialog.close();
    showToast(name ? `已新建项目并归入 ${selectedCount} 条对话` : '项目归属已更新');
  } catch (error) {
    elements.assignError.textContent = error.message;
    elements.assignError.hidden = false;
  } finally {
    elements.confirmAssign.disabled = false;
  }
}

function renderProjectManager() {
  elements.mergeProjects.innerHTML = state.projects.length
    ? state.projects.map((project) => `<label class="project-option"><input type="checkbox" class="merge-project-check" value="${escapeHtml(project.id)}"><span>${escapeHtml(project.name)}</span><small>${project.count}</small></label>`).join('')
    : '<span class="dialog-more">暂无项目</span>';
  elements.splitParent.innerHTML = '<option value="">选择母项目</option>' + state.projects.map((project) => `<option value="${escapeHtml(project.id)}">${escapeHtml(project.name)} · ${project.count} 条</option>`).join('');
  elements.splitAssignments.innerHTML = '';
  renderMemoryGroups(elements.memoryGroups, false);
}

function renderMemoryGroups(container, canRemove) {
  if (!container) return;
  container.innerHTML = state.sharedMemoryGroups.length
    ? state.sharedMemoryGroups.slice().reverse().slice(0, 12).map((group) => `<div class="memory-group"><div class="memory-group-copy"><strong>${escapeHtml(group.name)}</strong><span>${group.threadIds.length} 条对话${group.projectIds.length ? ` · ${group.projectIds.length} 个项目` : ''}</span></div>${canRemove ? `<button class="memory-remove button button-secondary" type="button" data-id="${escapeHtml(group.id)}">取消共享</button>` : ''}</div>`).join('')
    : '<div class="dialog-more">还没有记忆组</div>';
}

function updateSplitAssignments() {
  const parentId = elements.splitParent.value;
  const names = elements.splitChildren.value.split(',').map((name) => name.trim()).filter(Boolean).slice(0, 12);
  const threads = state.threads.filter((thread) => thread.project && state.projects.find((project) => project.id === parentId)?.name === thread.project);
  if (!parentId || names.length < 2 || !threads.length) {
    elements.splitAssignments.innerHTML = parentId && !threads.length ? '<div class="dialog-more">母项目暂无可拆分对话</div>' : '';
    return;
  }
  elements.splitAssignments.innerHTML = threads.map((thread) => `<label class="split-assignment"><span title="${escapeHtml(thread.title)}">${escapeHtml(thread.title)}</span><select class="field-control split-target" data-id="${escapeHtml(thread.id)}">${names.map((name) => `<option value="${escapeHtml(name)}">${escapeHtml(name)}</option>`).join('')}</select></label>`).join('');
}

function openProjectsDialog() {
  if (state.workspaceBusy) return;
  renderProjectManager();
  elements.mergeName.value = '';
  elements.splitChildren.value = '';
  elements.projectsError.hidden = true;
  elements.projectsDialog.showModal();
}

async function confirmMerge() {
  const projectIds = [...document.querySelectorAll('.merge-project-check:checked')].map((input) => input.value);
  const name = elements.mergeName.value.trim();
  if (projectIds.length < 2 || !name) {
    elements.projectsError.textContent = '请选择至少两个项目，并填写新项目名称。';
    elements.projectsError.hidden = false;
    return;
  }
  elements.confirmMerge.disabled = true;
  try {
    await apiAction('/api/projects/merge', { projectIds, name });
    renderProjectManager();
    elements.mergeName.value = '';
    showToast(`已合并 ${projectIds.length} 个项目`);
  } catch (error) {
    elements.projectsError.textContent = error.message;
    elements.projectsError.hidden = false;
  } finally {
    elements.confirmMerge.disabled = false;
  }
}

async function confirmSplit() {
  const projectId = elements.splitParent.value;
  const names = elements.splitChildren.value.split(',').map((name) => name.trim()).filter(Boolean).slice(0, 12);
  if (!projectId || names.length < 2) {
    elements.projectsError.textContent = '请选择母项目，并填写至少两个子项目名称。';
    elements.projectsError.hidden = false;
    return;
  }
  const assignments = [...document.querySelectorAll('.split-target')];
  const groups = names.map((name) => ({ name, threadIds: assignments.filter((select) => select.value === name).map((select) => select.dataset.id) }));
  elements.confirmSplit.disabled = true;
  try {
    await apiAction('/api/projects/split', { projectId, groups });
    renderProjectManager();
    showToast(`母项目已拆分为 ${names.length} 个子项目`);
  } catch (error) {
    elements.projectsError.textContent = error.message;
    elements.projectsError.hidden = false;
  } finally {
    elements.confirmSplit.disabled = false;
  }
}

function openMemoryDialog() {
  if (state.workspaceBusy) return;
  renderMemoryGroups(elements.memoryGroupsManage, true);
  const selectedProjectIds = new Set(state.threads.filter((thread) => state.selected.has(thread.id)).map((thread) => state.projects.find((project) => project.name === thread.project)?.id).filter(Boolean));
  elements.memoryProjects.innerHTML = state.projects.length
    ? state.projects.map((project) => `<label class="project-option"><input type="checkbox" class="memory-project-check" value="${escapeHtml(project.id)}" ${selectedProjectIds.has(project.id) ? 'checked' : ''}><span>${escapeHtml(project.name)}</span><small>${project.count}</small></label>`).join('')
    : '<span class="dialog-more">暂无项目</span>';
  elements.memoryThreads.innerHTML = state.threads.map((thread) => `<label class="memory-thread-option"><input type="checkbox" class="memory-thread-check" value="${escapeHtml(thread.id)}" ${state.selected.has(thread.id) ? 'checked' : ''}><span title="${escapeHtml(thread.title)}">${escapeHtml(thread.title)}</span></label>`).join('');
  elements.memoryThreadHint.textContent = `${state.threads.length} 条可选`;
  elements.memoryName.value = '';
  elements.memoryError.hidden = true;
  elements.contextMenu.hidden = true;
  elements.memoryDialog.showModal();
}

async function removeMemoryGroup(id) {
  if (!id || state.workspaceBusy) return;
  const group = state.sharedMemoryGroups.find((item) => item.id === id);
  if (!group) return;
  const confirmed = window.confirm(`取消“${group.name}”的共享记忆？\n原始对话不会被删除。`);
  if (!confirmed) return;
  try {
    await apiAction('/api/memory-share/delete', { id });
    renderMemoryGroups(elements.memoryGroupsManage, true);
    showToast('已取消记忆组共享');
  } catch (error) {
    elements.memoryError.textContent = error.message;
    elements.memoryError.hidden = false;
  }
}

async function confirmMemory() {
  const threadIds = [...document.querySelectorAll('.memory-thread-check:checked')].map((input) => input.value);
  const projectIds = [...document.querySelectorAll('.memory-project-check:checked')].map((input) => input.value);
  if (!threadIds.length && !projectIds.length) {
    elements.memoryError.textContent = '请选择独立对话或项目范围。';
    elements.memoryError.hidden = false;
    return;
  }
  elements.confirmMemory.disabled = true;
  try {
    await apiAction('/api/memory-share', { threadIds, projectIds, name: elements.memoryName.value.trim() });
    elements.memoryDialog.close();
    showToast('共享记忆组已建立');
  } catch (error) {
    elements.memoryError.textContent = error.message;
    elements.memoryError.hidden = false;
  } finally {
    elements.confirmMemory.disabled = false;
  }
}

elements.content.addEventListener('click', (event) => {
  const row = event.target.closest('.thread-row');
  if (row) selectRow(row.dataset.id, event);
});

elements.content.addEventListener('contextmenu', (event) => {
  const row = event.target.closest('.thread-row');
  if (row) showContextMenu(event, row.dataset.id);
});

elements.content.addEventListener('keydown', (event) => {
  const row = event.target.closest('.thread-row');
  if (row && (event.key === 'Enter' || event.key === ' ')) {
    event.preventDefault();
    selectRow(row.dataset.id, event);
  }
});

elements.search.addEventListener('input', () => {
  state.query = elements.search.value;
  render();
});
elements.refresh.addEventListener('click', () => loadThreads({ notify: true }));
elements.refreshChatGpt.addEventListener('click', async () => {
  if (state.refreshingChatGpt) return;
  state.refreshingChatGpt = true;
  elements.connectionStatus.textContent = '正在刷新 ChatGPT';
  render();
  try {
    const response = await fetch('/api/refresh-chatgpt', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
    });
    const payload = await response.json();
    if (!response.ok) throw new Error(payload.error || '刷新 ChatGPT 失败');
    showToast('已请求 ChatGPT 主窗口刷新对话列表');
  } catch (error) {
    showToast(`刷新 ChatGPT 失败：${error.message}`);
  } finally {
    state.refreshingChatGpt = false;
    elements.connectionStatus.textContent = refreshedAtLabel();
    render();
  }
});
elements.stop.addEventListener('click', openStopDialog);
elements.delete.addEventListener('click', openDeleteDialog);
elements.assign.addEventListener('click', openAssignDialog);
elements.memory.addEventListener('click', openMemoryDialog);
elements.projects.addEventListener('click', openProjectsDialog);
elements.contextStop.addEventListener('click', openStopDialog);
elements.contextDelete.addEventListener('click', openDeleteDialog);
elements.contextAssign.addEventListener('click', openAssignDialog);
elements.contextMemory.addEventListener('click', openMemoryDialog);
elements.confirmStop.addEventListener('click', confirmStopActivity);
elements.confirmDelete.addEventListener('click', confirmDelete);
elements.forceDelete.addEventListener('click', confirmForceDelete);
elements.confirmAssign.addEventListener('click', confirmAssign);
elements.confirmMerge.addEventListener('click', confirmMerge);
elements.confirmSplit.addEventListener('click', confirmSplit);
elements.confirmMemory.addEventListener('click', confirmMemory);
elements.memoryGroupsManage.addEventListener('click', (event) => {
  const button = event.target.closest('.memory-remove');
  if (button) removeMemoryGroup(button.dataset.id);
});
elements.splitParent.addEventListener('change', updateSplitAssignments);
elements.splitChildren.addEventListener('input', updateSplitAssignments);

document.addEventListener('click', (event) => {
  if (!elements.contextMenu.contains(event.target)) elements.contextMenu.hidden = true;
});

document.addEventListener('keydown', (event) => {
  const typing = /INPUT|TEXTAREA/.test(document.activeElement?.tagName || '');
  if (event.key === 'F5' && !elements.dialog.open && !elements.stopDialog.open) {
    event.preventDefault();
    loadThreads({ notify: true });
    return;
  }
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'a' && !typing && !elements.dialog.open && !elements.stopDialog.open) {
    event.preventDefault();
    state.selected = new Set(visibleIds());
    render();
  }
  if (event.key === 'Delete' && !typing && !elements.dialog.open && !elements.stopDialog.open) {
    event.preventDefault();
    openDeleteDialog();
  }
  if (event.key === 'Escape' && !elements.dialog.open && !elements.stopDialog.open) {
    elements.contextMenu.hidden = true;
    state.selected.clear();
    state.anchorId = null;
    render();
  }
});

loadThreads();

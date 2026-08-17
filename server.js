'use strict';

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { spawn, execFile } = require('node:child_process');
const { URL } = require('node:url');

const APP_ROOT = __dirname;
const PUBLIC_ROOT = path.join(APP_ROOT, 'public');
const HOST = '127.0.0.1';
const START_PORT = Number(process.env.CHAT_MANAGER_PORT || 3217);
const CODEX_EXE = process.env.CODEX_DESKTOP_EXE || path.join(APP_ROOT, 'runtime', 'codex-desktop.exe');
const CODEX_HOME = process.env.CODEX_HOME || path.join(process.env.USERPROFILE || '', '.codex');
const MOCK_MODE = process.env.CHAT_MANAGER_MOCK === '1';

const MIME_TYPES = {
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.png': 'image/png',
};

class AppServerClient {
  constructor(executable) {
    this.executable = executable;
    this.child = null;
    this.buffer = '';
    this.nextId = 1;
    this.pending = new Map();
    this.startPromise = null;
    this.ready = false;
  }

  async start() {
    if (this.startPromise) return this.startPromise;
    if (this.child && !this.child.killed && this.ready) return;
    this.startPromise = this.#start();
    try {
      await this.startPromise;
    } finally {
      this.startPromise = null;
    }
  }

  async #start() {
    if (!fs.existsSync(this.executable)) {
      throw new Error('缺少桌面端运行文件，请通过 start.cmd 启动。');
    }

    const child = spawn(this.executable, ['app-server', '--stdio'], {
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    });
    this.child = child;
    this.buffer = '';

    child.stdout.on('data', (chunk) => this.#onData(chunk));
    child.stderr.on('data', () => {});
    child.on('error', (error) => this.#failAll(error));
    child.on('exit', (code) => {
      this.child = null;
      this.ready = false;
      this.#failAll(new Error(`Codex 本地后台已退出（${code ?? '未知'}）。`));
    });

    await this.request('initialize', {
      clientInfo: { name: 'codex-chat-task-manager', version: '1.0.0' },
      capabilities: { experimentalApi: true },
    });
    this.notify('initialized');
    this.ready = true;
  }

  #onData(chunk) {
    this.buffer += chunk.toString('utf8');
    for (;;) {
      const newline = this.buffer.indexOf('\n');
      if (newline < 0) break;
      const line = this.buffer.slice(0, newline).trim();
      this.buffer = this.buffer.slice(newline + 1);
      if (!line) continue;

      let message;
      try {
        message = JSON.parse(line);
      } catch {
        continue;
      }

      if (message.id == null || !this.pending.has(message.id)) continue;
      const pending = this.pending.get(message.id);
      this.pending.delete(message.id);
      clearTimeout(pending.timer);
      if (message.error) {
        pending.reject(new Error(message.error.message || JSON.stringify(message.error)));
      } else {
        pending.resolve(message.result);
      }
    }
  }

  #failAll(error) {
    for (const pending of this.pending.values()) {
      clearTimeout(pending.timer);
      pending.reject(error);
    }
    this.pending.clear();
  }

  request(method, params) {
    if (!this.child?.stdin?.writable) {
      return Promise.reject(new Error('Codex 本地后台尚未连接。'));
    }
    const id = this.nextId++;
    this.child.stdin.write(`${JSON.stringify({ id, method, params })}\n`);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`${method} 请求超时。`));
      }, 30000);
      this.pending.set(id, { resolve, reject, timer });
    });
  }

  notify(method, params) {
    if (!this.child?.stdin?.writable) return;
    const payload = params === undefined ? { method } : { method, params };
    this.child.stdin.write(`${JSON.stringify(payload)}\n`);
  }

  close() {
    this.child?.kill();
  }
}

const client = MOCK_MODE ? null : new AppServerClient(CODEX_EXE);

const mockThreads = [
  { id: '10000000-0000-7000-8000-000000000001', title: '核对实验结果与论文参数', cwd: 'D:\\Research\\Perception', updatedAt: Date.now() / 1000, pinned: true, project: null },
  { id: '10000000-0000-7000-8000-000000000002', title: '整理协同感知消融实验', cwd: 'D:\\Research\\Perception', updatedAt: Date.now() / 1000 - 3600, pinned: false, project: 'Perception' },
  { id: '10000000-0000-7000-8000-000000000003', title: '生成论文汇报讲稿', cwd: 'F:\\Projects\\Report', updatedAt: Date.now() / 1000 - 7200, pinned: false, project: 'Report' },
  { id: '10000000-0000-7000-8000-000000000004', title: '检查 Steam 启动异常', cwd: 'C:\\Users\\Demo\\Documents\\Codex\\2026-08-14\\steam', updatedAt: Date.now() / 1000 - 10800, pinned: false, project: null },
  { id: '10000000-0000-7000-8000-000000000005', title: '修复归档任务加载失败', cwd: 'C:\\Users\\Demo\\Documents\\Codex\\2026-08-14\\archive', updatedAt: Date.now() / 1000 - 14400, pinned: false, project: null },
];

function readJson(filePath, fallback = {}) {
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return fallback;
  }
}

function metadataPath() {
  return path.join(CODEX_HOME, '.codex-global-state.json');
}

function readWorkspaceState() {
  const state = readJson(metadataPath());
  return {
    state,
    projects: state['local-projects'] || {},
    assignments: state['thread-project-assignments'] || {},
    sharedMemoryGroups: Array.isArray(state['shared-memory-groups']) ? state['shared-memory-groups'] : [],
  };
}

function writeWorkspaceState(mutator) {
  const { state, projects, assignments, sharedMemoryGroups } = readWorkspaceState();
  state['local-projects'] = projects;
  state['thread-project-assignments'] = assignments;
  state['shared-memory-groups'] = sharedMemoryGroups;
  mutator({ state, projects, assignments, sharedMemoryGroups });
  fs.mkdirSync(CODEX_HOME, { recursive: true });
  const tempPath = `${metadataPath()}.manager-tmp`;
  fs.writeFileSync(tempPath, JSON.stringify(state, null, 2), 'utf8');
  fs.renameSync(tempPath, metadataPath());
  return { projects, assignments, sharedMemoryGroups };
}

function projectIdForName(projects, name) {
  const normalized = String(name || '').trim().toLocaleLowerCase('zh-CN');
  return Object.entries(projects).find(([, project]) => String(project?.name || '').trim().toLocaleLowerCase('zh-CN') === normalized)?.[0] || null;
}

function createProject(projects, name, parentId = null) {
  const cleanName = String(name || '').trim();
  if (!cleanName || cleanName.length > 80) throw new Error('项目名称需为 1 至 80 个字符。');
  const existing = projectIdForName(projects, cleanName);
  if (existing) return existing;
  const id = `manager-project-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  projects[id] = { name: cleanName, parentId: parentId || null, createdAt: Date.now() };
  return id;
}

function projectIdForThread(thread, metadata) {
  const assignment = metadata.assignments[thread.id];
  if (assignment?.managerCleared) return null;
  if (assignment?.projectId) return assignment.projectId;
  const name = thread.project;
  return name ? projectIdForName(metadata.projects, name) : null;
}

function expandProjectThreadIds(projectIds, threads, metadata) {
  const ids = new Set();
  for (const thread of threads) {
    if (projectIds.includes(projectIdForThread(thread, metadata))) ids.add(thread.id);
  }
  return [...ids];
}

function readMetadata() {
  const { state, projects, assignments, sharedMemoryGroups } = readWorkspaceState();
  const pinnedIds = new Set(state['pinned-thread-ids'] || []);
  const dbRows = new Map();

  try {
    const { DatabaseSync } = require('node:sqlite');
    const dbPath = path.join(CODEX_HOME, 'state_5.sqlite');
    const database = new DatabaseSync(dbPath, { readOnly: true });
    const rows = database.prepare('SELECT id, is_pinned, thread_section_id FROM threads WHERE archived = 0').all();
    for (const row of rows) dbRows.set(row.id, row);
    database.close();
  } catch {
    // The app-server result remains authoritative if supplemental metadata is unavailable.
  }

  return { pinnedIds, projects, assignments, sharedMemoryGroups, dbRows };
}

function isProjectlessCwd(cwd) {
  if (!cwd) return true;
  const normalized = cwd.replace(/^\\\\\?\\/, '').replace(/\//g, '\\');
  return /\\Documents\\Codex\\\d{4}-\d{2}-\d{2}\\[^\\]+(?:\\|$)/i.test(normalized);
}

function projectFor(thread, metadata) {
  const assignment = metadata.assignments[thread.id];
  if (assignment?.managerCleared) return null;
  if (assignment) {
    const project = metadata.projects[assignment.projectId];
    return project?.name || path.win32.basename(assignment.path || assignment.cwd || thread.cwd || '') || '项目';
  }
  if (thread.section?.name) return thread.section.name;
  if (thread.gitInfo?.root || thread.gitInfo?.originUrl) {
    return path.win32.basename(thread.gitInfo.root || thread.cwd || '') || 'Git 项目';
  }
  if (thread.cwd && !isProjectlessCwd(thread.cwd)) {
    return path.win32.basename(thread.cwd.replace(/^\\\\\?\\/, '')) || '项目';
  }
  return null;
}

function normalizeThread(thread, metadata) {
  const dbRow = metadata.dbRows.get(thread.id);
  const pinned = metadata.pinnedIds.has(thread.id) || Number(dbRow?.is_pinned) === 1;
  return {
    id: thread.id,
    title: thread.name || thread.preview || '未命名对话',
    cwd: thread.cwd || '',
    updatedAt: thread.recencyAt || thread.updatedAt || thread.createdAt || 0,
    pinned,
    project: pinned ? null : projectFor(thread, metadata),
    status: thread.status?.type || 'notLoaded',
  };
}

async function listThreads() {
  if (MOCK_MODE) {
    const metadata = readMetadata();
    return mockThreads.map((thread) => ({ ...thread, project: projectFor(thread, metadata) || thread.project || null }));
  }
  await client.start();
  const metadata = readMetadata();
  const all = [];
  let cursor = null;
  do {
    const page = await client.request('thread/list', {
      archived: false,
      cursor,
      limit: 100,
      sortKey: 'recency_at',
      sortDirection: 'desc',
    });
    all.push(...page.data);
    cursor = page.nextCursor;
  } while (cursor);

  return all
    .filter((thread) => thread.path && fs.existsSync(thread.path))
    .map((thread) => normalizeThread(thread, metadata))
    .sort((a, b) => b.updatedAt - a.updatedAt);
}

async function getWorkspace() {
  const threads = await listThreads();
  const metadata = readMetadata();
  const projects = { ...metadata.projects };
  for (const thread of threads) {
    if (thread.project && !projectIdForName(projects, thread.project)) {
      const id = `inferred-${thread.project.toLocaleLowerCase('zh-CN').replace(/[^\p{L}\p{N}]+/gu, '-')}`;
      projects[id] = { name: thread.project, inferred: true, createdAt: 0 };
    }
  }
  const counts = Object.fromEntries(Object.keys(projects).map((id) => [id, 0]));
  for (const thread of threads) {
    const id = projectIdForThread(thread, { ...metadata, projects });
    if (id) counts[id] = (counts[id] || 0) + 1;
  }
  return {
    threads,
    projects: Object.entries(projects).map(([id, project]) => ({ id, name: project.name || id, parentId: project.parentId || null, inferred: Boolean(project.inferred), count: counts[id] || 0 })).sort((a, b) => a.name.localeCompare(b.name, 'zh-CN')),
    sharedMemoryGroups: metadata.sharedMemoryGroups,
  };
}

async function assignThreads(ids, projectId, projectName) {
  const current = await listThreads();
  const allowed = new Set(current.map((thread) => thread.id));
  if (ids.some((id) => !allowed.has(id))) throw new Error('选择中包含已经不存在的任务，请刷新后重试。');
  let assignedProjectId = projectId || null;
  const result = writeWorkspaceState(({ projects, assignments }) => {
    if (projectName) assignedProjectId = createProject(projects, projectName);
    if (assignedProjectId && !projects[assignedProjectId]) throw new Error('目标项目不存在。');
    for (const id of ids) {
      if (assignedProjectId) assignments[id] = { projectId: assignedProjectId, updatedAt: Date.now() };
      else assignments[id] = { projectId: null, managerCleared: true, updatedAt: Date.now() };
    }
  });
  return { ...(await getWorkspace()), projectId: assignedProjectId, updatedIds: ids, sharedMemoryGroups: result.sharedMemoryGroups };
}

async function mergeProjects(projectIds, name) {
  if (!Array.isArray(projectIds) || projectIds.length < 2) throw new Error('至少选择两个项目才能合并。');
  const workspace = await getWorkspace();
  const current = readMetadata();
  const existing = new Set(workspace.projects.map((project) => project.id));
  if (projectIds.some((id) => !existing.has(id))) throw new Error('包含不存在的项目，请刷新后重试。');
  const result = writeWorkspaceState(({ projects, assignments }) => {
    const mergedId = createProject(projects, name);
    for (const thread of workspace.threads) {
      if (projectIds.includes(projectIdForThread(thread, { ...current, projects }))) assignments[thread.id] = { projectId: mergedId, updatedAt: Date.now() };
    }
    for (const id of projectIds) if (id !== mergedId && !projects[id]?.inferred) delete projects[id];
  });
  return { ...(await getWorkspace()), projectId: projectIdForName(result.projects, name) };
}

async function splitProject(projectId, groups) {
  if (!projectId || !Array.isArray(groups) || groups.length < 2) throw new Error('至少需要两个子项目。');
  const workspace = await getWorkspace();
  const parent = workspace.projects.find((project) => project.id === projectId);
  if (!parent) throw new Error('母项目不存在。');
  const parentThreads = workspace.threads.filter((thread) => projectIdForThread(thread, readMetadata()) === projectId);
  const allowed = new Set(parentThreads.map((thread) => thread.id));
  const result = writeWorkspaceState(({ projects, assignments }) => {
    for (const group of groups) {
      const childId = createProject(projects, group.name, projectId);
      for (const id of (Array.isArray(group.threadIds) ? group.threadIds : [])) {
        if (allowed.has(id)) assignments[id] = { projectId: childId, updatedAt: Date.now() };
      }
    }
  });
  return { ...(await getWorkspace()), parentId: projectId, childIds: groups.map((group) => projectIdForName(result.projects, group.name)) };
}

async function saveSharedMemory(payload) {
  const workspace = await getWorkspace();
  const metadata = readMetadata();
  const projectIds = [...new Set(Array.isArray(payload.projectIds) ? payload.projectIds : [])];
  const requestedThreadIds = [...new Set(Array.isArray(payload.threadIds) ? payload.threadIds : [])];
  const ids = [...new Set([...requestedThreadIds, ...expandProjectThreadIds(projectIds, workspace.threads, metadata)])];
  const allowed = new Set(workspace.threads.map((thread) => thread.id));
  if (!ids.length || ids.some((id) => !allowed.has(id))) throw new Error('请选择至少一条有效对话。');
  const name = String(payload.name || '').trim() || `共享记忆 ${new Date().toLocaleDateString('zh-CN')}`;
  const group = { id: `memory-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`, name: name.slice(0, 80), threadIds: ids, projectIds, updatedAt: Date.now() };
  writeWorkspaceState(({ sharedMemoryGroups }) => {
    sharedMemoryGroups.push(group);
    while (sharedMemoryGroups.length > 100) sharedMemoryGroups.shift();
  });
  return getWorkspace();
}

async function removeSharedMemory(groupId) {
  const id = String(groupId || '').trim();
  if (!id) throw new Error('记忆组 ID 无效。');
  const before = readWorkspaceState().sharedMemoryGroups;
  if (!before.some((group) => group.id === id)) throw new Error('记忆组不存在，可能已被移除。');
  writeWorkspaceState(({ sharedMemoryGroups }) => {
    const index = sharedMemoryGroups.findIndex((group) => group.id === id);
    if (index >= 0) sharedMemoryGroups.splice(index, 1);
  });
  return getWorkspace();
}

async function deleteThreads(ids) {
  const uniqueIds = [...new Set(ids)];
  const current = await listThreads();
  const allowed = new Set(current.map((thread) => thread.id));
  const invalid = uniqueIds.filter((id) => !allowed.has(id));
  if (invalid.length) throw new Error('选择中包含已经不存在的任务，请刷新后重试。');

  return deleteValidatedThreads(uniqueIds);
}

async function deleteValidatedThreads(uniqueIds) {
  if (MOCK_MODE) {
    for (const id of uniqueIds) {
      const index = mockThreads.findIndex((thread) => thread.id === id);
      if (index >= 0) mockThreads.splice(index, 1);
    }
    return { deleted: uniqueIds, failed: [], threads: await listThreads() };
  }

  const deleted = [];
  const failed = [];
  for (const id of uniqueIds) {
    try {
      await client.request('thread/delete', { threadId: id });
      deleted.push(id);
    } catch (error) {
      failed.push({ id, message: error.message });
    }
  }

  const threads = await listThreads();
  const remaining = new Set(threads.map((thread) => thread.id));
  for (const id of [...deleted]) {
    if (remaining.has(id)) {
      deleted.splice(deleted.indexOf(id), 1);
      failed.push({ id, message: '删除后任务仍存在。' });
    }
  }
  return { deleted, failed, threads };
}

function runPowerShell(script) {
  return new Promise((resolve, reject) => {
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
      windowsHide: true,
      timeout: 10000,
      maxBuffer: 1024 * 1024,
    }, (error, stdout, stderr) => {
      if (error) {
        reject(new Error(String(stderr || error.message).trim()));
        return;
      }
      resolve(stdout.trim());
    });
  });
}

async function findChatGptBackend() {
  const script = [
    "$ErrorActionPreference = 'Stop'",
    "$items = Get-CimInstance Win32_Process -Filter \"Name='codex.exe'\" | Where-Object {",
    '  $parent = Get-CimInstance Win32_Process -Filter "ProcessId=$($_.ParentProcessId)"',
    "  $_.CommandLine -like '*features.code_mode_host=true*' -and",
    "  $_.CommandLine -like '*app-server*' -and",
    "  $_.CommandLine -like '*--analytics-default-enabled*' -and",
    "  $parent.Name -eq 'ChatGPT.exe'",
    '} | Select-Object ProcessId, ParentProcessId, ExecutablePath, CommandLine',
    'ConvertTo-Json -InputObject @($items) -Compress',
  ].join('\n');
  const output = await runPowerShell(script);
  const candidates = output ? JSON.parse(output) : [];
  if (candidates.length !== 1) {
    throw new Error(candidates.length
      ? '检测到多个 ChatGPT Codex 后台，为避免结束错误进程，已取消强制删除。'
      : '未找到持有写锁的 ChatGPT Codex 后台。请重启 ChatGPT 后再删除。');
  }
  const candidate = candidates[0];
  const pid = Number(candidate.ProcessId);
  if (!Number.isSafeInteger(pid) || pid <= 0) throw new Error('ChatGPT Codex 后台进程信息无效。');
  return { pid, path: candidate.ExecutablePath || '' };
}

async function refreshChatGptWindow() {
  if (MOCK_MODE) return { refreshed: true };
  const script = [
    "$ErrorActionPreference = 'Stop'",
    "$process = Get-Process -Name 'ChatGPT' | Where-Object { $_.MainWindowHandle -ne 0 } | Select-Object -First 1",
    "if ($null -eq $process) { ConvertTo-Json -InputObject @{ refreshed = $false; error = '未找到 ChatGPT 主窗口。' } -Compress; exit 0 }",
    "Add-Type -TypeDefinition @'",
    'using System; using System.Runtime.InteropServices;',
    'public static class ChatGptWindowRefresh {',
    '  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);',
    '  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int command);',
    '  [DllImport("user32.dll")] public static extern void keybd_event(byte key, byte scan, uint flags, UIntPtr extra);',
    '}',
    "[void][ChatGptWindowRefresh]::ShowWindow($process.MainWindowHandle, 9)",
    "[void][ChatGptWindowRefresh]::SetForegroundWindow($process.MainWindowHandle)",
    'Start-Sleep -Milliseconds 120',
    '[ChatGptWindowRefresh]::keybd_event(0x11, 0, 0, [UIntPtr]::Zero)',
    '[ChatGptWindowRefresh]::keybd_event(0x52, 0, 0, [UIntPtr]::Zero)',
    '[ChatGptWindowRefresh]::keybd_event(0x52, 0, 2, [UIntPtr]::Zero)',
    '[ChatGptWindowRefresh]::keybd_event(0x11, 0, 2, [UIntPtr]::Zero)',
    'ConvertTo-Json -InputObject @{ refreshed = $true } -Compress',
  ].join('\n');
  const output = await runPowerShell(script);
  const result = output ? JSON.parse(output) : {};
  if (!result.refreshed) throw new Error(result.error || '无法刷新 ChatGPT 主窗口。');
  return result;
}

async function waitForProcessExit(pid) {
  for (let attempt = 0; attempt < 50; attempt++) {
    try {
      process.kill(pid, 0);
    } catch (error) {
      if (error.code === 'ESRCH') return;
      throw error;
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error('ChatGPT Codex 后台未在限定时间内退出。');
}

async function forceDeleteThreads(ids) {
  const uniqueIds = [...new Set(ids)];
  const current = await listThreads();
  const allowed = new Set(current.map((thread) => thread.id));
  const invalid = uniqueIds.filter((id) => !allowed.has(id));
  if (invalid.length) throw new Error('选择中包含已经不存在的任务，请刷新后重试。');
  if (MOCK_MODE) return { ...(await deleteThreads(uniqueIds)), backendRestarted: true };

  const backend = await findChatGptBackend();
  process.kill(backend.pid);
  await waitForProcessExit(backend.pid);

  const result = await deleteValidatedThreads(uniqueIds);
  return { ...result, backendRestarted: true };
}

async function stopThreadActivity(ids) {
  const uniqueIds = [...new Set(ids)];
  const current = await listThreads();
  const allowed = new Set(current.map((thread) => thread.id));
  const invalid = uniqueIds.filter((id) => !allowed.has(id));
  if (invalid.length) throw new Error('选择中包含已经不存在的任务，请刷新后重试。');

  if (MOCK_MODE) {
    return {
      stopped: uniqueIds.map((id) => ({ id, interruptedTurns: 1, unsubscribeStatus: 'unsubscribed', changed: true })),
      failed: [],
      threads: await listThreads(),
    };
  }

  const stopped = [];
  const failed = [];
  for (const id of uniqueIds) {
    try {
      const result = await client.request('thread/read', { threadId: id, includeTurns: true });
      const activeTurns = (result.thread?.turns || []).filter((turn) => turn.status === 'inProgress');
      for (const turn of activeTurns) {
        await client.request('turn/interrupt', { threadId: id, turnId: turn.id });
      }
      const unsubscribe = await client.request('thread/unsubscribe', { threadId: id });
      stopped.push({
        id,
        interruptedTurns: activeTurns.length,
        unsubscribeStatus: unsubscribe.status,
        changed: activeTurns.length > 0,
      });
    } catch (error) {
      failed.push({ id, message: error.message });
    }
  }

  return { stopped, failed, threads: await listThreads() };
}

function sendJson(response, status, payload) {
  const body = JSON.stringify(payload);
  response.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'",
  });
  response.end(body);
}

async function readBody(request) {
  let body = '';
  for await (const chunk of request) {
    body += chunk;
    if (body.length > 1024 * 1024) throw new Error('请求内容过大。');
  }
  return body ? JSON.parse(body) : {};
}

function serveStatic(response, pathname) {
  const relative = pathname === '/' ? 'index.html' : pathname.slice(1);
  const filePath = path.resolve(PUBLIC_ROOT, relative);
  if (!filePath.startsWith(`${PUBLIC_ROOT}${path.sep}`) && filePath !== path.join(PUBLIC_ROOT, 'index.html')) {
    response.writeHead(403).end();
    return;
  }
  if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
    response.writeHead(404).end('Not found');
    return;
  }
  response.writeHead(200, {
    'Content-Type': MIME_TYPES[path.extname(filePath)] || 'application/octet-stream',
    'Cache-Control': 'no-cache',
    'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': "default-src 'self'; img-src 'self'; style-src 'self'; script-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
  });
  fs.createReadStream(filePath).pipe(response);
}

const server = http.createServer(async (request, response) => {
  const url = new URL(request.url, `http://${HOST}`);
  try {
    if (request.method === 'GET' && url.pathname === '/api/threads') {
      sendJson(response, 200, { ...(await getWorkspace()), mock: MOCK_MODE });
      return;
    }
    if (request.method === 'POST' && ['/api/project/assign', '/api/projects/merge', '/api/projects/split', '/api/memory-share', '/api/memory-share/delete'].includes(url.pathname)) {
      const expectedOrigin = `http://${HOST}:${server.address().port}`;
      const origin = request.headers.origin;
      if (origin && origin !== expectedOrigin) {
        sendJson(response, 403, { error: '拒绝来自其他网页的请求。' });
        return;
      }
      if (!String(request.headers['content-type'] || '').toLowerCase().startsWith('application/json')) {
        sendJson(response, 415, { error: '只接受 JSON 请求。' });
        return;
      }
      const payload = await readBody(request);
      let result;
      if (url.pathname === '/api/project/assign') {
        if (!Array.isArray(payload.ids) || payload.ids.length === 0 || payload.ids.length > 500) throw new Error('请选择 1 至 500 条任务。');
        result = await assignThreads(payload.ids, payload.projectId || null, payload.projectName || null);
      } else if (url.pathname === '/api/projects/merge') {
        result = await mergeProjects(payload.projectIds, payload.name);
      } else if (url.pathname === '/api/projects/split') {
        result = await splitProject(payload.projectId, payload.groups);
      } else if (url.pathname === '/api/memory-share/delete') {
        result = await removeSharedMemory(payload.id);
      } else {
        result = await saveSharedMemory(payload);
      }
      sendJson(response, 200, result);
      return;
    }
    if (request.method === 'POST' && url.pathname === '/api/delete') {
      const expectedOrigin = `http://${HOST}:${server.address().port}`;
      const origin = request.headers.origin;
      if (origin && origin !== expectedOrigin) {
        sendJson(response, 403, { error: '拒绝来自其他网页的请求。' });
        return;
      }
      if (!String(request.headers['content-type'] || '').toLowerCase().startsWith('application/json')) {
        sendJson(response, 415, { error: '只接受 JSON 请求。' });
        return;
      }
      const payload = await readBody(request);
      if (!Array.isArray(payload.ids) || payload.ids.length === 0 || payload.ids.length > 500) {
        sendJson(response, 400, { error: '请选择 1 至 500 条任务。' });
        return;
      }
      if (payload.ids.some((id) => typeof id !== 'string' || !/^[0-9a-f-]{36}$/i.test(id))) {
        sendJson(response, 400, { error: '任务 ID 格式无效。' });
        return;
      }
      sendJson(response, 200, await deleteThreads(payload.ids));
      return;
    }
    if (request.method === 'POST' && url.pathname === '/api/stop') {
      const expectedOrigin = `http://${HOST}:${server.address().port}`;
      const origin = request.headers.origin;
      if (origin && origin !== expectedOrigin) {
        sendJson(response, 403, { error: '拒绝来自其他网页的请求。' });
        return;
      }
      if (!String(request.headers['content-type'] || '').toLowerCase().startsWith('application/json')) {
        sendJson(response, 415, { error: '只接受 JSON 请求。' });
        return;
      }
      const payload = await readBody(request);
      if (!Array.isArray(payload.ids) || payload.ids.length === 0 || payload.ids.length > 500) {
        sendJson(response, 400, { error: '请选择 1 至 500 条任务。' });
        return;
      }
      if (payload.ids.some((id) => typeof id !== 'string' || !/^[0-9a-f-]{36}$/i.test(id))) {
        sendJson(response, 400, { error: '任务 ID 格式无效。' });
        return;
      }
      sendJson(response, 200, await stopThreadActivity(payload.ids));
      return;
    }
    if (request.method === 'POST' && url.pathname === '/api/force-delete') {
      const expectedOrigin = `http://${HOST}:${server.address().port}`;
      const origin = request.headers.origin;
      if (origin && origin !== expectedOrigin) {
        sendJson(response, 403, { error: '拒绝来自其他网页的请求。' });
        return;
      }
      if (!String(request.headers['content-type'] || '').toLowerCase().startsWith('application/json')) {
        sendJson(response, 415, { error: '只接受 JSON 请求。' });
        return;
      }
      const payload = await readBody(request);
      if (!Array.isArray(payload.ids) || payload.ids.length === 0 || payload.ids.length > 500) {
        sendJson(response, 400, { error: '请选择 1 至 500 条任务。' });
        return;
      }
      if (payload.ids.some((id) => typeof id !== 'string' || !/^[0-9a-f-]{36}$/i.test(id))) {
        sendJson(response, 400, { error: '任务 ID 格式无效。' });
        return;
      }
      sendJson(response, 200, await forceDeleteThreads(payload.ids));
      return;
    }
    if (request.method === 'POST' && url.pathname === '/api/refresh-chatgpt') {
      const expectedOrigin = `http://${HOST}:${server.address().port}`;
      const origin = request.headers.origin;
      if (origin && origin !== expectedOrigin) {
        sendJson(response, 403, { error: '拒绝来自其他网页的请求。' });
        return;
      }
      if (!String(request.headers['content-type'] || '').toLowerCase().startsWith('application/json')) {
        sendJson(response, 415, { error: '只接受 JSON 请求。' });
        return;
      }
      await readBody(request);
      sendJson(response, 200, await refreshChatGptWindow());
      return;
    }
    if (request.method === 'GET') {
      serveStatic(response, url.pathname);
      return;
    }
    response.writeHead(405).end();
  } catch (error) {
    sendJson(response, 500, { error: error.message || '本地服务发生错误。' });
  }
});

function listen(port) {
  server.once('error', (error) => {
    if (error.code === 'EADDRINUSE' && port < START_PORT + 20) {
      setImmediate(() => listen(port + 1));
      return;
    }
    console.error(error);
    process.exitCode = 1;
  });
  server.listen(port, HOST, () => {
    const url = `http://${HOST}:${port}`;
    console.log(`对话记录管理器已启动：${url}`);
    if (process.env.NO_OPEN !== '1') {
      spawn('cmd.exe', ['/d', '/s', '/c', 'start', '', url], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
    }
  });
}

process.on('SIGINT', () => {
  client?.close();
  server.close(() => process.exit(0));
});
process.on('exit', () => client?.close());
listen(START_PORT);

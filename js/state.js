/**
 * VICEM 3D Operational Hub — Central Reactive Store
 */

import { DEFAULT_SETTINGS, DEFAULT_SHIFTS, DEFAULT_Z_FILES, STORAGE_KEYS, isTaskOverdue } from './config.js';

function readJsonStorage(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

export const state = {
  authenticated: false,
  demoMode: false,
  apiUrl: localStorage.getItem(STORAGE_KEYS.API_URL) || '',
  token: '',
  user: null,
  theme: localStorage.getItem(STORAGE_KEYS.THEME) === 'light' ? 'light' : 'dark',
  settings: { ...DEFAULT_SETTINGS, ...readJsonStorage(STORAGE_KEYS.SETTINGS, {}) },

  shifts: [...DEFAULT_SHIFTS],
  nodes: [],
  tasks: [],
  zFiles: [...DEFAULT_Z_FILES],
  kpiItems: [],
  meta: {
    geminiConfigured: false,
    shift3MailDefaults: { to: '', cc: '' }
  },

  selectedNodeId: null,
  kanbanFilterNode: 'all',
  kanbanFilterStatus: 'all',
  kanbanFilterSource: 'all',
  kanbanSearch: ''
};

const listeners = new Set();

export function subscribe(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function emit(topic = 'all') {
  listeners.forEach((fn) => {
    try {
      fn(topic, state);
    } catch (err) {
      console.error('State listener error:', err);
    }
  });
}

export function saveTheme(theme) {
  state.theme = theme === 'light' ? 'light' : 'dark';
  localStorage.setItem(STORAGE_KEYS.THEME, state.theme);
  document.documentElement.setAttribute('data-theme', state.theme);
  emit('theme');
}

export function saveSettings(partial) {
  state.settings = { ...state.settings, ...partial };
  localStorage.setItem(STORAGE_KEYS.SETTINGS, JSON.stringify(state.settings));
  emit('settings');
}

export function saveApiUrl(url) {
  state.apiUrl = String(url || '').trim();
  if (state.apiUrl) localStorage.setItem(STORAGE_KEYS.API_URL, state.apiUrl);
  else localStorage.removeItem(STORAGE_KEYS.API_URL);
}

export function saveSession(token, user) {
  state.token = token;
  state.user = user;
  state.authenticated = Boolean(token);
  if (token) {
    sessionStorage.setItem(STORAGE_KEYS.SESSION, JSON.stringify({ token, user }));
  } else {
    sessionStorage.removeItem(STORAGE_KEYS.SESSION);
  }
}

export function loadSavedSession() {
  try {
    const raw = sessionStorage.getItem(STORAGE_KEYS.SESSION);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return parsed && parsed.token ? parsed : null;
  } catch {
    return null;
  }
}

export function clearSession() {
  state.authenticated = false;
  state.demoMode = false;
  state.token = '';
  state.user = null;
  state.tasks = [];
  state.kpiItems = [];
  state.selectedNodeId = null;
  sessionStorage.removeItem(STORAGE_KEYS.SESSION);
  emit('auth');
}

export function getNodeById(nodeId) {
  return state.nodes.find((n) => n.id === nodeId) || null;
}

export function getNodeStats(nodeId) {
  const list = state.tasks.filter((t) => t.nodeId === nodeId);
  const done = list.filter((t) => t.status === 'done').length;
  const inProgress = list.filter((t) => t.status === 'in_progress').length;
  const todo = list.filter((t) => t.status === 'todo').length;
  const overdue = list.filter((t) => isTaskOverdue(t)).length;
  return {
    total: list.length,
    done,
    inProgress,
    todo,
    overdue,
    ratioText: `${done}/${list.length}`,
    percent: list.length ? Math.round((done / list.length) * 100) : 0
  };
}

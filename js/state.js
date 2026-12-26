/**
 * VICEM 3D Operational Hub — Central Reactive Store
 */

import { DEFAULT_AI_SKILLS, DEFAULT_SETTINGS, DEFAULT_SHIFTS, DEFAULT_TELEMETRY, DEFAULT_Z_FILES, STORAGE_KEYS, isTaskOverdue } from './config.js?v=20261226c';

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
  telemetry: JSON.parse(JSON.stringify(DEFAULT_TELEMETRY)),
  kpiItems: [],
  aiSkills: readJsonStorage(STORAGE_KEYS.AI_SKILLS, null) || DEFAULT_AI_SKILLS.map((s) => ({ ...s })),
  chatSessions: readJsonStorage(STORAGE_KEYS.CHAT_SESSIONS, []),
  geminiModel: localStorage.getItem(STORAGE_KEYS.GEMINI_MODEL) || 'gemini-3.5-flash-lite',
  meta: {
    geminiConfigured: false,
    shift3MailDefaults: { to: '', cc: '' }
  },
  remoteBridge: {
    url: '',
    token: ''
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

const GLASS_STORAGE_KEY = 'app_glass_settings_v1';

export function applyGlassSettings({ frost, shine, tint, persist = true } = {}) {
  const root = document.documentElement;
  const f = Math.max(0, Math.min(1, Number(frost ?? state.settings.glassFrost ?? DEFAULT_SETTINGS.glassFrost)));
  const s = Math.max(0, Math.min(1, Number(shine ?? state.settings.glassShine ?? DEFAULT_SETTINGS.glassShine)));
  const allowedTints = ['auto', 'crystal', 'ice', 'smoke', 'navy'];
  const rawTint = tint ?? state.settings.glassTint ?? DEFAULT_SETTINGS.glassTint;
  const validTint = allowedTints.includes(rawTint) ? rawTint : 'auto';

  state.settings.glassFrost = f;
  state.settings.glassShine = s;
  state.settings.glassTint = validTint;

  root.style.setProperty('--glass-frost', f.toFixed(2));
  root.style.setProperty('--glass-shine', s.toFixed(2));
  root.setAttribute('data-glass-tint', validTint);

  if (persist) {
    try {
      localStorage.setItem(GLASS_STORAGE_KEY, JSON.stringify({ frost: f, shine: s, tint: validTint }));
    } catch {}
  }
}

export function restoreGlassSettings() {
  try {
    const raw = localStorage.getItem(GLASS_STORAGE_KEY);
    if (raw) {
      const saved = JSON.parse(raw);
      if (saved && typeof saved === 'object') {
        applyGlassSettings({ ...saved, persist: false });
        return;
      }
    }
  } catch {}
  applyGlassSettings({ persist: false });
}

export function saveSettings(partial) {
  state.settings = { ...state.settings, ...partial };
  localStorage.setItem(STORAGE_KEYS.SETTINGS, JSON.stringify(state.settings));
  if ('glassFrost' in partial || 'glassShine' in partial || 'glassTint' in partial) {
    applyGlassSettings({
      frost: state.settings.glassFrost,
      shine: state.settings.glassShine,
      tint: state.settings.glassTint,
      persist: true
    });
  }
  emit('settings');
}

export function saveAiSkills(skills) {
  state.aiSkills = Array.isArray(skills) ? skills : [];
  localStorage.setItem(STORAGE_KEYS.AI_SKILLS, JSON.stringify(state.aiSkills));
  emit('skills');
}

export function getSkillById(skillId) {
  return state.aiSkills.find((s) => s.id === skillId) || state.aiSkills[0] || null;
}

export function saveChatSessions(sessions) {
  state.chatSessions = Array.isArray(sessions) ? sessions.slice(0, 60) : [];
  localStorage.setItem(STORAGE_KEYS.CHAT_SESSIONS, JSON.stringify(state.chatSessions));
}

export function saveGeminiModel(modelId) {
  state.geminiModel = String(modelId || 'gemini-3.5-flash-lite').trim();
  localStorage.setItem(STORAGE_KEYS.GEMINI_MODEL, state.geminiModel);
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

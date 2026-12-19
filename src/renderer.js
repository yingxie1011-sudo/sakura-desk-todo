const api = window.desktop || {
  isDesktop: false,
  async load() {
    try {
      const raw = localStorage.getItem('sakura-todo-state');
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  },
  async save(state) {
    localStorage.setItem('sakura-todo-state', JSON.stringify(state));
    return state;
  },
  nudge() {},
  async collapse() {},
  async close() {
    document.body.classList.add('is-closed');
  },
  async exportTodos(payload) {
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = '小樱待办.json';
    link.click();
    URL.revokeObjectURL(link.href);
    return { ok: true };
  },
  async importTodos() {
    return { ok: false, browser: true };
  },
};

const WEEKS = '日一二三四五六';
const POSE_DIR = '../assets/poses/';
const POSES = {
  idle: `${POSE_DIR}idle.png`,
  wink: `${POSE_DIR}wink.png`,
  laugh: `${POSE_DIR}laugh.png`,
  heart: `${POSE_DIR}heart.png`,
  cheer: `${POSE_DIR}cheer.png`,
  eat: `${POSE_DIR}eat.png`,
  pout: `${POSE_DIR}pout.png`,
  full: `${POSE_DIR}full.png`,
};
const POSE_LABELS = {
  idle: '平常',
  wink: '眨眼',
  laugh: '大笑',
  heart: '比心',
  cheer: '加油',
  eat: '吃蛋糕',
  pout: '生气',
};
const CAROUSEL_POSES = ['idle', 'wink', 'laugh', 'heart', 'eat'];
const CLICK_POSES = ['wink', 'laugh', 'heart', 'cheer', 'eat', 'pout'];
const LOOKS = {
  sakura: {
    name: '小樱',
    src: POSES.idle,
    skins: { pink: '樱花粉' },
  },
};
const $ = (id) => document.getElementById(id);

const els = {
  clock: $('clock'),
  date: $('date'),
  bubbleLine: $('bubbleLine'),
  bubbleSub: $('bubbleSub'),
  progressCount: $('progressCount'),
  progressPct: $('progressPct'),
  barFill: $('barFill'),
  list: $('list'),
  composer: $('composer'),
  draft: $('draft'),
  settings: $('settings'),
  backdrop: $('backdrop'),
  offTime: $('offTime'),
  launchToggle: $('launchToggle'),
  pinToggle: $('pinToggle'),
  carouselToggle: $('carouselToggle'),
  poseSelect: $('poseSelect'),
  settingsNote: $('settingsNote'),
  btnSettings: $('btnSettings'),
  btnExport: $('btnExport'),
  btnImport: $('btnImport'),
  importFile: $('importFile'),
  mascot: document.querySelector('.mascot'),
  dragFace: $('dragFace'),
  cardTop: $('cardTop'),
};

let state = defaultState();
let tab = 'todo';
let lastLine = '';
let flashUntil = 0;
let flashText = '';
let collapsed = false;
let prevPending = 0;
let currentPose = 'idle';
let poseBusy = false;
let carouselTimer = 0;
let holdTimer = 0;
let clickBag = [];

function defaultState() {
  return {
    todos: [],
    habits: [],
    settings: {
      offHour: 18,
      offMinute: 0,
      launchAtLogin: true,
      alwaysOnTop: false,
      appearance: {
        character: 'sakura',
        skin: 'pink',
        carousel: true,
        pinnedPose: 'idle',
      },
    },
  };
}

function pad(n) {
  return String(n).padStart(2, '0');
}

function uid() {
  return Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
}

function dayKey(date) {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function prevKey(key) {
  const [y, m, d] = key.split('-').map(Number);
  const date = new Date(y, m - 1, d - 1);
  return dayKey(date);
}

function streakOf(days, today) {
  const set = new Set(days);
  let cursor = today;
  if (!set.has(cursor)) {
    cursor = prevKey(cursor);
    if (!set.has(cursor)) return 0;
  }
  let count = 0;
  while (set.has(cursor)) {
    count += 1;
    cursor = prevKey(cursor);
  }
  return count;
}

function hydrate(raw) {
  const base = defaultState();
  if (!raw || typeof raw !== 'object') return base;
  const settings = { ...base.settings, ...(raw.settings || {}) };
  settings.offHour = clamp(settings.offHour, 0, 23, 18);
  settings.offMinute = clamp(settings.offMinute, 0, 59, 0);
  settings.launchAtLogin = settings.launchAtLogin !== false;
  settings.alwaysOnTop = !!settings.alwaysOnTop;
  settings.appearance = normalizeLook(settings.appearance);
  return {
    todos: Array.isArray(raw.todos) ? raw.todos : [],
    habits: Array.isArray(raw.habits) ? raw.habits : [],
    settings,
  };
}

function normalizeLook(raw) {
  const look = raw && typeof raw === 'object' ? raw : {};
  const character = LOOKS[look.character] ? look.character : 'sakura';
  const skins = LOOKS[character].skins;
  const skin = skins[look.skin] ? look.skin : Object.keys(skins)[0];
  const pinnedPose = POSES[look.pinnedPose] ? look.pinnedPose : 'idle';
  return {
    character,
    skin,
    carousel: look.carousel !== false,
    pinnedPose,
  };
}

function preloadPoses() {
  Object.values(POSES).forEach((src) => {
    const img = new Image();
    img.src = src;
  });
}

function applyLook() {
  const look = normalizeLook(state.settings.appearance);
  els.mascot.alt = LOOKS[look.character].name;
  if (look.carousel) showPose(currentPose || 'idle', { fade: false });
  else showPose(look.pinnedPose, { fade: false });
  syncPetLoop();
}

function showPose(id, { fade = true } = {}) {
  const next = POSES[id] ? id : 'idle';
  if (els.mascot.dataset.pose === next && els.mascot.getAttribute('src') === POSES[next]) {
    currentPose = next;
    return;
  }
  const apply = () => {
    els.mascot.src = POSES[next];
    els.mascot.dataset.pose = next;
    currentPose = next;
    document.body.classList.toggle('pose-full', next === 'full');
    els.mascot.classList.remove('fading');
  };
  if (!fade) {
    apply();
    return;
  }
  els.mascot.classList.add('fading');
  window.setTimeout(apply, 140);
}

function stopPetTimers() {
  window.clearInterval(carouselTimer);
  window.clearTimeout(holdTimer);
  carouselTimer = 0;
  holdTimer = 0;
}

function syncPetLoop() {
  stopPetTimers();
  const look = normalizeLook(state.settings.appearance);
  state.settings.appearance = look;
  if (!look.carousel || collapsed || poseBusy) return;
  carouselTimer = window.setInterval(() => {
    if (poseBusy || collapsed) return;
    const pool = CAROUSEL_POSES.filter((id) => id !== currentPose);
    const next = pool[Math.floor(Math.random() * pool.length)] || 'idle';
    showPose(next);
  }, 4800);
}

function holdPose(id, ms, after) {
  poseBusy = true;
  stopPetTimers();
  showPose(id);
  window.clearTimeout(holdTimer);
  holdTimer = window.setTimeout(() => {
    poseBusy = false;
    const look = normalizeLook(state.settings.appearance);
    if (!look.carousel) showPose(look.pinnedPose);
    syncPetLoop();
    if (after) after();
  }, ms);
}

function nextClickPose() {
  if (!clickBag.length) {
    clickBag = CLICK_POSES.filter((id) => id !== currentPose);
    for (let i = clickBag.length - 1; i > 0; i -= 1) {
      const j = Math.floor(Math.random() * (i + 1));
      [clickBag[i], clickBag[j]] = [clickBag[j], clickBag[i]];
    }
  }
  return clickBag.shift() || 'wink';
}

function playPetClick() {
  if (collapsed) return;
  holdPose(nextClickPose(), 2600);
}

function celebratePet() {
  holdPose('cheer', 2800);
}

function clamp(value, min, max, fallback) {
  const n = Number(value);
  return Number.isInteger(n) && n >= min && n <= max ? n : fallback;
}

function persist() {
  api.save({
    todos: state.todos,
    habits: state.habits,
    settings: state.settings,
  });
}

function counts() {
  const total = state.todos.length;
  const done = state.todos.filter((item) => item.done).length;
  return { total, done, pending: total - done };
}

function remainText(now) {
  const target = new Date(now);
  target.setHours(state.settings.offHour, state.settings.offMinute, 0, 0);
  const diff = target - now;
  if (diff < 0) return null;
  const seconds = Math.floor(diff / 1000);
  const hh = Math.floor(seconds / 3600);
  const mm = Math.floor((seconds % 3600) / 60);
  const ss = seconds % 60;
  return `${pad(hh)}:${pad(mm)}:${pad(ss)}`;
}

function bubbleCopy(now) {
  const remain = remainText(now);
  if (Date.now() < flashUntil) {
    return { line: flashText, sub: remain ? `离下班还有 ${remain}` : '已经下班啦' };
  }
  const { total, done, pending } = counts();
  const ratio = total === 0 ? 0 : done / total;
  const after = !remain;
  if (total === 0) {
    return { line: '今天想先做哪一件？', sub: after ? '已经下班啦' : `离下班还有 ${remain}` };
  }
  if (pending === 0 && after) return { line: '今天辛苦啦，去休息吧', sub: '今天的待办都完成了' };
  if (pending === 0) return { line: '全部完成，今天辛苦啦', sub: `离下班还有 ${remain}` };
  if (after) return { line: '到点啦，剩下的明天再慢慢来', sub: `还有 ${pending} 件没收尾` };
  if (ratio < 0.34) return { line: '别慌，一件一件来', sub: `离下班还有 ${remain}` };
  if (ratio < 0.67) return { line: '已经很有感觉了', sub: `离下班还有 ${remain}` };
  return { line: '就差最后一点点了', sub: `离下班还有 ${remain}` };
}

function updateClock(now) {
  els.clock.textContent = `${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}`;
  els.date.textContent = `${pad(now.getMonth() + 1)}月${pad(now.getDate())}日 星期${WEEKS[now.getDay()]}`;
  const copy = bubbleCopy(now);
  if (copy.line !== lastLine) {
    els.bubbleLine.textContent = copy.line;
    els.bubbleLine.classList.remove('swap');
    void els.bubbleLine.offsetWidth;
    els.bubbleLine.classList.add('swap');
    lastLine = copy.line;
  }
  els.bubbleSub.textContent = copy.sub;
}

function renderProgress() {
  const { total, done, pending } = counts();
  const pct = total === 0 ? 0 : Math.round((done / total) * 100);
  els.progressCount.textContent = `${done}/${total}`;
  els.progressPct.textContent = `${pct}%`;
  els.barFill.style.width = `${pct}%`;
  if (pending === 0 && total > 0 && prevPending > 0) {
    els.mascot.classList.remove('celebrate');
    void els.mascot.offsetWidth;
    els.mascot.classList.add('celebrate');
  }
  prevPending = pending;
}

function visibleItems() {
  if (tab === 'habit') return state.habits;
  if (tab === 'done') {
    return state.todos.filter((item) => item.done).sort((a, b) => (b.doneAt || 0) - (a.doneAt || 0));
  }
  return state.todos.filter((item) => !item.done);
}

function dayLabel(key) {
  if (key === 'unknown') return '更早';
  const today = dayKey(new Date());
  if (key === today) return '今天';
  if (key === prevKey(today)) return '昨天';
  const [year, month, day] = key.split('-').map(Number);
  if (year === new Date().getFullYear()) return `${month}月${day}日`;
  return `${year}年${month}月${day}日`;
}

function doneGroups(items) {
  const groups = [];
  const map = new Map();
  items.forEach((item) => {
    const key = item.doneAt ? dayKey(new Date(item.doneAt)) : 'unknown';
    if (!map.has(key)) {
      const group = { key, items: [] };
      map.set(key, group);
      groups.push(group);
    }
    map.get(key).items.push(item);
  });
  return groups;
}

function emptyCopy() {
  if (tab === 'habit') return ['还没有习惯', '比如喝水、拉伸、早点睡'];
  if (tab === 'done') return ['完成的事情会留在这里', ''];
  return ['还没有待办', '写下一件现在能做的小事'];
}

function renderList() {
  const items = visibleItems();
  els.list.replaceChildren();
  if (!items.length) {
    const empty = document.createElement('div');
    empty.className = 'empty';
    emptyCopy().forEach((line) => {
      if (!line) return;
      const p = document.createElement('div');
      p.textContent = line;
      empty.append(p);
    });
    els.list.append(empty);
    return;
  }
  if (tab === 'done') {
    doneGroups(items).forEach((group) => {
      const head = document.createElement('div');
      head.className = 'day-head';
      head.textContent = dayLabel(group.key);
      els.list.append(head);
      group.items.forEach((item) => els.list.append(buildRow(item)));
    });
    return;
  }
  items.forEach((item) => els.list.append(buildRow(item)));
}

function buildRow(item) {
  const today = dayKey(new Date());
  const row = document.createElement('div');
  row.className = 'row';
  const check = document.createElement('button');
  check.type = 'button';
  check.className = 'check';
  check.innerHTML = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3.4 8.3 6.4 11.2 12.6 4.8" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  const title = document.createElement('div');
  title.className = 'title';
  title.title = '单击可以修改';
  const text = document.createElement('span');
  text.className = 'title-text';
  text.textContent = item.title;
  const fit = document.createElement('span');
  fit.className = 'title-fit';
  fit.append(text);
  if (tab !== 'habit') fit.append(strikeLine());
  title.append(fit);
  const del = document.createElement('button');
  del.type = 'button';
  del.className = 'del';
  del.innerHTML = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4.3 4.3 11.7 11.7M11.7 4.3 4.3 11.7" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linecap="round"/></svg>';
  del.setAttribute('aria-label', '删除');

  if (tab === 'habit') {
    const on = item.days.includes(today);
    check.classList.toggle('on', on);
    check.setAttribute('aria-label', on ? '取消今天的打卡' : '今天打卡');
    check.addEventListener('click', () => toggleHabit(item, row));
    const streak = streakOf(item.days, today);
    const badge = document.createElement('span');
    badge.className = 'streak' + (on ? '' : ' cold');
    badge.textContent = streak > 0 ? `连续 ${streak} 天` : '还没打卡';
    row.append(check, title, badge, del);
  } else {
    const on = !!item.done;
    check.classList.toggle('on', on);
    check.setAttribute('aria-label', on ? '标为未完成' : '完成');
    title.classList.toggle('done', on);
    check.addEventListener('click', () => toggleTodo(item, row));
    row.append(check, title, del);
    if (tab === 'todo') bindReorder(row, item);
  }

  title.addEventListener('click', (event) => beginEdit(row, item, event));
  del.addEventListener('click', () => removeItem(item, row));
  return row;
}

function movePending(fromId, toId, above) {
  const pending = state.todos.filter((todo) => !todo.done);
  const from = pending.findIndex((todo) => todo.id === fromId);
  if (from < 0) return;
  const [moved] = pending.splice(from, 1);
  let index = pending.findIndex((todo) => todo.id === toId);
  if (index < 0) return;
  if (!above) index += 1;
  pending.splice(index, 0, moved);
  let cursor = 0;
  state.todos = state.todos.map((todo) => (todo.done ? todo : pending[cursor++]));
  persist();
  renderList();
}

function bindReorder(row, item) {
  row.draggable = true;
  row.addEventListener('dragstart', (event) => {
    if (event.target.closest('.check, .del, .edit')) {
      event.preventDefault();
      return;
    }
    row.classList.add('dragging');
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData('text/plain', item.id);
  });
  row.addEventListener('dragend', () => {
    row.classList.remove('dragging');
    els.list.querySelectorAll('.row').forEach((el) => el.classList.remove('drop-above', 'drop-below'));
  });
  row.addEventListener('dragover', (event) => {
    const fromId = event.dataTransfer.getData('text/plain');
    if (fromId && fromId === item.id) return;
    event.preventDefault();
    const rect = row.getBoundingClientRect();
    const above = event.clientY < rect.top + rect.height / 2;
    row.classList.toggle('drop-above', above);
    row.classList.toggle('drop-below', !above);
  });
  row.addEventListener('dragleave', () => row.classList.remove('drop-above', 'drop-below'));
  row.addEventListener('drop', (event) => {
    event.preventDefault();
    const fromId = event.dataTransfer.getData('text/plain');
    if (!fromId || fromId === item.id) return;
    movePending(fromId, item.id, row.classList.contains('drop-above'));
  });
}

function renderChrome() {
  document.querySelectorAll('.tab').forEach((button) => {
    const on = button.dataset.tab === tab;
    button.classList.toggle('active', on);
    button.setAttribute('aria-selected', on ? 'true' : 'false');
  });
  const habit = tab === 'habit';
  els.composer.hidden = tab === 'done';
  els.draft.placeholder = habit ? '新增打卡' : '新增待办';
  els.draft.setAttribute('aria-label', habit ? '新增打卡' : '新增待办');
  renderProgress();
  renderList();
}

function flash(text) {
  flashText = text;
  flashUntil = Date.now() + 2200;
  updateClock(new Date());
}

function strikeLine() {
  const line = document.createElement('span');
  line.className = 'strike';
  line.setAttribute('aria-hidden', 'true');
  return line;
}

function burst(row) {
  const card = row.closest('.card') || row.parentElement;
  const check = row.querySelector('.check') || row;
  const checkRect = check.getBoundingClientRect();
  const cardRect = card.getBoundingClientRect();
  const layer = document.createElement('div');
  layer.className = 'confetti';
  layer.style.left = `${checkRect.left - cardRect.left + checkRect.width / 2}px`;
  layer.style.top = `${checkRect.top - cardRect.top + checkRect.height / 2}px`;
  const pop = document.createElement('span');
  pop.className = 'confetti-pop';
  layer.append(pop);
  const colors = ['#f07a9b', '#e56b90', '#ffd0dc', '#fff', '#f4a0b8', '#ffb7c9', '#fff3f6'];
  const shapes = ['dot', 'petal', 'bar', 'dot', 'petal', 'bar'];
  for (let i = 0; i < 14; i += 1) {
    const angle = (Math.PI * 2 * i) / 14 + (i % 2 ? 0.12 : -0.08);
    const dist = 34 + (i % 3) * 12;
    const bit = document.createElement('i');
    bit.className = shapes[i % shapes.length];
    bit.style.background = colors[i % colors.length];
    bit.style.setProperty('--dx', `${Math.cos(angle) * dist}px`);
    bit.style.setProperty('--dy', `${Math.sin(angle) * dist - 8}px`);
    bit.style.setProperty('--rot', `${Math.round(angle * 57.3 + (i % 2 ? 40 : -30))}deg`);
    bit.style.setProperty('--s', `${0.85 + (i % 4) * 0.18}`);
    layer.append(bit);
  }
  card.append(layer);
  window.setTimeout(() => layer.remove(), 900);
}

function toggleTodo(item, row) {
  if (row.dataset.busy) return;
  row.dataset.busy = '1';
  const willDone = !item.done;
  if (!willDone) {
    row.classList.add('leaving');
    window.setTimeout(() => {
      item.done = false;
      item.doneAt = null;
      persist();
      renderChrome();
    }, 160);
    return;
  }
  row.classList.add('striking');
  const check = row.querySelector('.check');
  if (check) check.classList.add('on');
  burst(row);
  celebratePet();
  window.setTimeout(() => row.classList.add('leaving'), 460);
  window.setTimeout(() => {
    item.done = true;
    item.doneAt = Date.now();
    flash('好耶，又完成一件！');
    persist();
    renderChrome();
  }, 640);
}

function toggleHabit(item, row) {
  if (row.dataset.busy) return;
  const today = dayKey(new Date());
  const index = item.days.indexOf(today);
  if (index >= 0) item.days.splice(index, 1);
  else {
    item.days.push(today);
    flash(`连续 ${streakOf(item.days, today)} 天啦，真厉害`);
  }
  persist();
  renderChrome();
}

function removeItem(item, row) {
  if (row.dataset.busy) return;
  row.dataset.busy = '1';
  row.classList.add('leaving');
  window.setTimeout(() => {
    if (tab === 'habit') state.habits = state.habits.filter((habit) => habit !== item);
    else state.todos = state.todos.filter((todo) => todo !== item);
    persist();
    renderChrome();
  }, 150);
}

function caretAt(title, event) {
  const text = title.textContent || '';
  const range = event && document.caretRangeFromPoint(event.clientX, event.clientY);
  if (!range || !title.contains(range.startContainer)) return text.length;
  if (range.startContainer.nodeType === Node.TEXT_NODE) return range.startOffset;
  return text.length;
}

function beginEdit(row, item, event) {
  if (row.dataset.busy || row.querySelector('.edit')) return;
  const title = row.querySelector('.title');
  if (!title) return;
  const index = Math.min(caretAt(title, event), item.title.length);
  const input = document.createElement('input');
  input.className = 'edit';
  input.value = item.title;
  input.maxLength = 80;
  input.spellcheck = false;
  title.replaceWith(input);
  input.focus();
  input.setSelectionRange(index, index);
  let closed = false;
  const finish = (save) => {
    if (closed) return;
    closed = true;
    const text = input.value.trim();
    if (save && text) item.title = text;
    persist();
    renderList();
  };
  input.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') finish(true);
    if (event.key === 'Escape') finish(false);
  });
  input.addEventListener('blur', () => finish(true));
}

function addItem(title) {
  if (tab === 'habit') {
    if (state.habits.length >= 80) {
      flash('打卡最多 80 条');
      return;
    }
    state.habits.push({ id: uid(), title, createdAt: Date.now(), days: [] });
  } else {
    if (state.todos.length >= 200) {
      flash('待办最多 200 条');
      return;
    }
    state.todos.push({ id: uid(), title, done: false, createdAt: Date.now(), doneAt: null });
    if (tab === 'done') tab = 'todo';
  }
  persist();
  renderChrome();
  updateClock(new Date());
}

function exportPayload() {
  return {
    app: 'sakura-todo',
    version: 1,
    exportedAt: new Date().toISOString(),
    todos: state.todos,
    habits: state.habits,
  };
}

function applyImported(todos, habits) {
  state.todos = Array.isArray(todos) ? todos : [];
  state.habits = Array.isArray(habits) ? habits : [];
  persist();
  renderChrome();
  updateClock(new Date());
  flash('待办已经导入');
}

async function exportTodos() {
  const result = await api.exportTodos(exportPayload());
  if (result && result.ok) flash('待办已经导出');
}

async function importTodosFromData(raw) {
  const todos = Array.isArray(raw && raw.todos) ? raw.todos : null;
  const habits = Array.isArray(raw && raw.habits) ? raw.habits : [];
  if (!todos) {
    flash('这个文件里没有待办');
    return;
  }
  if (!window.confirm('导入后会替换现在的待办和打卡，确定继续吗？')) return;
  applyImported(todos.slice(0, 200), habits.slice(0, 80));
}

async function importTodos() {
  if (api.isDesktop) {
    const result = await api.importTodos();
    if (!result || result.canceled) return;
    if (!result.ok) {
      flash(result.error || '导入失败');
      return;
    }
    await importTodosFromData(result);
    return;
  }
  els.importFile.value = '';
  els.importFile.click();
}

function fillPoseSelect() {
  if (!els.poseSelect || els.poseSelect.options.length) return;
  Object.keys(POSE_LABELS).forEach((id) => {
    const option = document.createElement('option');
    option.value = id;
    option.textContent = POSE_LABELS[id];
    els.poseSelect.append(option);
  });
}

function refreshPoseField() {
  const look = normalizeLook(state.settings.appearance);
  if (els.carouselToggle) {
    els.carouselToggle.setAttribute('aria-pressed', look.carousel ? 'true' : 'false');
  }
  if (els.poseSelect) {
    els.poseSelect.value = look.pinnedPose;
    els.poseSelect.disabled = look.carousel;
  }
}

function openSettings(open) {
  els.settings.hidden = !open;
  els.backdrop.hidden = !open;
  els.btnSettings.setAttribute('aria-expanded', open ? 'true' : 'false');
  if (!open) return;
  fillPoseSelect();
  els.offTime.value = `${pad(state.settings.offHour)}:${pad(state.settings.offMinute)}`;
  els.launchToggle.setAttribute('aria-pressed', state.settings.launchAtLogin ? 'true' : 'false');
  els.pinToggle.setAttribute('aria-pressed', state.settings.alwaysOnTop ? 'true' : 'false');
  refreshPoseField();
  els.settingsNote.hidden = !!api.isDesktop;
}

function bindDrag(el, { onClick } = {}) {
  let start = null;
  let moved = false;
  el.addEventListener('pointerdown', (event) => {
    if (event.button !== 0) return;
    if (event.target.closest('button, input, a, .no-drag')) return;
    start = { x: event.screenX, y: event.screenY, px: event.screenX, py: event.screenY };
    moved = false;
    el.setPointerCapture(event.pointerId);
  });
  el.addEventListener('pointermove', (event) => {
    if (!start) return;
    if (Math.abs(event.screenX - start.x) > 3 || Math.abs(event.screenY - start.y) > 3) moved = true;
    if (!moved) return;
    api.nudge(event.screenX - start.px, event.screenY - start.py);
    start.px = event.screenX;
    start.py = event.screenY;
  });
  const finish = () => {
    if (start && !moved && onClick) onClick();
    start = null;
  };
  el.addEventListener('pointerup', finish);
  el.addEventListener('pointercancel', () => {
    start = null;
  });
}

function bind() {
  document.querySelectorAll('.tab').forEach((button) => {
    button.addEventListener('click', () => {
      tab = button.dataset.tab;
      renderChrome();
    });
  });

  els.composer.addEventListener('submit', (event) => {
    event.preventDefault();
    const title = els.draft.value.trim();
    if (!title) {
      els.draft.classList.remove('shake');
      void els.draft.offsetWidth;
      els.draft.classList.add('shake');
      els.draft.focus();
      return;
    }
    if (tab === 'habit' && state.habits.length >= 80) {
      flash('打卡最多 80 条');
      return;
    }
    if (tab !== 'habit' && state.todos.length >= 200) {
      flash('待办最多 200 条');
      return;
    }
    els.draft.value = '';
    addItem(title);
  });

  $('btnMin').addEventListener('click', () => setCollapsed(true));
  $('btnClose').addEventListener('click', () => api.close());
  els.btnSettings.addEventListener('click', () => openSettings(els.settings.hidden));
  els.backdrop.addEventListener('click', () => openSettings(false));

  els.offTime.addEventListener('change', () => {
    const match = /^(\d{2}):(\d{2})$/.exec(els.offTime.value);
    if (!match) return;
    state.settings.offHour = Number(match[1]);
    state.settings.offMinute = Number(match[2]);
    persist();
    updateClock(new Date());
  });

  els.launchToggle.addEventListener('click', () => {
    state.settings.launchAtLogin = els.launchToggle.getAttribute('aria-pressed') !== 'true';
    els.launchToggle.setAttribute('aria-pressed', state.settings.launchAtLogin ? 'true' : 'false');
    persist();
  });

  els.pinToggle.addEventListener('click', () => {
    state.settings.alwaysOnTop = els.pinToggle.getAttribute('aria-pressed') !== 'true';
    els.pinToggle.setAttribute('aria-pressed', state.settings.alwaysOnTop ? 'true' : 'false');
    persist();
  });

  if (els.carouselToggle) {
    els.carouselToggle.addEventListener('click', () => {
      const look = normalizeLook(state.settings.appearance);
      look.carousel = els.carouselToggle.getAttribute('aria-pressed') !== 'true';
      state.settings.appearance = look;
      refreshPoseField();
      poseBusy = false;
      if (!look.carousel) showPose(look.pinnedPose);
      else showPose(currentPose || 'idle');
      syncPetLoop();
      persist();
    });
  }

  if (els.poseSelect) {
    els.poseSelect.addEventListener('change', () => {
      const look = normalizeLook(state.settings.appearance);
      look.pinnedPose = POSES[els.poseSelect.value] ? els.poseSelect.value : 'idle';
      look.carousel = false;
      state.settings.appearance = look;
      refreshPoseField();
      poseBusy = false;
      showPose(look.pinnedPose);
      syncPetLoop();
      persist();
    });
  }

  bindDrag(els.dragFace, {
    onClick() {
      if (collapsed) setCollapsed(false);
      else playPetClick();
    },
  });
  bindDrag(els.cardTop);

  if (els.btnExport) els.btnExport.addEventListener('click', () => exportTodos());
  if (els.btnImport) els.btnImport.addEventListener('click', () => importTodos());
  if (els.importFile) {
    els.importFile.addEventListener('change', async () => {
      const file = els.importFile.files && els.importFile.files[0];
      if (!file) return;
      try {
        const raw = JSON.parse(await file.text());
        await importTodosFromData(raw);
      } catch {
        flash('这个文件读不出来，请选之前导出的待办文件。');
      }
    });
  }

  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') openSettings(false);
  });
}

async function setCollapsed(next) {
  collapsed = next;
  document.body.classList.toggle('is-collapsed', next);
  els.dragFace.title = next ? '点击展开' : '点我换表情';
  if (next) {
    poseBusy = false;
    stopPetTimers();
    showPose('idle', { fade: true });
  } else {
    const look = normalizeLook(state.settings.appearance);
    if (look.carousel) showPose('idle');
    else showPose(look.pinnedPose);
    syncPetLoop();
  }
  await api.collapse(next);
}

async function init() {
  if (!api.isDesktop) document.body.classList.add('browser');
  preloadPoses();
  updateClock(new Date());
  window.setInterval(() => updateClock(new Date()), 1000);
  try {
    const loaded = await Promise.race([
      api.load(),
      new Promise((resolve) => setTimeout(() => resolve(null), 2000)),
    ]);
    state = hydrate(loaded);
  } catch (error) {
    console.error(error);
  }
  prevPending = counts().pending;
  els.dragFace.title = '点我换表情';
  applyLook();
  bind();
  renderChrome();
}

init();

import { understand, findItem, key } from './commands.js';
import { loadIntentModel, predictIntent } from './intent-model.js';

const $ = id => document.getElementById(id);
const intentModel = await loadIntentModel();
const minimumIntentMargin = 0.35;
const storeKey = 'tuni.bangla.v1';
const groupNames = { tasks: 'আজকের কাজ', shopping: 'বাজারের লিস্ট' };
const where = { tasks: 'আজকের কাজে', shopping: 'বাজারের লিস্টে' };
const groups = Object.keys(groupNames);
const bn = new Intl.NumberFormat('bn-BD');
const timeFormat = new Intl.DateTimeFormat('bn-BD', {hour:'numeric',minute:'2-digit',hour12:true});
function chatTime(when) {
  const h = when.getHours();
  const period = h < 5 || h >= 20 ? 'রাত' : h < 12 ? 'সকাল' : h < 15 ? 'দুপুর' : h < 18 ? 'বিকেল' : 'সন্ধ্যা';
  const time = timeFormat.formatToParts(when).filter(p => p.type !== 'dayPeriod').map(p => p.value).join('').trim();
  return period + ' ' + time;
}
const dateFormat = new Intl.DateTimeFormat('bn-BD', {weekday:'long',day:'numeric',month:'long',year:'numeric'});
const dateKey = date => [date.getFullYear(), date.getMonth()+1, date.getDate()].join('-');
const idForItem = () => crypto.randomUUID();

function icon(name) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('aria-hidden','true');
  svg.setAttribute('class','icon');
  const use = document.createElementNS(svg.namespaceURI, 'use');
  use.setAttribute('href', 'assets/icons.svg#' + name);
  svg.append(use);
  return svg;
}

document.querySelectorAll('[data-icon]').forEach(node => node.replaceWith(icon(node.dataset.icon)));

function item(name, done=false) {
  return {id:idForItem(), name, done};
}

function makeDemo(name='বাঁধন') {
  const now = Date.now();
  const earlier = minutes => now - minutes * 60_000;
  return {
    name, hideDone:false,
    tasks: [item('DBMS পড়া'), item('প্রজেক্ট রিপোর্ট তৈরি করা'), item('সন্ধ্যায় হাঁটতে যাওয়া'), item('ইমেইল চেক করা',true)],
    shopping: [item('দুধ'), item('ডিম'), item('পাউরুটি',true)],
    messages: [
      {user:true, text:'আজকের কাজে DBMS পড়া যোগ করো', time:earlier(5)},
      {user:false, text:'আজকের কাজে “DBMS পড়া” যোগ করেছি।', time:earlier(5)},
      {user:true, text:'বাজারের লিস্টে দুধ আর ডিম যোগ করো', time:earlier(2)},
      {user:false, text:'দুধ আর ডিম বাজারের লিস্টে যোগ করেছি।', time:earlier(2)}
    ]
  };
}

function previousData() {
  try {
    const stored = JSON.parse(localStorage.getItem(storeKey));
    if (stored && typeof stored.name === 'string' && Array.isArray(stored.messages)
      && groups.every(group => Array.isArray(stored[group]))) return stored;
  } catch { /* There is no browser data to import. */ }
  return null;
}

const legacyData = previousData();
let state = null;
let account = null;
let revision = 0;
let dirty = false;
let saving = null;
let saveProblem = null;
let pending = null;
let editing = null;
let menuTarget = null;
let confirmAction = null;
let undoAction = null;
let toastTimer;
const smallScreen = matchMedia('(max-width: 800px)');

async function api(path, method='GET', data) {
  const response = await fetch('/api/' + path, {
    method,
    credentials:'same-origin',
    headers:data ? {'Content-Type':'application/json'} : undefined,
    body:data ? JSON.stringify(data) : undefined
  });
  if (response.status === 204) return null;
  const result = await response.json().catch(() => null);
  if (!response.ok) {
    const message = result?.detail || 'সার্ভারের সঙ্গে যোগাযোগ হচ্ছে না। আবার চেষ্টা করো।';
    throw Object.assign(new Error(message), {status:response.status});
  }
  return result;
}

function showSaveProblem(error) {
  saveProblem = error;
  $('sync-warning').hidden = !error;
  if (!error) return;
  $('sync-message').textContent = error.status === 401 ? 'সেভ করতে আবার সাইন ইন করো।'
    : error.status === 409 ? error.message : 'এখনো সেভ হয়নি। আবার চেষ্টা করো।';
  $('sync-action').textContent = error.status === 401 ? 'সাইন ইন'
    : error.status === 409 ? 'সেভ করা ডেটা লোড করো' : 'আবার চেষ্টা করো';
}

function flushChanges() {
  if (saving) return saving;
  saving = (async () => {
    try {
      while (dirty) {
        dirty = false;
        const result = await api('state','PUT',{accountId:account.id,revision,state});
        revision = result.revision;
      }
      showSaveProblem(null);
      return true;
    } catch (error) {
      dirty = true;
      showSaveProblem(error);
      return false;
    }
  })().finally(() => { saving = null; });
  return saving;
}

function save() {
  dirty = true;
  if (!saveProblem) flushChanges();
}

window.addEventListener('beforeunload', event => {
  if (dirty || saving) event.preventDefault();
});

function hideToast() {
  clearTimeout(toastTimer);
  $('toast').hidden = true;
  undoAction = null;
}

function toast(text, action=null) {
  hideToast();
  undoAction = action;
  $('toast-text').textContent = text;
  $('undo').hidden = !action;
  $('toast').hidden = false;
  toastTimer = setTimeout(hideToast, action ? 6500 : 3200);
}
$('undo').onclick = () => {
  const restore = undoAction;
  hideToast();
  restore?.();
};

function updateDay() {
  const now = new Date();
  $('date').textContent = dateFormat.format(now);
  $('date').dateTime = now.toISOString();
}

function profile() {
  $('hello').textContent = 'হ্যালো, ' + state.name + '!';
  $('hello').title = $('hello').textContent;
  $('initial').textContent = Array.from(state.name)[0].toUpperCase();
}

function applyTheme() {
  const night = document.documentElement.dataset.theme === 'night';
  const label = night ? 'লাইট মোড' : 'ডার্ক মোড';
  $('theme').replaceChildren(icon(night ? 'Sun' : 'Moon'));
  $('theme').setAttribute('aria-label', label);
  $('theme').title = label;
  document.querySelector('meta[name="theme-color"]').content = night ? '#101e1c' : '#f2f7f6';
}

$('theme').onclick = () => {
  const screen = document.documentElement;
  screen.dataset.theme = screen.dataset.theme === 'night' ? 'day' : 'night';
  state.theme = screen.dataset.theme;
  applyTheme();
  save();
};

function element(tag, className, text) {
  const node = document.createElement(tag);
  node.className = className;
  if (text) node.textContent = text;
  return node;
}

function renderGroup(group) {
  const all = state[group];
  const done = all.filter(row => row.done).length;
  const rows = $(group + '-rows');
  const count = $(group + '-count');
  count.textContent = bn.format(done) + '/' + bn.format(all.length);
  count.setAttribute('aria-label', bn.format(all.length) + 'টির মধ্যে ' + bn.format(done) + 'টি সম্পন্ন');
  $(group + '-progress').style.width = (all.length ? done / all.length * 100 : 0) + '%';
  rows.replaceChildren();
  for (const entry of all) {
    if (state.hideDone && entry.done) continue;
    const row = element('div','task');
    row.dataset.id = entry.id;
    const label = document.createElement('label');
    const box = document.createElement('input');
    box.type = 'checkbox';
    box.checked = entry.done;
    const mark = element('span','check');
    mark.append(icon('Check'));
    const caption = element('span','task-name',entry.name);
    caption.dir = 'auto';
    label.append(box, mark, caption);
    box.onchange = () => {
      const old = entry.done;
      const next = row.nextElementSibling?.dataset.id || row.previousElementSibling?.dataset.id;
      const keyboard = box.matches(':focus-visible');
      entry.done = box.checked;
      renderGroup(group);
      save();
      if (keyboard) {
        const targetId = entry.done && state.hideDone ? next : entry.id;
        const target = [...rows.children].find(child => child.dataset.id === targetId);
        (target?.querySelector('input') || $(group + '-toggle')).focus({preventScroll:true});
      }
      if (state.hideDone && entry.done) toast('সম্পন্ন হিসেবে চিহ্নিত করেছি।', () => {
        entry.done = old;
        renderGroup(group);
        save();
      });
    };
    const more = element('button','icon-button');
    more.setAttribute('aria-label', entry.name + ' — আরও অপশন');
    more.setAttribute('aria-expanded','false');
    more.setAttribute('aria-controls','item-menu');
    more.append(icon('Ellipsis'));
    more.onclick = () => {
      if (menuTarget?.button === more) return closeMenu();
      openItemMenu(more,group,entry);
    };
    row.append(label, more);
    rows.append(row);
  }
  if (!rows.children.length) {
    rows.append(element('p','empty-list',all.length ? 'সবগুলোই সম্পন্ন হয়েছে।' : 'এই লিস্ট এখন খালি।'));
  }
}

function renderLists() {
  $('hideDone').checked = state.hideDone;
  groups.forEach(renderGroup);
}

function setExpanded(group, expanded) {
  $(group + '-toggle').setAttribute('aria-expanded', String(expanded));
  $(group + '-rows').hidden = !expanded;
}
for (const group of groups) {
  $(group + '-toggle').onclick = () => setExpanded(group,$(group + '-rows').hidden);
}

$('hideDone').onchange = () => {
  state.hideDone = $('hideDone').checked;
  renderLists();
  save();
};

function reveal(group) {
  setExpanded(group,true);
  if (smallScreen.matches && $('workspace').dataset.mobile === 'chat') return;
  const groupTop = $(group).offsetTop - $('list-scroll').offsetTop;
  const viewport = $('list-scroll');
  if (groupTop < viewport.scrollTop || groupTop + 130 > viewport.scrollTop + viewport.clientHeight) {
    viewport.scrollTop = Math.max(0,groupTop);
  }
}

function selectTab(tab) {
  closeMenu();
  $('workspace').dataset.mobile = tab;
  for (const option of ['lists','chat']) $(option+'-tab').setAttribute('aria-pressed',String(tab===option));
  if (tab === 'chat') scrollMessages();
}
$('chat-tab').onclick = () => selectTab('chat');
$('lists-tab').onclick = () => selectTab('lists');

function openItemMenu(button,group,entry) {
  closeMenu();
  const menu = $('item-menu');
  menuTarget = {button,group,entry};
  button.setAttribute('aria-expanded','true');
  const rect = button.getBoundingClientRect();
  menu.hidden = false;
  menu.style.left = Math.max(10,rect.right - menu.offsetWidth) + 'px';
  menu.style.top = (rect.bottom + menu.offsetHeight + 10 < innerHeight
    ? rect.bottom + 4 : rect.top - menu.offsetHeight - 4) + 'px';
  $('edit-item').focus({preventScroll:true});
}
function closeMenu(refocus=false) {
  if (!menuTarget) return;
  menuTarget.button.setAttribute('aria-expanded','false');
  if (refocus) menuTarget.button.focus({preventScroll:true});
  $('item-menu').hidden = true;
  menuTarget = null;
}
document.addEventListener('pointerdown', event => {
  if (menuTarget && !menuTarget.button.contains(event.target) && !$('item-menu').contains(event.target)) closeMenu();
});
document.addEventListener('keydown', event => {
  if (event.key === 'Escape') closeMenu(true);
});
document.addEventListener('focusin', event => {
  if (menuTarget && !menuTarget.button.contains(event.target) && !$('item-menu').contains(event.target)) closeMenu();
});
$('list-scroll').addEventListener('scroll', () => closeMenu());
window.addEventListener('resize', () => closeMenu());

function openEditor(group,entry=null) {
  editing = {group,entry};
  $('edit-title').textContent = entry ? 'নাম বদলাও' : 'নতুন আইটেম';
  $('save-item').textContent = entry ? 'সেভ করো' : 'যোগ করো';
  $('item-form').elements.group.value = group;
  $('type-choice').hidden = Boolean(entry);
  $('item-name').placeholder = group === 'shopping' ? 'যেমন, চিনি' : 'যেমন, বই পড়া';
  $('item-name').value = entry?.name || '';
  $('item-error').textContent = '';
  $('edit-dialog').showModal();
  $('item-name').focus();
}

$('edit-item').onclick = () => {
  const {group,entry} = menuTarget;
  closeMenu();
  openEditor(group,entry);
};
$('add').onclick = () => openEditor('tasks');
$('item-form').elements.group.forEach(radio => radio.onchange = () => {
  $('item-name').placeholder = radio.value === 'shopping' ? 'যেমন, চিনি' : 'যেমন, বই পড়া';
  $('item-error').textContent = '';
});

$('item-form').onsubmit = event => {
  event.preventDefault();
  const name = $('item-name').value.trim();
  const {entry} = editing;
  const group = $('item-form').elements.group.value;
  if (!key(name)) {
    $('item-error').textContent = 'আইটেমের নাম লিখো।';
    return;
  }
  const duplicate = state[group].find(other => key(other.name) === key(name) && other.id !== entry?.id);
  if (duplicate) {
    $('item-error').textContent = 'এই নামটি লিস্টে আগেই আছে।';
    return;
  }
  if (entry) entry.name = name;
  else state[group].unshift(item(name));
  $('edit-dialog').close();
  renderGroup(group);
  reveal(group);
  save();
  toast(entry ? 'নাম বদলে দিয়েছি।' : where[group] + ' যোগ করেছি।');
};

function removeItem(group, entry) {
  const index = state[group].findIndex(row => row.id === entry.id);
  if (index < 0) return;
  state[group].splice(index,1);
  renderGroup(group);
  save();
  toast('লিস্ট থেকে মুছে ফেলেছি।', () => {
    if (!state[group].some(row => key(row.name) === key(entry.name))) {
      state[group].splice(index,0,entry);
      renderGroup(group);
      save();
    }
  });
}
$('delete-item').onclick = () => {
  const {group,entry} = menuTarget;
  closeMenu();
  removeItem(group,entry);
};

function confirmDialog(title, message, button, action) {
  $('confirm-title').textContent = title;
  $('confirm-message').textContent = message;
  $('confirm-btn').textContent = button;
  confirmAction = action;
  $('confirm-dialog').showModal();
}
$('confirm-btn').onclick = () => {
  $('confirm-dialog').close();
  confirmAction?.();
  confirmAction = null;
};

for (const button of document.querySelectorAll('[data-close]')) {
  button.onclick = () => button.closest('dialog').close();
}
for (const dialog of document.querySelectorAll('dialog')) {
  dialog.onclick = event => {
    if (event.target !== dialog) return;
    const rect = dialog.getBoundingClientRect();
    if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) {
      dialog.close();
    }
  };
}
$('help').onclick = () => $('help-dialog').showModal();
$('profile').onclick = () => {
  $('user-name').value = state.name;
  $('settings-dialog').showModal();
};
$('name-form').onsubmit = event => {
  event.preventDefault();
  if (!$('user-name').value.trim()) return $('user-name').focus();
  state.name = $('user-name').value.trim();
  profile();
  save();
  $('settings-dialog').close();
};

$('clear-chat').onclick = () => {
  $('settings-dialog').close();
  confirmDialog('সব মেসেজ মুছে ফেলবে?', 'চ্যাটের সব মেসেজ মুছে যাবে। দুই লিস্টের আইটেমগুলো সেভ থাকবে।', 'মুছে ফেলো', () => {
    state.messages = [];
    pending = {action:'add',group:'tasks'};
    renderMessages();
    reply('নতুন করে শুরু করি। আজকের কাজে কী যোগ করব?');
    save();
  });
};
$('reset-demo').onclick = () => {
  $('settings-dialog').close();
  confirmDialog('ডেমো আবার শুরু করবে?', 'নিজের যোগ করা সব আইটেম ও মেসেজ মুছে যাবে। শুরুর উদাহরণগুলো আবার দেখতে পাবে।', 'আবার শুরু করো', () => {
    hideToast();
    pending = null;
    state = {...makeDemo(state.name), theme:state.theme};
    groups.forEach(group => setExpanded(group,true));
    renderLists();
    renderMessages();
    save();
    $('input').value = '';
    resizeInput();
    selectTab('chat');
  });
};

function scrollMessages() {
  const area = $('messages');
  area.scrollTop = area.scrollHeight;
}

function drawMessage(message, animate=false) {
  const container = $('messages');
  const when = new Date(message.time);
  const day = dateKey(when);
  if (container.lastElementChild?.dataset.day !== day) {
    const caption = day === dateKey(new Date()) ? 'আজ' : dateFormat.format(when);
    const marker = element('div','day-marker');
    marker.append(element('span','',caption));
    container.append(marker);
  }
  const row = element('article',message.user ? 'message user' : 'message');
  if (animate) row.classList.add('new');
  row.dataset.day = day;
  row.setAttribute('aria-label',message.user ? 'তুমি' : 'টুনি');
  if (!message.user) row.append(element('div','bird'));
  const body = element('div','content');
  const bubble = element('div','bubble',message.text);
  bubble.dir = 'auto';
  const stamp = element('span','stamp');
  const time = element('time','',chatTime(when));
  time.dateTime = when.toISOString();
  stamp.append(time);
  if (message.user) stamp.append(icon('CheckCheck'));
  body.append(bubble,stamp);
  row.append(body);
  container.append(row);
}

function renderMessages() {
  $('messages').replaceChildren();
  state.messages.forEach(message => drawMessage(message));
  scrollMessages();
}
function pushMessage(text,user) {
  const message = {text,user,time:Date.now()};
  state.messages.push(message);
  drawMessage(message,true);
  scrollMessages();
}
function reply(text) {
  pushMessage(text,false);
}

function describe(group, filter) {
  const all = state[group];
  if (!all.length) return groupNames[group] + ' এখন খালি।';
  const open = all.filter(row => !row.done);
  const done = all.filter(row => row.done);
  const shown = filter === 'done' ? done : filter === 'open' ? open : all;
  const title = groupNames[group] + ' · ' + bn.format(open.length) + 'টি বাকি';
  if (!shown.length) return groupNames[group] + (filter === 'done' ? ' এখনো একটিও শেষ হয়নি।' : ' সব শেষ!');
  return [title,...shown.map(row => (row.done ? '✓ ' : '• ') + row.name)].join('\n');
}

function sayNames(names) {
  if (names.length < 2) return names[0];
  return names.slice(0,-1).join(', ') + ' আর ' + names.at(-1);
}

function respondToAdd(group,names) {
  if (names.some(name => !key(name) || name.length > 140)) {
    reply('প্রতিটি আইটেমের নাম ১ থেকে ১৪০ অক্ষরের মধ্যে লিখো।');
    return;
  }
  const newItems = [];
  const reopened = [];
  const existing = [];
  for (const name of new Set(names)) {
    const match = state[group].find(row => key(row.name) === key(name));
    if (match?.done) {
      match.done = false;
      reopened.push(match.name);
    } else if (match) existing.push(match.name);
    else if (!newItems.some(row => key(row.name) === key(name))) newItems.push(item(name));
  }
  state[group].unshift(...newItems);
  renderGroup(group);
  reveal(group);
  const lines = [];
  if (newItems.length) lines.push(sayNames(newItems.map(row => row.name)) + ' ' + where[group] + ' যোগ করেছি।');
  if (reopened.length) lines.push(sayNames(reopened) + ' আবার বাকি রেখেছি।');
  if (existing.length) lines.push(sayNames(existing) + ' লিস্টে আগেই আছে।');
  reply(lines.join('\n'));
}

function handleInstruction(text) {
  const prediction = pending ? null : predictIntent(text, intentModel);
  const inferredIntent = prediction && prediction.margin >= minimumIntentMargin ? prediction.label : null;
  const instruction = understand(text, pending, inferredIntent);
  pending = null;
  const {action,group,names,filter} = instruction;
  if (action === 'greet') return reply('হ্যালো, ' + state.name + '! আজকের কাজ বা বাজারের লিস্টে কী যোগ করব?');
  if (action === 'thanks') return reply('স্বাগতম! আর কিছু লাগলে বলো।');
  if (action === 'cancel') return reply('আচ্ছা, থাক।');
  if (action === 'help' || action === 'unknown') {
    return reply('কাজ আর বাজারের লিস্ট গুছিয়ে দিতে পারি। যেমন লিখতে পারো “আজকের কাজে বই পড়া যোগ করো” অথবা “বাজারের লিস্ট দেখাও”।');
  }
  if (action === 'show') {
    const selected = group ? [group] : groups;
    selected.forEach(name => setExpanded(name,true));
    if (group) reveal(group);
    reply(selected.map(name => describe(name,filter)).join('\n\n'));
    return;
  }
  if (!names.length) {
    pending = {action,group};
    return reply(action === 'add' ? where[group] + ' কী যোগ করব?' : 'কোন আইটেমের কথা বলছ? নামটা লিখো।');
  }
  if (action === 'add') return respondToAdd(group,names);
  const matches = (group ? [group] : groups)
    .map(list => ({list,entry:findItem(state[list],names[0])}))
    .filter(match => match.entry);
  if (matches.length > 1) return reply('দুই লিস্টেই নামটা আছে। কোন লিস্টে কাজটি করতে হবে, সেটা লিখে আবার বলো।');
  if (!matches.length) return reply('“' + names[0] + '” খুঁজে পাইনি। লিস্টের পুরো নামটা দিয়ে আবার বলো।');
  const {list,entry} = matches[0];
  if (action === 'remove') {
    confirmDialog('আইটেম মুছে ফেলবে?', groupNames[list] + ' থেকে “' + entry.name + '” মুছে যাবে।', 'মুছে ফেলো', () => {
      removeItem(list,entry);
      reply('“' + entry.name + '” লিস্ট থেকে সরিয়েছি।');
      save();
    });
    return;
  }
  const desired = action === 'finish';
  if (entry.done === desired) {
    reply('“' + entry.name + '” আগেই ' + (desired ? 'সম্পন্ন হয়েছে।' : 'বাকি আছে।'));
    return;
  }
  entry.done = desired;
  renderGroup(list);
  reveal(list);
  reply('“' + entry.name + '” ' + (desired ? 'সম্পন্ন হিসেবে চিহ্নিত করেছি।' : 'আবার বাকি রেখেছি।'));
}

function send(text) {
  if (!text.trim()) return;
  hideToast();
  pushMessage(text.trim(),true);
  handleInstruction(text);
  save();
}

function resizeInput() {
  const input = $('input');
  input.style.height = 'auto';
  input.style.height = Math.min(input.scrollHeight,110) + 'px';
}
$('input').oninput = resizeInput;
$('input').onkeydown = event => {
  if (event.key === 'Enter' && !event.shiftKey && !event.isComposing && event.keyCode !== 229) {
    event.preventDefault();
    $('composer').requestSubmit();
  }
};
$('composer').onsubmit = event => {
  event.preventDefault();
  const text = $('input').value.trim();
  if (!text) return $('input').focus();
  $('input').value = '';
  resizeInput();
  send(text);
  if (!smallScreen.matches && !$('confirm-dialog').open) $('input').focus({preventScroll:true});
};

$('get-tasks').onclick = () => send('আজকের কাজ দেখাও');
$('get-shopping').onclick = () => send('বাজারের লিস্ট দেখাও');
for (const button of $('examples').children) {
  button.onclick = () => {
    $('help-dialog').close();
    selectTab('chat');
    $('input').value = button.textContent;
    $('input').focus();
    resizeInput();
  };
}

const authForm = $('auth-form');
let signingUp = false;
let resumingSession = false;

function setAuthMode(create) {
  signingUp = create;
  $('auth-title').textContent = create ? 'টুনি অ্যাকাউন্ট খোলো' : 'সাইন ইন করো';
  $('auth-name-field').hidden = !create;
  $('auth-name').required = create;
  $('auth-password-help').hidden = !create;
  $('auth-password').minLength = create ? 8 : 1;
  $('auth-password').autocomplete = create ? 'new-password' : 'current-password';
  $('restore-choice').hidden = !create || !legacyData;
  $('auth-submit').textContent = create ? 'অ্যাকাউন্ট খোলো' : 'সাইন ইন';
  $('auth-toggle').textContent = create ? 'আগেই অ্যাকাউন্ট আছে? সাইন ইন' : 'অ্যাকাউন্ট খোলো';
  $('auth-error').hidden = true;
}

function showSignedIn(data, keepPending=false) {
  if (!keepPending) {
    state = data.state;
    revision = data.revision;
    dirty = false;
    pending = null;
    $('input').value = '';
    groups.forEach(group => setExpanded(group,true));
    selectTab('chat');
    resizeInput();
  }
  account = data.account;
  resumingSession = false;
  $('auth-email').readOnly = false;
  $('auth-toggle').hidden = false;
  authForm.reset();
  $('auth-screen').hidden = true;
  $('app-main').hidden = false;
  $('account-email').textContent = account.email;
  for (const id of ['help','theme','profile']) $(id).hidden = false;
  document.documentElement.dataset.theme = state.theme;
  applyTheme();
  profile();
  renderLists();
  renderMessages();
  if (keepPending && revision !== data.revision) {
    showSaveProblem({status:409,message:'অন্য ট্যাবে বা ডিভাইসে ডেটা বদলেছে। সেভ করা ডেটা লোড করো।'});
  } else {
    showSaveProblem(null);
    if (keepPending) flushChanges();
  }
}

function openSignIn(resume=false) {
  resumingSession = resume;
  $('app-main').hidden = true;
  $('auth-screen').hidden = false;
  for (const id of ['help','theme','profile']) $(id).hidden = true;
  authForm.reset();
  setAuthMode(false);
  $('auth-toggle').hidden = resume;
  $('auth-email').readOnly = resume;
  if (resume) {
    $('auth-email').value = account.email;
    $('auth-password').focus();
  } else $('auth-email').focus();
}

$('auth-toggle').onclick = () => {
  setAuthMode(!signingUp);
  $(signingUp ? 'auth-name' : 'auth-email').focus();
};
authForm.onsubmit = async event => {
  event.preventDefault();
  $('auth-submit').disabled = true;
  $('auth-toggle').disabled = true;
  $('auth-error').hidden = true;
  const details = {email:$('auth-email').value.trim(),password:$('auth-password').value};
  if (signingUp) {
    details.name = $('auth-name').value.trim();
    if ($('restore-data').checked && legacyData) {
      details.restore = {
        name:legacyData.name,
        hideDone:Boolean(legacyData.hideDone),
        tasks:legacyData.tasks,
        shopping:legacyData.shopping,
        messages:legacyData.messages,
        theme:document.documentElement.dataset.theme === 'night' ? 'night' : 'day'
      };
    }
  }
  try {
    const data = await api(signingUp ? 'accounts' : 'session','POST',details);
    showSignedIn(data,resumingSession && dirty && account.id === data.account.id);
    $('input').focus({preventScroll:true});
  } catch (error) {
    $('auth-error').textContent = error instanceof TypeError
      ? 'সার্ভারের সঙ্গে যোগাযোগ হচ্ছে না। আবার চেষ্টা করো।' : error.message;
    $('auth-error').hidden = false;
  } finally {
    $('auth-submit').disabled = false;
    $('auth-toggle').disabled = false;
  }
};

$('sync-action').onclick = () => {
  if (saveProblem?.status === 401) {
    openSignIn(true);
  } else if (saveProblem?.status === 409) {
    confirmDialog('সেভ করা ডেটা লোড করবে?', 'এই ট্যাবের সেভ না হওয়া পরিবর্তন বাদ যাবে।', 'লোড করো', async () => {
      try {
        showSignedIn(await api('session'));
      } catch (error) {
        showSaveProblem(error);
      }
    });
  } else flushChanges();
};

$('sign-out').onclick = async () => {
  const button = $('sign-out');
  button.disabled = true;
  $('app-main').inert = true;
  $('theme').disabled = true;
  try {
    if ((dirty || saving) && (!await flushChanges())) {
      $('settings-dialog').close();
      return;
    }
    await api('session','DELETE');
    $('settings-dialog').close();
    closeMenu();
    hideToast();
    account = null;
    state = null;
    pending = null;
    $('messages').replaceChildren();
    for (const group of groups) $(group + '-rows').replaceChildren();
    openSignIn();
  } catch {
    $('settings-dialog').close();
    toast('সাইন আউট করা যায়নি। আবার চেষ্টা করো।');
  } finally {
    button.disabled = false;
    $('app-main').inert = false;
    $('theme').disabled = false;
  }
};

async function restoreSession() {
  try {
    showSignedIn(await api('session'));
  } catch (error) {
    if (error.status !== 401) {
      $('auth-error').textContent = 'টুনির সার্ভারের সঙ্গে যোগাযোগ হচ্ছে না। আবার চেষ্টা করো।';
      $('auth-error').hidden = false;
    }
  } finally {
    $('auth-submit').disabled = false;
    $('auth-toggle').disabled = false;
  }
}

applyTheme();
updateDay();
restoreSession();
document.fonts.ready.then(scrollMessages);
setInterval(updateDay,60_000);

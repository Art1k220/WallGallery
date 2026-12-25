import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm';

const SUPABASE_URL = 'https://bqqyzwbqowiyabsrutns.supabase.co';
const SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_jZzkQFEQn4U3-YyedTzkzw_jh70cMFY';

const supabase = createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY);

let activeSession = null;
let activeRole = null;
let activeUsername = null;
let authStep = 'email';

/* Привязка HTML-ID:
   auth, authForm, authEmail, authCodeWrap, authCode, authSubmit,
   authChangeEmail, authTitle, authHint, authBtn.
   Админка: adminBtn, tab-users, refreshProfiles, userList. */
const authDialog = document.getElementById('auth');
const authForm = document.getElementById('authForm');
const authEmail = document.getElementById('authEmail');
const authCodeWrap = document.getElementById('authCodeWrap');
const authCode = document.getElementById('authCode');
const authSubmit = document.getElementById('authSubmit');
const authChangeEmail = document.getElementById('authChangeEmail');
const authTitle = document.getElementById('authTitle');
const authHint = document.getElementById('authHint');
const authBtn = document.getElementById('authBtn');
const userList = document.getElementById('userList');

function showToast(message, isError = false) {
  const container = document.getElementById('toasts');
  const toast = document.createElement('div');
  toast.className = `toast${isError ? ' error' : ''}`;
  toast.textContent = message;
  container.append(toast);
  setTimeout(() => toast.remove(), isError ? 6000 : 3000);
}

function dispatchAuthChange() {
  window.dispatchEvent(new CustomEvent('wg-auth-change', {
    detail: {
      session: activeSession,
      user: activeSession?.user ?? null,
      role: activeRole,
      username: activeUsername
    }
  }));
}

function setBusy(busy) {
  authSubmit.disabled = busy;
  authEmail.disabled = busy || authStep === 'code';
  authCode.disabled = busy;
}

function resetAuthForm() {
  authStep = 'email';
  authForm.reset();
  authEmail.disabled = false;
  authCodeWrap.hidden = true;
  authCode.required = false;
  authChangeEmail.hidden = true;
  authTitle.textContent = 'Вход по одноразовому коду';
  authHint.textContent = 'Введите почту — на неё придёт 6-значный код.';
  authSubmit.textContent = 'Отправить код';
  setBusy(false);
}

function openAuth() {
  resetAuthForm();
  authDialog.showModal();
  authEmail.focus();
}

function normalizeEmail(value) {
  return value.trim().toLowerCase();
}

async function sendOtp() {
  const email = normalizeEmail(authEmail.value);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    showToast('Введите корректную электронную почту', true);
    return;
  }

  setBusy(true);
  const {error} = await supabase.auth.signInWithOtp({
    email,
    options: {shouldCreateUser: true}
  });
  setBusy(false);

  if (error) {
    showToast(error.message, true);
    return;
  }

  authStep = 'code';
  authEmail.disabled = true;
  authCodeWrap.hidden = false;
  authCode.required = true;
  authChangeEmail.hidden = false;
  authTitle.textContent = 'Введите код из письма';
  authHint.textContent = `Код отправлен на ${email}.`;
  authSubmit.textContent = 'Подтвердить';
  authCode.focus();
}

async function verifyOtp() {
  const email = normalizeEmail(authEmail.value);
  const token = authCode.value.trim();
  if (!/^\d{6}$/.test(token)) {
    showToast('Введите 6-значный код', true);
    return;
  }

  setBusy(true);
  let result = await supabase.auth.verifyOtp({
    email,
    token,
    type: 'email'
  });

  if (result.error) {
    result = await supabase.auth.verifyOtp({
      email,
      token,
      type: 'signup'
    });
  }

  setBusy(false);

  const {data, error} = result;
  if (error) {
    showToast(error.message, true);
    return;
  }

  await refreshAuthState(data.session);
  authDialog.close();
  showToast('Вход выполнен');
}

async function refreshAuthState(session) {
  activeSession = session ?? null;
  activeRole = null;
  activeUsername = null;

  if (session?.user) {
    const {data, error} = await supabase
      .from('profiles')
      .select('role,username')
      .eq('id', session.user.id)
      .maybeSingle();

    if (error) {
      showToast(`Не удалось проверить роль: ${error.message}`, true);
    } else {
      activeRole = data?.role ?? null;
      const savedUsername = data?.username?.trim();
      if (savedUsername && savedUsername !== 'Гость') {
        activeUsername = savedUsername;
      } else {
        activeUsername = session.user.email?.split('@')[0] || 'Гость';
        await updateUsername(activeUsername);
      }
    }
  }

  dispatchAuthChange();
}

async function signOut() {
  const {error} = await supabase.auth.signOut();
  if (error) {
    showToast(error.message, true);
    return;
  }
  activeSession = null;
  activeRole = null;
  activeUsername = null;
  dispatchAuthChange();
  showToast('Вы вышли из аккаунта');
}

async function loadProfiles() {
  if (activeRole !== 'admin' || !activeSession) {
    userList.textContent = 'Нужна сессия администратора.';
    return;
  }

  userList.textContent = 'Загрузка...';
  const {data, error} = await supabase
    .from('profiles')
    .select('id,email,username,created_at,role')
    .order('created_at', {ascending: false});

  if (error) {
    userList.textContent = '';
    showToast(error.message, true);
    return;
  }

  renderProfiles(data ?? []);
}

function formatDate(value) {
  if (!value) return '—';
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? '—'
    : new Intl.DateTimeFormat('ru-RU', {dateStyle: 'medium'}).format(date);
}

function renderProfiles(profiles) {
  if (!profiles.length) {
    userList.textContent = 'Пользователи не найдены.';
    return;
  }

  const table = document.createElement('table');
  table.className = 'users-table';
  table.innerHTML = `
    <thead><tr><th>Имя</th><th>Email</th><th>Дата регистрации</th><th>Роль</th><th>Действие</th></tr></thead>
    <tbody></tbody>`;
  const tbody = table.tBodies[0];

  for (const profile of profiles) {
    const row = document.createElement('tr');
    const currentRole = profile.role === 'admin' ? 'admin' : 'user';
    const nextRole = currentRole === 'admin' ? 'user' : 'admin';
    const isCurrentUser = profile.id === activeSession?.user?.id;
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = currentRole === 'admin' ? 'Сделать user' : 'Сделать admin';
    button.disabled = isCurrentUser;
    button.title = isCurrentUser ? 'Нельзя менять свою роль' : '';
    button.addEventListener('click', () => updateRole(profile.id, nextRole));

    row.innerHTML = `
      <td></td><td></td><td></td><td></td><td></td>`;
    row.cells[0].textContent = profile.username?.trim() || '—';
    row.cells[1].textContent = profile.email ?? '—';
    row.cells[2].textContent = formatDate(profile.created_at);
    row.cells[3].textContent = currentRole;
    row.cells[4].append(button);
    tbody.append(row);
  }

  userList.replaceChildren(table);
}

async function updateRole(id, role) {
  if (activeRole !== 'admin') {
    showToast('Недостаточно прав', true);
    return;
  }

  const {error} = await supabase
    .from('profiles')
    .update({role})
    .eq('id', id);

  if (error) {
    showToast(error.message, true);
    return;
  }

  showToast(`Роль изменена на ${role}`);
  await loadProfiles();
}

async function updateUsername(username) {
  if (!activeSession?.user) {
    showToast('Нужна сессия пользователя', true);
    return false;
  }

  const {error} = await supabase
    .from('profiles')
    .update({username})
    .eq('id', activeSession.user.id);

  if (error) {
    showToast(error.message, true);
    return false;
  }

  activeUsername = username;
  return true;
}

authForm.addEventListener('submit', async event => {
  event.preventDefault();
  if (authStep === 'email') await sendOtp();
  else await verifyOtp();
});

authChangeEmail.addEventListener('click', resetAuthForm);
authBtn.addEventListener('click', () => {
  if (activeSession) void signOut();
  else openAuth();
});
document.getElementById('refreshProfiles').addEventListener('click', loadProfiles);
document.querySelector('[data-tab="users"]').addEventListener('click', loadProfiles);

supabase.auth.onAuthStateChange((_event, session) => {
  setTimeout(() => {
    void refreshAuthState(session);
  }, 0);
});

async function initialize() {
  const {data, error} = await supabase.auth.getSession();
  if (error) {
    showToast(error.message, true);
    return;
  }
  await refreshAuthState(data.session);
}

window.supabaseAuth = {openAuth, loadProfiles, updateUsername};
void initialize();

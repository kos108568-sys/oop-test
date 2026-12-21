import {
  initializeApp, browserSessionPersistence, initializeAuth, onAuthStateChanged,
  sendPasswordResetEmail, signInWithEmailAndPassword, signOut,
  collection, getDocs, getFirestore, orderBy, query,
} from './vendor/firebase-teacher-12.6.0.js';

const app = initializeApp(databaseConfig);
const auth = initializeAuth(app, {persistence: browserSessionPersistence});
auth.languageCode = 'ru';
const database = getFirestore(app);
const login = document.querySelector('#login');
const journal = document.querySelector('#journal');
const form = document.querySelector('#login-form');
const email = document.querySelector('#email');
const password = document.querySelector('#password');
const loginButton = document.querySelector('#login-button');
const reset = document.querySelector('#reset');
const logout = document.querySelector('#logout');
const loginStatus = document.querySelector('#login-status');
const journalStatus = document.querySelector('#journal-status');
const filter = document.querySelector('#group-filter');
const refresh = document.querySelector('#refresh');
const table = document.querySelector('#results-table');
const tbody = document.querySelector('#results');
const dates = new Intl.DateTimeFormat('ru-RU', {dateStyle: 'short', timeStyle: 'short'});
let attempts = [];
let requestVersion = 0;

function render() {
  const matching = attempts.filter(attempt => !filter.value || attempt.group === filter.value);
  tbody.replaceChildren();
  for (const attempt of matching) {
    const row = tbody.insertRow();
    const total = attempt.total ?? 100;
    const date = attempt.submittedAt?.toDate();
    const score = attempt.scoringVersion === 3
      ? Math.max(0, Math.round(attempt.correct / total * 100) - attempt.penalty)
      : Math.round((attempt.finalScore ?? attempt.correct) / total * 100);
    const penalty = attempt.penalty == null ? '—' : attempt.scoringVersion === 3
      ? attempt.penalty : Math.round(attempt.penalty / total * 100);
    const values = [attempt.student, attempt.group, (attempt.adjustedScore ?? score) + ' из 100',
      attempt.correct, attempt.warnings ?? '—', penalty,
      attempt.answered + ' из ' + total, date ? dates.format(date) : '—'];
    for (const value of values) row.insertCell().textContent = value;
    const scoreCell = row.cells[2];
    if (attempt.adjustedScore != null) {
      const info = document.createElement('small');
      info.textContent = ' · исходный: ' + score + ' · причина: ' + attempt.adjustmentReason;
      scoreCell.append(info);
    }
    const edit = document.createElement('button');
    edit.type = 'button';
    edit.textContent = 'Изменить';
    edit.setAttribute('aria-label', 'Изменить результат: ' + attempt.student);
    edit.addEventListener('click', () => editScore(attempt, score, edit));
    row.insertCell().append(edit);
    if (attempt.warningCounts && attempt.warnings > 0) {
      const counts = attempt.warningCounts;
      const details = document.createElement('details');
      const summary = document.createElement('summary');
      const breakdown = document.createElement('div');
      summary.textContent = attempt.warnings;
      breakdown.textContent = [
        ['Уход из окна', counts.away],
        ['Выход из полного экрана', counts.fullscreen],
        ['Контекстное меню', counts.menu],
        ['Выделение и буфер обмена', counts.clipboard],
        ['Команды браузера', counts.shortcut],
      ].filter(([, count]) => count > 0).map(([label, count]) => label + ': ' + count).join(' · ');
      breakdown.className = 'warning-breakdown';
      details.append(summary, breakdown);
      row.cells[4].replaceChildren(details);
    }
  }
  table.hidden = matching.length === 0;
  journalStatus.textContent = matching.length ? 'Попыток: ' + matching.length : 'Завершённых попыток пока нет.';
}

async function editScore(attempt, originalScore, button) {
  const value = prompt('Новый итоговый балл от 0 до 100:', String(attempt.adjustedScore ?? originalScore));
  if (value === null) return;
  if (!/^\d{1,3}$/.test(value.trim()) || Number(value) > 100) {
    journalStatus.textContent = 'Введите целый балл от 0 до 100.';
    return;
  }
  const reason = prompt('Укажите причину изменения результата (до 500 символов):');
  if (reason === null) return;
  if (!reason.trim() || reason.trim().length > 500) {
    journalStatus.textContent = 'Укажите причину длиной от 1 до 500 символов.';
    return;
  }
  const user = auth.currentUser;
  if (!user) return;
  button.disabled = true;
  journalStatus.textContent = 'Сохраняем изменение…';
  try {
    const token = await user.getIdToken();
    const url = 'https://firestore.googleapis.com/v1/projects/' + encodeURIComponent(databaseConfig.projectId) +
      '/databases/(default)/documents/oop_attempts/' + encodeURIComponent(attempt.id) +
      '?updateMask.fieldPaths=adjustedScore&updateMask.fieldPaths=adjustmentReason&updateMask.fieldPaths=adjustedBy&updateMask.fieldPaths=adjustedAt&currentDocument.exists=true';
    const response = await fetch(url, {
      method: 'PATCH',
      headers: {'Content-Type': 'application/json', Authorization: 'Bearer ' + token},
      body: JSON.stringify({fields: {
        adjustedScore: {integerValue: String(Number(value))},
        adjustmentReason: {stringValue: reason.trim()},
        adjustedBy: {stringValue: user.uid},
        adjustedAt: {timestampValue: new Date().toISOString()},
      }}),
    });
    if (!response.ok) throw new Error('Update failed');
    if (auth.currentUser === user) await loadJournal(user);
  } catch {
    if (auth.currentUser === user) journalStatus.textContent = 'Не удалось сохранить изменение. Проверьте соединение и попробуйте снова.';
  } finally {
    button.disabled = false;
  }
}

async function loadJournal(user) {
  const version = ++requestVersion;
  refresh.disabled = true;
  filter.disabled = true;
  journalStatus.textContent = 'Загружаем результаты…';
  try {
    const snapshot = await getDocs(query(collection(database, 'oop_attempts'), orderBy('submittedAt', 'desc')));
    if (version !== requestVersion || auth.currentUser !== user) return;
    attempts = snapshot.docs.map(document => ({...document.data(), id: document.id}));
    login.hidden = true;
    journal.hidden = false;
    filter.disabled = false;
    render();
  } catch (error) {
    if (version !== requestVersion || auth.currentUser !== user) return;
    attempts = [];
    tbody.replaceChildren();
    table.hidden = true;
    if (error.code === 'permission-denied') {
      await signOut(auth);
      loginStatus.textContent = 'У этого аккаунта нет доступа к журналу.';
    } else {
      login.hidden = true;
      journal.hidden = false;
      journalStatus.textContent = 'Не удалось загрузить результаты. Нажмите «Обновить».';
    }
  } finally {
    if (version === requestVersion) refresh.disabled = false;
  }
}

const startupTimeout = setTimeout(() => {
  loginStatus.textContent = 'Сервис входа долго не отвечает. Обновите страницу или попробуйте позже.';
}, 12000);

onAuthStateChanged(auth, user => {
  clearTimeout(startupTimeout);
  requestVersion++;
  attempts = [];
  tbody.replaceChildren();
  table.hidden = true;
  login.hidden = false;
  journal.hidden = true;
  logout.hidden = !user;
  loginButton.disabled = Boolean(user);
  reset.disabled = Boolean(user);
  loginStatus.textContent = user ? 'Проверяем доступ к журналу…' : '';
  if (user) loadJournal(user);
});

form.addEventListener('submit', async event => {
  event.preventDefault();
  loginButton.disabled = true;
  loginStatus.textContent = '';
  try {
    await signInWithEmailAndPassword(auth, email.value.trim(), password.value);
  } catch (error) {
    loginStatus.textContent = error.code === 'auth/network-request-failed'
      ? 'Не удалось подключиться. Попробуйте ещё раз.' : 'Не удалось войти. Проверьте почту и пароль.';
  } finally {
    password.value = '';
    loginButton.disabled = Boolean(auth.currentUser);
  }
});

reset.addEventListener('click', async () => {
  if (!email.reportValidity()) return;
  reset.disabled = true;
  try {
    await sendPasswordResetEmail(auth, email.value.trim());
    loginStatus.textContent = 'Если аккаунт существует, письмо со ссылкой придёт на указанную почту.';
  } catch (error) {
    loginStatus.textContent = error.code === 'auth/user-not-found'
      ? 'Если аккаунт существует, письмо со ссылкой придёт на указанную почту.'
      : 'Не удалось отправить письмо. Попробуйте позже.';
  } finally {
    reset.disabled = false;
  }
});

logout.addEventListener('click', () => signOut(auth));
filter.addEventListener('change', render);
refresh.addEventListener('click', () => { if (auth.currentUser) loadJournal(auth.currentUser); });


const groups = {1: 'ПО-32', 2: 'ПО-33', 3: 'ПО-42', 4: 'ПО-43'};
const group = new URLSearchParams(location.search).get('group');
const app = document.querySelector('#app');
const fullscreenLock = document.querySelector('#fullscreen-lock');
const fullscreenStatus = document.querySelector('#fullscreen-status');
const key = 'oop-csharp-v1-group-' + group;
const questionsPerAttempt = 30;
const examDurationMs = 30 * 60 * 1000;
const databaseEnabled = Boolean(databaseConfig.projectId);
const warningMessages = {
  away: 'Вкладка или окно теста потеряли фокус.',
  fullscreen: 'Выполнен выход из полноэкранного режима.',
  menu: 'Контекстное меню заблокировано.',
  clipboard: 'Действие с буфером обмена заблокировано.',
  shortcut: 'Команда браузера заблокирована.',
};
let saved = true;
let attempt;
let examActive = false;
let away = false;
let blurTimer;
let lastDeparture = -Infinity;
let lastWarning;
let timerId;

function updateTimer() {
  if (!examActive || !attempt?.deadline) return;
  const seconds = Math.max(0, Math.ceil((attempt.deadline - Date.now()) / 1000));
  const time = String(Math.floor(seconds / 60)).padStart(2, '0') + ':' + String(seconds % 60).padStart(2, '0');
  for (const element of document.querySelectorAll('.exam-timer')) element.textContent = 'Осталось: ' + time;
  if (seconds === 0) {
    clearInterval(timerId);
    finish();
    submit();
  }
}

function startTimer() {
  clearInterval(timerId);
  updateTimer();
  if (examActive) timerId = setInterval(updateTimer, 1000);
}

function warningScore() {
  const counts = attempt.warnings ?? {};
  const count = Object.values(counts).reduce((sum, value) => sum + value, 0);
  return {counts, count, penalty: 5 * Math.max(0, count - 1)};
}

function showWarnings() {
  const status = app.querySelector('#exam-warnings');
  if (!status) return;
  const {count, penalty} = warningScore();
  const summary = 'Предупреждений: ' + count + ' · Штраф: ' + penalty + ' баллов из 100.';
  document.querySelector('#fullscreen-warnings').textContent = summary;
  status.textContent = summary + (lastWarning ? ' ' + lastWarning : '');
  status.classList.toggle('has-warnings', count > 0);
  const fullscreen = app.querySelector('#fullscreen');
  if (fullscreen) fullscreen.hidden = !document.fullscreenEnabled || Boolean(document.fullscreenElement);
}

function warn(reason, message = warningMessages[reason]) {
  if (!examActive || attempt.submissionId || attempt.finished) return;
  attempt.warnings ??= {};
  attempt.warnings[reason] = (attempt.warnings[reason] ?? 0) + 1;
  lastWarning = message;
  save();
  showWarnings();
}

async function enterFullscreen() {
  if (!document.fullscreenEnabled || document.fullscreenElement) return;
  fullscreenStatus.hidden = true;
  try {
    await document.documentElement.requestFullscreen();
  } catch {
    fullscreenStatus.textContent = 'Браузер не разрешил переход. Нажмите кнопку ещё раз.';
    fullscreenStatus.hidden = false;
  }
}

function updateFullscreenLock() {
  const locked = examActive && document.fullscreenEnabled &&
    !document.fullscreenElement;
  document.body.classList.toggle('fullscreen-required', Boolean(locked));
  if (locked && !fullscreenLock.open) {
    fullscreenStatus.hidden = true;
    fullscreenLock.showModal();
  } else if (!locked && fullscreenLock.open) {
    fullscreenLock.close();
  }
}

document.querySelector('#resume-fullscreen').onclick = enterFullscreen;
fullscreenLock.addEventListener('cancel', event => event.preventDefault());

function markAway() {
  if (!examActive || away) return;
  away = true;
  if (performance.now() - lastDeparture > 1000) {
    lastDeparture = performance.now();
    warn('away');
  }
}

function restoreFocus() {
  clearTimeout(blurTimer);
  if (!document.hidden && document.hasFocus()) away = false;
}

document.addEventListener('visibilitychange', () => {
  if (document.hidden) markAway();
  else restoreFocus();
});
window.addEventListener('blur', () => {
  if (examActive) blurTimer = setTimeout(() => {
    if (!document.hasFocus()) markAway();
  }, 350);
});
window.addEventListener('focus', restoreFocus);
window.addEventListener('pagehide', markAway);

document.addEventListener('fullscreenchange', () => {
  if (examActive && document.fullscreenElement) {
    attempt.fullscreenRequired = true;
    lastDeparture = -Infinity;
    save();
  } else if (examActive && attempt.fullscreenRequired && !away) {
    lastDeparture = performance.now();
    warn('fullscreen');
  }
  showWarnings();
  updateFullscreenLock();
});

const guardedEvents = {contextmenu: 'menu', copy: 'clipboard', cut: 'clipboard', paste: 'clipboard', dragstart: 'clipboard'};
for (const [eventName, reason] of Object.entries(guardedEvents)) {
  document.addEventListener(eventName, event => {
    if (!examActive) return;
    event.preventDefault();
    warn(reason);
  });
}

document.addEventListener('selectionchange', () => {
  if (!examActive || fullscreenLock.open) return;
  const question = app.querySelector('fieldset');
  const selection = document.getSelection();
  if (!question || !selection?.rangeCount || selection.isCollapsed || !selection.toString().trim()) return;
  if (!selection.getRangeAt(0).intersectsNode(question)) return;
  selection.removeAllRanges();
  warn('clipboard', 'Выделение текста вопроса и вариантов ответа заблокировано.');
});

document.addEventListener('keydown', event => {
  if (!examActive) return;
  const key = event.key.toLowerCase();
  const command = event.ctrlKey || event.metaKey;
  if (command && !event.shiftKey && ['c', 'x', 'v'].includes(key)) {
    event.preventDefault();
    if (!event.repeat) warn('clipboard');
  } else if (key === 'f12' || (command && ['p', 's', 'u'].includes(key)) ||
      (command && event.shiftKey && ['i', 'j', 'c'].includes(key))) {
    event.preventDefault();
    if (!event.repeat) warn('shortcut');
  }
});
window.addEventListener('beforeprint', () => warn('shortcut'));

function load() {
  try {
    return JSON.parse(localStorage.getItem(key));
  } catch {
    return null;
  }
}

function save() {
  try {
    localStorage.setItem(key, JSON.stringify(attempt));
  } catch {
    saved = false;
  }
}

function shuffle(values) {
  for (let i = values.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [values[i], values[j]] = [values[j], values[i]];
  }
  return values;
}

function setScreen(html, focus = 'h1') {
  app.innerHTML = html;
  const heading = app.querySelector(focus);
  if (heading) {
    heading.tabIndex = -1;
    heading.focus({preventScroll: true});
  }
}

function home() {
  setScreen(`
    <section class="hero">
      <div class="hero-copy">
        <h1>Основы <span>ООП в C#</span></h1>
        <p>30 случайных вопросов из банка из 100 по классам, принципам ООП, интерфейсам, делегатам и LINQ.</p>
      </div>
      <div class="hero-art" aria-hidden="true"><span></span><span></span><span></span></div>
    </section>
    <h2 class="section-title">Выберите свою группу</h2>
    <nav class="groups" aria-label="Группы">
      ${Object.entries(groups).map(([id, name]) =>
        `<a class="group" href="?group=${id}">${name}<span aria-hidden="true">→</span></a>`).join('')}
    </nav>`);
}

function start() {
  examActive = false;
  setScreen(`
    <section class="panel narrow stack">
      <a href="./index.html">← Все группы</a>
      <div class="topic">${groups[group]}</div>
      <h1>Тест по ООП</h1>
      <p>В тесте ${questionsPerAttempt} случайных вопросов. На выполнение отводится 30 минут; по истечении времени результат отправится автоматически. В каждом вопросе выберите один ответ. По окончании можно скачать отчёт.</p>
      <p class="exam-notice">Оставайтесь на вкладке теста. Если выйти из полного экрана, вопросы откроются снова после возврата. За уход со страницы, смену окна, выход из полного экрана и заблокированные действия выдаётся предупреждение. Первое без штрафа, каждое следующее снимает 5 баллов из 100.</p>
      <p class="muted">${databaseEnabled
        ? 'Черновик сохраняется в браузере. После завершения имя, группа, ответы и балл попадут в журнал преподавателя.'
        : 'Облачный журнал пока не подключён. Результат можно скачать после теста.'}</p>
      <form class="stack">
        <label>Имя и фамилия<input name="student" type="text" required maxlength="100" autocomplete="name"></label>
        <div><button class="primary">Начать тест</button></div>
      </form>
    </section>`);
  app.querySelector('form').addEventListener('submit', (event) => {
    event.preventDefault();
    const input = event.currentTarget.elements.student;
    const student = input.value.trim();
    if (!student) {
      input.value = '';
      input.reportValidity();
      return;
    }
    attempt = {
      student,
      current: 0,
      answers: {},
      order: shuffle(questions.map((_, index) => index)).slice(0, questionsPerAttempt),
      options: questions.map(() => shuffle([0, 1, 2, 3])),
      finished: null,
      warnings: {},
      deadline: Date.now() + examDurationMs,
    };
    lastWarning = null;
    away = false;
    lastDeparture = -Infinity;
    save();
    quiz();
    enterFullscreen();
  });
}

function quiz() {
  examActive = true;
  document.body.classList.add('exam-active');
  const total = attempt.order.length;
  const position = attempt.current;
  const index = attempt.order[position];
  const question = questions[index];
  const selected = attempt.answers[index];
  const count = Object.keys(attempt.answers).length;
  const navOpen = app.querySelector('details')?.open ?? matchMedia('(min-width: 701px)').matches;
  setScreen(`
    <div class="test-layout">
      <div class="row"><strong>${groups[group]}</strong><span class="exam-timer" role="timer"></span><button id="fullscreen" type="button" hidden>На весь экран</button></div>
      <section class="panel stack">
        <div class="row"><strong>Вопрос ${position + 1} из ${total}</strong><span class="muted" id="count" aria-live="polite">Отвечено ${count} из ${total}</span></div>
        <progress max="${total}" value="${count}" aria-label="Отвечено вопросов"></progress>
        <p id="exam-warnings" class="exam-notice" role="status"></p>
        <p class="topic" id="topic"></p>
        <fieldset>
          <legend></legend>
          <pre id="code" hidden><code></code></pre>
          <div id="options"></div>
        </fieldset>
        <div class="row">
          <button id="back" ${position === 0 ? 'disabled' : ''}>Назад</button>
          <button id="next" class="primary">${position === total - 1 ? 'К завершению' : 'Далее'}</button>
        </div>
        <p class="muted" id="storage" ${saved ? 'hidden' : ''}>Браузер не сохраняет черновик. Оставьте вкладку открытой до завершения.</p>
      </section>
      <aside class="panel question-index">
        <details ${navOpen ? 'open' : ''}>
          <summary>Все вопросы</summary>
          <nav class="navigator" aria-label="Переход к вопросу">
            ${attempt.order.map((id, step) => `<button data-step="${step}" ${id in attempt.answers ? 'class="answered"' : ''} ${step === position ? 'aria-current="step"' : ''}>${step + 1}</button>`).join('')}
          </nav>
        </details>
        <button id="finish">Завершить тест</button>
      </aside>
    </div>`);
  showWarnings();
  app.querySelector('#fullscreen').onclick = enterFullscreen;
  app.querySelector('#topic').textContent = question.topic;
  const legend = app.querySelector('legend');
  legend.textContent = question.question;
  legend.tabIndex = -1;
  legend.focus({preventScroll: true});
  if (question.code) {
    const snippet = app.querySelector('#code');
    snippet.hidden = false;
    snippet.querySelector('code').textContent = question.code;
  }
  const options = app.querySelector('#options');
  for (const [slot, value] of attempt.options[index].entries()) {
    const label = document.createElement('label');
    const input = document.createElement('input');
    label.className = 'option';
    input.type = 'radio';
    input.name = 'answer';
    input.value = value;
    input.checked = selected === value;
    label.append(input, document.createTextNode(String.fromCharCode(65 + slot) + '. ' + question.options[value]));
    options.append(label);
  }
  options.addEventListener('change', (event) => {
    attempt.answers[index] = Number(event.target.value);
    save();
    const answered = Object.keys(attempt.answers).length;
    app.querySelector('#count').textContent = 'Отвечено ' + answered + ' из ' + total;
    app.querySelector('progress').value = answered;
    app.querySelector('[aria-current="step"]').classList.add('answered');
    app.querySelector('#storage').hidden = saved;
  });
  app.querySelector('.navigator').addEventListener('click', (event) => {
    if (event.target.matches('button')) go(Number(event.target.dataset.step));
  });
  app.querySelector('#back').onclick = () => go(position - 1);
  app.querySelector('#next').onclick = () => position === total - 1 ? finish() : go(position + 1);
  app.querySelector('#finish').onclick = finish;
  updateFullscreenLock();
  startTimer();
}

function go(position) {
  attempt.current = position;
  save();
  quiz();
  window.scrollTo(0, 0);
}

function finish() {
  const remaining = attempt.order.length - Object.keys(attempt.answers).length;
  setScreen(`
    <section class="panel narrow stack">
      <h1>Завершить тест?</h1>
      <p class="exam-timer" role="timer"></p>
      <p>${remaining ? 'Вопросов без ответа: ' + remaining + '. За них начисляется 0 баллов.' : 'Вы ответили на все вопросы.'}</p>
      <p id="exam-warnings" class="exam-notice" role="status"></p>
      <p id="submission-status" role="status" hidden></p>
      <div class="row">
        <button id="return" ${attempt.submissionId ? 'hidden' : ''}>Вернуться к тесту</button>
        <button class="primary" id="confirm">${databaseEnabled ? 'Отправить результат' : 'Показать результат'}</button>
      </div>
    </section>`);
  showWarnings();
  updateFullscreenLock();
  app.querySelector('#return').onclick = quiz;
  app.querySelector('#confirm').onclick = submit;
  window.scrollTo(0, 0);
}

async function submit() {
  examActive = false;
  clearInterval(timerId);
  attempt.scoringVersion = 3;
  document.body.classList.remove('exam-active');
  clearTimeout(blurTimer);
  updateFullscreenLock();
  if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  if (databaseEnabled) {
    const button = app.querySelector('#confirm');
    const status = app.querySelector('#submission-status');
    button.disabled = true;
    app.querySelector('#return').hidden = true;
    status.hidden = false;
    status.textContent = 'Сохраняем результат…';
    try {
      attempt.submissionId ??= crypto.randomUUID();
      attempt.submissionTime ??= new Date().toISOString();
      save();
      const selectedQuestions = new Set(attempt.order);
      // -2 marks a question outside this attempt, -1 marks a skipped question.
      const answers = questions.map((_, index) => selectedQuestions.has(index) ? (attempt.answers[index] ?? -1) : -2);
      const correct = answers.filter((answer, index) => answer === questions[index].answer).length;
      const answered = answers.filter(answer => answer >= 0).length;
      const {counts, count, penalty} = warningScore();
      const documentUrl = 'https://firestore.googleapis.com/v1/projects/' +
        databaseConfig.projectId + '/databases/(default)/documents/oop_attempts/' + attempt.submissionId;
      const response = await fetch(documentUrl, {
        method: 'PATCH',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({fields: {
          group: {stringValue: groups[group]},
          student: {stringValue: attempt.student},
          answers: {arrayValue: {values: answers.map(answer => ({integerValue: String(answer)}))}},
          correct: {integerValue: String(correct)},
          answered: {integerValue: String(answered)},
          total: {integerValue: String(attempt.order.length)},
          warnings: {integerValue: String(count)},
          warningCounts: {mapValue: {fields: Object.fromEntries(
            Object.keys(warningMessages).map(reason => [reason, {integerValue: String(counts[reason] ?? 0)}])
          )}},
          penalty: {integerValue: String(penalty)},
          scoringVersion: {integerValue: '3'},
          submittedAt: {timestampValue: attempt.submissionTime},
        }}),
        signal: AbortSignal.timeout(15000),
      });
      if (!response.ok) throw new Error('Submission failed');
      const document = await response.json();
      if (!Number.isFinite(Date.parse(document.createTime))) throw new Error('Invalid receipt');
      attempt.receipt = {correct, answered};
      attempt.finished = document.createTime;
    } catch {
      status.textContent = 'Подтверждение от базы не получено. Повторите отправку.';
      button.disabled = false;
      button.textContent = 'Повторить отправку';
      return;
    }
  } else {
    attempt.finished = new Date().toISOString();
  }
  save();
  result();
}

function result() {
  const total = attempt.order.length;
  const correct = attempt.receipt?.correct ?? questions.filter((q, index) => attempt.answers[index] === q.answer).length;
  const answered = attempt.receipt?.answered ?? Object.keys(attempt.answers).length;
  const {count, penalty: currentPenalty} = warningScore();
  const penalty = attempt.scoringVersion === 3 ? currentPenalty : (attempt.scoringVersion === 2 ? 3 : 1) * Math.max(0, count - 1);
  const finalScore = attempt.receipt?.finalScore ?? Math.max(0, correct - penalty);
  const score100 = attempt.scoringVersion === 3
    ? Math.max(0, Math.round(correct / total * 100) - penalty)
    : Math.round(finalScore / total * 100);
  const penalty100 = attempt.scoringVersion === 3 ? penalty : Math.round(penalty / total * 100);
  const percent = Math.round(correct / total * 100);
  setScreen(`
    <section class="panel narrow stack">
      <a href="./index.html">← Все группы</a>
      <div class="topic">${groups[group]}</div>
      <h1>Результат теста</h1>
      <p id="student"></p>
      <div class="result-summary">
        <p class="score">${score100} из 100</p>
        <p>Верно: ${correct} (${percent}%) · Отвечено: ${answered} из ${total}</p>
        <p>Предупреждений: ${count} · Штраф: ${penalty100} баллов из 100</p>
      </div>
      <p class="muted">${attempt.receipt ? 'Результат сохранён в журнале преподавателя.' : 'Результат сохранён только в этом браузере.'}</p>
      <div class="row"><button id="download" class="primary">Скачать отчёт</button><button id="restart">Новая попытка</button></div>
    </section>`);
  app.querySelector('#student').textContent = attempt.student;
  app.querySelector('#download').onclick = () => {
    const date = new Date(attempt.finished).toLocaleString('ru-RU');
    const report = ['Тест по основам ООП в C#', groups[group], 'Учащийся: ' + attempt.student,
      'Дата завершения: ' + date, 'Итоговый балл: ' + score100 + ' из 100',
      'Верных ответов: ' + correct, 'Предупреждений: ' + count + ', штраф: ' + penalty100 + ' баллов из 100',
      'Отвечено: ' + answered + ' из ' + total, ''].join('\r\n');
    const url = URL.createObjectURL(new Blob(['\uFEFF', report], {type: 'text/plain;charset=utf-8'}));
    const link = document.createElement('a');
    link.href = url;
    link.download = 'oop-result-group-' + group + '.txt';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  app.querySelector('#restart').onclick = () => {
    if (confirm('Начать новую попытку? Сохранённый результат будет удалён после начала теста.')) start();
  };
}

if (Object.hasOwn(groups, group)) {
  attempt = load();
  if (attempt && !attempt.finished && !attempt.submissionId && !attempt.deadline) {
    attempt.deadline = Date.now() + examDurationMs;
    save();
  }
  if (attempt && !attempt.finished && attempt.order.length > questionsPerAttempt) {
    attempt.order = attempt.order.slice(0, questionsPerAttempt);
    attempt.current = Math.min(attempt.current, questionsPerAttempt - 1);
    attempt.answers = Object.fromEntries(attempt.order
      .filter(index => index in attempt.answers)
      .map(index => [index, attempt.answers[index]]));
    delete attempt.submissionId;
    delete attempt.submissionTime;
    save();
  }
  if (attempt?.finished) result();
  else if (attempt?.submissionId) finish();
  else if (attempt) quiz();
  else start();
} else {
  home();
}


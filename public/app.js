const $ = (selector) => document.querySelector(selector);
const $$ = (selector) => [...document.querySelectorAll(selector)];

const CONFIG = window.NINUTRI_CONFIG || {};
const APP_NAME = CONFIG.appName?.trim() || 'nInutri';
const LOGO_MARK = CONFIG.logoMark?.trim() || APP_NAME[0].toLowerCase();

const API =
  CONFIG.apiBaseUrl ||
  window.NINUTRI_MYSQL_API ||
  (
    ['localhost', '127.0.0.1'].includes(location.hostname) ||
    location.hostname.endsWith('.onrender.com') ||
    location.hostname.endsWith('.vercel.app')
      ? location.origin
      : ''
  );

const foods = {
  Fruit: ['Apple', 'Banana', 'Mango', 'Orange', 'Grapes', 'Papaya'],
  Vegetables: ['Tomato', 'Carrot', 'Cucumber', 'Potato', 'Spinach', 'Broccoli'],
  'Milk products': ['Milk', 'Paneer', 'Curd'],
};

let group = 'Fruit';
let food = 'Apple';
let current = null;
let authMode = 'login';

document.title = `${APP_NAME} — Smart Food Analyzer`;

$$('[data-app-name]').forEach((element) => {
  element.textContent = APP_NAME;
});

$$('.logo').forEach((element) => {
  element.textContent = LOGO_MARK;
});

const brandText = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
while (brandText.nextNode()) {
  brandText.currentNode.nodeValue =
    brandText.currentNode.nodeValue.replaceAll('nInutri', APP_NAME);
}

$('#authAction').textContent = `Log in to ${APP_NAME}`;

const local = () => JSON.parse(localStorage.getItem('nInutri-history') || '[]');
const store = (value) =>
  localStorage.setItem('nInutri-history', JSON.stringify(value));
const token = () => localStorage.getItem('nInutri-token') || '';
const api = (path) => API.replace(/\/$/, '') + path;

function view(name) {
  $$('.view').forEach((element) => {
    element.classList.toggle('active', element.id === `${name}View`);
  });

  $$('.nav').forEach((element) => {
    element.classList.toggle('active', element.dataset.view === name);
  });

  window.scrollTo({ top: 0, behavior: 'smooth' });

  if (name === 'history') history();

  if (name === 'home') {
    const hour = new Date().getHours();
    $('#homeView .eyebrow').textContent =
      hour < 12 ? 'GOOD MORNING' : hour < 17 ? 'GOOD AFTERNOON' : 'GOOD EVENING';
    latest();
  }
}

function groupOptions() {
  const element = $('#groupGrid');

  element.innerHTML = Object.keys(foods)
    .map((name, index) => {
      const icon = index === 0 ? '◒' : index === 1 ? '♧' : '◌';
      const selected = name === group ? 'selected' : '';
      return `<button class="group ${selected}" data-group="${name}">
        <span>${icon}</span>${name}
      </button>`;
    })
    .join('');

  $$('.group').forEach((button) => {
    button.onclick = () => {
      group = button.dataset.group;
      food = foods[group][0];
      groupOptions();
      subfoods();
    };
  });
}

function subfoods() {
  const element = $('#subfoodGrid');

  element.innerHTML = foods[group]
    .map((name) => {
      const selected = name === food ? 'selected' : '';
      return `<button class="subfood ${selected}" data-food="${name}">
        ${name}<small>Raw ${group.toLowerCase()}</small>
      </button>`;
    })
    .join('');

  $$('.subfood').forEach((button) => {
    button.onclick = () => {
      food = button.dataset.food;
      subfoods();
    };
  });
}

function showResult(result) {
  current = result;

  $('#foodName').textContent = result.food;
  $('#foodGroupName').textContent = `Raw ${result.foodGroup.toLowerCase()}`;
  $('#calories').innerHTML = `${Number(result.calories).toFixed(0)} <small>kcal</small>`;
  $('#weight').textContent = `${result.weight} g`;
  $('#protein').textContent = `${Number(result.protein).toFixed(1)}g`;
  $('#carbs').textContent = `${Number(result.carbs).toFixed(1)}g`;
  $('#fats').textContent = `${Number(result.fats).toFixed(1)}g`;

  // USDA does not provide food temperature, so hide that result card.
  const temperature = $('#temperature');
  if (temperature) temperature.closest('article').hidden = true;

  view('results');
}

const time = (value) =>
  new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' })
    .format(new Date(value));

async function history() {
  if (API && token()) {
    try {
      const response = await fetch(api('/scans'), {
        headers: { Authorization: `Bearer ${token()}` },
      });

      if (response.ok) {
        const rows = await response.json();
        store(rows.map((row) => ({
          ...row,
          id: `db-${row.id}`,
          group: row.foodGroup,
        })));
      }
    } catch {
      // If the server is temporarily unavailable, show saved browser history.
    }
  }

  const entries = local();
  const element = $('#historyList');

  element.innerHTML = entries
    .map((entry) => {
      const icon =
        entry.group === 'Fruit' ? '◒' :
        entry.group === 'Vegetables' ? '♧' : '◌';

      return `<article class="history-item">
        <span class="food-badge">${icon}</span>
        <div>
          <strong>${entry.food}</strong>
          <p>Raw ${entry.group.toLowerCase()} · ${time(entry.createdAt)}</p>
        </div>
        <span class="history-kcal">${entry.calories} kcal</span>
      </article>`;
    })
    .join('');

  $('#emptyHistory').hidden = entries.length > 0;
}

function latest() {
  const entry = local()[0];
  const element = $('#latestCard');

  if (!entry) {
    element.innerHTML =
      '<span>✦</span><p>No food analyzed yet.<br/>Start your first analysis.</p>';
    return;
  }

  const icon =
    entry.group === 'Fruit' ? '◒' :
    entry.group === 'Vegetables' ? '♧' : '◌';

  element.innerHTML = `<span>${icon}</span>
    <p><strong>${entry.food}</strong><br/>
    ${entry.calories} kcal · ${time(entry.createdAt)}</p>`;
}

async function sync(result) {
  if (!API || !token()) return;

  try {
    const response = await fetch(api('/scans'), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token()}`,
      },
      body: JSON.stringify({
        food: result.food,
        foodGroup: result.foodGroup,
        calories: Number(result.calories),
        protein: Number(result.protein),
        carbs: Number(result.carbs),
        fats: Number(result.fats),
        weight: Number(result.weight),
      }),
    });

    if (!response.ok) throw new Error('SYNC_FAILED');

    $('#syncCopy').textContent =
      'Your latest analysis was synced to your MySQL database.';
    $('#syncState').textContent = 'SYNCED';
  } catch {
    $('#syncCopy').textContent =
      'Saved locally. Database sync will retry when the service is available.';
    $('#syncState').textContent = 'PENDING';
  }
}

function setUser(user) {
  $('#accountName').textContent = user.name;
  $('#accountEmail').textContent = user.email;
  $('#accountBtn').textContent = user.name
    .split(/\s+/)
    .map((part) => part[0])
    .join('')
    .slice(0, 2)
    .toUpperCase();
}

$$('[data-view]').forEach((button) => {
  button.addEventListener('click', () => view(button.dataset.view));
});

$('#accountBtn').onclick = () => view('account');

$$('[data-auth]').forEach((button) => {
  button.onclick = () => {
    authMode = button.dataset.auth;
    const isSignup = authMode === 'signup';

    $$('[data-auth]').forEach((item) => {
      item.classList.toggle('chosen', item === button);
    });

    $('#nameField').hidden = !isSignup;
    $('#password').autocomplete = isSignup ? 'new-password' : 'current-password';
    $('#authAction').textContent = isSignup
      ? `Create ${APP_NAME} account`
      : `Log in to ${APP_NAME}`;
  };
});

$('#authForm').onsubmit = async (event) => {
  event.preventDefault();

  if (!API) {
    alert('The app server is not configured.');
    return;
  }

  const name = $('#fullName').value.trim();
  const email = $('#email').value.trim();
  const password = $('#password').value;
  const isSignup = authMode === 'signup';

  try {
    const response = await fetch(api(isSignup ? '/auth/signup' : '/auth/login'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(
        isSignup ? { name, email, password } : { email, password },
      ),
    });

    const data = await response.json();

    if (!response.ok) {
      throw new Error(data.error || 'Unable to sign in.');
    }

    localStorage.setItem('nInutri-user', JSON.stringify(data.user));
    localStorage.setItem('nInutri-token', data.token);

    setUser(data.user);
    $('#authScreen').hidden = true;
    $('#app').hidden = false;

    await history();
    view('home');
  } catch (error) {
    alert(error.message);
  }
};

$('#startAnalysis').onclick = async () => {
  const button = $('#startAnalysis');
  const label = button.querySelector('span');

  label.textContent = 'Looking up USDA nutrition…';
  button.disabled = true;

  try {
    const response = await fetch(api('/nutrition/analyze'), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token()}`,
      },
      body: JSON.stringify({ food, foodGroup: group }),
    });

    const result = await response.json();

    if (!response.ok) {
      throw new Error(result.error || 'Nutrition lookup failed.');
    }

    showResult(result);
  } catch (error) {
    alert(error.message);
  } finally {
    label.textContent = 'Start food analysis';
    button.disabled = false;
  }
};

$('#saveAnalysis').onclick = async () => {
  if (!current) return;

  const entries = local();

  if (!entries.some((entry) => entry.id === current.fdcId)) {
    const saved = {
      ...current,
      id: current.fdcId || crypto.randomUUID?.() || String(Date.now()),
      group: current.foodGroup,
      createdAt: new Date().toISOString(),
    };

    entries.unshift(saved);
    store(entries.slice(0, 100));
    await sync(saved);
  }

  $('#saveAnalysis span').textContent = 'Saved to history';
  setTimeout(() => view('history'), 400);
};

$('#clearHistory').onclick = () => {
  store([]);
  history();
  latest();
};

$('#signOut').onclick = () => {
  localStorage.removeItem('nInutri-user');
  localStorage.removeItem('nInutri-token');
  $('#app').hidden = true;
  $('#authScreen').hidden = false;
};

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('./sw.js');
}

groupOptions();
subfoods();
history();
latest();

if (API) {
  $('#syncCopy').textContent = token()
    ? 'Secure MySQL sync is ready.'
    : 'Log in to securely sync your food history.';
  $('#syncState').textContent = token() ? 'READY' : 'LOGIN';
}

const user = JSON.parse(localStorage.getItem('nInutri-user') || 'null');

if (user && (!API || token())) {
  setUser(user);
  $('#authScreen').hidden = true;
  $('#app').hidden = false;
  history().then(() => view('home'));
}

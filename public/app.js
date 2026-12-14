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

const NUS_SERVICE_UUID = '6e400001-b5a3-f393-e0a9-e50e24dcca9e';
const NUS_TX_UUID = '6e400003-b5a3-f393-e0a9-e50e24dcca9e';

const foods = {
  Fruit: ['Apple', 'Banana', 'Mango', 'Orange', 'Grapes', 'Papaya'],
  Vegetables: ['Tomato', 'Carrot', 'Cucumber', 'Potato', 'Spinach', 'Broccoli'],
  Grains: ['Rice', 'Wheat', 'Oats', 'Corn', 'Millet', 'Quinoa', 'Barley'],
  'Milk products': ['Milk', 'Paneer', 'Curd', 'Yogurt', 'Cheese'],
};

const SAVABLE_GROUPS = ['Fruit', 'Vegetables', 'Milk products'];

let current = null;
let authMode = 'login';
let bleDevice = null;
let bleCharacteristic = null;
let bleBuffer = '';
let bleDecoder = new TextDecoder();

const local = () => JSON.parse(localStorage.getItem('nInutri-history') || '[]');
const store = (value) =>
  localStorage.setItem('nInutri-history', JSON.stringify(value));
const token = () => localStorage.getItem('nInutri-token') || '';
const api = (path) => API.replace(/\/$/, '') + path;

document.title = `${APP_NAME} — Live Food Analyzer`;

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

// Replace USDA and sample-result wording still present in index.html.
const textChanges = [
  ['#authScreen .auth-card .eyebrow', 'SMART NIR FOOD ANALYZER'],
  ['#authScreen .auth-card .lede', 'Connect your analyzer to receive live food readings.'],
  ['.device-status span', 'Analyzer disconnected'],
  ['.analyzer-card .device-label', 'SMART-NIR-ANALYZER'],
  ['.analyzer-card h2', 'Ready to<br/>scan food.'],
  ['.analyzer-card p', 'Connect your ESP32 analyzer to receive its live scan.'],
  ['#homeView .lede', 'View live readings from your ESP32 food analyzer.'],
  ['#analyzeView .eyebrow', 'LIVE DEVICE SCAN'],
  ['#analyzeView h1', 'Connect your<br/><em>analyzer.</em>'],
  ['#analyzeView .lede', 'Place the analyzer nearby and connect over Bluetooth.'],
  ['#startAnalysis span', 'Connect to analyzer'],
  ['#analyzeView .footnote', 'Keep this page open while the analyzer sends a scan.'],
  ['#resultsView .eyebrow', 'ESP32 FOOD RESULT'],
  ['#resultsView .success', 'DEVICE SCAN'],
  ['#resultsView .energy-card > span', 'Energy for scanned portion'],
  ['#resultsView .energy-card > p', 'Predicted by the model running on your ESP32.'],
  ['#resultsView .footnote', 'Nutrition predictions are from your ESP32 model.'],
];

for (const [selector, text] of textChanges) {
  const element = $(selector);
  if (element) element.innerHTML = text;
}

// This app receives food identification from the hardware, so hide the old
// manual food selectors if they are still present in index.html.
$$('#analyzeView .select-block').forEach((element) => {
  element.hidden = true;
});

// Add the temperature card back if the current HTML does not have one.
const metricGrid = $('#resultsView .metric-grid');
if (metricGrid && !$('#temperature')) {
  metricGrid.insertAdjacentHTML(
    'beforeend',
    `<article id="temperatureCard">
      <span class="metric temp">°</span>
      <p>Temperature</p>
      <strong id="temperature">—</strong>
    </article>`,
  );
}

$('#foodName').textContent = 'Waiting for analyzer';
$('#foodGroupName').textContent = 'On-device model';
$('#calories').innerHTML = '— <small>kcal</small>';
$('#weight').textContent = '—';
$('#protein').textContent = '—';
$('#carbs').textContent = '—';
$('#fats').textContent = '—';
if ($('#temperature')) $('#temperature').textContent = '—';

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
    const eyebrow = $('#homeView .eyebrow');
    if (eyebrow) {
      eyebrow.textContent =
        hour < 12 ? 'GOOD MORNING' :
        hour < 17 ? 'GOOD AFTERNOON' : 'GOOD EVENING';
    }
    latest();
  }
}

function guessFoodGroup(foodName) {
  const cleanName = String(foodName || '')
    .toLowerCase()
    .replace(/[,()[\]]/g, ' ')
    .trim();

  for (const [groupName, groupFoods] of Object.entries(foods)) {
    if (
      groupFoods.some((item) => {
        const cleanItem = item.toLowerCase();
        return cleanName === cleanItem || cleanName.startsWith(`${cleanItem} `);
      })
    ) {
      return groupName;
    }
  }

  return '';
}

function showResult(result) {
  current = result;

  $('#foodName').textContent = result.food;
  $('#foodGroupName').textContent = result.foodGroup || 'On-device model';
  $('#calories').innerHTML =
    `${Number(result.calories).toFixed(1)} <small>kcal</small>`;
  $('#weight').textContent = `${Number(result.weight).toFixed(2)} g`;
  $('#protein').textContent = `${Number(result.protein).toFixed(2)}g`;
  $('#carbs').textContent = `${Number(result.carbs).toFixed(2)}g`;
  $('#fats').textContent = `${Number(result.fats).toFixed(2)}g`;

  const temperature = $('#temperature');
  if (temperature) {
    temperature.textContent = `${Number(result.temperature).toFixed(2)}°C`;
  }

  const energyLabel = $('#resultsView .energy-card > span');
  if (energyLabel) {
    energyLabel.textContent = `Energy for ${Number(result.weight).toFixed(2)} g`;
  }

  const status = $('.device-status span');
  if (status) status.textContent = 'Analyzer connected';

  view('results');
}

function parseDeviceMessage(line) {
  let message;

  try {
    message = JSON.parse(line);
  } catch (error) {
    console.error('Could not parse ESP32 JSON message:', error);
    return;
  }

  const foodName = String(message.food || '').trim();
  const values = {
    weight: Number(message.weight_g),
    temperature: Number(message.temp_c),
    protein: Number(message.protein_g),
    carbs: Number(message.carbs_g),
    fats: Number(message.fat_g),
    calories: Number(message.calories_kcal),
  };

  if (
    !foodName ||
    Object.values(values).some((value) => !Number.isFinite(value))
  ) {
    console.error('ESP32 message is missing a food name or numeric readings:', message);
    return;
  }

  current = {
    id: `local-${crypto.randomUUID?.() || Date.now()}`,
    food: foodName,
    foodGroup: message.foodGroup || message.food_group || guessFoodGroup(foodName),
    weight: values.weight,
    temperature: values.temperature,
    protein: values.protein,
    carbs: values.carbs,
    fats: values.fats,
    calories: values.calories,
    createdAt: new Date().toISOString(),
  };

  showResult(current);
}

function handleBleNotification(event) {
  const dataView = event.target.value;
  const bytes = new Uint8Array(
    dataView.buffer,
    dataView.byteOffset,
    dataView.byteLength,
  );

  bleBuffer += bleDecoder.decode(bytes, { stream: true });

  let newlineIndex;
  while ((newlineIndex = bleBuffer.indexOf('\n')) !== -1) {
    const line = bleBuffer.slice(0, newlineIndex).trim();
    bleBuffer = bleBuffer.slice(newlineIndex + 1);

    if (line) parseDeviceMessage(line);
  }

  // Avoid accumulating an invalid or incomplete message indefinitely.
  if (bleBuffer.length > 4096) {
    console.warn('Discarding an oversized incomplete BLE message.');
    bleBuffer = '';
    bleDecoder = new TextDecoder();
  }
}

function onBleDisconnected() {
  bleCharacteristic = null;
  bleBuffer = '';
  bleDecoder = new TextDecoder();

  const status = $('.device-status span');
  if (status) status.textContent = 'Analyzer disconnected';

  const label = $('#startAnalysis span');
  if (label) label.textContent = 'Connect to analyzer';
}

async function connectToAnalyzer() {
  if (!navigator.bluetooth) {
    throw new Error(
      'Bluetooth is not available in this browser. Try Chrome on desktop or Android.',
    );
  }

  if (bleDevice?.gatt?.connected) {
    bleDevice.gatt.disconnect();
    return;
  }

  bleBuffer = '';
  bleDecoder = new TextDecoder();

  bleDevice = await navigator.bluetooth.requestDevice({
    filters: [{ name: 'Smart-NIR-Analyzer' }],
    optionalServices: [NUS_SERVICE_UUID],
  });

  bleDevice.addEventListener('gattserverdisconnected', onBleDisconnected);

  const server = await bleDevice.gatt.connect();
  const service = await server.getPrimaryService(NUS_SERVICE_UUID);
  bleCharacteristic = await service.getCharacteristic(NUS_TX_UUID);

  await bleCharacteristic.startNotifications();
  bleCharacteristic.addEventListener(
    'characteristicvaluechanged',
    handleBleNotification,
  );

  const status = $('.device-status span');
  if (status) status.textContent = 'Analyzer connected — waiting for scan';

  $('#startAnalysis span').textContent = 'Disconnect analyzer';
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
        const localOnly = local().filter((entry) =>
          String(entry.id).startsWith('local-'),
        );

        const databaseRows = rows.map((row) => ({
          ...row,
          id: `db-${row.id}`,
          group: row.foodGroup,
        }));

        store([...databaseRows, ...localOnly].slice(0, 100));
      }
    } catch {
      // Display locally saved history if the server is temporarily unavailable.
    }
  }

  const entries = local();
  const list = $('#historyList');

  list.innerHTML = entries
    .map((entry) => {
      const groupName = entry.group || entry.foodGroup || 'Device reading';
      const icon =
        groupName === 'Fruit' ? '◒' :
        groupName === 'Vegetables' ? '♧' :
        groupName === 'Grains' ? '▤' : '◌';

      return `<article class="history-item">
        <span class="food-badge">${icon}</span>
        <div>
          <strong>${entry.food}</strong>
          <p>${groupName} · ${time(entry.createdAt)}</p>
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
      '<span>✦</span><p>No device readings yet.<br/>Connect the analyzer to begin.</p>';
    return;
  }

  const groupName = entry.group || entry.foodGroup || 'Device reading';
  const icon =
    groupName === 'Fruit' ? '◒' :
    groupName === 'Vegetables' ? '♧' :
    groupName === 'Grains' ? '▤' : '◌';

  element.innerHTML = `<span>${icon}</span>
    <p><strong>${entry.food}</strong><br/>
    ${entry.calories} kcal · ${time(entry.createdAt)}</p>`;
}

async function sync(result) {
  if (!API || !token()) return false;

  if (!SAVABLE_GROUPS.includes(result.foodGroup)) {
    $('#syncCopy').textContent =
      'This reading is saved on this device. Database history needs a supported food group.';
    $('#syncState').textContent = 'LOCAL';
    return false;
  }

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

    if (!response.ok) throw new Error('Database save failed.');

    $('#syncCopy').textContent = 'Your analyzer reading was saved to your database.';
    $('#syncState').textContent = 'SYNCED';
    return true;
  } catch {
    $('#syncCopy').textContent =
      'Saved on this device. Database sync failed; try again later.';
    $('#syncState').textContent = 'PENDING';
    return false;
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
    if (!response.ok) throw new Error(data.error || 'Unable to sign in.');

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

  if (bleDevice?.gatt?.connected) {
    bleDevice.gatt.disconnect();
    return;
  }

  label.textContent = 'Choose analyzer…';
  button.disabled = true;

  try {
    await connectToAnalyzer();
  } catch (error) {
    alert(error.message || 'Could not connect to the analyzer.');
    label.textContent = 'Connect to analyzer';
  } finally {
    button.disabled = false;
  }
};

$('#saveAnalysis').onclick = async () => {
  if (!current) {
    alert('Connect the analyzer and wait for a scan first.');
    return;
  }

  const entries = local();

  if (!entries.some((entry) => entry.id === current.id)) {
    const saved = {
      ...current,
      group: current.foodGroup || 'Device reading',
    };

    entries.unshift(saved);
    store(entries.slice(0, 100));
    await sync(saved);
  }

  $('#saveAnalysis span').textContent = 'Saved';
  setTimeout(() => {
    $('#saveAnalysis span').textContent = 'Save to history';
    view('history');
  }, 500);
};

$('#clearHistory').onclick = () => {
  store([]);
  history();
  latest();
};

$('#signOut').onclick = () => {
  if (bleDevice?.gatt?.connected) bleDevice.gatt.disconnect();

  localStorage.removeItem('nInutri-user');
  localStorage.removeItem('nInutri-token');
  $('#app').hidden = true;
  $('#authScreen').hidden = false;
};

groupOptions();
subfoods();
history();
latest();

if (API) {
  $('#syncCopy').textContent = token()
    ? 'Database sync is ready for supported food groups.'
    : 'Log in to save analyzer readings to your database.';
  $('#syncState').textContent = token() ? 'READY' : 'LOGIN';
}

const user = JSON.parse(localStorage.getItem('nInutri-user') || 'null');

if (user && (!API || token())) {
  setUser(user);
  $('#authScreen').hidden = true;
  $('#app').hidden = false;
  history().then(() => view('home'));
}

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('./sw.js');
}

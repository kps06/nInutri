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

const BLE_DEVICE_NAME = 'NInutri';
const NUS_SERVICE_UUID = '6e400001-b5a3-f393-e0a9-e50e24dcca9e';
const NUS_TX_UUID = '6e400003-b5a3-f393-e0a9-e50e24dcca9e';

const foods = {
  Fruit: ['Orange', 'Apple', 'Banana', 'Banana (Elichi)'],
};

const SAVABLE_GROUPS = ['Fruit', 'Vegetables', 'Milk products'];

let current = null;
let authMode = 'login';
let bleDevice = null;
let bleCharacteristic = null;
let bleBuffer = '';
let bleDecoder = new TextDecoder();
let selectedFruit = '';
let toastTimer = null;

const local = () => {
  try {
    return JSON.parse(localStorage.getItem('nInutri-history') || '[]');
  } catch {
    return [];
  }
};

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

// Hide the old, empty food group and food type fields.
$$('#analyzeView .select-block').forEach((element) => {
  element.hidden = true;
});

// Add a temperature card if the page does not already have one.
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

// Add the connection toast and fruit selection dialog.
const flowStyles = document.createElement('style');
flowStyles.textContent = `
  #analyzerToast {
    position: fixed;
    z-index: 10002;
    left: 50%;
    bottom: 94px;
    transform: translate(-50%, 16px);
    opacity: 0;
    pointer-events: none;
    padding: 14px 20px;
    border: 1px solid rgba(255, 61, 69, .45);
    border-radius: 14px;
    color: #f8f5f5;
    background: #211819;
    box-shadow: 0 12px 36px rgba(0, 0, 0, .4);
    font: 500 14px/1.4 system-ui, sans-serif;
    transition: opacity .2s ease, transform .2s ease;
  }
  #analyzerToast.visible {
    opacity: 1;
    transform: translate(-50%, 0);
  }
  #fruitFlowOverlay {
    position: fixed;
    z-index: 10001;
    inset: 0;
    display: grid;
    place-items: center;
    padding: 20px;
    background: rgba(0, 0, 0, .72);
    backdrop-filter: blur(8px);
  }
  #fruitFlowOverlay[hidden] {
    display: none;
  }
  #fruitFlowDialog {
    width: min(100%, 520px);
    padding: 28px;
    border: 1px solid rgba(255, 61, 69, .35);
    border-radius: 24px;
    color: #f7f3f3;
    background: #151314;
    box-shadow: 0 24px 80px rgba(0, 0, 0, .6);
    font-family: inherit;
  }
  #fruitFlowDialog .flow-eyebrow {
    margin: 0 0 10px;
    color: #ff555c;
    font: 700 11px/1.4 ui-monospace, monospace;
    letter-spacing: .16em;
    text-transform: uppercase;
  }
  #fruitFlowDialog h2 {
    margin: 0 0 8px;
    font-size: clamp(25px, 6vw, 34px);
    line-height: 1.1;
    letter-spacing: -.04em;
  }
  #fruitFlowDialog .flow-copy {
    margin: 0 0 22px;
    color: #a9a2a4;
    font-size: 14px;
    line-height: 1.55;
  }
  #fruitFlowDialog button {
    min-height: 50px;
    padding: 12px 16px;
    border: 1px solid #393235;
    border-radius: 13px;
    color: #f8f5f5;
    background: #1c191a;
    font-family: inherit;
    font-size: 15px;
    font-weight: 600;
    line-height: 1.3;
    cursor: pointer;
    transition: border-color .15s ease, background .15s ease, transform .15s ease;
  }
  #fruitFlowDialog button:hover {
    border-color: #f0444b;
    background: #28191b;
    transform: translateY(-1px);
  }
  #fruitFlowDialog .flow-primary {
    border-color: #ed343d;
    background: #ed343d;
  }
  #fruitFlowDialog .flow-primary:hover {
    border-color: #ff555c;
    background: #ff424a;
  }
  #fruitFlowDialog .flow-close {
    float: right;
    width: 38px;
    min-height: 38px;
    padding: 0;
    border-radius: 50%;
    color: #b8b0b2;
    font-size: 21px;
  }
  #fruitFlowDialog .flow-options {
    display: grid;
    gap: 10px;
  }
  #fruitFlowDialog .flow-fruits {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 10px;
  }
  @media (max-width: 420px) {
    #fruitFlowDialog { padding: 22px; }
    #fruitFlowDialog .flow-fruits { grid-template-columns: 1fr; }
  }
`;
document.head.appendChild(flowStyles);

document.body.insertAdjacentHTML(
  'beforeend',
  `<div id="analyzerToast" role="status" aria-live="polite"></div>
   <div id="fruitFlowOverlay" hidden>
     <section id="fruitFlowDialog" role="dialog" aria-modal="true"
       aria-labelledby="fruitFlowTitle">
       <button class="flow-close" id="closeFruitFlow" aria-label="Close">×</button>
       <p class="flow-eyebrow">SMART-NIR-ANALYZER</p>
       <h2 id="fruitFlowTitle">Choose a food category</h2>
       <p class="flow-copy" id="fruitFlowCopy">
         Your analyzer is connected. Choose a category to continue.
       </p>
       <div class="flow-options" id="fruitFlowOptions">
         <button class="flow-primary" id="selectFoodCategory">
           Select food category
         </button>
       </div>
     </section>
   </div>`,
);

function showToast(message) {
  const toast = $('#analyzerToast');
  if (!toast) return;

  toast.textContent = message;
  toast.classList.add('visible');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove('visible'), 3000);
}

function closeFruitFlow() {
  const overlay = $('#fruitFlowOverlay');
  if (overlay) overlay.hidden = true;
}

function openFruitFlow() {
  const overlay = $('#fruitFlowOverlay');
  const title = $('#fruitFlowTitle');
  const copy = $('#fruitFlowCopy');
  const options = $('#fruitFlowOptions');

  if (!overlay || !title || !copy || !options) return;

  selectedFruit = '';
  title.textContent = 'Choose a food category';
  copy.textContent = 'Your analyzer is connected. Choose a category to continue.';
  options.innerHTML =
    '<button class="flow-primary" id="selectFoodCategory">Select food category</button>';

  $('#selectFoodCategory').onclick = () => {
    title.textContent = 'Select food category';
    copy.textContent = 'Choose the type of food you are going to scan.';
    options.innerHTML =
      '<button class="flow-primary" id="selectFruits">Fruits</button>';

    $('#selectFruits').onclick = () => {
      title.textContent = 'Select a fruit';
      copy.textContent = 'Choose the fruit you are placing on the analyzer.';
      options.innerHTML = `
        <div class="flow-fruits">
          ${foods.Fruit.map(
            (fruit) =>
              `<button type="button" data-fruit="${fruit}">${fruit}</button>`,
          ).join('')}
        </div>`;

      $$('#fruitFlowOptions [data-fruit]').forEach((button) => {
        button.onclick = () => {
          selectedFruit = button.dataset.fruit;
          title.textContent = `${selectedFruit} selected`;
          copy.textContent =
            'Place it on the analyzer. The nutrition reading will appear when the ESP32 sends its scan.';
          options.innerHTML =
            '<button class="flow-primary" id="closeFruitFlowAfterSelection">Continue waiting for scan</button>';

          $('#closeFruitFlowAfterSelection').onclick = () => {
            // Explicitly keep the Analyze page visible while waiting for BLE data.
            view('analyze');
            closeFruitFlow();

            const status = $('.device-status span');
            if (status) {
              status.textContent = bleDevice?.gatt?.connected
                ? 'Analyzer connected — waiting for scan'
                : 'Analyzer disconnected';
            }
          };
        };
      });
    };
  };

  overlay.hidden = false;
}

$('#closeFruitFlow').onclick = closeFruitFlow;

$('#fruitFlowOverlay').addEventListener('click', (event) => {
  if (event.target === $('#fruitFlowOverlay')) closeFruitFlow();
});

document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') closeFruitFlow();
});

function escapeHTML(value) {
  return String(value ?? '').replace(/[&<>"']/g, (character) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  })[character]);
}

const setText = (selector, value) => {
  const element = $(selector);
  if (element) element.textContent = value;
};

setText('#foodName', 'Waiting for analyzer');
setText('#foodGroupName', 'ESP32 live reading');
setText('#weight', '—');
setText('#protein', '—');
setText('#carbs', '—');
setText('#fats', '—');
setText('#temperature', '—');

if ($('#calories')) $('#calories').innerHTML = '— <small>kcal</small>';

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

  setText('#foodName', result.food);
  setText('#foodGroupName', result.foodGroup || 'ESP32 live reading');

  if ($('#calories')) {
    $('#calories').innerHTML =
      `${Number(result.calories).toFixed(1)} <small>kcal</small>`;
  }

  setText('#weight', `${Number(result.weight).toFixed(2)} g`);
  setText('#protein', `${Number(result.protein).toFixed(2)}g`);
  setText('#carbs', `${Number(result.carbs).toFixed(2)}g`);
  setText('#fats', `${Number(result.fats).toFixed(2)}g`);
  setText('#temperature', `${Number(result.temperature).toFixed(2)}°C`);

  const energyLabel = $('#resultsView .energy-card > span');
  if (energyLabel) {
    energyLabel.textContent = `Energy for ${Number(result.weight).toFixed(2)} g`;
  }

  const status = $('.device-status span');
  if (status) status.textContent = 'Analyzer connected — scan received';

  closeFruitFlow();
  view('results');
}

function parseDeviceMessage(line) {
  let message;

  try {
    message = JSON.parse(line);
  } catch (error) {
    console.error('Could not parse ESP32 JSON message:', error);
    showToast('Received an unreadable message from the analyzer.');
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
    showToast('The analyzer message is missing reading values.');
    return;
  }

  current = {
    id: `local-${crypto.randomUUID?.() || Date.now()}`,
    food: foodName,
    foodGroup:
      message.foodGroup ||
      message.food_group ||
      (selectedFruit ? 'Fruit' : guessFoodGroup(foodName)),
    weight: values.weight,
    temperature: values.temperature,
    protein: values.protein,
    carbs: values.carbs,
    fats: values.fats,
    calories: values.calories,
    createdAt: new Date().toISOString(),
  };

  // A valid ESP32 message opens the micronutrients/results page.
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
  selectedFruit = '';

  const status = $('.device-status span');
  if (status) status.textContent = 'Analyzer disconnected';

  const label = $('#startAnalysis span');
  if (label) label.textContent = 'Connect to analyzer';

  showToast('Analyzer disconnected.');
}

async function connectToAnalyzer() {
  if (!navigator.bluetooth) {
    throw new Error(
      'Bluetooth is not available in this browser. Try Chrome on desktop or Android.',
    );
  }

  bleBuffer = '';
  bleDecoder = new TextDecoder();

  bleDevice = await navigator.bluetooth.requestDevice({
    filters: [{ name: BLE_DEVICE_NAME }],
    optionalServices: [NUS_SERVICE_UUID],
  });

  bleDevice.removeEventListener('gattserverdisconnected', onBleDisconnected);
  bleDevice.addEventListener('gattserverdisconnected', onBleDisconnected);

  const server = await bleDevice.gatt.connect();
  const service = await server.getPrimaryService(NUS_SERVICE_UUID);
  bleCharacteristic = await service.getCharacteristic(NUS_TX_UUID);

  await bleCharacteristic.startNotifications();
  bleCharacteristic.removeEventListener(
    'characteristicvaluechanged',
    handleBleNotification,
  );
  bleCharacteristic.addEventListener(
    'characteristicvaluechanged',
    handleBleNotification,
  );

  const status = $('.device-status span');
  if (status) status.textContent = 'Analyzer connected — waiting for scan';

  const label = $('#startAnalysis span');
  if (label) label.textContent = 'Disconnect analyzer';

  showToast('Connection successful');

  // Show Analyze underneath the dialog, even if connection began on Home.
  view('analyze');
  openFruitFlow();
}

async function handleConnectButton(source = 'analyze') {
  if (bleDevice?.gatt?.connected) {
    if (source === 'home') {
      view('analyze');
      openFruitFlow();
      return;
    }

    bleDevice.gatt.disconnect();
    return;
  }

  const button = $('#startAnalysis');
  const label = button?.querySelector('span');

  if (label) label.textContent = 'Choose analyzer…';
  if (button) button.disabled = true;

  try {
    await connectToAnalyzer();
  } catch (error) {
    showToast(error.message || 'Could not connect to the analyzer.');
    if (label) label.textContent = 'Connect to analyzer';
  } finally {
    if (button) button.disabled = false;
  }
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
      // Continue showing locally saved history if the server is unavailable.
    }
  }

  const entries = local();
  const list = $('#historyList');

  if (list) {
    list.innerHTML = entries
      .map((entry) => {
        const groupName = entry.group || entry.foodGroup || 'Device reading';
        const icon = groupName === 'Fruit' ? '◒' : '◌';

        return `<article class="history-item">
          <span class="food-badge">${icon}</span>
          <div>
            <strong>${escapeHTML(entry.food)}</strong>
            <p>${escapeHTML(groupName)} · ${escapeHTML(time(entry.createdAt))}</p>
          </div>
          <span class="history-kcal">${escapeHTML(entry.calories)} kcal</span>
        </article>`;
      })
      .join('');
  }

  if ($('#emptyHistory')) $('#emptyHistory').hidden = entries.length > 0;
}

function latest() {
  const entry = local()[0];
  const element = $('#latestCard');

  if (!element) return;

  if (!entry) {
    element.innerHTML =
      '<span>✦</span><p>No device readings yet.<br/>Connect the analyzer to begin.</p>';
    return;
  }

  const groupName = entry.group || entry.foodGroup || 'Device reading';

  element.innerHTML = `<span>${groupName === 'Fruit' ? '◒' : '◌'}</span>
    <p><strong>${escapeHTML(entry.food)}</strong><br/>
    ${escapeHTML(entry.calories)} kcal · ${escapeHTML(time(entry.createdAt))}</p>`;
}

async function sync(result) {
  if (!API || !token()) return false;

  if (!SAVABLE_GROUPS.includes(result.foodGroup)) {
    if ($('#syncCopy')) {
      $('#syncCopy').textContent =
        'This reading is saved on this device. Database history needs a supported food group.';
    }
    if ($('#syncState')) $('#syncState').textContent = 'LOCAL';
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

    if ($('#syncCopy')) {
      $('#syncCopy').textContent = 'Your analyzer reading was saved to your database.';
    }
    if ($('#syncState')) $('#syncState').textContent = 'SYNCED';
    return true;
  } catch {
    if ($('#syncCopy')) {
      $('#syncCopy').textContent =
        'Saved on this device. Database sync failed; try again later.';
    }
    if ($('#syncState')) $('#syncState').textContent = 'PENDING';
    return false;
  }
}

function setUser(user) {
  if ($('#accountName')) $('#accountName').textContent = user.name;
  if ($('#accountEmail')) $('#accountEmail').textContent = user.email;

  if ($('#accountBtn')) {
    $('#accountBtn').textContent = user.name
      .split(/\s+/)
      .map((part) => part[0])
      .join('')
      .slice(0, 2)
      .toUpperCase();
  }
}

$$('[data-view]').forEach((button) => {
  button.addEventListener('click', () => view(button.dataset.view));
});

$('#accountBtn')?.addEventListener('click', () => view('account'));

$$('[data-auth]').forEach((button) => {
  button.onclick = () => {
    authMode = button.dataset.auth;
    const isSignup = authMode === 'signup';

    $$('[data-auth]').forEach((item) => {
      item.classList.toggle('chosen', item === button);
    });

    if ($('#nameField')) $('#nameField').hidden = !isSignup;

    if ($('#password')) {
      $('#password').autocomplete = isSignup ? 'new-password' : 'current-password';
    }

    if ($('#authAction')) {
      $('#authAction').textContent = isSignup
        ? `Create ${APP_NAME} account`
        : `Log in to ${APP_NAME}`;
    }
  };
});

$('#authForm')?.addEventListener('submit', async (event) => {
  event.preventDefault();

  if (!API) {
    showToast('The app server is not configured.');
    return;
  }

  const name = $('#fullName')?.value.trim() || '';
  const email = $('#email')?.value.trim() || '';
  const password = $('#password')?.value || '';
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
    if ($('#authScreen')) $('#authScreen').hidden = true;
    if ($('#app')) $('#app').hidden = false;

    await history();
    view('home');
  } catch (error) {
    showToast(error.message);
  }
});

$('#startAnalysis')?.addEventListener('click', () => {
  handleConnectButton('analyze');
});

document.addEventListener(
  'click',
  (event) => {
    if (!(event.target instanceof Element)) return;

    const target = event.target.closest('button, a, [role="button"]');
    if (!target || !$('#homeView')?.contains(target)) return;

    const isAnalyzerButton =
      target.closest('.analyzer-card') ||
      /connect analyzer|choose analyzer/i.test(target.textContent || '');

    if (!isAnalyzerButton) return;

    event.preventDefault();
    event.stopImmediatePropagation();
    handleConnectButton('home');
  },
  true,
);

$('#saveAnalysis')?.addEventListener('click', async () => {
  if (!current) {
    showToast('Connect the analyzer and wait for a scan first.');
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

  const label = $('#saveAnalysis span');
  if (label) label.textContent = 'Saved';

  setTimeout(() => {
    if (label) label.textContent = 'Save to history';
    view('history');
  }, 500);
});

$('#clearHistory')?.addEventListener('click', () => {
  store([]);
  history();
  latest();
});

$('#signOut')?.addEventListener('click', () => {
  if (bleDevice?.gatt?.connected) bleDevice.gatt.disconnect();

  localStorage.removeItem('nInutri-user');
  localStorage.removeItem('nInutri-token');

  if ($('#app')) $('#app').hidden = true;
  if ($('#authScreen')) $('#authScreen').hidden = false;
});

history();
latest();

if (API) {
  if ($('#syncCopy')) {
    $('#syncCopy').textContent = token()
      ? 'Database sync is ready for supported food groups.'
      : 'Log in to save analyzer readings to your database.';
  }
  if ($('#syncState')) $('#syncState').textContent = token() ? 'READY' : 'LOGIN';
}

let user = null;
try {
  user = JSON.parse(localStorage.getItem('nInutri-user') || 'null');
} catch {
  user = null;
}

if (user && (!API || token())) {
  setUser(user);
  if ($('#authScreen')) $('#authScreen').hidden = true;
  if ($('#app')) $('#app').hidden = false;
  history().then(() => view('home'));
}

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('./sw.js').catch((error) => {
    console.warn('Service worker registration failed:', error);
  });
}

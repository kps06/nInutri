require('dotenv').config();

const express = require('express');
const path = require('path');
const cors = require('cors');
const mysql = require('mysql2/promise');
const bcrypt = require('bcrypt');
const jwt = require('jsonwebtoken');

const required = [
  'MYSQL_HOST',
  'MYSQL_USER',
  'MYSQL_PASSWORD',
  'MYSQL_DATABASE',
  'JWT_SECRET',
];

const missing = required.filter((key) => !process.env[key]);
if (missing.length) {
  console.warn(`Missing environment variables: ${missing.join(', ')}`);
}

const app = express();
const port = Number(process.env.PORT || 3000);

const allowedOrigins = (process.env.CORS_ORIGIN || 'http://localhost:3000')
  .split(',')
  .map((origin) => origin.trim());

const pool = mysql.createPool({
  host: process.env.MYSQL_HOST,
  port: Number(process.env.MYSQL_PORT || 3306),
  user: process.env.MYSQL_USER,
  password: process.env.MYSQL_PASSWORD,
  database: process.env.MYSQL_DATABASE,
  ssl: process.env.MYSQL_SSL === 'true'
    ? { minVersion: 'TLSv1.2' }
    : undefined,
  waitForConnections: true,
  connectionLimit: 10,
});

// Vercel serves files from public/. This middleware also supports local running.
app.use(cors({ origin: allowedOrigins }));
app.use(express.json({ limit: '100kb' }));
app.use(express.static(path.join(__dirname, 'public')));

function signToken(user) {
  return jwt.sign(
    { sub: user.id, email: user.email },
    process.env.JWT_SECRET,
    { expiresIn: '7d' },
  );
}

function authenticate(req, res, next) {
  const token = req.headers.authorization?.replace(/^Bearer\s+/i, '');

  if (!token) {
    return res.status(401).json({ error: 'Authentication required.' });
  }

  try {
    req.user = jwt.verify(token, process.env.JWT_SECRET);
    return next();
  } catch {
    return res.status(401).json({ error: 'Invalid or expired session.' });
  }
}

function validNumber(value) {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

app.get('/health', async (_req, res) => {
  try {
    await pool.query('SELECT 1');
    return res.json({ ok: true, database: 'connected' });
  } catch (error) {
    console.error('Database health check failed:', error);
    return res.status(503).json({
      ok: false,
      database: 'unavailable',
      error: error.code || 'DATABASE_ERROR',
    });
  }
});

app.post('/auth/signup', async (req, res, next) => {
  try {
    const { name, email, password } = req.body || {};

    if (
      typeof name !== 'string' ||
      typeof email !== 'string' ||
      typeof password !== 'string' ||
      !name.trim() ||
      !email.includes('@') ||
      password.length < 8
    ) {
      return res.status(400).json({
        error: 'Name, valid email, and an 8-character password are required.',
      });
    }

    const cleanName = name.trim();
    const cleanEmail = email.trim().toLowerCase();
    const passwordHash = await bcrypt.hash(password, 12);

    const [result] = await pool.execute(
      'INSERT INTO users (name, email, password_hash) VALUES (?, ?, ?)',
      [cleanName, cleanEmail, passwordHash],
    );

    const user = {
      id: result.insertId,
      name: cleanName,
      email: cleanEmail,
    };

    return res.status(201).json({ user, token: signToken(user) });
  } catch (error) {
    if (error.code === 'ER_DUP_ENTRY') {
      return res.status(409).json({
        error: 'An account already uses this email.',
      });
    }

    return next(error);
  }
});

app.post('/auth/login', async (req, res, next) => {
  try {
    const { email, password } = req.body || {};

    const [rows] = await pool.execute(
      'SELECT id, name, email, password_hash FROM users WHERE email = ? LIMIT 1',
      [String(email || '').trim().toLowerCase()],
    );

    const user = rows[0];

    if (!user || !(await bcrypt.compare(String(password || ''), user.password_hash))) {
      return res.status(401).json({ error: 'Incorrect email or password.' });
    }

    return res.json({
      user: { id: user.id, name: user.name, email: user.email },
      token: signToken(user),
    });
  } catch (error) {
    return next(error);
  }
});

app.post('/nutrition/analyze', authenticate, async (req, res) => {
  try {
    const { food, foodGroup } = req.body || {};
    const query = String(food || '').trim();
    const validGroups = ['Fruit', 'Vegetables', 'Milk products'];

    if (!query || query.length > 100 || !validGroups.includes(foodGroup)) {
      return res.status(400).json({
        error: 'Choose a valid food and food group.',
      });
    }

    const apiKey = process.env.USDA_FDC_API_KEY;

    if (!apiKey) {
      return res.status(503).json({
        error: 'USDA lookup is not configured. Add USDA_FDC_API_KEY in Vercel.',
      });
    }

    const searchUrl = new URL(
      'https://api.nal.usda.gov/fdc/v1/foods/search',
    );
    searchUrl.searchParams.set('api_key', apiKey);

    const searchResponse = await fetch(searchUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        query,
        pageSize: 25,
        dataType: ['Foundation', 'SR Legacy', 'Survey (FNDDS)'],
      }),
    });

    if (!searchResponse.ok) {
      console.error('USDA search returned status:', searchResponse.status);
      return res.status(502).json({
        error: 'USDA food search failed. Please try again.',
      });
    }

    const searchData = await searchResponse.json();
    const candidates = Array.isArray(searchData.foods)
      ? searchData.foods
      : [];

    // Avoid processed matches when the selected menu item is meant to be fresh.
    const unsuitable = /(candied|canned|dried|juice|pie|sauce|cooked|frozen|dehydrated|sweetened)/i;
    const suitable = candidates.filter(
      (item) => !unsuitable.test(item.description || ''),
    );

    const match =
      suitable.find((item) => /\braw\b/i.test(item.description || '')) ||
      suitable.find((item) => item.dataType === 'Foundation') ||
      suitable.find((item) => item.dataType === 'SR Legacy') ||
      suitable[0];

    if (!match?.fdcId) {
      return res.status(404).json({
        error: `No suitable USDA result found for "${query}".`,
      });
    }

    const detailUrl = new URL(
      `https://api.nal.usda.gov/fdc/v1/food/${encodeURIComponent(match.fdcId)}`,
    );
    detailUrl.searchParams.set('api_key', apiKey);

    const detailResponse = await fetch(detailUrl);

    if (!detailResponse.ok) {
      console.error('USDA details returned status:', detailResponse.status);
      return res.status(502).json({
        error: 'USDA nutrition details could not be loaded.',
      });
    }

    const details = await detailResponse.json();
    const nutrients = details.foodNutrients || [];

    function findNutrient(number) {
      const item = nutrients.find((entry) => {
        const nutrient = entry.nutrient || {};
        return String(
          nutrient.number ?? entry.nutrientNumber ?? '',
        ) === number;
      });

      const amount = item?.amount ?? item?.value;
      return Number.isFinite(Number(amount)) ? Number(amount) : null;
    }

    // USDA nutrient numbers: 208 energy, 203 protein, 205 carbs, 204 total fat.
    const calories = findNutrient('208');
    const protein = findNutrient('203');
    const carbs = findNutrient('205');
    const fats = findNutrient('204');

    if ([calories, protein, carbs, fats].some((value) => value === null)) {
      return res.status(422).json({
        error: 'This USDA record is missing nutrition values. Try another food.',
      });
    }

    return res.json({
      fdcId: details.fdcId || match.fdcId,
      food: details.description || match.description || query,
      foodGroup,
      weight: 100,
      calories,
      protein,
      carbs,
      fats,
      source: 'USDA FoodData Central',
    });
  } catch (error) {
    console.error('USDA lookup error:', error);
    return res.status(500).json({
      error: 'Could not look up nutrition right now.',
    });
  }
});

app.get('/scans', authenticate, async (req, res, next) => {
  try {
    const [rows] = await pool.execute(
      `SELECT id, food_name AS food, food_group AS foodGroup, calories, protein,
              carbohydrates AS carbs, fats, weight, created_at AS createdAt
       FROM food_analyses
       WHERE user_id = ?
       ORDER BY created_at DESC
       LIMIT 100`,
      [req.user.sub],
    );

    return res.json(rows);
  } catch (error) {
    return next(error);
  }
});

app.post('/scans', authenticate, async (req, res, next) => {
  try {
    const {
      food,
      foodGroup,
      calories,
      protein,
      carbs,
      fats,
      weight,
    } = req.body || {};

    const validGroups = ['Fruit', 'Vegetables', 'Milk products'];

    if (
      typeof food !== 'string' ||
      !food.trim() ||
      !validGroups.includes(foodGroup) ||
      ![calories, protein, carbs, fats, weight].every(validNumber)
    ) {
      return res.status(400).json({
        error: 'The food analysis data is invalid.',
      });
    }

    const [result] = await pool.execute(
      `INSERT INTO food_analyses
       (user_id, food_name, food_group, calories, protein, carbohydrates, fats, weight)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        req.user.sub,
        food.trim(),
        foodGroup,
        calories,
        protein,
        carbs,
        fats,
        weight,
      ],
    );

    return res.status(201).json({ id: result.insertId });
  } catch (error) {
    return next(error);
  }
});

app.use((error, _req, res, _next) => {
  console.error(error);
  return res.status(500).json({ error: 'Server error.' });
});

if (require.main === module) {
  app.listen(port, () => {
    console.log(`nInutri API running at http://localhost:${port}`);
  });
}

module.exports = app;

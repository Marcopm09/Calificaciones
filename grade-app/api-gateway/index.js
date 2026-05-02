const express = require('express');
const cors = require('cors');
const multer = require('multer');
const FormData = require('form-data');
const fetch = require('node-fetch');

const app = express();
app.use(cors());
app.use(express.json());

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 10 * 1024 * 1024 } });

const PARSER_URL = process.env.PARSER_URL || 'http://localhost:5001';
const STATS_URL = process.env.STATS_URL || 'http://localhost:5002';

// Health check
app.get('/health', async (req, res) => {
  const services = {};
  try {
    const r = await fetch(`${PARSER_URL}/health`);
    services['ms-parser'] = r.ok ? 'ok' : 'error';
  } catch { services['ms-parser'] = 'unreachable'; }
  try {
    const r = await fetch(`${STATS_URL}/health`);
    services['ms-stats'] = r.ok ? 'ok' : 'error';
  } catch { services['ms-stats'] = 'unreachable'; }
  res.json({ gateway: 'ok', services });
});

// Main endpoint: upload Excel → parse → stats
app.post('/upload', upload.single('file'), async (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'No se recibió archivo' });

  try {
    // 1. Send to ms-parser
    const form = new FormData();
    form.append('file', req.file.buffer, {
      filename: req.file.originalname,
      contentType: req.file.mimetype,
    });

    const parseRes = await fetch(`${PARSER_URL}/parse`, { method: 'POST', body: form });
    const parseData = await parseRes.json();

    if (!parseRes.ok) return res.status(parseRes.status).json(parseData);

    // 2. Send parsed students to ms-stats
    const statsRes = await fetch(`${STATS_URL}/calculate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ students: parseData.students }),
    });
    const statsData = await statsRes.json();

    if (!statsRes.ok) return res.status(statsRes.status).json(statsData);

    res.json({ students: parseData.students, stats: statsData });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error interno del gateway: ' + err.message });
  }
});

const PORT = process.env.PORT || 4000;
app.listen(PORT, () => console.log(`API Gateway running on port ${PORT}`));

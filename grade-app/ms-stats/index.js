const express = require('express');
const cors = require('cors');

const app = express();
app.use(cors());
app.use(express.json());

const PASSING_GRADE = 6.0;

app.get('/health', (req, res) => {
  res.json({ status: 'ok', service: 'ms-stats' });
});

app.post('/calculate', (req, res) => {
  const { students } = req.body;

  if (!students || !Array.isArray(students)) {
    return res.status(400).json({ error: 'Se requiere un arreglo de estudiantes' });
  }

  const total = students.length;

  const approved = students.filter(s => s.promedio >= PASSING_GRADE);
  const failed = students.filter(s => s.promedio < PASSING_GRADE);

  const approvedPct = total > 0 ? ((approved.length / total) * 100).toFixed(1) : '0.0';
  const failedPct = total > 0 ? ((failed.length / total) * 100).toFixed(1) : '0.0';

  const avg = total > 0
    ? (students.reduce((sum, s) => sum + s.promedio, 0) / total).toFixed(2)
    : '0.00';

  const highest = total > 0 ? students.reduce((a, b) => a.promedio > b.promedio ? a : b) : null;
  const lowest = total > 0 ? students.reduce((a, b) => a.promedio < b.promedio ? a : b) : null;

  // Grade distribution buckets
  const distribution = {
    'NA (0-5.9)': students.filter(s => s.promedio < 6).length,
    'Suficiente (6-6.9)': students.filter(s => s.promedio >= 6 && s.promedio < 7).length,
    'Bien (7-7.9)': students.filter(s => s.promedio >= 7 && s.promedio < 8).length,
    'Notable (8-8.9)': students.filter(s => s.promedio >= 8 && s.promedio < 9).length,
    'Sobresaliente (9-10)': students.filter(s => s.promedio >= 9).length,
  };

  res.json({
    total,
    approved: {
      count: approved.length,
      percentage: parseFloat(approvedPct),
      students: approved,
    },
    failed: {
      count: failed.length,
      percentage: parseFloat(failedPct),
      students: failed,
    },
    averageGrade: parseFloat(avg),
    highest,
    lowest,
    distribution,
    passingGrade: PASSING_GRADE,
  });
});

const PORT = 5002;
app.listen(PORT, () => console.log(`ms-stats running on port ${PORT}`));

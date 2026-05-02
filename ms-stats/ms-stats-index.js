const express = require('express');
const cors = require('cors');

const app = express();
app.use(cors());
app.use(express.json());

const PASSING_GRADE = 7.0;
const WEIGHTS = { 1: 0.30, 2: 0.30, 3: 0.40 };

function calcStats(students, groupAverages) {
  const total = students.length;
  const approved = students.filter(s => s.promedio >= PASSING_GRADE);
  const failed = students.filter(s => s.promedio < PASSING_GRADE);
  const avg = total > 0
    ? parseFloat((students.reduce((s, x) => s + x.promedio, 0) / total).toFixed(2))
    : 0;

  const distribution = {
    'NA (0-6.9)':            students.filter(s => s.promedio < 7).length,
    'Suficiente (7-7.9)':    students.filter(s => s.promedio >= 7 && s.promedio < 8).length,
    'Bien (8-8.9)':          students.filter(s => s.promedio >= 8 && s.promedio < 9).length,
    'Sobresaliente (9-10)':  students.filter(s => s.promedio >= 9).length,
  };

  return {
    total,
    approved: { count: approved.length, percentage: parseFloat(total > 0 ? ((approved.length / total) * 100).toFixed(1) : '0.0'), students: approved },
    failed:   { count: failed.length,   percentage: parseFloat(total > 0 ? ((failed.length   / total) * 100).toFixed(1) : '0.0'), students: failed },
    averageGrade: avg,
    highest: total > 0 ? students.reduce((a, b) => a.promedio > b.promedio ? a : b) : null,
    lowest:  total > 0 ? students.reduce((a, b) => a.promedio < b.promedio ? a : b) : null,
    distribution,
    passingGrade: PASSING_GRADE,
    groupAverages: groupAverages || null,
  };
}

function round2(n) {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

function weightedSum(gradesByParcial) {
  let sum = 0;
  let usedWeight = 0;
  let remainingWeight = 0;
  for (const n of [1, 2, 3]) {
    const w = WEIGHTS[n];
    const g = gradesByParcial[n];
    if (g == null) remainingWeight += w;
    else { sum += g * w; usedWeight += w; }
  }
  return { sum, usedWeight, remainingWeight };
}

// Calculate stats for a single parcial
app.post('/calculate', (req, res) => {
  const { students, group_averages } = req.body;
  if (!students || !Array.isArray(students))
    return res.status(400).json({ error: 'Se requiere un arreglo de estudiantes' });
  res.json(calcStats(students, group_averages));
});

// Calculate final grades across up to 3 parcials
app.post('/calculate-final', (req, res) => {
  const { parcials } = req.body;
  if (!parcials || typeof parcials !== 'object')
    return res.status(400).json({ error: 'Se requieren los parciales' });

  const parcialsAvailable = Object.keys(parcials).map(Number).sort();
  if (parcialsAvailable.length === 0)
    return res.status(400).json({ error: 'No hay parciales' });

  // Build map: cuenta -> { nombre, parciales:{} }
  const studentMap = {};
  for (const num of parcialsAvailable) {
    for (const s of parcials[num].students) {
      if (!studentMap[s.cuenta])
        studentMap[s.cuenta] = { cuenta: s.cuenta, nombre: s.nombre, parciales: {} };
      studentMap[s.cuenta].parciales[num] = s.promedio;
    }
  }

  const hasFinalForAll = parcialsAvailable.length === 3;

  // At-risk: only meaningful from 2nd parcial onward
  const atRisk = [];
  if (parcialsAvailable.length >= 2) {
    for (const s of Object.values(studentMap)) {
      const p1 = s.parciales[1] ?? null;
      const p2 = s.parciales[2] ?? null;
      const p3 = s.parciales[3] ?? null;

      const { sum: currentWeighted, remainingWeight } = weightedSum({ 1: p1, 2: p2, 3: p3 });
      if (remainingWeight <= 0) continue;

      // Max possible final if they get 10 in remaining parcials.
      const bestCaseProjected = currentWeighted + 10 * remainingWeight;
      const requiredAvgRemaining = (PASSING_GRADE - currentWeighted) / remainingWeight;
      const bestCaseProjectedRounded = round2(bestCaseProjected);
      const requiredAvgRemainingRounded = round2(requiredAvgRemaining);

      // If only Parcial 3 is missing, show explicitly the minimum needed in P3 (40%).
      const requiredParcial3 = (p3 == null && remainingWeight === WEIGHTS[3])
        ? (PASSING_GRADE - currentWeighted) / WEIGHTS[3]
        : null;

      // Critical: cannot pass even with 10s.
      if (bestCaseProjectedRounded < PASSING_GRADE) {
        atRisk.push({
          cuenta: s.cuenta,
          nombre: s.nombre,
          parcial1: p1,
          parcial2: p2,
          parcial3: p3,
          currentWeighted: round2(currentWeighted),
          bestCaseProjected: bestCaseProjectedRounded,
          requiredAvgRemaining: requiredAvgRemainingRounded,
          requiredParcial3: requiredParcial3 == null ? null : round2(requiredParcial3),
          canStillPass: false,
        });
      } else if (requiredAvgRemainingRounded > PASSING_GRADE && requiredAvgRemainingRounded <= 10) {
        // Warning: can still pass, but needs to improve (needs > 7 average in remaining).
        atRisk.push({
          cuenta: s.cuenta,
          nombre: s.nombre,
          parcial1: p1,
          parcial2: p2,
          parcial3: p3,
          currentWeighted: round2(currentWeighted),
          bestCaseProjected: bestCaseProjectedRounded,
          requiredAvgRemaining: requiredAvgRemainingRounded,
          requiredParcial3: requiredParcial3 == null ? null : round2(requiredParcial3),
          canStillPass: true,
        });
      }
    }
  }

  const finalStudents = Object.values(studentMap).map(s => {
    const p1 = s.parciales[1] ?? null;
    const p2 = s.parciales[2] ?? null;
    const p3 = s.parciales[3] ?? null;
    const hasFinal = hasFinalForAll && [1, 2, 3].every(n => s.parciales[n] != null);
    const finalGrade = hasFinal
      ? parseFloat((p1 * 0.30 + p2 * 0.30 + p3 * 0.40).toFixed(2))
      : null;

    // Projection: assume missing parcials = 0 (strict projection of current performance).
    const projectedFinal = parseFloat(((p1 ?? 0) * 0.30 + (p2 ?? 0) * 0.30 + (p3 ?? 0) * 0.40).toFixed(2));
    return {
      cuenta: s.cuenta,
      nombre: s.nombre,
      parcial1: s.parciales[1] ?? null,
      parcial2: s.parciales[2] ?? null,
      parcial3: s.parciales[3] ?? null,
      promedio: finalGrade ?? projectedFinal,
      finalGrade,
      projectedFinal,
      hasFinal,
    };
  });

  // Per-parcial stats
  const parcialStats = {};
  for (const num of parcialsAvailable) {
    parcialStats[num] = calcStats(parcials[num].students, parcials[num].group_averages);
  }

  // Final stats
  let finalStats = null;
  if (hasFinalForAll) {
    const studentsWithFinal = finalStudents.filter(s => s.hasFinal).map(s => ({ ...s, promedio: s.finalGrade }));
    finalStats = calcStats(studentsWithFinal, null);
    finalStats.students = finalStudents;
  }

  res.json({
    parcialStats,
    finalStudents,
    finalStats,
    atRisk,
    parcialsLoaded: parcialsAvailable,
    hasFinalForAll,
    weights: WEIGHTS,
  });
});

const PORT = 5002;
app.listen(PORT, () => console.log(`ms-stats running on port ${PORT}`));

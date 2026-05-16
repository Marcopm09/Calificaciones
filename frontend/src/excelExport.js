import * as XLSX from "xlsx-js-style";

/** Paleta alineada con la app (indigo / rosa / ámbar / violeta) */
const C = {
  indigo: "FF6366F1",
  indigoSoft: "FFEEF2FF",
  pink: "FFEC4899",
  pinkSoft: "FFFCE7F3",
  amber: "FFF59E0B",
  amberSoft: "FFFEF3C7",
  violet: "FF8B5CF6",
  violetSoft: "FFEDE9FE",
  orange: "FFF97316",
  orangeSoft: "FFFFEDD5",
  slate: "FF0F172A",
  slateMuted: "FF64748B",
  white: "FFFFFFFF",
  line: "FFCBD5E1",
  okBg: "FFDCFCE7",
  okFg: "FF166534",
  badBg: "FFFEE2E2",
  badFg: "FF991B1B",
  zebra: "FFF8FAFC",
};

const PARCIAL_THEME = {
  1: { bar: C.indigo, soft: C.indigoSoft },
  2: { bar: C.pink, soft: C.pinkSoft },
  3: { bar: C.amber, soft: C.amberSoft },
};

const borderThin = {
  top: { style: "thin", color: { rgb: C.line } },
  bottom: { style: "thin", color: { rgb: C.line } },
  left: { style: "thin", color: { rgb: C.line } },
  right: { style: "thin", color: { rgb: C.line } },
};

function fill(rgb) {
  return { patternType: "solid", fgColor: { rgb } };
}

function mkStyle({ bg, fg = C.slate, bold = false, sz = 11, h = "left", b = true } = {}) {
  const s = {
    font: { name: "Calibri", sz, bold, color: { rgb: fg } },
    alignment: { vertical: "center", horizontal: h, wrapText: true },
  };
  if (bg) s.fill = fill(bg);
  if (b) s.border = borderThin;
  return s;
}

function stamp() {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}_${pad(d.getHours())}${pad(d.getMinutes())}`;
}

function sanitizeFilename(name) {
  const s = String(name || "export").replace(/[<>:"/\\|?*\u0000-\u001f]/g, "_").trim();
  return s.slice(0, 120) || "export";
}

function gradeLabel(g) {
  if (g == null || Number.isNaN(g)) return "";
  if (g >= 9) return "Sobresaliente";
  if (g >= 8) return "Notable";
  if (g >= 7) return "Suficiente";
  return "No Acreditado";
}

function num(v, decimals) {
  if (v == null || Number.isNaN(v)) return "";
  return decimals != null ? Number(v).toFixed(decimals) : Number(v);
}

function mergeRow(ws, r, c0, c1) {
  if (!ws["!merges"]) ws["!merges"] = [];
  ws["!merges"].push({ s: { r, c: c0 }, e: { r, c: c1 } });
}

/** Asegura celda existe (útil en rangos combinados) */
function touch(ws, r, c, v, t = "s") {
  const addr = XLSX.utils.encode_cell({ r, c });
  if (!ws[addr]) {
    const isNum = typeof v === "number" && !Number.isNaN(v);
    ws[addr] = { t: isNum ? "n" : t, v: isNum ? v : String(v ?? "") };
  }
  return addr;
}

function paintRange(ws, r0, c0, r1, c1, style) {
  for (let r = r0; r <= r1; r++) {
    for (let c = c0; c <= c1; c++) {
      const addr = XLSX.utils.encode_cell({ r, c });
      touch(ws, r, c, "");
      ws[addr].s = style;
    }
  }
}

function styleBannerRow(ws, r, c0, c1, { bg, fg = C.white, sz = 16, bold = true, h = "center" } = {}) {
  paintRange(ws, r, c0, r, c1, mkStyle({ bg, fg, bold, sz, h, b: true }));
}

function styleKpiGrid(ws, startRow, endRow, cols = 6) {
  for (let r = startRow; r <= endRow; r++) {
    for (let c = 0; c < cols; c++) {
      const addr = XLSX.utils.encode_cell({ r, c });
      if (!ws[addr]) continue;
      const labelCol = c % 2 === 0;
      ws[addr].s = mkStyle({
        bg: labelCol ? "FFF1F5F9" : C.white,
        fg: labelCol ? C.slateMuted : C.slate,
        bold: !labelCol,
        sz: labelCol ? 10 : 13,
        h: "center",
      });
    }
  }
}

function styleDataTable(ws, headerRow, nCols, { headerBg = C.indigo, estadoCol } = {}) {
  const ref = ws["!ref"];
  if (!ref) return;
  const range = XLSX.utils.decode_range(ref);
  const lastRow = range.e.r;
  const lastCol = Math.min(range.e.c, nCols - 1);
  const ec = typeof estadoCol === "number" && estadoCol >= 0 ? estadoCol : -1;

  for (let c = 0; c <= lastCol; c++) {
    const addr = XLSX.utils.encode_cell({ r: headerRow, c });
    const cell = ws[addr];
    if (cell) {
      cell.s = mkStyle({ bg: headerBg, fg: C.white, bold: true, sz: 11, h: "center" });
    }
  }

  for (let r = headerRow + 1; r <= lastRow; r++) {
    const stripe = (r - headerRow) % 2 === 0;
    for (let c = 0; c <= lastCol; c++) {
      const addr = XLSX.utils.encode_cell({ r, c });
      const cell = ws[addr];
      if (!cell) continue;
      const leftish = c <= 2;
      cell.s = mkStyle({
        bg: stripe ? C.zebra : C.white,
        fg: C.slate,
        bold: false,
        sz: 11,
        h: leftish ? "left" : "center",
      });
      if (ec >= 0 && c === ec && cell.v != null && cell.v !== "") {
        const v = String(cell.v);
        if (v === "No Acreditado" || v === "Pendiente") {
          cell.s = mkStyle({ bg: C.badBg, fg: C.badFg, bold: true, h: "center" });
        } else if (v === "Sobresaliente" || v === "Notable" || v === "Suficiente") {
          cell.s = mkStyle({ bg: C.okBg, fg: C.okFg, bold: true, h: "center" });
        }
      }
    }
  }
}

function appendSheet(wb, name, ws) {
  const safe = name.replace(/[[\]*?:/\\]/g, "_").slice(0, 31) || "Hoja1";
  XLSX.utils.book_append_sheet(wb, ws, safe);
}

function computeGlobalModel(subjects) {
  const allLoaded = subjects.filter((s) => s.finalData?.hasFinalForAll);
  const uniqueCuentas = new Set();
  for (const s of subjects) {
    for (const c of s.allCuentas || []) uniqueCuentas.add(c);
  }
  const totalAlumnos = uniqueCuentas.size;
  const totalAprobados = allLoaded.reduce((a, s) => a + (s.finalData?.finalStats?.approved?.count || 0), 0);
  const totalReprobados = allLoaded.reduce((a, s) => a + (s.finalData?.finalStats?.failed?.count || 0), 0);
  const pctAp = totalAlumnos > 0 ? ((totalAprobados / totalAlumnos) * 100).toFixed(1) : "0";
  const pctRep = totalAlumnos > 0 ? ((totalReprobados / totalAlumnos) * 100).toFixed(1) : "0";
  const promedioGlobal =
    allLoaded.length > 0
      ? (allLoaded.reduce((a, s) => a + (s.finalData?.finalStats?.averageGrade || 0), 0) / allLoaded.length).toFixed(2)
      : null;

  const allAtRisk = new Map();
  for (const s of subjects) {
    for (const st of s.finalData?.atRisk || []) {
      if (!allAtRisk.has(st.cuenta)) allAtRisk.set(st.cuenta, { ...st, materias: [] });
      allAtRisk.get(st.cuenta).materias.push(s.name);
    }
  }
  const globalAtRisk = [...allAtRisk.values()];

  const materiasRows = subjects.map((m) => {
    const loaded = Object.keys(m.parcials || {})
      .map(Number)
      .sort();
    const hasFinal = m.finalData?.hasFinalForAll;
    const fs = m.finalData?.finalStats;
    const alumnos = loaded.length > 0 ? m.parcials[loaded[0]]?.stats?.total || 0 : 0;
    return {
      materia: m.name,
      parciales: loaded.join(", ") || "—",
      alumnos,
      pctAprobados: hasFinal ? `${fs.approved.percentage}%` : "—",
      pctReprobados: hasFinal ? `${fs.failed.percentage}%` : "—",
      promedioFinal: hasFinal ? num(fs.averageGrade, 2) : `Pendiente (${3 - loaded.length} parcial(es))`,
    };
  });

  return {
    allLoaded,
    totalAlumnos,
    subjectsCount: subjects.length,
    totalAprobados,
    totalReprobados,
    pctAp,
    pctRep,
    promedioGlobal,
    globalAtRisk,
    materiasRows,
  };
}

function buildGlobalResumenWs(m, ts) {
  const rows = [
    ["Resumen global", "", "", "", "", ""],
    [`Generado · ${ts}`, "", "", "", "", ""],
    [],
    ["Materias cargadas", m.subjectsCount, "Alumnos únicos (todas las materias)", m.totalAlumnos, "En riesgo (≥1 materia)", m.globalAtRisk.length],
    ["Promedio global (prom. de finales por mat.)", m.promedioGlobal != null ? Number(m.promedioGlobal) : "—", "% Aprobados / alumnos únicos", `${m.pctAp}%`, "% Reprobados / alumnos únicos", `${m.pctRep}%`],
  ];
  if (m.promedioGlobal != null) {
    rows.push(["Etiqueta del promedio global", gradeLabel(parseFloat(m.promedioGlobal)), "", "", "", ""]);
  }
  if (m.allLoaded.length > 0) {
    rows.push([
      "Σ Aprobados (suma por materia)",
      m.totalAprobados,
      "Σ Reprobados (suma por materia)",
      m.totalReprobados,
      "Materias con final completo",
      m.allLoaded.length,
    ]);
  }

  const ws = XLSX.utils.aoa_to_sheet(rows);
  ws["!cols"] = [{ wch: 32 }, { wch: 16 }, { wch: 34 }, { wch: 14 }, { wch: 30 }, { wch: 14 }];
  ws["!rows"] = [{ hpt: 36 }, { hpt: 22 }];
  mergeRow(ws, 0, 0, 5);
  mergeRow(ws, 1, 0, 5);
  styleBannerRow(ws, 0, 0, 5, { bg: C.indigo, fg: C.white, sz: 20, bold: true });
  styleBannerRow(ws, 1, 0, 5, { bg: C.indigoSoft, fg: C.slateMuted, sz: 11, bold: false });
  const kpiStart = 3;
  const kpiEnd = rows.length - 1;
  styleKpiGrid(ws, kpiStart, kpiEnd, 6);
  return ws;
}

function buildStyledTableWs(aoa, colWidths, headerBg, estadoColIndex) {
  const ws = XLSX.utils.aoa_to_sheet(aoa);
  ws["!cols"] = colWidths.map((wch) => ({ wch }));
  styleDataTable(ws, 0, aoa[0].length, { headerBg, estadoCol: estadoColIndex });
  return ws;
}

export function exportGlobalExcel(subjects) {
  const m = computeGlobalModel(subjects);
  const wb = XLSX.utils.book_new();
  const ts = new Date().toLocaleString("es-MX");

  appendSheet(wb, "Resumen", buildGlobalResumenWs(m, ts));

  const mat = [
    ["Materia", "Parciales cargados", "Alumnos (1er parcial)", "% Aprobados", "% Reprobados", "Promedio final grupal"],
    ...m.materiasRows.map((r) => [r.materia, r.parciales, r.alumnos, r.pctAprobados, r.pctReprobados, r.promedioFinal]),
  ];
  appendSheet(
    wb,
    "Estado materias",
    buildStyledTableWs(mat, [28, 16, 12, 14, 14, 22], C.indigo),
  );

  if (m.globalAtRisk.length > 0) {
    const risk = [
      ["Cuenta", "Nombre", "Materias en riesgo", "P1", "P2", "P3", "Ponderado actual", "Mejor caso", "Puede aprobar"],
      ...m.globalAtRisk.map((s) => [
        s.cuenta,
        s.nombre,
        s.materias.join("; "),
        s.parcial1 != null ? num(s.parcial1, 1) : "",
        s.parcial2 != null ? num(s.parcial2, 1) : "",
        s.parcial3 != null ? num(s.parcial3, 1) : "",
        s.currentWeighted != null ? num(s.currentWeighted, 2) : "",
        s.bestCaseProjected != null ? num(s.bestCaseProjected, 2) : "",
        s.canStillPass ? "Sí" : "No",
      ]),
    ];
    appendSheet(wb, "En riesgo global", buildStyledTableWs(risk, [12, 26, 40, 6, 6, 6, 14, 12, 12], C.orange, 8));
  }

  if (m.allLoaded.length > 0) {
    const idx = [
      ["Materia", "% Aprobados final", "Barra (visual)"],
      ...m.allLoaded.map((s) => {
        const p = s.finalData.finalStats.approved.percentage;
        const bar = "█".repeat(Math.min(20, Math.round(p / 5))) + "░".repeat(Math.max(0, 20 - Math.round(p / 5)));
        return [s.name, `${p}%`, bar];
      }),
    ];
    appendSheet(wb, "Indice aprobacion", buildStyledTableWs(idx, [34, 16, 28], C.violet, null));
  }

  XLSX.writeFile(wb, `${sanitizeFilename("Resumen-global")}_${stamp()}.xlsx`);
}

function buildParcialResumenWs(subject, parcialNum, stats, ga, ts) {
  const th = PARCIAL_THEME[parcialNum] || PARCIAL_THEME[1];
  const rows = [
    [`${subject.name} · Parcial ${parcialNum}`, "", "", "", "", ""],
    [`Generado · ${ts}`, "", "", "", "", ""],
    [],
    ["Total alumnos (grupo)", stats.total, "Promedio del parcial", Number(num(stats.averageGrade, 2)), "Etiqueta", gradeLabel(stats.averageGrade)],
    ["Aprobados", stats.approved.count, "% Aprobados", `${stats.approved.percentage}%`, "Reprobados", stats.failed.count],
    ["% Reprobados", `${stats.failed.percentage}%`, "", "", "", ""],
  ];
  let rGroup = -1;
  if (ga) {
    rows.push([]);
    rows.push(["Promedios grupales", "", "", "", "", ""]);
    rows.push([
      "Heteroevaluación",
      ga.heteroevaluacion != null ? Number(num(ga.heteroevaluacion, 2)) : "—",
      "Coevaluación",
      ga.coevaluacion != null ? Number(num(ga.coevaluacion, 2)) : "—",
      "Autoevaluación",
      ga.autoevaluacion != null ? Number(num(ga.autoevaluacion, 2)) : "—",
    ]);
    rows.push(["Final parcial grupal", ga.promedio != null ? Number(num(ga.promedio, 2)) : "—", "", "", "", "", ""]);
    rGroup = rows.length - 2;
  }

  const ws = XLSX.utils.aoa_to_sheet(rows);
  ws["!cols"] = [{ wch: 28 }, { wch: 14 }, { wch: 22 }, { wch: 14 }, { wch: 18 }, { wch: 14 }];
  ws["!rows"] = [{ hpt: 34 }, { hpt: 22 }];
  mergeRow(ws, 0, 0, 5);
  mergeRow(ws, 1, 0, 5);
  styleBannerRow(ws, 0, 0, 5, { bg: th.bar, fg: C.white, sz: 18, bold: true });
  styleBannerRow(ws, 1, 0, 5, { bg: th.soft, fg: C.slateMuted, sz: 11, bold: false });
  styleKpiGrid(ws, 3, 5, 6);
  if (rGroup > 0) {
    const titleR = rGroup - 1;
    mergeRow(ws, titleR, 0, 5);
    paintRange(ws, titleR, 0, titleR, 5, mkStyle({ bg: th.bar, fg: C.white, bold: true, sz: 12, h: "center" }));
    styleKpiGrid(ws, rGroup, rows.length - 1, 6);
    mergeRow(ws, rows.length - 1, 1, 5);
    const addr = XLSX.utils.encode_cell({ r: rows.length - 1, c: 0 });
    if (ws[addr]) ws[addr].s = mkStyle({ bg: "FFF1F5F9", fg: C.slateMuted, bold: true, sz: 10, h: "right" });
    const addrVal = XLSX.utils.encode_cell({ r: rows.length - 1, c: 1 });
    if (ws[addrVal]) ws[addrVal].s = mkStyle({ bg: C.white, fg: C.slate, bold: true, sz: 14, h: "left" });
  }
  return ws;
}

function parcialStudentRow(s, i) {
  const passed = s.promedio >= 7;
  return [
    i + 1,
    s.cuenta,
    s.nombre,
    s.heteroevaluacion != null ? num(s.heteroevaluacion, 1) : "",
    s.coevaluacion != null ? num(s.coevaluacion, 1) : "",
    s.autoevaluacion != null ? num(s.autoevaluacion, 1) : "",
    num(s.promedio, 1),
    passed ? gradeLabel(s.promedio) : "No Acreditado",
  ];
}

export function exportSubjectParcialExcel(subject, parcialNum) {
  const p = subject.parcials?.[parcialNum];
  if (!p) return;
  const { students, stats, recursando = [] } = p;
  const ga = stats.groupAverages;
  const wb = XLSX.utils.book_new();
  const ts = new Date().toLocaleString("es-MX");
  const th = PARCIAL_THEME[parcialNum] || PARCIAL_THEME[1];

  appendSheet(wb, "Resumen", buildParcialResumenWs(subject, parcialNum, stats, ga, ts));

  const dist = [["Rango de calificación", "Cantidad de alumnos", "Representación"], ...Object.entries(stats.distribution || {}).map(([label, count]) => {
    const mx = Math.max(...Object.values(stats.distribution || {}), 1);
    const blocks = Math.round((count / mx) * 12);
    return [label, count, "▮".repeat(blocks) + "▯".repeat(12 - blocks)];
  })];
  appendSheet(wb, "Distribucion", buildStyledTableWs(dist, [28, 10, 18], th.bar, null));

  const alum = [
    ["#", "Cuenta", "Nombre", "Hetero", "Coev", "Auto", "Final parcial", "Estado"],
    ...students.map(parcialStudentRow),
  ];
  appendSheet(wb, "Alumnos", buildStyledTableWs(alum, [5, 12, 30, 8, 8, 8, 12, 16], th.bar, 7));

  if (recursando.length > 0) {
    const rec = [
      ["Cuenta", "Nombre", "Hetero", "Coev", "Auto", "Final parcial", "Estado"],
      ...recursando.map((s) => {
        const g = s.promedio;
        const passed = g >= 7;
        return [
          s.cuenta,
          s.nombre,
          s.heteroevaluacion != null ? num(s.heteroevaluacion, 1) : "",
          s.coevaluacion != null ? num(s.coevaluacion, 1) : "",
          s.autoevaluacion != null ? num(s.autoevaluacion, 1) : "",
          num(g, 1),
          passed ? gradeLabel(g) : "No Acreditado",
        ];
      }),
    ];
    appendSheet(wb, "Recursadores", buildStyledTableWs(rec, [12, 28, 8, 8, 8, 12, 16], C.orange, 6));
  }

  const base = sanitizeFilename(`${subject.name}_Parcial-${parcialNum}`);
  XLSX.writeFile(wb, `${base}_${stamp()}.xlsx`);
}

function buildFinalResumenWs(subject, finalStats, ts) {
  const rows = [
    [`${subject.name} · Calificación final`, "", "", "", "", ""],
    [`Generado · ${ts}`, "", "", "", "", ""],
    [],
    ["Fórmula aplicada", "Parcial 1 × 30% + Parcial 2 × 30% + Parcial 3 × 40%", "", "", "", ""],
    [],
    ["Total alumnos (grupo)", finalStats.total, "Promedio final grupal", Number(num(finalStats.averageGrade, 2)), "Etiqueta", gradeLabel(finalStats.averageGrade)],
    ["Aprobados", finalStats.approved.count, "% Aprobados", `${finalStats.approved.percentage}%`, "Reprobados", finalStats.failed.count],
    ["% Reprobados", `${finalStats.failed.percentage}%`, "", "", "", ""],
  ];
  const ws = XLSX.utils.aoa_to_sheet(rows);
  ws["!cols"] = [{ wch: 26 }, { wch: 16 }, { wch: 22 }, { wch: 14 }, { wch: 18 }, { wch: 14 }];
  ws["!rows"] = [{ hpt: 34 }, { hpt: 22 }];
  mergeRow(ws, 0, 0, 5);
  mergeRow(ws, 1, 0, 5);
  mergeRow(ws, 3, 0, 5);
  styleBannerRow(ws, 0, 0, 5, { bg: C.violet, fg: C.white, sz: 18, bold: true });
  styleBannerRow(ws, 1, 0, 5, { bg: C.violetSoft, fg: C.slateMuted, sz: 11, bold: false });
  paintRange(ws, 3, 0, 3, 5, mkStyle({ bg: "FFEDE9FE", fg: C.slate, bold: false, sz: 11, h: "center" }));
  styleKpiGrid(ws, 5, 7, 6);
  return ws;
}

export function exportSubjectFinalExcel(subject) {
  const fd = subject.finalData;
  if (!fd?.hasFinalForAll || !fd.finalStats) return;
  const { finalStudents, finalStats, recursandoFinal = [] } = fd;
  const wb = XLSX.utils.book_new();
  const ts = new Date().toLocaleString("es-MX");

  appendSheet(wb, "Resumen", buildFinalResumenWs(subject, finalStats, ts));

  const dist = [["Rango de calificación", "Cantidad", "Representación"], ...Object.entries(finalStats.distribution || {}).map(([label, count]) => {
    const mx = Math.max(...Object.values(finalStats.distribution || {}), 1);
    const blocks = Math.round((count / mx) * 12);
    return [label, count, "▮".repeat(blocks) + "▯".repeat(12 - blocks)];
  })];
  appendSheet(wb, "Distribucion", buildStyledTableWs(dist, [28, 10, 18], C.violet, null));

  const alum = [
    ["#", "Cuenta", "Nombre", "Parcial 1 (30%)", "Parcial 2 (30%)", "Parcial 3 (40%)", "Final", "Estado"],
    ...finalStudents.map((s, i) => {
      const fin = s.finalGrade;
      const passed = fin != null && fin >= 7;
      return [
        i + 1,
        s.cuenta,
        s.nombre,
        s.parcial1 != null ? num(s.parcial1, 1) : "",
        s.parcial2 != null ? num(s.parcial2, 1) : "",
        s.parcial3 != null ? num(s.parcial3, 1) : "",
        fin != null ? num(fin, 2) : "",
        fin != null ? (passed ? gradeLabel(fin) : "No Acreditado") : "Pendiente",
      ];
    }),
  ];
  appendSheet(wb, "Alumnos", buildStyledTableWs(alum, [5, 12, 28, 12, 12, 12, 10, 16], C.violet, 7));

  if (recursandoFinal.length > 0) {
    const rec = [
      ["Cuenta", "Nombre", "Parcial 1", "Parcial 2", "Parcial 3", "Final", "Estado"],
      ...recursandoFinal.map((s) => {
        const grade = s.finalGrade ?? s.promedio;
        const passed = grade >= 7;
        return [
          s.cuenta,
          s.nombre,
          s.parcial1 != null ? num(s.parcial1, 1) : "",
          s.parcial2 != null ? num(s.parcial2, 1) : "",
          s.parcial3 != null ? num(s.parcial3, 1) : "",
          grade != null ? num(grade, 2) : "",
          grade != null ? (passed ? gradeLabel(grade) : "No Acreditado") : "Pendiente",
        ];
      }),
    ];
    appendSheet(wb, "Recursadores", buildStyledTableWs(rec, [12, 26, 10, 10, 10, 10, 16], C.orange, 6));
  }

  const base = sanitizeFilename(`${subject.name}_Final`);
  XLSX.writeFile(wb, `${base}_${stamp()}.xlsx`);
}

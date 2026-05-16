import { useState, useRef, useCallback, useMemo } from "react";
import { exportGlobalExcel, exportSubjectParcialExcel, exportSubjectFinalExcel } from "./excelExport";

const API = import.meta?.env?.VITE_API_BASE ?? "";
const WEIGHTS = { 1: 30, 2: 30, 3: 40 };
const TAB_COLORS = ["#6366f1","#ec4899","#f59e0b","#06b6d4","#10b981","#f97316","#8b5cf6","#14b8a6"];
const RECURSADOR_COLOR = "#fb923c";

const gradeColor = g => g >= 9 ? "#22c55e" : g >= 8 ? "#84cc16" : g >= 7 ? "#eab308" : "#ef4444";
const gradeLabel = g => g >= 9 ? "Sobresaliente" : g >= 8 ? "Notable" : g >= 7 ? "Suficiente" : "No Acreditado";

// ── Local stat calculators (mirror of ms-stats/index.js) ──────────────────────
// Replica la lógica del backend para poder recalcular en tiempo real cuando se
// mueven alumnos a recursadores, sin tener que hacer un round-trip al gateway.
function calcStatsLocal(students, groupAverages = null) {
  const total = students.length;
  const approved = students.filter(s => s.promedio >= 7);
  const failed = students.filter(s => s.promedio < 7);
  const avg = total > 0
    ? parseFloat((students.reduce((a,s) => a + s.promedio, 0) / total).toFixed(2))
    : 0;
  const distribution = {
    'NA (0-6.9)':           students.filter(s => s.promedio < 7).length,
    'Suficiente (7-7.9)':   students.filter(s => s.promedio >= 7 && s.promedio < 8).length,
    'Bien (8-8.9)':         students.filter(s => s.promedio >= 8 && s.promedio < 9).length,
    'Sobresaliente (9-10)': students.filter(s => s.promedio >= 9).length,
  };
  return {
    total,
    approved: { count: approved.length, percentage: parseFloat(total > 0 ? ((approved.length/total)*100).toFixed(1) : '0.0'), students: approved },
    failed:   { count: failed.length,   percentage: parseFloat(total > 0 ? ((failed.length/total)*100).toFixed(1) : '0.0'),   students: failed },
    averageGrade: avg,
    distribution,
    groupAverages,
    passingGrade: 7.0,
  };
}

function calcFinalLocal(parcials) {
  const parcialsAvailable = Object.keys(parcials).map(Number).sort();
  if (parcialsAvailable.length === 0) {
    return { finalStudents: [], finalStats: null, atRisk: [], hasFinalForAll: false, parcialsLoaded: [] };
  }
  const studentMap = {};
  for (const num of parcialsAvailable) {
    for (const s of parcials[num].students) {
      if (!studentMap[s.cuenta]) studentMap[s.cuenta] = { cuenta: s.cuenta, nombre: s.nombre, parciales: {} };
      studentMap[s.cuenta].parciales[num] = s.promedio;
    }
  }
  const hasFinalForAll = parcialsAvailable.length === 3;

  const atRisk = [];
  if (parcialsAvailable.length >= 2) {
    for (const s of Object.values(studentMap)) {
      const p1 = s.parciales[1] ?? null;
      const p2 = s.parciales[2] ?? null;
      const p3 = s.parciales[3] ?? null;
      let projected, current;
      if (p1!=null && p2!=null && p3!=null) { projected = p1*0.30+p2*0.30+p3*0.40; current = projected; }
      else if (p1!=null && p2!=null)         { projected = p1*0.30+p2*0.30+10*0.40; current = p1*0.30+p2*0.30; }
      else if (p1!=null)                     { projected = p1*0.30+10*0.30+10*0.40; current = p1*0.30; }
      else continue;

      if (projected < 7) {
        atRisk.push({ cuenta:s.cuenta, nombre:s.nombre, parcial1:p1, parcial2:p2, parcial3:p3,
          currentWeighted: parseFloat(current.toFixed(2)), bestCaseProjected: parseFloat(projected.toFixed(2)), canStillPass: false });
      } else if (current < 7 && parcialsAvailable.length < 3) {
        atRisk.push({ cuenta:s.cuenta, nombre:s.nombre, parcial1:p1, parcial2:p2, parcial3:p3,
          currentWeighted: parseFloat(current.toFixed(2)), bestCaseProjected: parseFloat(projected.toFixed(2)), canStillPass: true });
      }
    }
  }

  const finalStudents = Object.values(studentMap).map(s => {
    const hasFinal = hasFinalForAll && [1,2,3].every(n => s.parciales[n] != null);
    const finalGrade = hasFinal
      ? parseFloat((s.parciales[1]*0.30 + s.parciales[2]*0.30 + s.parciales[3]*0.40).toFixed(2))
      : null;
    return {
      cuenta: s.cuenta, nombre: s.nombre,
      parcial1: s.parciales[1] ?? null,
      parcial2: s.parciales[2] ?? null,
      parcial3: s.parciales[3] ?? null,
      promedio: finalGrade ?? (s.parciales[parcialsAvailable[parcialsAvailable.length-1]] ?? 0),
      finalGrade, hasFinal,
    };
  });

  let finalStats = null;
  if (hasFinalForAll) {
    const studentsWithFinal = finalStudents.filter(s => s.hasFinal).map(s => ({ ...s, promedio: s.finalGrade }));
    finalStats = calcStatsLocal(studentsWithFinal);
    finalStats.students = finalStudents;
  }
  return { finalStudents, finalStats, atRisk, hasFinalForAll, parcialsLoaded: parcialsAvailable };
}

// ── Recursador chip ────────────────────────────────────────────────────────────
function RecursadorChip({ active, onClick }) {
  return (
    <button
      onClick={(e) => { e.stopPropagation(); onClick(); }}
      title={active ? "Quitar de recursadores" : "Marcar como recursador"}
      style={{
        background: active ? "rgba(249,115,22,0.15)" : "rgba(255,255,255,0.04)",
        color: active ? RECURSADOR_COLOR : "#64748b",
        border: `1px solid ${active ? "rgba(249,115,22,0.45)" : "rgba(255,255,255,0.1)"}`,
        borderRadius: 99, padding: "4px 11px",
        fontSize: 10, fontWeight: 700, letterSpacing: 1, textTransform: "uppercase",
        fontFamily: "'DM Mono',monospace", cursor: "pointer",
        transition: "all 0.15s", whiteSpace: "nowrap",
      }}
      onMouseEnter={e => { if (!active) e.currentTarget.style.background = "rgba(249,115,22,0.08)"; }}
      onMouseLeave={e => { if (!active) e.currentTarget.style.background = "rgba(255,255,255,0.04)"; }}
    >
      {active ? "✓ Recursador" : "+ Recursar"}
    </button>
  );
}

function MiniStat({ label, value, sub, color }) {
  return (
    <div style={{ textAlign:"center" }}>
      <div style={{ color:"#475569", fontSize:9, fontFamily:"'DM Mono',monospace", letterSpacing:1, textTransform:"uppercase", marginBottom:2 }}>{label}</div>
      <div style={{ color, fontFamily:"'Syne',sans-serif", fontWeight:800, fontSize:20, lineHeight:1 }}>{value}</div>
      {sub && <div style={{ color:"#475569", fontSize:10, marginTop:2 }}>{sub}</div>}
    </div>
  );
}

// ── Recursadores panel (mini-table with own stats) ────────────────────────────
function RecursadoresPanel({ recursando, mode, onToggle }) {
  if (recursando.length === 0) return null;
  // For "final" mode the row's grade comes from finalGrade (or last parcial fallback handled by caller).
  const stats = calcStatsLocal(recursando.map(s => ({ ...s, promedio: s.promedio })));

  const headers = mode === "parcial"
    ? ["Cuenta","Nombre","Hetero","Coev.","Auto.","Final Parcial","Estado"]
    : ["Cuenta","Nombre","Parcial 1","Parcial 2","Parcial 3","Final","Estado"];

  return (
    <div style={{ marginTop:24, background:"rgba(249,115,22,0.04)", border:"1px solid rgba(249,115,22,0.22)", borderRadius:14, overflow:"hidden" }}>
      <div style={{ padding:"16px 22px", borderBottom:"1px solid rgba(249,115,22,0.18)", display:"flex", alignItems:"center", justifyContent:"space-between", flexWrap:"wrap", gap:16 }}>
        <div style={{ display:"flex", alignItems:"center", gap:12 }}>
          <div style={{ fontSize:22 }}>🔁</div>
          <div>
            <div style={{ fontFamily:"'Syne',sans-serif", fontWeight:700, fontSize:15, color:RECURSADOR_COLOR, display:"flex", alignItems:"center", gap:8 }}>
              Recursadores
              <span style={{ background:"rgba(249,115,22,0.2)", color:RECURSADOR_COLOR, borderRadius:99, padding:"1px 9px", fontSize:11, fontFamily:"'DM Mono',monospace" }}>{recursando.length}</span>
            </div>
            <div style={{ color:"#64748b", fontSize:11, marginTop:2 }}>No cuentan en las estadísticas del grupo</div>
          </div>
        </div>
        <div style={{ display:"flex", gap:26, alignItems:"center" }}>
          <MiniStat label="Aprobados" value={stats.approved.count} sub={`${stats.approved.percentage}%`} color="#4ade80"/>
          <MiniStat label="Reprobados" value={stats.failed.count} sub={`${stats.failed.percentage}%`} color="#f87171"/>
          <MiniStat label="Promedio" value={stats.averageGrade.toFixed(1)} sub={gradeLabel(stats.averageGrade)} color="#fbbf24"/>
        </div>
      </div>
      <div style={{ overflowX:"auto" }}>
        <table style={{ width:"100%", borderCollapse:"collapse" }}>
          <thead>
            <tr style={{ borderBottom:"1px solid rgba(249,115,22,0.15)" }}>
              {headers.map(h => (
                <th key={h} style={{ padding:"10px 14px", textAlign:["Cuenta","Nombre"].includes(h)?"left":"center", color:"#94a3b8", fontSize:10, fontFamily:"'DM Mono',monospace", letterSpacing:1, fontWeight:500, textTransform:"uppercase", whiteSpace:"pre-line" }}>{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {recursando.map(s => {
              const grade = mode === "final" ? (s.finalGrade ?? s.promedio) : s.promedio;
              const passed = grade >= 7;
              return (
                <tr key={s.cuenta} style={{ borderBottom:"1px solid rgba(249,115,22,0.08)" }}>
                  <td style={{ padding:"11px 14px", color:"#94a3b8", fontFamily:"'DM Mono',monospace", fontSize:11 }}>{s.cuenta}</td>
                  <td style={{ padding:"11px 14px", color:"#e2e8f0", fontWeight:600 }}>
                    <div style={{ display:"flex", alignItems:"center", gap:10, flexWrap:"wrap" }}>
                      <span>{s.nombre}</span>
                      <RecursadorChip active={true} onClick={() => onToggle(s.cuenta)} />
                    </div>
                  </td>
                  {mode === "parcial"
                    ? ["heteroevaluacion","coevaluacion","autoevaluacion"].map(k => (
                        <td key={k} style={{ padding:"11px 14px", textAlign:"center", color:s[k]!=null?gradeColor(s[k]):"#475569", fontFamily:"'DM Mono',monospace" }}>
                          {s[k]!=null?s[k].toFixed(1):"—"}
                        </td>
                      ))
                    : [s.parcial1, s.parcial2, s.parcial3].map((p, pi) => (
                        <td key={pi} style={{ padding:"11px 14px", textAlign:"center", color:p!=null?gradeColor(p):"#334155", fontFamily:"'DM Mono',monospace" }}>
                          {p!=null?p.toFixed(1):"—"}
                        </td>
                      ))}
                  <td style={{ padding:"11px 14px", textAlign:"center" }}>
                    {grade != null
                      ? <span style={{ background:`${gradeColor(grade)}22`, color:gradeColor(grade), border:`1px solid ${gradeColor(grade)}55`, borderRadius:7, padding:"3px 10px", fontFamily:"'DM Mono',monospace", fontWeight:700, fontSize:13 }}>{grade.toFixed(mode === "final" ? 2 : 1)}</span>
                      : <span style={{ color:"#334155", fontFamily:"'DM Mono',monospace" }}>—</span>}
                  </td>
                  <td style={{ padding:"11px 14px", textAlign:"center" }}>
                    {grade != null
                      ? <span style={{ background:passed?"#22c55e18":"#ef444418", color:passed?"#4ade80":"#f87171", border:`1px solid ${passed?"#22c55e44":"#ef444444"}`, borderRadius:99, padding:"3px 10px", fontSize:10, fontWeight:700, letterSpacing:1, textTransform:"uppercase", fontFamily:"'DM Mono',monospace" }}>
                          {passed?gradeLabel(grade):"No Acreditado"}
                        </span>
                      : <span style={{ color:"#334155", fontSize:11 }}>Pendiente</span>}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

// ── Helpers ────────────────────────────────────────────────────────────────────
function StatCard({ label, value, sub, accent, icon }) {
  return (
    <div style={{ background:"rgba(255,255,255,0.04)", border:`1px solid ${accent}33`, borderRadius:16, padding:"22px 26px", display:"flex", flexDirection:"column", gap:6, position:"relative", overflow:"hidden" }}>
      <div style={{ position:"absolute", top:14, right:14, fontSize:24, opacity:0.25 }}>{icon}</div>
      <div style={{ color:"#94a3b8", fontSize:11, fontFamily:"'DM Mono',monospace", letterSpacing:2, textTransform:"uppercase" }}>{label}</div>
      <div style={{ color:accent, fontSize:38, fontWeight:800, fontFamily:"'Syne',sans-serif", lineHeight:1 }}>{value}</div>
      {sub && <div style={{ color:"#64748b", fontSize:12 }}>{sub}</div>}
      <div style={{ position:"absolute", bottom:0, left:0, right:0, height:3, background:`linear-gradient(90deg,${accent},transparent)` }} />
    </div>
  );
}

function DistBar({ label, count, total, color }) {
  const pct = total > 0 ? (count/total)*100 : 0;
  return (
    <div style={{ display:"flex", alignItems:"center", gap:12, marginBottom:10 }}>
      <div style={{ width:170, fontSize:12, color:"#94a3b8", fontFamily:"'DM Mono',monospace" }}>{label}</div>
      <div style={{ flex:1, background:"rgba(255,255,255,0.06)", borderRadius:99, height:10, overflow:"hidden" }}>
        <div style={{ width:`${pct}%`, height:"100%", background:color, borderRadius:99, transition:"width 0.8s cubic-bezier(.4,0,.2,1)" }} />
      </div>
      <div style={{ width:36, textAlign:"right", fontSize:13, color:"#cbd5e1", fontWeight:700 }}>{count}</div>
    </div>
  );
}

function Gauge({ pct, color, label, count, sublabel }) {
  const r=42, circ=2*Math.PI*r;
  return (
    <div style={{ background:"rgba(255,255,255,0.03)", border:"1px solid rgba(255,255,255,0.07)", borderRadius:16, padding:24, display:"flex", alignItems:"center", gap:24 }}>
      <svg width={90} height={90} viewBox="0 0 100 100">
        <circle cx={50} cy={50} r={r} fill="none" stroke="rgba(255,255,255,0.06)" strokeWidth={10}/>
        <circle cx={50} cy={50} r={r} fill="none" stroke={color} strokeWidth={10}
          strokeDasharray={circ} strokeDashoffset={circ*(1-pct/100)}
          strokeLinecap="round" transform="rotate(-90 50 50)" style={{ transition:"stroke-dashoffset 1s" }}/>
        <text x={50} y={56} textAnchor="middle" fill={color} fontSize={17} fontWeight="800" fontFamily="Syne">{pct}%</text>
      </svg>
      <div>
        <div style={{ color:"#64748b", fontSize:11, fontFamily:"'DM Mono',monospace", letterSpacing:2, marginBottom:4 }}>{label}</div>
        <div style={{ fontSize:28, fontWeight:800, fontFamily:"'Syne',sans-serif", color }}>{count}</div>
        <div style={{ color:"#475569", fontSize:12 }}>{sublabel}</div>
      </div>
    </div>
  );
}

// ── Group Averages Banner ──────────────────────────────────────────────────────
function GroupAverageBanner({ ga }) {
  if (!ga) return null;
  const items = [
    { label:"Hetero promedio", val:ga.heteroevaluacion, color:"#6366f1" },
    { label:"Coev promedio",   val:ga.coevaluacion,    color:"#ec4899" },
    { label:"Auto promedio",   val:ga.autoevaluacion,   color:"#f59e0b" },
    { label:"Final parcial grupal", val:ga.promedio,   color:"#22c55e" },
  ];
  return (
    <div style={{ background:"rgba(255,255,255,0.03)", border:"1px solid rgba(255,255,255,0.08)", borderRadius:14, padding:"16px 24px", marginBottom:20, display:"flex", gap:32, flexWrap:"wrap", alignItems:"center" }}>
      <div style={{ color:"#64748b", fontSize:11, fontFamily:"'DM Mono',monospace", letterSpacing:2, textTransform:"uppercase", minWidth:120 }}>Promedios grupales</div>
      {items.map(it => it.val != null && (
        <div key={it.label} style={{ display:"flex", flexDirection:"column", gap:2 }}>
          <div style={{ color:"#475569", fontSize:10, fontFamily:"'DM Mono',monospace", letterSpacing:1 }}>{it.label.toUpperCase()}</div>
          <div style={{ color:it.color, fontSize:22, fontWeight:800, fontFamily:"'Syne',sans-serif" }}>{it.val.toFixed(2)}</div>
        </div>
      ))}
    </div>
  );
}

// ── Student table for a single parcial ────────────────────────────────────────
function ParcialTable({ students, stats, recursando = [], onToggleRecursador }) {
  const [filter, setFilter] = useState("todos");
  const [search, setSearch] = useState("");
  const distColors = ["#ef4444","#f97316","#eab308","#84cc16","#22c55e"];

  const filtered = students.filter(s => {
    const m = s.nombre.toLowerCase().includes(search.toLowerCase()) || s.cuenta.includes(search);
    if (filter==="aprobados") return m && s.promedio>=7;
    if (filter==="reprobados") return m && s.promedio<7;
    return m;
  });

  return (
    <div>
      <div style={{ display:"grid", gridTemplateColumns:"repeat(auto-fit,minmax(180px,1fr))", gap:14, marginBottom:20 }}>
        <StatCard label="Total" value={stats.total} icon="👥" accent="#6366f1"/>
        <StatCard label="Aprobados" value={stats.approved.count} sub={`${stats.approved.percentage}%`} icon="✅" accent="#22c55e"/>
        <StatCard label="Reprobados" value={stats.failed.count} sub={`${stats.failed.percentage}%`} icon="❌" accent="#ef4444"/>
        <StatCard label="Promedio del Parcial" value={stats.averageGrade.toFixed(1)} sub={gradeLabel(stats.averageGrade)} icon="📈" accent="#f59e0b"/>
      </div>

      <GroupAverageBanner ga={stats.groupAverages}/>

      <div style={{ display:"grid", gridTemplateColumns:"1fr 1fr", gap:14, marginBottom:20 }}>
        <Gauge pct={stats.approved.percentage} color="#22c55e" label="ÍNDICE DE APROBADOS" count={stats.approved.count} sublabel="acreditaron"/>
        <Gauge pct={stats.failed.percentage} color="#ef4444" label="ÍNDICE DE REPROBADOS" count={stats.failed.count} sublabel="no acreditaron"/>
      </div>

      <div style={{ background:"rgba(255,255,255,0.03)", border:"1px solid rgba(255,255,255,0.07)", borderRadius:14, padding:24, marginBottom:20 }}>
        <div style={{ fontFamily:"'Syne',sans-serif", fontWeight:700, fontSize:15, marginBottom:16 }}>Distribución</div>
        {Object.entries(stats.distribution).map(([label,count],i)=>(
          <DistBar key={label} label={label} count={count} total={stats.total} color={distColors[i]}/>
        ))}
      </div>

      <div style={{ background:"rgba(255,255,255,0.02)", border:"1px solid rgba(255,255,255,0.07)", borderRadius:14, overflow:"hidden" }}>
        <div style={{ padding:"16px 20px", borderBottom:"1px solid rgba(255,255,255,0.06)", display:"flex", gap:10, flexWrap:"wrap", alignItems:"center", justifyContent:"space-between" }}>
          <div style={{ fontFamily:"'Syne',sans-serif", fontWeight:700, fontSize:15 }}>Lista de alumnos</div>
          <div style={{ display:"flex", gap:8, flexWrap:"wrap" }}>
            <input value={search} onChange={e=>setSearch(e.target.value)} placeholder="Buscar…"
              style={{ background:"rgba(255,255,255,0.06)", border:"1px solid rgba(255,255,255,0.1)", borderRadius:8, padding:"7px 12px", color:"#e2e8f0", fontSize:13, width:180, outline:"none" }}/>
            {["todos","aprobados","reprobados"].map(f=>(
              <button key={f} onClick={()=>setFilter(f)} style={{ background:filter===f?"rgba(99,102,241,0.3)":"rgba(255,255,255,0.05)", border:`1px solid ${filter===f?"#6366f1":"rgba(255,255,255,0.1)"}`, color:filter===f?"#a5b4fc":"#94a3b8", borderRadius:8, padding:"7px 14px", cursor:"pointer", fontSize:12, fontWeight:600, textTransform:"capitalize" }}>
                {f} ({f==="todos"?stats.total:f==="aprobados"?stats.approved.count:stats.failed.count})
              </button>
            ))}
          </div>
        </div>
        <div style={{ overflowX:"auto" }}>
          <table style={{ width:"100%", borderCollapse:"collapse" }}>
            <thead>
              <tr style={{ borderBottom:"1px solid rgba(255,255,255,0.08)" }}>
                {["#","Cuenta","Nombre","Hetero","Coev.","Auto.","Final Parcial","Estado"].map(h=>(
                  <th key={h} style={{ padding:"10px 14px", textAlign:["#","Cuenta","Nombre"].includes(h)?"left":"center", color:"#475569", fontSize:10, fontFamily:"'DM Mono',monospace", letterSpacing:1, fontWeight:500, textTransform:"uppercase" }}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {filtered.length===0
                ?<tr><td colSpan={8} style={{ padding:32, textAlign:"center", color:"#475569" }}>Sin resultados</td></tr>
                :filtered.map((s,i)=>{
                  const passed=s.promedio>=7;
                  return (
                    <tr key={s.cuenta+i} style={{ borderBottom:"1px solid rgba(255,255,255,0.04)" }}
                      onMouseEnter={e=>e.currentTarget.style.background="rgba(255,255,255,0.03)"}
                      onMouseLeave={e=>e.currentTarget.style.background="transparent"}>
                      <td style={{ padding:"11px 14px", color:"#475569", fontFamily:"'DM Mono',monospace", fontSize:12 }}>{i+1}</td>
                      <td style={{ padding:"11px 14px", color:"#64748b", fontFamily:"'DM Mono',monospace", fontSize:11 }}>{s.cuenta}</td>
                      <td style={{ padding:"11px 14px", color:"#e2e8f0", fontWeight:600 }}>
                        <div style={{ display:"flex", alignItems:"center", gap:10, flexWrap:"wrap" }}>
                          <span>{s.nombre}</span>
                          <RecursadorChip active={false} onClick={() => onToggleRecursador?.(s.cuenta)} />
                        </div>
                      </td>
                      {["heteroevaluacion","coevaluacion","autoevaluacion"].map(k=>(
                        <td key={k} style={{ padding:"11px 14px", textAlign:"center", color:s[k]!=null?gradeColor(s[k]):"#475569", fontFamily:"'DM Mono',monospace" }}>
                          {s[k]!=null?s[k].toFixed(1):"—"}
                        </td>
                      ))}
                      <td style={{ padding:"11px 14px", textAlign:"center" }}>
                        <span style={{ background:`${gradeColor(s.promedio)}22`, color:gradeColor(s.promedio), border:`1px solid ${gradeColor(s.promedio)}55`, borderRadius:7, padding:"3px 10px", fontFamily:"'DM Mono',monospace", fontWeight:700, fontSize:13 }}>{s.promedio.toFixed(1)}</span>
                      </td>
                      <td style={{ padding:"11px 14px", textAlign:"center" }}>
                        <span style={{ background:passed?"#22c55e18":"#ef444418", color:passed?"#4ade80":"#f87171", border:`1px solid ${passed?"#22c55e44":"#ef444444"}`, borderRadius:99, padding:"3px 10px", fontSize:10, fontWeight:700, letterSpacing:1, textTransform:"uppercase", fontFamily:"'DM Mono',monospace" }}>
                          {passed?gradeLabel(s.promedio):"No Acreditado"}
                        </span>
                      </td>
                    </tr>
                  );
                })}
            </tbody>
          </table>
        </div>
        <div style={{ padding:"12px 20px", borderTop:"1px solid rgba(255,255,255,0.05)", color:"#475569", fontSize:11, fontFamily:"'DM Mono',monospace" }}>
          Mostrando {filtered.length} de {stats.total} · Mínimo aprobatorio: 7.0
          {recursando.length > 0 && <span style={{ marginLeft:12, color:RECURSADOR_COLOR }}>· {recursando.length} recursador(es) excluido(s) del cálculo grupal</span>}
        </div>
      </div>

      <RecursadoresPanel recursando={recursando} mode="parcial" onToggle={onToggleRecursador}/>
    </div>
  );
}

// ── Final grades table (3 parcials combined) ───────────────────────────────────
function FinalTable({ finalStudents, finalStats, recursandoFinal = [], onToggleRecursador }) {
  const [filter, setFilter] = useState("todos");
  const [search, setSearch] = useState("");
  const distColors = ["#ef4444","#f97316","#eab308","#84cc16","#22c55e"];

  const filtered = finalStudents.filter(s => {
    const grade = s.finalGrade ?? s.promedio;
    const m = s.nombre.toLowerCase().includes(search.toLowerCase()) || s.cuenta.includes(search);
    if (filter==="aprobados") return m && grade>=7;
    if (filter==="reprobados") return m && grade<7;
    return m;
  });

  return (
    <div>
      <div style={{ background:"rgba(99,102,241,0.08)", border:"1px solid rgba(99,102,241,0.25)", borderRadius:12, padding:"14px 20px", marginBottom:20, display:"flex", gap:24, flexWrap:"wrap" }}>
        <div style={{ color:"#a5b4fc", fontSize:12, fontFamily:"'DM Mono',monospace" }}>
          📐 Fórmula: <strong>Parcial 1 × 30% + Parcial 2 × 30% + Parcial 3 × 40%</strong>
        </div>
      </div>

      <div style={{ display:"grid", gridTemplateColumns:"repeat(auto-fit,minmax(180px,1fr))", gap:14, marginBottom:20 }}>
        <StatCard label="Total Alumnos" value={finalStats.total} icon="👥" accent="#6366f1"/>
        <StatCard label="Aprobados" value={finalStats.approved.count} sub={`${finalStats.approved.percentage}%`} icon="✅" accent="#22c55e"/>
        <StatCard label="Reprobados" value={finalStats.failed.count} sub={`${finalStats.failed.percentage}%`} icon="❌" accent="#ef4444"/>
        <StatCard label="Promedio Final Grupal" value={finalStats.averageGrade.toFixed(1)} sub={gradeLabel(finalStats.averageGrade)} icon="🎓" accent="#8b5cf6"/>
      </div>

      <div style={{ display:"grid", gridTemplateColumns:"1fr 1fr", gap:14, marginBottom:20 }}>
        <Gauge pct={finalStats.approved.percentage} color="#22c55e" label="ÍNDICE DE APROBADOS" count={finalStats.approved.count} sublabel="acreditaron la materia"/>
        <Gauge pct={finalStats.failed.percentage} color="#ef4444" label="ÍNDICE DE REPROBADOS" count={finalStats.failed.count} sublabel="no acreditaron"/>
      </div>

      <div style={{ background:"rgba(255,255,255,0.03)", border:"1px solid rgba(255,255,255,0.07)", borderRadius:14, padding:24, marginBottom:20 }}>
        <div style={{ fontFamily:"'Syne',sans-serif", fontWeight:700, fontSize:15, marginBottom:16 }}>Distribución final</div>
        {Object.entries(finalStats.distribution).map(([label,count],i)=>(
          <DistBar key={label} label={label} count={count} total={finalStats.total} color={distColors[i]}/>
        ))}
      </div>

      <div style={{ background:"rgba(255,255,255,0.02)", border:"1px solid rgba(255,255,255,0.07)", borderRadius:14, overflow:"hidden" }}>
        <div style={{ padding:"16px 20px", borderBottom:"1px solid rgba(255,255,255,0.06)", display:"flex", gap:10, flexWrap:"wrap", alignItems:"center", justifyContent:"space-between" }}>
          <div style={{ fontFamily:"'Syne',sans-serif", fontWeight:700, fontSize:15 }}>Calificaciones finales</div>
          <div style={{ display:"flex", gap:8, flexWrap:"wrap" }}>
            <input value={search} onChange={e=>setSearch(e.target.value)} placeholder="Buscar…"
              style={{ background:"rgba(255,255,255,0.06)", border:"1px solid rgba(255,255,255,0.1)", borderRadius:8, padding:"7px 12px", color:"#e2e8f0", fontSize:13, width:180, outline:"none" }}/>
            {["todos","aprobados","reprobados"].map(f=>(
              <button key={f} onClick={()=>setFilter(f)} style={{ background:filter===f?"rgba(99,102,241,0.3)":"rgba(255,255,255,0.05)", border:`1px solid ${filter===f?"#6366f1":"rgba(255,255,255,0.1)"}`, color:filter===f?"#a5b4fc":"#94a3b8", borderRadius:8, padding:"7px 14px", cursor:"pointer", fontSize:12, fontWeight:600, textTransform:"capitalize" }}>
                {f} ({f==="todos"?finalStudents.length:f==="aprobados"?finalStats.approved.count:finalStats.failed.count})
              </button>
            ))}
          </div>
        </div>
        <div style={{ overflowX:"auto" }}>
          <table style={{ width:"100%", borderCollapse:"collapse" }}>
            <thead>
              <tr style={{ borderBottom:"1px solid rgba(255,255,255,0.08)" }}>
                {["#","Cuenta","Nombre","Parcial 1\n(30%)","Parcial 2\n(30%)","Parcial 3\n(40%)","Final","Estado"].map(h=>(
                  <th key={h} style={{ padding:"10px 14px", textAlign:["#","Cuenta","Nombre"].includes(h)?"left":"center", color:"#475569", fontSize:10, fontFamily:"'DM Mono',monospace", letterSpacing:1, fontWeight:500, textTransform:"uppercase", whiteSpace:"pre-line" }}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {filtered.length===0
                ?<tr><td colSpan={8} style={{ padding:32, textAlign:"center", color:"#475569" }}>Sin resultados</td></tr>
                :filtered.map((s,i)=>{
                  const final = s.finalGrade;
                  const passed = final!=null ? final>=7 : false;
                  return (
                    <tr key={s.cuenta+i} style={{ borderBottom:"1px solid rgba(255,255,255,0.04)" }}
                      onMouseEnter={e=>e.currentTarget.style.background="rgba(255,255,255,0.03)"}
                      onMouseLeave={e=>e.currentTarget.style.background="transparent"}>
                      <td style={{ padding:"11px 14px", color:"#475569", fontFamily:"'DM Mono',monospace", fontSize:12 }}>{i+1}</td>
                      <td style={{ padding:"11px 14px", color:"#64748b", fontFamily:"'DM Mono',monospace", fontSize:11 }}>{s.cuenta}</td>
                      <td style={{ padding:"11px 14px", color:"#e2e8f0", fontWeight:600 }}>
                        <div style={{ display:"flex", alignItems:"center", gap:10, flexWrap:"wrap" }}>
                          <span>{s.nombre}</span>
                          <RecursadorChip active={false} onClick={() => onToggleRecursador?.(s.cuenta)} />
                        </div>
                      </td>
                      {[s.parcial1, s.parcial2, s.parcial3].map((p,pi)=>(
                        <td key={pi} style={{ padding:"11px 14px", textAlign:"center", color:p!=null?gradeColor(p):"#334155", fontFamily:"'DM Mono',monospace" }}>
                          {p!=null?p.toFixed(1):"—"}
                        </td>
                      ))}
                      <td style={{ padding:"11px 14px", textAlign:"center" }}>
                        {final!=null
                          ?<span style={{ background:`${gradeColor(final)}22`, color:gradeColor(final), border:`1px solid ${gradeColor(final)}55`, borderRadius:7, padding:"3px 10px", fontFamily:"'DM Mono',monospace", fontWeight:800, fontSize:14 }}>{final.toFixed(2)}</span>
                          :<span style={{ color:"#334155", fontFamily:"'DM Mono',monospace" }}>—</span>}
                      </td>
                      <td style={{ padding:"11px 14px", textAlign:"center" }}>
                        {final!=null
                          ?<span style={{ background:passed?"#22c55e18":"#ef444418", color:passed?"#4ade80":"#f87171", border:`1px solid ${passed?"#22c55e44":"#ef444444"}`, borderRadius:99, padding:"3px 10px", fontSize:10, fontWeight:700, letterSpacing:1, textTransform:"uppercase", fontFamily:"'DM Mono',monospace" }}>
                            {passed?gradeLabel(final):"No Acreditado"}
                          </span>
                          :<span style={{ color:"#334155", fontSize:11 }}>Pendiente</span>}
                      </td>
                    </tr>
                  );
                })}
            </tbody>
          </table>
        </div>
        {recursandoFinal.length > 0 && (
          <div style={{ padding:"10px 20px", borderTop:"1px solid rgba(255,255,255,0.05)", color:RECURSADOR_COLOR, fontSize:11, fontFamily:"'DM Mono',monospace" }}>
            {recursandoFinal.length} recursador(es) excluido(s) del cálculo final grupal
          </div>
        )}
      </div>

      <RecursadoresPanel recursando={recursandoFinal} mode="final" onToggle={onToggleRecursador}/>
    </div>
  );
}

// ── Subject Dashboard ──────────────────────────────────────────────────────────
// ── At-Risk Panel ─────────────────────────────────────────────────────────────
function AtRiskPanel({ atRisk }) {
  if (!atRisk || atRisk.length === 0) return (
    <div style={{ background:"rgba(34,197,94,0.06)", border:"1px solid rgba(34,197,94,0.2)", borderRadius:14, padding:"18px 22px", marginBottom:20, display:"flex", alignItems:"center", gap:12 }}>
      <span style={{ fontSize:22 }}>✅</span>
      <div>
        <div style={{ color:"#4ade80", fontWeight:600, fontSize:14 }}>Sin alumnos en riesgo</div>
        <div style={{ color:"#475569", fontSize:12 }}>Todos los alumnos tienen proyección aprobatoria</div>
      </div>
    </div>
  );

  const critical = atRisk.filter(s => !s.canStillPass);
  const warning  = atRisk.filter(s => s.canStillPass);

  return (
    <div style={{ marginBottom:20 }}>
      {critical.length > 0 && (
        <div style={{ background:"rgba(239,68,68,0.06)", border:"1px solid rgba(239,68,68,0.25)", borderRadius:14, padding:"18px 22px", marginBottom:12 }}>
          <div style={{ display:"flex", alignItems:"center", gap:10, marginBottom:14 }}>
            <span style={{ fontSize:20 }}>🚨</span>
            <div>
              <div style={{ color:"#f87171", fontWeight:700, fontSize:14 }}>Reprobación inevitable — {critical.length} alumno(s)</div>
              <div style={{ color:"#475569", fontSize:12 }}>Aunque saquen 10 en los parciales restantes, no pueden llegar a 7</div>
            </div>
          </div>
          <div style={{ display:"flex", flexDirection:"column", gap:8 }}>
            {critical.map(s => (
              <div key={s.cuenta} style={{ display:"flex", alignItems:"center", justifyContent:"space-between", background:"rgba(239,68,68,0.08)", borderRadius:10, padding:"10px 16px" }}>
                <div>
                  <div style={{ color:"#e2e8f0", fontWeight:600, fontSize:13 }}>{s.nombre}</div>
                  <div style={{ color:"#64748b", fontSize:11, fontFamily:"'DM Mono',monospace" }}>{s.cuenta}</div>
                </div>
                <div style={{ display:"flex", gap:16, alignItems:"center" }}>
                  {[s.parcial1, s.parcial2, s.parcial3].map((p, i) => p != null && (
                    <div key={i} style={{ textAlign:"center" }}>
                      <div style={{ color:"#475569", fontSize:9, fontFamily:"'DM Mono',monospace", letterSpacing:1 }}>P{i+1}</div>
                      <div style={{ color:gradeColor(p), fontFamily:"'DM Mono',monospace", fontWeight:700, fontSize:13 }}>{p.toFixed(1)}</div>
                    </div>
                  ))}
                  <div style={{ textAlign:"center", borderLeft:"1px solid rgba(255,255,255,0.08)", paddingLeft:16 }}>
                    <div style={{ color:"#475569", fontSize:9, fontFamily:"'DM Mono',monospace", letterSpacing:1 }}>MÁXIMO</div>
                    <div style={{ color:"#f87171", fontFamily:"'DM Mono',monospace", fontWeight:800, fontSize:14 }}>{s.bestCaseProjected.toFixed(2)}</div>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {warning.length > 0 && (
        <div style={{ background:"rgba(245,158,11,0.06)", border:"1px solid rgba(245,158,11,0.25)", borderRadius:14, padding:"18px 22px" }}>
          <div style={{ display:"flex", alignItems:"center", gap:10, marginBottom:14 }}>
            <span style={{ fontSize:20 }}>⚠️</span>
            <div>
              <div style={{ color:"#fbbf24", fontWeight:700, fontSize:14 }}>En riesgo — {warning.length} alumno(s)</div>
              <div style={{ color:"#475569", fontSize:12 }}>Pueden aprobar pero necesitan mejorar en los parciales restantes</div>
            </div>
          </div>
          <div style={{ display:"flex", flexDirection:"column", gap:8 }}>
            {warning.map(s => (
              <div key={s.cuenta} style={{ display:"flex", alignItems:"center", justifyContent:"space-between", background:"rgba(245,158,11,0.08)", borderRadius:10, padding:"10px 16px" }}>
                <div>
                  <div style={{ color:"#e2e8f0", fontWeight:600, fontSize:13 }}>{s.nombre}</div>
                  <div style={{ color:"#64748b", fontSize:11, fontFamily:"'DM Mono',monospace" }}>{s.cuenta}</div>
                </div>
                <div style={{ display:"flex", gap:16, alignItems:"center" }}>
                  {[s.parcial1, s.parcial2, s.parcial3].map((p, i) => p != null && (
                    <div key={i} style={{ textAlign:"center" }}>
                      <div style={{ color:"#475569", fontSize:9, fontFamily:"'DM Mono',monospace", letterSpacing:1 }}>P{i+1}</div>
                      <div style={{ color:gradeColor(p), fontFamily:"'DM Mono',monospace", fontWeight:700, fontSize:13 }}>{p.toFixed(1)}</div>
                    </div>
                  ))}
                  <div style={{ textAlign:"center", borderLeft:"1px solid rgba(255,255,255,0.08)", paddingLeft:16 }}>
                    <div style={{ color:"#475569", fontSize:9, fontFamily:"'DM Mono',monospace", letterSpacing:1 }}>PROYECCIÓN</div>
                    <div style={{ color:"#fbbf24", fontFamily:"'DM Mono',monospace", fontWeight:800, fontSize:14 }}>{s.bestCaseProjected.toFixed(2)}</div>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

function SubjectDashboard({ subject, onToggleRecursador }) {
  const parcials = subject.parcials || {};
  const loadedParcials = Object.keys(parcials).map(Number).sort();
  const hasFinal = subject.finalData && subject.finalData.hasFinalForAll;
  const atRisk = subject.finalData?.atRisk || [];
  const showAtRisk = loadedParcials.length >= 2;

  const [subTab, setSubTab] = useState(loadedParcials[0] ?? null);

  // Valid tabs are the loaded parcial numbers + "final" if available
  const validTabs = [...loadedParcials, ...(hasFinal ? ["final"] : [])];
  const currentTab = validTabs.includes(subTab) ? subTab : (validTabs[0] ?? null);

  const subTabStyle = (key, color="#6366f1") => {
    const active = currentTab === key;
    return {
      background:"none", border:"none", cursor:"pointer",
      padding:"10px 18px",
      color: active ? "#e2e8f0" : "#475569",
      borderBottom: active ? `2px solid ${color}` : "2px solid transparent",
      fontFamily:"'DM Sans',sans-serif", fontWeight:700, fontSize:13, whiteSpace:"nowrap",
    };
  };

  return (
    <div>
      {/* At-risk panel — shows from 2nd parcial onward */}
      {showAtRisk && (
        <div style={{ marginBottom:24 }}>
          <div style={{ fontFamily:"'Syne',sans-serif", fontWeight:700, fontSize:15, marginBottom:12, display:"flex", alignItems:"center", gap:8 }}>
            🎯 Alumnos en posible riesgo de reprobación
            {atRisk.length > 0 && (
              <span style={{ background:"rgba(239,68,68,0.2)", color:"#f87171", borderRadius:99, padding:"2px 10px", fontSize:11, fontFamily:"'DM Mono',monospace" }}>{atRisk.length}</span>
            )}
          </div>
          <AtRiskPanel atRisk={atRisk} />
        </div>
      )}

      {/* Sub tab bar + Excel */}
      <div style={{ display:"flex", alignItems:"flex-end", justifyContent:"space-between", gap:16, marginBottom:24, flexWrap:"wrap" }}>
        <div style={{ display:"flex", gap:4, borderBottom:"1px solid rgba(255,255,255,0.07)", overflowX:"auto", flex:1, minWidth:0 }}>
          {[1,2,3].map(n => {
            const loaded = !!parcials[n];
            return (
              <button key={n} onClick={()=>loaded&&setSubTab(n)} style={{ ...subTabStyle(n, ["#6366f1","#ec4899","#f59e0b"][n-1]), opacity:loaded?1:0.3, cursor:loaded?"pointer":"default" }}>
                {loaded ? `✅ Parcial ${n}` : `⏳ Parcial ${n}`}
                <span style={{ marginLeft:6, fontSize:10, color:currentTab===n?"#a5b4fc":"#334155", fontFamily:"'DM Mono',monospace" }}>
                  {[30,30,40][n-1]}%
                </span>
              </button>
            );
          })}
          {hasFinal && (
            <button onClick={()=>setSubTab("final")} style={subTabStyle("final","#8b5cf6")}>
              🎓 Calificaciones Finales
            </button>
          )}
          {loadedParcials.length > 0 && !hasFinal && (
            <div style={{ display:"flex", alignItems:"center", padding:"0 16px", color:"#334155", fontSize:12, fontFamily:"'DM Mono',monospace" }}>
              Faltan {3 - loadedParcials.length} parcial(es) para el final
            </div>
          )}
        </div>
        {currentTab != null && (
          <button
            type="button"
            onClick={() => {
              if (currentTab === "final") exportSubjectFinalExcel(subject);
              else exportSubjectParcialExcel(subject, currentTab);
            }}
            style={{
              background:"rgba(99,102,241,0.2)",
              border:"1px solid rgba(99,102,241,0.45)",
              color:"#a5b4fc",
              borderRadius:10,
              padding:"10px 16px",
              cursor:"pointer",
              fontFamily:"'DM Sans',sans-serif",
              fontWeight:700,
              fontSize:13,
              whiteSpace:"nowrap",
              flexShrink:0,
            }}
          >
            📥 Excel — {currentTab === "final" ? "calificación final" : `parcial ${currentTab}`}
          </button>
        )}
      </div>

      {/* Content */}
      {currentTab !== "final" && parcials[currentTab] && (
        <ParcialTable
          students={parcials[currentTab].students}
          stats={parcials[currentTab].stats}
          recursando={parcials[currentTab].recursando || []}
          onToggleRecursador={onToggleRecursador}
        />
      )}
      {currentTab === "final" && hasFinal && (
        <FinalTable
          finalStudents={subject.finalData.finalStudents}
          finalStats={subject.finalData.finalStats}
          recursandoFinal={subject.finalData.recursandoFinal || []}
          onToggleRecursador={onToggleRecursador}
        />
      )}
      {!currentTab && (
        <div style={{ textAlign:"center", padding:60, color:"#475569" }}>Sube el primer parcial de esta materia</div>
      )}
    </div>
  );
}

// ── Global Summary ─────────────────────────────────────────────────────────────
function GlobalSummary({ subjects }) {
  const allLoaded = subjects.filter(s => s.finalData?.hasFinalForAll);

  // Count unique students by cuenta across all subjects.
  // Includes regulares + recursadores; deduped by cuenta across materias.
  const uniqueCuentas = new Set();
  for (const s of subjects) {
    for (const c of s.allCuentas || []) uniqueCuentas.add(c);
  }
  const totalAlumnos = uniqueCuentas.size;

  const totalAprobados = allLoaded.reduce((a,s) => a + (s.finalData?.finalStats?.approved?.count||0), 0);
  const totalReprobados = allLoaded.reduce((a,s) => a + (s.finalData?.finalStats?.failed?.count||0), 0);
  const pctAp = totalAlumnos > 0 ? ((totalAprobados/totalAlumnos)*100).toFixed(1) : 0;
  const pctRep = totalAlumnos > 0 ? ((totalReprobados/totalAlumnos)*100).toFixed(1) : 0;
  const promedioGlobal = allLoaded.length > 0
    ? (allLoaded.reduce((a,s) => a + (s.finalData?.finalStats?.averageGrade||0), 0) / allLoaded.length).toFixed(2)
    : null;

  // All at-risk students across subjects (unique by cuenta)
  const allAtRisk = new Map();
  for (const s of subjects) {
    for (const st of (s.finalData?.atRisk || [])) {
      if (!allAtRisk.has(st.cuenta)) allAtRisk.set(st.cuenta, { ...st, materias: [] });
      allAtRisk.get(st.cuenta).materias.push(s.name);
    }
  }
  const globalAtRisk = [...allAtRisk.values()];

  const excelBtn = {
    background: "rgba(99,102,241,0.2)",
    border: "1px solid rgba(99,102,241,0.45)",
    color: "#a5b4fc",
    borderRadius: 10,
    padding: "10px 18px",
    cursor: "pointer",
    fontFamily: "'DM Sans',sans-serif",
    fontWeight: 700,
    fontSize: 13,
    whiteSpace: "nowrap",
  };

  return (
    <div>
      <div style={{ display: "flex", justifyContent: "flex-end", marginBottom: 16 }}>
        <button type="button" onClick={() => exportGlobalExcel(subjects)} style={excelBtn}>
          📥 Descargar Excel (resumen global)
        </button>
      </div>
      <div style={{ display:"grid", gridTemplateColumns:"repeat(auto-fit,minmax(180px,1fr))", gap:14, marginBottom:28 }}>
        <StatCard label="Materias" value={subjects.length} icon="📚" accent="#6366f1"/>
        <StatCard label="Alumnos únicos" value={totalAlumnos} sub="regulares + recursadores · sin duplicados" icon="👥" accent="#8b5cf6"/>
        {promedioGlobal && <StatCard label="Promedio Global" value={promedioGlobal} sub={gradeLabel(parseFloat(promedioGlobal))} icon="📊" accent="#f59e0b"/>}
        {allLoaded.length > 0 && <StatCard label="Aprobados globales" value={totalAprobados} sub={`${pctAp}%`} icon="✅" accent="#22c55e"/>}
        {allLoaded.length > 0 && <StatCard label="Reprobados globales" value={totalReprobados} sub={`${pctRep}%`} icon="❌" accent="#ef4444"/>}
        {globalAtRisk.length > 0 && <StatCard label="En riesgo global" value={globalAtRisk.length} sub="en al menos una materia" icon="⚠️" accent="#f97316"/>}
      </div>

      {/* Global at-risk summary */}
      {globalAtRisk.length > 0 && (
        <div style={{ background:"rgba(249,115,22,0.06)", border:"1px solid rgba(249,115,22,0.25)", borderRadius:14, padding:"18px 22px", marginBottom:24 }}>
          <div style={{ fontFamily:"'Syne',sans-serif", fontWeight:700, fontSize:15, color:"#fb923c", marginBottom:14, display:"flex", alignItems:"center", gap:8 }}>
            ⚠️ Alumnos en riesgo en alguna materia
            <span style={{ background:"rgba(249,115,22,0.2)", color:"#fb923c", borderRadius:99, padding:"2px 10px", fontSize:11, fontFamily:"'DM Mono',monospace" }}>{globalAtRisk.length}</span>
          </div>
          <div style={{ display:"flex", flexDirection:"column", gap:8 }}>
            {globalAtRisk.map(s => (
              <div key={s.cuenta} style={{ display:"flex", alignItems:"center", justifyContent:"space-between", background:"rgba(249,115,22,0.08)", borderRadius:10, padding:"10px 16px" }}>
                <div>
                  <div style={{ color:"#e2e8f0", fontWeight:600, fontSize:13 }}>{s.nombre}</div>
                  <div style={{ color:"#64748b", fontSize:11, fontFamily:"'DM Mono',monospace" }}>{s.cuenta}</div>
                </div>
                <div style={{ display:"flex", gap:8, flexWrap:"wrap", justifyContent:"flex-end" }}>
                  {s.materias.map(m => (
                    <span key={m} style={{ background:"rgba(249,115,22,0.15)", color:"#fb923c", border:"1px solid rgba(249,115,22,0.3)", borderRadius:8, padding:"2px 10px", fontSize:11, fontFamily:"'DM Mono',monospace" }}>{m}</span>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      <div style={{ background:"rgba(255,255,255,0.02)", border:"1px solid rgba(255,255,255,0.07)", borderRadius:14, overflow:"hidden", marginBottom:24 }}>
        <div style={{ padding:"16px 20px", borderBottom:"1px solid rgba(255,255,255,0.06)" }}>
          <div style={{ fontFamily:"'Syne',sans-serif", fontWeight:700, fontSize:15 }}>Estado de materias</div>
        </div>
        <div style={{ overflowX:"auto" }}>
          <table style={{ width:"100%", borderCollapse:"collapse" }}>
            <thead>
              <tr style={{ borderBottom:"1px solid rgba(255,255,255,0.08)" }}>
                {["Materia","Parciales","Alumnos","% Aprobados","% Reprobados","Promedio Final"].map(h=>(
                  <th key={h} style={{ padding:"10px 16px", textAlign:h==="Materia"?"left":"center", color:"#475569", fontSize:10, fontFamily:"'DM Mono',monospace", letterSpacing:1, fontWeight:500, textTransform:"uppercase" }}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {subjects.map((m,i)=>{
                const color = TAB_COLORS[i%TAB_COLORS.length];
                const loaded = Object.keys(m.parcials||{}).map(Number).sort();
                const hasFinal = m.finalData?.hasFinalForAll;
                const fs = m.finalData?.finalStats;
                const alumnos = loaded.length>0 ? (m.parcials[loaded[0]]?.stats?.total||0) : 0;
                return (
                  <tr key={m.id} style={{ borderBottom:"1px solid rgba(255,255,255,0.04)" }}
                    onMouseEnter={e=>e.currentTarget.style.background="rgba(255,255,255,0.02)"}
                    onMouseLeave={e=>e.currentTarget.style.background="transparent"}>
                    <td style={{ padding:"12px 16px" }}>
                      <div style={{ display:"flex", alignItems:"center", gap:8 }}>
                        <div style={{ width:8, height:8, borderRadius:"50%", background:color }}/>
                        <span style={{ color:"#e2e8f0", fontWeight:600 }}>{m.name}</span>
                      </div>
                    </td>
                    <td style={{ padding:"12px 16px", textAlign:"center" }}>
                      <div style={{ display:"flex", gap:4, justifyContent:"center" }}>
                        {[1,2,3].map(n => (
                          <span key={n} style={{ width:22, height:22, borderRadius:6, background:loaded.includes(n)?"rgba(99,102,241,0.3)":"rgba(255,255,255,0.05)", border:`1px solid ${loaded.includes(n)?"#6366f1":"rgba(255,255,255,0.1)"}`, display:"flex", alignItems:"center", justifyContent:"center", fontSize:10, color:loaded.includes(n)?"#a5b4fc":"#334155", fontFamily:"'DM Mono',monospace" }}>
                            {n}
                          </span>
                        ))}
                      </div>
                    </td>
                    <td style={{ padding:"12px 16px", textAlign:"center", color:"#94a3b8", fontFamily:"'DM Mono',monospace" }}>{alumnos}</td>
                    <td style={{ padding:"12px 16px", textAlign:"center" }}>
                      {hasFinal ? <span style={{ color:"#4ade80", fontFamily:"'DM Mono',monospace", fontWeight:700 }}>{fs.approved.percentage}%</span> : <span style={{ color:"#334155" }}>—</span>}
                    </td>
                    <td style={{ padding:"12px 16px", textAlign:"center" }}>
                      {hasFinal ? <span style={{ color:"#f87171", fontFamily:"'DM Mono',monospace", fontWeight:700 }}>{fs.failed.percentage}%</span> : <span style={{ color:"#334155" }}>—</span>}
                    </td>
                    <td style={{ padding:"12px 16px", textAlign:"center" }}>
                      {hasFinal
                        ? <span style={{ background:`${gradeColor(fs.averageGrade)}22`, color:gradeColor(fs.averageGrade), border:`1px solid ${gradeColor(fs.averageGrade)}44`, borderRadius:7, padding:"3px 10px", fontFamily:"'DM Mono',monospace", fontWeight:700 }}>{fs.averageGrade.toFixed(2)}</span>
                        : <span style={{ color:"#334155", fontSize:11 }}>Pendiente ({3-loaded.length} parcial(es))</span>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {allLoaded.length > 0 && (
        <div style={{ background:"rgba(255,255,255,0.02)", border:"1px solid rgba(255,255,255,0.07)", borderRadius:14, padding:24 }}>
          <div style={{ fontFamily:"'Syne',sans-serif", fontWeight:700, fontSize:15, marginBottom:18 }}>Índice de aprobados por materia (final)</div>
          {allLoaded.map((m,i)=>(
            <div key={m.id} style={{ marginBottom:14 }}>
              <div style={{ display:"flex", justifyContent:"space-between", marginBottom:5 }}>
                <span style={{ fontSize:13, color:"#e2e8f0", fontWeight:600 }}>{m.name}</span>
                <span style={{ fontSize:13, color:TAB_COLORS[i%TAB_COLORS.length], fontFamily:"'DM Mono',monospace", fontWeight:700 }}>{m.finalData.finalStats.approved.percentage}%</span>
              </div>
              <div style={{ background:"rgba(255,255,255,0.06)", borderRadius:99, height:10, overflow:"hidden" }}>
                <div style={{ width:`${m.finalData.finalStats.approved.percentage}%`, height:"100%", background:TAB_COLORS[i%TAB_COLORS.length], borderRadius:99, transition:"width 0.8s" }}/>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// ── Upload Zone ────────────────────────────────────────────────────────────────
function UploadZone({ onFile, loading, compact }) {
  const [dragging, setDragging] = useState(false);
  const ref = useRef();
  const onDrop = e => { e.preventDefault(); setDragging(false); const f=e.dataTransfer.files[0]; if(f) onFile(f); };

  if (compact) return (
    <div onDragOver={e=>{e.preventDefault();setDragging(true);}} onDragLeave={()=>setDragging(false)} onDrop={onDrop}
      onClick={()=>ref.current.click()}
      style={{ border:`2px dashed ${dragging?"#6366f1":"rgba(255,255,255,0.12)"}`, borderRadius:12, padding:"16px 22px", cursor:"pointer", background:dragging?"rgba(99,102,241,0.08)":"rgba(255,255,255,0.02)", transition:"all 0.2s", display:"flex", alignItems:"center", gap:12 }}>
      <input ref={ref} type="file" accept=".xlsx,.xls" onChange={e=>e.target.files[0]&&onFile(e.target.files[0])} style={{ display:"none" }}/>
      <div style={{ fontSize:22 }}>{loading?"⏳":"➕"}</div>
      <div>
        <div style={{ color:"#e2e8f0", fontWeight:600, fontSize:13 }}>{loading?"Procesando…":"Agregar parcial"}</div>
        <div style={{ color:"#475569", fontSize:11 }}>Arrastra un Excel o haz clic</div>
      </div>
    </div>
  );

  return (
    <div onDragOver={e=>{e.preventDefault();setDragging(true);}} onDragLeave={()=>setDragging(false)} onDrop={onDrop}
      onClick={()=>ref.current.click()}
      style={{ border:`2px dashed ${dragging?"#6366f1":"rgba(255,255,255,0.12)"}`, borderRadius:24, padding:"80px 40px", textAlign:"center", cursor:"pointer", background:dragging?"rgba(99,102,241,0.08)":"rgba(255,255,255,0.02)", transition:"all 0.2s" }}>
      <input ref={ref} type="file" accept=".xlsx,.xls" onChange={e=>e.target.files[0]&&onFile(e.target.files[0])} style={{ display:"none" }}/>
      <div style={{ fontSize:56, marginBottom:20 }}>📂</div>
      <div style={{ fontFamily:"'Syne',sans-serif", fontWeight:700, fontSize:26, marginBottom:10, color:"#f1f5f9" }}>Arrastra tu Excel aquí</div>
      <div style={{ color:"#64748b", marginBottom:28, fontSize:15 }}>o haz clic para seleccionar el archivo de calificaciones</div>
      <div style={{ display:"inline-flex", background:"linear-gradient(135deg,#6366f1,#8b5cf6)", color:"white", borderRadius:12, padding:"12px 32px", fontWeight:600, fontSize:15 }}>
        {loading?"Procesando…":"Seleccionar archivo .xlsx"}
      </div>
    </div>
  );
}

// ── Modal: assign subject + parcial ───────────────────────────────────────────
function AssignModal({ subjects, defaultName, onSave, onCancel }) {
  const [mode, setMode] = useState(subjects.length > 0 ? "existing" : "new");
  const [selectedId, setSelectedId] = useState(subjects[0]?.id || "");
  const [newName, setNewName] = useState(defaultName);
  const [parcialNum, setParcialNum] = useState(1);

  const handleSave = () => {
    const name = mode==="new" ? newName.trim() : subjects.find(s=>s.id===selectedId)?.name;
    if (!name) return;
    onSave({ subjectName: name, subjectId: mode==="existing" ? selectedId : null, parcialNum });
  };

  const selStyle = active => ({
    background: active ? "rgba(99,102,241,0.3)" : "rgba(255,255,255,0.05)",
    border: `1px solid ${active ? "#6366f1" : "rgba(255,255,255,0.12)"}`,
    color: active ? "#a5b4fc" : "#94a3b8",
    borderRadius:9, padding:"9px 18px", cursor:"pointer", fontSize:13, fontWeight:600,
  });

  return (
    <div style={{ position:"fixed", inset:0, background:"rgba(0,0,0,0.8)", display:"flex", alignItems:"center", justifyContent:"center", zIndex:999 }}>
      <div style={{ background:"#131929", border:"1px solid rgba(255,255,255,0.12)", borderRadius:20, padding:36, width:460 }}>
        <div style={{ fontFamily:"'Syne',sans-serif", fontWeight:800, fontSize:20, marginBottom:6 }}>Asignar parcial</div>
        <div style={{ color:"#64748b", fontSize:13, marginBottom:24 }}>¿A qué materia pertenece este Excel y qué parcial es?</div>

        {/* Materia */}
        <div style={{ marginBottom:20 }}>
          <div style={{ color:"#94a3b8", fontSize:11, fontFamily:"'DM Mono',monospace", letterSpacing:2, marginBottom:10 }}>MATERIA</div>
          {subjects.length > 0 && (
            <div style={{ display:"flex", gap:8, marginBottom:12 }}>
              <button onClick={()=>setMode("existing")} style={selStyle(mode==="existing")}>Materia existente</button>
              <button onClick={()=>setMode("new")} style={selStyle(mode==="new")}>Nueva materia</button>
            </div>
          )}
          {mode==="existing" && subjects.length > 0
            ? <select value={selectedId} onChange={e=>setSelectedId(e.target.value)}
                style={{ width:"100%", background:"rgba(255,255,255,0.06)", border:"1px solid rgba(255,255,255,0.15)", borderRadius:10, padding:"11px 14px", color:"#e2e8f0", fontSize:14, outline:"none", boxSizing:"border-box" }}>
                {subjects.map(s=><option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
            : <input value={newName} onChange={e=>setNewName(e.target.value)} placeholder="Nombre de la materia"
                autoFocus
                style={{ width:"100%", background:"rgba(255,255,255,0.06)", border:"1px solid rgba(255,255,255,0.15)", borderRadius:10, padding:"11px 14px", color:"#e2e8f0", fontSize:14, outline:"none", boxSizing:"border-box" }}/>
          }
        </div>

        {/* Parcial */}
        <div style={{ marginBottom:28 }}>
          <div style={{ color:"#94a3b8", fontSize:11, fontFamily:"'DM Mono',monospace", letterSpacing:2, marginBottom:10 }}>PARCIAL</div>
          <div style={{ display:"flex", gap:10 }}>
            {[1,2,3].map(n => {
              // Disable parcials already loaded for existing subject
              const existing = mode==="existing" ? subjects.find(s=>s.id===selectedId) : null;
              const alreadyLoaded = existing && existing.parcials && existing.parcials[n];
              return (
                <button key={n} onClick={()=>!alreadyLoaded&&setParcialNum(n)} style={{ ...selStyle(parcialNum===n), flex:1, opacity:alreadyLoaded?0.4:1, cursor:alreadyLoaded?"not-allowed":"pointer" }}>
                  Parcial {n}
                  <div style={{ fontSize:10, marginTop:2, color:"#475569" }}>{[30,30,40][n-1]}%{alreadyLoaded?" ✓":""}</div>
                </button>
              );
            })}
          </div>
        </div>

        <div style={{ display:"flex", gap:12, justifyContent:"flex-end" }}>
          <button onClick={onCancel} style={{ background:"rgba(255,255,255,0.06)", border:"1px solid rgba(255,255,255,0.1)", color:"#94a3b8", borderRadius:10, padding:"11px 22px", cursor:"pointer" }}>Cancelar</button>
          <button onClick={handleSave} style={{ background:"linear-gradient(135deg,#6366f1,#8b5cf6)", border:"none", color:"white", borderRadius:10, padding:"11px 26px", cursor:"pointer", fontWeight:700, fontSize:14 }}>Confirmar</button>
        </div>
      </div>
    </div>
  );
}

// ── Main App ───────────────────────────────────────────────────────────────────
export default function App() {
  const [subjects, setSubjects] = useState([]);
  const [activeTab, setActiveTab] = useState("global");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [pendingData, setPendingData] = useState(null); // {students, stats, group_averages, defaultName}

  const processFile = useCallback(async (file) => {
    setLoading(true); setError(null);
    const form = new FormData();
    form.append("file", file);
    try {
      const res = await fetch(`${API}/upload`, { method:"POST", body:form });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error||"Error desconocido");
      const defaultName = file.name.replace(/\.(xlsx|xls)$/i,"").replace(/[_\-]/g," ").replace(/\d+$/,"").trim();
      setPendingData({ students:json.students, stats:json.stats, group_averages:json.group_averages, defaultName });
    } catch(e) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  }, []);

  const confirmAssign = ({ subjectName, subjectId, parcialNum }) => {
    const { students, group_averages } = pendingData;
    setPendingData(null);

    const targetId = subjectId || Date.now().toString();
    setSubjects(prev => {
      const exists = prev.some(s => s.id === targetId);
      const base = exists ? prev : [...prev, { id:targetId, name:subjectName, parcials:{}, recursadores:[] }];
      return base.map(s => s.id===targetId
        ? { ...s, parcials: { ...s.parcials, [parcialNum]: { students, group_averages } } }
        : s
      );
    });
    setActiveTab(targetId);
  };

  const removeSubject = id => {
    setSubjects(prev => prev.filter(s=>s.id!==id));
    if (activeTab===id) setActiveTab("global");
  };

  const toggleRecursador = useCallback((subjectId, cuenta) => {
    setSubjects(prev => prev.map(s => {
      if (s.id !== subjectId) return s;
      const current = new Set(s.recursadores || []);
      if (current.has(cuenta)) current.delete(cuenta);
      else current.add(cuenta);
      return { ...s, recursadores: [...current] };
    }));
  }, []);

  // Build "effective" subjects: parcial stats and final data are recomputed
  // locally excluding recursadores. This makes toggling instantaneous and
  // keeps the GlobalSummary in sync.
  const effectiveSubjects = useMemo(() => subjects.map(s => {
    const recursadoresSet = new Set(s.recursadores || []);
    const parcialsEff = {};
    const allCuentas = new Set();
    for (const [n, p] of Object.entries(s.parcials || {})) {
      const regulars  = p.students.filter(st => !recursadoresSet.has(st.cuenta));
      const recursando = p.students.filter(st =>  recursadoresSet.has(st.cuenta));
      parcialsEff[n] = {
        ...p,
        students: regulars,
        recursando,
        stats: calcStatsLocal(regulars, p.group_averages || null),
      };
      for (const st of p.students) allCuentas.add(st.cuenta);
    }
    // Final data computed only over regulars; track recursadores' final too.
    const finalCore = calcFinalLocal(parcialsEff);

    let recursandoFinal = [];
    if (finalCore.hasFinalForAll) {
      const recursadoresParcials = {};
      for (const [n, p] of Object.entries(s.parcials || {})) {
        recursadoresParcials[n] = { students: p.students.filter(st => recursadoresSet.has(st.cuenta)) };
      }
      const recCore = calcFinalLocal(recursadoresParcials);
      recursandoFinal = recCore.finalStudents;
    }
    const finalData = { ...finalCore, recursandoFinal };
    return { ...s, parcials: parcialsEff, finalData, allCuentas: [...allCuentas] };
  }), [subjects]);

  const activeSubject = effectiveSubjects.find(s=>s.id===activeTab);

  return (
    <div style={{ minHeight:"100vh", background:"#0a0f1e", color:"#e2e8f0", fontFamily:"'DM Sans',sans-serif" }}>
      <link href="https://fonts.googleapis.com/css2?family=Syne:wght@400;700;800&family=DM+Sans:wght@400;500;600&family=DM+Mono:wght@400;500&display=swap" rel="stylesheet"/>
      <style>{`@keyframes spin{from{transform:rotate(0deg)}to{transform:rotate(360deg)}}*{box-sizing:border-box}`}</style>

      {/* Header */}
      <div style={{ borderBottom:"1px solid rgba(255,255,255,0.07)", padding:"16px 48px", display:"flex", alignItems:"center", background:"rgba(255,255,255,0.02)", backdropFilter:"blur(20px)", position:"sticky", top:0, zIndex:100 }}>
        <div style={{ display:"flex", alignItems:"center", gap:14 }}>
          <div style={{ width:36, height:36, borderRadius:10, background:"linear-gradient(135deg,#6366f1,#8b5cf6)", display:"flex", alignItems:"center", justifyContent:"center", fontSize:18 }}>📊</div>
          <div>
            <div style={{ fontFamily:"'Syne',sans-serif", fontWeight:800, fontSize:18, letterSpacing:-0.5 }}>Caso 1</div>
            <div style={{ color:"#475569", fontSize:11, fontFamily:"'DM Mono',monospace", letterSpacing:1 }}>SISTEMA DE CALIFICACIONES</div>
          </div>
        </div>
      </div>

      {/* Tab bar */}
      {effectiveSubjects.length > 0 && (
        <div style={{ borderBottom:"1px solid rgba(255,255,255,0.07)", background:"rgba(255,255,255,0.01)", padding:"0 48px", display:"flex", gap:4, overflowX:"auto" }}>
          <button onClick={()=>setActiveTab("global")} style={{ background:"none", border:"none", cursor:"pointer", padding:"14px 20px", color:activeTab==="global"?"#e2e8f0":"#475569", borderBottom:activeTab==="global"?"2px solid #6366f1":"2px solid transparent", fontFamily:"'DM Sans',sans-serif", fontWeight:700, fontSize:13, whiteSpace:"nowrap", display:"flex", alignItems:"center", gap:8 }}>
            🌐 Resumen Global
            <span style={{ background:"rgba(99,102,241,0.2)", color:"#a5b4fc", borderRadius:99, padding:"2px 8px", fontSize:11, fontFamily:"'DM Mono',monospace" }}>{effectiveSubjects.length}</span>
          </button>
          {effectiveSubjects.map((m,i)=>{
            const color=TAB_COLORS[i%TAB_COLORS.length];
            const isActive=activeTab===m.id;
            const loadedCount=Object.keys(m.parcials||{}).length;
            return (
              <div key={m.id} style={{ display:"flex", alignItems:"center", borderBottom:isActive?`2px solid ${color}`:"2px solid transparent" }}>
                <button onClick={()=>setActiveTab(m.id)} style={{ background:"none", border:"none", cursor:"pointer", padding:"14px 4px 14px 16px", color:isActive?"#e2e8f0":"#475569", fontFamily:"'DM Sans',sans-serif", fontWeight:600, fontSize:13, whiteSpace:"nowrap", display:"flex", alignItems:"center", gap:8 }}>
                  <div style={{ width:8, height:8, borderRadius:"50%", background:color }}/>
                  {m.name}
                  <span style={{ background:"rgba(255,255,255,0.06)", borderRadius:99, padding:"1px 7px", fontSize:10, fontFamily:"'DM Mono',monospace", color:"#475569" }}>{loadedCount}/3</span>
                </button>
                <button onClick={()=>removeSubject(m.id)} title="Eliminar materia" style={{ background:"none", border:"none", cursor:"pointer", color:"#334155", padding:"14px 12px 14px 4px", fontSize:12 }}
                  onMouseEnter={e=>e.currentTarget.style.color="#f87171"} onMouseLeave={e=>e.currentTarget.style.color="#334155"}>✕</button>
              </div>
            );
          })}
        </div>
      )}

      {/* Content */}
      <div style={{ maxWidth:1280, margin:"0 auto", padding:"40px 48px" }}>
        {effectiveSubjects.length===0 && !loading && <UploadZone onFile={processFile} loading={loading} compact={false}/>}

        {loading && (
          <div style={{ textAlign:"center", padding:"80px 0" }}>
            <div style={{ fontSize:48, marginBottom:20, display:"inline-block", animation:"spin 1s linear infinite" }}>⚙️</div>
            <div style={{ fontFamily:"'Syne',sans-serif", fontSize:22, fontWeight:700, marginBottom:8 }}>Procesando calificaciones…</div>
            <div style={{ color:"#475569", fontFamily:"'DM Mono',monospace", fontSize:13 }}>ms-parser → api-gateway → ms-stats</div>
          </div>
        )}

        {error && (
          <div style={{ background:"#ef444418", border:"1px solid #ef444455", borderRadius:14, padding:20, marginBottom:24, color:"#f87171" }}>
            <strong>⚠️ Error:</strong> {error}
          </div>
        )}

        {effectiveSubjects.length>0 && activeTab==="global" && (
          <>
            <GlobalSummary subjects={effectiveSubjects}/>
            <div style={{ marginTop:28 }}><UploadZone onFile={processFile} loading={loading} compact={true}/></div>
          </>
        )}

        {effectiveSubjects.length>0 && activeSubject && (
          <>
            <div style={{ display:"flex", alignItems:"center", justifyContent:"space-between", marginBottom:24 }}>
              <div>
                <div style={{ fontFamily:"'Syne',sans-serif", fontWeight:800, fontSize:24 }}>{activeSubject.name}</div>
                <div style={{ color:"#475569", fontSize:13, marginTop:3 }}>
                  {Object.keys(activeSubject.parcials||{}).length} de 3 parciales cargados
                  {activeSubject.finalData?.hasFinalForAll && " · Promedio final disponible ✅"}
                  {(activeSubject.recursadores?.length || 0) > 0 && (
                    <span style={{ marginLeft:10, color:RECURSADOR_COLOR }}>
                      · {activeSubject.recursadores.length} recursador(es)
                    </span>
                  )}
                </div>
              </div>
              <UploadZone onFile={processFile} loading={loading} compact={true}/>
            </div>
            <SubjectDashboard
              subject={activeSubject}
              onToggleRecursador={(cuenta) => toggleRecursador(activeSubject.id, cuenta)}
            />
          </>
        )}
      </div>

      {/* Assign modal */}
      {pendingData && (
        <AssignModal
          subjects={subjects}
          defaultName={pendingData.defaultName}
          onSave={confirmAssign}
          onCancel={()=>setPendingData(null)}
        />
      )}
    </div>
  );
}
# 📊 GradeBoard — Sistema de Calificaciones

Aplicación de microservicios para análisis de calificaciones escolares.

## Arquitectura

```
┌─────────────────────────────────────────────────────────┐
│                    CLIENTE (Maestro)                     │
│              React App  ·  Puerto 3000                  │
└───────────────────────────┬─────────────────────────────┘
                            │ HTTP
┌───────────────────────────▼─────────────────────────────┐
│               API GATEWAY (Node.js/Express)              │
│                       Puerto 4000                        │
│         Orquesta · Enruta · Valida · Transforma         │
└──────────────┬──────────────────────────┬───────────────┘
               │                          │
┌──────────────▼────────┐    ┌────────────▼───────────────┐
│  ms-parser (Python)   │    │   ms-stats (Node.js)       │
│  Flask · Puerto 5001  │    │   Express · Puerto 5002    │
│  Lee y parsea Excel   │    │  Calcula estadísticas      │
│  (pandas + openpyxl)  │    │  Aprobados/Reprobados/%    │
└───────────────────────┘    └────────────────────────────┘
```

## Formato esperado del Excel

| Cuenta | Nombre | Heteroevaluacion | Coevaluacion | Autoevaluacion | Promedio |
|--------|--------|-----------------|--------------|----------------|---------|
| 12345  | Juan García | 8.5 | 7.0 | 9.0 | 8.2 |

- La calificación mínima aprobatoria es **6.0**
- Los nombres de columna son flexibles (acepta variantes con/sin acento)

## Instalación y ejecución

### Opción 1: Docker Compose (recomendado)

```bash
docker-compose up --build
```
Abre http://localhost:3000

### Opción 2: Ejecución manual

**ms-parser (Python):**
```bash
cd ms-parser
pip install -r requirements.txt
python app.py
```

**ms-stats (Node.js):**
```bash
cd ms-stats
npm install
npm start
```

**api-gateway (Node.js):**
```bash
cd api-gateway
npm install
npm start
```

**frontend (React):**
```bash
cd frontend
npm install
npm run dev
```

## Endpoints de la API

| Servicio | Endpoint | Método | Descripción |
|----------|----------|--------|-------------|
| Gateway | `POST /upload` | multipart/form-data | Sube Excel, devuelve alumnos + stats |
| Gateway | `GET /health` | — | Estado de todos los servicios |
| ms-parser | `POST /parse` | multipart/form-data | Solo parsea el Excel |
| ms-stats | `POST /calculate` | JSON `{students:[]}` | Solo calcula estadísticas |

## Funcionalidades del dashboard

- 📂 Drag & drop o selector de archivo Excel
- 📊 Tarjetas de resumen: total, aprobados, reprobados, promedio grupal
- 🍩 Gauges circulares con % de aprobados y reprobados
- 📈 Distribución de calificaciones por rango (NA / Suficiente / Bien / Notable / Sobresaliente)
- 🔍 Búsqueda por nombre o número de cuenta
- 🔀 Filtros: Todos / Aprobados / Reprobados
- 🎨 Badge de calificación con código de color por rendimiento

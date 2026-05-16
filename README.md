# GradeBoard — Sistema de calificaciones

Aplicación web para docentes que **carga archivos Excel de calificaciones**, las procesa con una arquitectura de **microservicios** y muestra un **dashboard** con estadísticas por parcial, calificación final ponderada, alumnos en riesgo y resumen global entre materias. Incluye **exportación a Excel** con formato visual (colores, tablas y varias columnas).

---

## Tabla de contenidos

1. [Herramientas y tecnologías](#herramientas-y-tecnologías)
2. [Arquitectura de microservicios](#arquitectura-de-microservicios)
3. [Estructura del repositorio](#estructura-del-repositorio)
4. [Cómo funciona el sistema](#cómo-funciona-el-sistema)
5. [Modelo de calificaciones](#modelo-de-calificaciones)
6. [Formato del archivo Excel](#formato-del-archivo-excel)
7. [Funcionalidades del dashboard](#funcionalidades-del-dashboard)
8. [Exportación a Excel](#exportación-a-excel)
9. [Instalación y ejecución](#instalación-y-ejecución)
10. [API y endpoints](#api-y-endpoints)
11. [Variables de entorno](#variables-de-entorno)
12. [Desarrollo local](#desarrollo-local)

---

## Herramientas y tecnologías

| Capa | Tecnología | Uso |
|------|------------|-----|
| **Frontend** | [React](https://react.dev/) 18 | Interfaz del dashboard (SPA) |
| | [Vite](https://vitejs.dev/) 5 | Bundler y servidor de desarrollo |
| | [xlsx-js-style](https://www.npmjs.com/package/xlsx-js-style) | Generación de Excel con estilos (colores, bordes, celdas combinadas) |
| **API Gateway** | [Node.js](https://nodejs.org/) + [Express](https://expressjs.com/) | Punto único de entrada HTTP; orquesta llamadas a los microservicios |
| | [Multer](https://github.com/expressjs/multer) | Recepción de archivos `multipart/form-data` |
| | [node-fetch](https://www.npmjs.com/package/node-fetch) | Cliente HTTP hacia `ms-parser` y `ms-stats` |
| **ms-parser** | [Python](https://www.python.org/) 3.11 + [Flask](https://flask.palletsprojects.com/) | Lectura y normalización de Excel |
| | [pandas](https://pandas.pydata.org/) + [openpyxl](https://openpyxl.readthedocs.io/) / xlrd | Parseo de `.xlsx` y `.xls` |
| **ms-stats** | Node.js + Express | Cálculo de estadísticas, final ponderado y detección de alumnos en riesgo |
| **Contenedores** | [Docker](https://www.docker.com/) + [Docker Compose](https://docs.docker.com/compose/) | Orquestación de los cuatro servicios |
| **Producción (frontend)** | [nginx](https://nginx.org/) (Alpine) | Sirve el build estático y hace proxy de `/upload`, `/calculate-final` y `/health` al gateway |

No hay base de datos: el estado (materias, parciales cargados, recursadores) vive en memoria en el navegador mientras la sesión está abierta.

---

## Arquitectura de microservicios

El sistema sigue un patrón **API Gateway + microservicios especializados**. El cliente (navegador) **solo habla con el gateway** (o con nginx, que reenvía al gateway). Cada microservicio tiene una responsabilidad acotada y puede desplegarse en su propio contenedor.

```
┌──────────────────────────────────────────────────────────────────┐
│                     CLIENTE (navegador)                          │
│              React + Vite  ·  http://localhost:3000              │
│   (en Docker: nginx sirve el build y proxea la API al gateway)   │
└─────────────────────────────┬────────────────────────────────────┘
                              │ HTTP
                              │  POST /upload
                              │  POST /calculate-final
                              │  GET  /health
┌─────────────────────────────▼────────────────────────────────────┐
│           API GATEWAY  (Node.js / Express)  ·  :4000             │
│   · Recibe el Excel del usuario                                  │
│   · Reenvía al parser → obtiene lista de alumnos                 │
│   · Reenvía al servicio de stats → obtiene métricas del parcial  │
│   · Expone cálculo final agregando varios parciales (JSON)       │
└──────────────┬──────────────────────────────┬────────────────────┘
               │                              │
┌──────────────▼──────────────┐   ┌───────────▼────────────────────┐
│   ms-parser (Python/Flask)  │   │   ms-stats (Node.js/Express)   │
│   Puerto 5001               │   │   Puerto 5002                  │
│   · POST /parse             │   │   · POST /calculate            │
│   · Lee Excel con pandas    │   │   · POST /calculate-final      │
│   · Devuelve students[]     │   │   · Aprobados, distribución,   │
│     + group_averages        │   │     final 30/30/40, atRisk[]   │
└─────────────────────────────┘   └────────────────────────────────┘
```

### Responsabilidades por servicio

| Servicio | Responsabilidad | ¿Persiste datos? |
|----------|-----------------|------------------|
| **frontend** | UI, tabs por materia, resumen global, recursadores, export Excel | Solo en memoria (React state) |
| **api-gateway** | Enrutamiento, composición de respuestas, CORS, límite de tamaño de archivo | No |
| **ms-parser** | Validar extensión, mapear columnas flexibles, extraer alumnos y fila de promedios grupales | No |
| **ms-stats** | Estadísticas por parcial, promedio final ponderado, proyección y alumnos en riesgo | No |

### Puertos (Docker Compose)

| Servicio | Puerto host | Puerto interno |
|----------|-------------|----------------|
| frontend (nginx) | **3000** | 80 |
| api-gateway | **4000** | 4000 |
| ms-parser | 5001 | 5001 |
| ms-stats | 5002 | 5002 |

En desarrollo manual, el frontend en Vite usa **proxy** hacia `localhost:4000` para las rutas de API (ver [Desarrollo local](#desarrollo-local)).

---

## Estructura del repositorio

```
grade-app/
├── docker-compose.yml      # Orquestación de los 4 servicios
├── frontend/
│   ├── src/
│   │   ├── App.jsx         # Dashboard principal
│   │   └── excelExport.js  # Exportación Excel estilizada
│   ├── nginx.conf          # Proxy API → api-gateway en producción
│   ├── vite.config.js      # Proxy API en desarrollo
│   └── Dockerfile
├── api-gateway/
│   ├── index.js            # Orquestación upload + calculate-final
│   └── Dockerfile
├── ms-parser/
│   ├── app.py              # Parseo de Excel
│   ├── requirements.txt
│   └── Dockerfile
└── ms-stats/
    ├── index.js            # Lógica estadística y final ponderado
    └── Dockerfile
```

---

## Cómo funciona el sistema

### 1. Carga de un parcial (flujo principal)

1. El docente arrastra o selecciona un **archivo Excel** en el frontend.
2. Aparece un **modal** para elegir **materia** (nueva o existente) y **número de parcial** (1, 2 o 3). No se puede cargar dos veces el mismo parcial en la misma materia.
3. El frontend envía `POST /upload` con el archivo (`multipart/form-data`, campo `file`).
4. El **api-gateway**:
   - reenvía el archivo a `ms-parser` → `POST /parse`;
   - recibe `{ students, group_averages }`;
   - envía los alumnos a `ms-stats` → `POST /calculate`;
   - devuelve al cliente `{ students, stats, group_averages }`.
5. El frontend guarda el resultado en el estado de la materia (`parcials[1|2|3]`) y recalcula en el cliente el **bloque de final** y el **panel de riesgo** (misma fórmula que `ms-stats`, para respuesta inmediata al marcar recursadores).

```mermaid
sequenceDiagram
    participant U as Usuario
    participant F as Frontend
    participant G as API Gateway
    participant P as ms-parser
    participant S as ms-stats

    U->>F: Sube Excel + materia + parcial
    F->>G: POST /upload (file)
    G->>P: POST /parse
    P-->>G: students, group_averages
    G->>S: POST /calculate
    S-->>G: stats del parcial
    G-->>F: students + stats
    F->>F: Actualiza UI y recalcula final local
```

### 2. Varias materias y resumen global

- Cada materia es una **pestaña** con sus propios parciales.
- La pestaña **Resumen global** agrega:
  - cantidad de materias y **alumnos únicos** (por número de cuenta, sin duplicar entre materias);
  - tabla de estado por materia (parciales cargados, % aprobados/reprobados si hay final);
  - alumnos en riesgo en **cualquier** materia;
  - índice de aprobación por materia cuando los tres parciales están completos.

### 3. Calificación final y alumnos en riesgo

- Con **tres parciales** cargados en una materia se habilita la pestaña **Calificaciones finales**.
- El **promedio final** por alumno es: **P1×30% + P2×30% + P3×40%** (mínimo aprobatorio **7.0**).
- Desde el **segundo parcial**, el sistema proyecta el mejor escenario posible (parciales faltantes = 10) y clasifica:
  - **Reprobación inevitable**: ni con 10 en lo que falta llegan a 7.
  - **En riesgo**: aún pueden aprobar pero van por debajo del mínimo con lo cargado.

El endpoint `POST /calculate-final` del gateway/ms-stats existe para el mismo cálculo en servidor; el dashboard actual aplica la lógica equivalente en el cliente tras cada carga o cambio de recursadores.

### 4. Recursadores

- Cualquier alumno puede marcarse como **recursador** desde la tabla.
- Los recursadores **no entran** en las estadísticas del grupo (aprobados, reprobados, promedio del parcial/final).
- Siguen visibles en un panel aparte con sus propias mini-estadísticas.
- El recálculo es **local e instantáneo** (sin nueva llamada al backend).

### 5. Salud del sistema

`GET /health` en el gateway consulta `ms-parser` y `ms-stats` y devuelve el estado de cada uno (`ok`, `error` o `unreachable`).

---

## Modelo de calificaciones

| Concepto | Valor |
|----------|--------|
| Escala | 0 – 10 |
| Mínimo aprobatorio | **7.0** |
| Peso parcial 1 | **30%** |
| Peso parcial 2 | **30%** |
| Peso parcial 3 | **40%** |

**Etiquetas de desempeño**

| Rango | Etiqueta |
|-------|----------|
| 9 – 10 | Sobresaliente |
| 8 – 8.9 | Notable (Bien) |
| 7 – 7.9 | Suficiente |
| &lt; 7 | No acreditado |

**Distribución en estadísticas**

- NA (0 – 6.9)
- Suficiente (7 – 7.9)
- Bien (8 – 8.9)
- Sobresaliente (9 – 10)

---

## Formato del archivo Excel

Extensiones admitidas: **`.xlsx`**, **`.xls`**.

### Columnas esperadas

El parser reconoce nombres flexibles (con o sin acento, alias cortos):

| Campo | Obligatorio | Ejemplos de nombre de columna |
|-------|-------------|-------------------------------|
| Cuenta | Sí | `No. de cuenta`, `Cuenta`, `Matrícula`, `ID` |
| Nombre | Sí | `Nombre`, `Alumno`, `Estudiante` |
| Heteroevaluación | No | `H`, `Hetero`, `Heteroevaluación` |
| Coevaluación | No | `C`, `Coev`, `Coevaluación` |
| Autoevaluación | No | `A`, `Auto`, `Autoevaluación` |
| Final del parcial | Sí | `Final Parcial`, `Promedio`, `Calificación`, `Final` |

### Ejemplo de filas

| Cuenta | Nombre | Heteroevaluacion | Coevaluacion | Autoevaluacion | Final Parcial |
|--------|--------|------------------|--------------|----------------|---------------|
| 12345 | Juan García | 8.5 | 7.0 | 9.0 | 8.2 |
| 12346 | Ana López | 6.0 | 6.5 | 7.0 | 6.5 |

### Fila de promedios grupales (opcional)

Si la última fila de datos tiene en **Nombre** un valor como `Promedio`, `Total`, `Average` o `Media`, se interpreta como **promedios del grupo** (hetero, coev, auto y final parcial) y se muestran en el banner del dashboard.

---

## Funcionalidades del dashboard

- Carga por **arrastrar y soltar** o selector de archivo.
- **Modal de asignación**: materia + parcial (1, 2 o 3).
- Pestañas por **materia** y **Resumen global**.
- Tarjetas: total, aprobados, reprobados, promedio; **gauges** circulares de porcentajes.
- **Distribución** por rangos de calificación.
- Tabla de alumnos con **búsqueda** (nombre o cuenta) y filtros: Todos / Aprobados / Reprobados.
- **Promedios grupales** del Excel (si existen).
- **Panel de alumnos en riesgo** (desde el 2.º parcial).
- **Calificaciones finales** al completar los tres parciales.
- Gestión de **recursadores** (excluidos del cálculo grupal).
- **Descarga Excel** del resumen global y de cada vista de materia (parcial o final).

---

## Exportación a Excel

Los informes se generan en el **navegador** (`frontend/src/excelExport.js`) con **xlsx-js-style**:

| Origen en la app | Contenido del archivo |
|------------------|------------------------|
| Resumen global | Hojas: Resumen (KPIs en varias columnas), Estado de materias, En riesgo global, Índice de aprobación |
| Parcial 1 / 2 / 3 | Color de acento por parcial (índigo / rosa / ámbar): Resumen, Distribución, Alumnos, Recursadores (si hay) |
| Calificación final | Tema violeta: Resumen con fórmula, Distribución, Alumnos, Recursadores |

Incluye cabeceras con color, filas alternas, columna **Estado** resaltada (verde/rojo) y barras visuales en distribución e índice de aprobación.

---

## Instalación y ejecución

### Requisitos

- [Docker](https://docs.docker.com/get-docker/) y Docker Compose **o**
- Node.js 20+, Python 3.11+ y npm (ejecución manual)

### Opción 1: Docker Compose (recomendado)

Desde la raíz del proyecto:

```bash
docker compose up --build
```

Abrir en el navegador: **http://localhost:3000**

Para detener los contenedores: `Ctrl+C` en la terminal o `docker compose down`.

> Los avisos sobre `version` obsoleto en `docker-compose.yml` son informativos; no afectan la ejecución.

### Opción 2: Ejecución manual (desarrollo)

Levantar **en este orden** (cuatro terminales):

**1. ms-parser**

```bash
cd ms-parser
pip install -r requirements.txt
python app.py
```

**2. ms-stats**

```bash
cd ms-stats
npm install
npm start
```

**3. api-gateway**

```bash
cd api-gateway
npm install
npm start
```

**4. frontend**

```bash
cd frontend
npm install
npm run dev
```

Abrir: **http://localhost:3000** (Vite proxea la API al puerto 4000).

---

## API y endpoints

### API Gateway (puerto 4000)

| Método | Ruta | Descripción |
|--------|------|-------------|
| `GET` | `/health` | Estado del gateway y de `ms-parser` / `ms-stats` |
| `POST` | `/upload` | `multipart/form-data`, campo `file` → parse + estadísticas del parcial |
| `POST` | `/calculate-final` | Body JSON `{ "parcials": { "1": { "students": [...] }, "2": {...}, "3": {...} } }` |

**Respuesta típica de `/upload`**

```json
{
  "students": [
    {
      "cuenta": "12345",
      "nombre": "Juan García",
      "heteroevaluacion": 8.5,
      "coevaluacion": 7.0,
      "autoevaluacion": 9.0,
      "promedio": 8.2
    }
  ],
  "stats": {
    "total": 30,
    "approved": { "count": 25, "percentage": 83.3 },
    "failed": { "count": 5, "percentage": 16.7 },
    "averageGrade": 7.85,
    "distribution": { "...": 0 }
  },
  "group_averages": { "heteroevaluacion": 8.1, "coevaluacion": 7.5, "autoevaluacion": 8.0, "promedio": 7.9 }
}
```

### ms-parser (puerto 5001)

| Método | Ruta | Descripción |
|--------|------|-------------|
| `GET` | `/health` | Estado del servicio |
| `POST` | `/parse` | Solo parsea el Excel (`multipart`, campo `file`) |

### ms-stats (puerto 5002)

| Método | Ruta | Descripción |
|--------|------|-------------|
| `GET` | `/health` | Estado del servicio |
| `POST` | `/calculate` | Body: `{ "students": [], "group_averages": {} }` |
| `POST` | `/calculate-final` | Body: `{ "parcials": { "1": { "students": [] }, ... } }` |

---

## Variables de entorno

| Variable | Servicio | Default | Descripción |
|----------|----------|---------|-------------|
| `PARSER_URL` | api-gateway | `http://localhost:5001` | URL de ms-parser (en Docker: `http://ms-parser:5001`) |
| `STATS_URL` | api-gateway | `http://localhost:5002` | URL de ms-stats (en Docker: `http://ms-stats:5002`) |
| `PORT` | api-gateway, ms-stats | `4000` / `5002` | Puerto de escucha |
| `VITE_API_BASE` | frontend (build) | `""` (rutas relativas) | Prefijo de API si el gateway no está en el mismo origen |

En Docker Compose, `PARSER_URL` y `STATS_URL` ya están definidas para la red interna de contenedores.

---

## Desarrollo local

- **Proxy Vite** (`frontend/vite.config.js`): redirige `/upload`, `/calculate-final` y `/health` a `http://localhost:4000`.
- **nginx en producción** (`frontend/nginx.conf`): mismo proxy hacia `http://api-gateway:4000` y `client_max_body_size 20M` para archivos Excel grandes.
- Límite de subida en el gateway: **10 MB** por archivo (`multer`).
- El frontend duplica la lógica de `ms-stats` en funciones locales (`calcStatsLocal`, `calcFinalLocal`) para recursadores y final sin round-trips extra; si cambias reglas de negocio, actualiza **ms-stats** y **App.jsx** (y opcionalmente **excelExport.js**).

### Build del frontend

```bash
cd frontend
npm run build
npm run preview
```

---

## Licencia y autoría

Proyecto académico / de gestión de calificaciones. Ajusta esta sección si añades licencia explícita (MIT, etc.).


---

## Capturas del sistema
<img src="./assets/images/0.png" width="900"/>

<img src="./assets/images/1.png" width="900"/>


<img src="./assets/images/2.png" width="900"/>

### Modal de selección de materia y parcial
<img src="./assets/images/3.png" width="900"/>

### Estadísticas del parcial
<img src="./assets/images/4.png" width="900"/>

### Distribución de calificaciones
<img src="./assets/images/5.png" width="900"/>

### Tabla de alumnos
<img src="./assets/images/6.png" width="900"/>

### Panel de alumnos en riesgo
<img src="./assets/images/7.png" width="900"/>

### Gestión de recursadores
<img src="./assets/images/8.png" width="900"/>

### Calificaciones finales
<img src="./assets/images/9.png" width="900"/>

### Resumen global
<img src="./assets/images/10.png" width="900"/>

### Exportación a Excel
<img src="./assets/images/11.png" width="900"/>


- Marco Gabriel Perez Montiel
- Grisel Ivonne Zarate Angeles

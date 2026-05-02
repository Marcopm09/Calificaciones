from flask import Flask, request, jsonify
from flask_cors import CORS
import pandas as pd
import io

app = Flask(__name__)
CORS(app)

@app.route('/health', methods=['GET'])
def health():
    return jsonify({"status": "ok", "service": "ms-parser"})

@app.route('/parse', methods=['POST'])
def parse_excel():
    if 'file' not in request.files:
        return jsonify({"error": "No se envió archivo"}), 400

    file = request.files['file']
    if not file.filename.endswith(('.xlsx', '.xls')):
        return jsonify({"error": "El archivo debe ser .xlsx o .xls"}), 400

    try:
        contents = file.read()
        df = pd.read_excel(io.BytesIO(contents))
        df.columns = [str(c).strip() for c in df.columns]
        cols_lower = {c.lower(): c for c in df.columns}

        col_map = {
            "cuenta":          ["no. de cuenta", "cuenta", "id", "matricula", "número de cuenta", "no de cuenta"],
            "nombre":          ["nombre", "alumno", "estudiante", "name"],
            "heteroevaluacion":["h", "hetero", "heteroevaluacion", "heteroevaluación"],
            "coevaluacion":    ["c", "coev", "coevaluacion", "coevaluación"],
            "autoevaluacion":  ["a", "auto", "autoevaluacion", "autoevaluación"],
            "promedio":        ["final parcial", "promedio", "calificacion", "calificación", "final", "prom"],
        }

        mapped = {}
        for key, variants in col_map.items():
            for variant in variants:
                if variant in cols_lower:
                    mapped[key] = cols_lower[variant]
                    break

        required = ["cuenta", "nombre", "promedio"]
        missing = [r for r in required if r not in mapped]
        if missing:
            return jsonify({
                "error": f"Columnas requeridas no encontradas: {missing}. Columnas detectadas: {list(df.columns)}"
            }), 422

        def safe_float(val):
            try:
                return round(float(val), 2) if pd.notna(val) else None
            except (ValueError, TypeError):
                return None

        # Extract group averages from the last "Promedio" row
        group_averages = None
        for _, row in df.iterrows():
            nombre_val = str(row[mapped["nombre"]]).strip().lower() if pd.notna(row[mapped["nombre"]]) else ""
            if nombre_val in ["promedio", "total", "average", "media"]:
                group_averages = {
                    "heteroevaluacion": safe_float(row[mapped["heteroevaluacion"]]) if "heteroevaluacion" in mapped else None,
                    "coevaluacion":     safe_float(row[mapped["coevaluacion"]]) if "coevaluacion" in mapped else None,
                    "autoevaluacion":   safe_float(row[mapped["autoevaluacion"]]) if "autoevaluacion" in mapped else None,
                    "promedio":         safe_float(row[mapped["promedio"]]),
                }
                break

        students = []
        for _, row in df.iterrows():
            nombre_val = row[mapped["nombre"]]
            if pd.isna(nombre_val) or str(nombre_val).strip().lower() in ["promedio", "total", "average", "media", ""]:
                continue
            cuenta_val = row[mapped["cuenta"]]
            try:
                cuenta_str = str(int(float(str(cuenta_val).replace(",", "")))).strip()
            except (ValueError, TypeError):
                continue

            student = {
                "cuenta":           cuenta_str,
                "nombre":           str(nombre_val).strip().title(),
                "heteroevaluacion": safe_float(row[mapped["heteroevaluacion"]]) if "heteroevaluacion" in mapped else None,
                "coevaluacion":     safe_float(row[mapped["coevaluacion"]]) if "coevaluacion" in mapped else None,
                "autoevaluacion":   safe_float(row[mapped["autoevaluacion"]]) if "autoevaluacion" in mapped else None,
                "promedio":         safe_float(row[mapped["promedio"]]) or 0.0,
            }
            students.append(student)

        return jsonify({
            "students": students,
            "total": len(students),
            "group_averages": group_averages
        })

    except Exception as e:
        return jsonify({"error": f"Error procesando archivo: {str(e)}"}), 500

if __name__ == '__main__':
    app.run(host='0.0.0.0', port=5001, debug=True)

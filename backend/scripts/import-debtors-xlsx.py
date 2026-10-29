from __future__ import annotations

import json
import re
import sys
import uuid
import zipfile
from datetime import datetime, timezone
from decimal import Decimal, InvalidOperation, ROUND_HALF_UP
from pathlib import Path
from xml.etree import ElementTree


NAMESPACE = "http://schemas.openxmlformats.org/spreadsheetml/2006/main"
REL_NAMESPACE = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"
NO_DATA = {"", "0", "____________________"}
REQUIRED_HEADERS = {
    "AREA COD", "AREA", "LOC COD", "LOCALIDAD", "RUTA COD", "RUTA", "CORREL",
    "CODIGO", "CATEGORIA", "NOMBRE", "DIRECCION", "MEDIDOR", "MESES", "DEUDA",
    "ESTADO", "OBSERVACIONES", "UBICACION", "LATITUD", "LONGITUD",
    "TELEFONO / CELULAR", "CIRCUITO", "ULTIMA FECHA FACT.",
}
OPTIONAL_VALUE_HEADERS = {"LATITUD", "LONGITUD", "TELEFONO / CELULAR", "OBSERVACIONES", "UBICACION"}
REQUIRED_VALUE_HEADERS = REQUIRED_HEADERS - OPTIONAL_VALUE_HEADERS
SQL_DIR = Path(__file__).resolve().parents[1] / "sql"


def cell_value(cell: ElementTree.Element, shared_strings: list[str]) -> str:
    value = cell.find(f"{{{NAMESPACE}}}v")
    if value is None:
        inline = cell.find(f"{{{NAMESPACE}}}is")
        return "".join(part.text or "" for part in inline.iter(f"{{{NAMESPACE}}}t")) if inline is not None else ""
    text = value.text or ""
    return shared_strings[int(text)] if cell.attrib.get("t") == "s" else text


def column_index(reference: str) -> int:
    letters = re.match(r"[A-Z]+", reference or "")
    if not letters:
        raise ValueError(f"Invalid Excel cell reference: {reference}")
    result = 0
    for letter in letters.group(0):
        result = result * 26 + ord(letter) - ord("A") + 1
    return result - 1


def load_rows(path: Path) -> list[list[str]]:
    with zipfile.ZipFile(path) as workbook:
        shared_strings: list[str] = []
        if "xl/sharedStrings.xml" in workbook.namelist():
            root = ElementTree.fromstring(workbook.read("xl/sharedStrings.xml"))
            shared_strings = [
                "".join(part.text or "" for part in item.iter(f"{{{NAMESPACE}}}t"))
                for item in root.findall(f"{{{NAMESPACE}}}si")
            ]

        sheet = workbook.read("xl/worksheets/sheet1.xml")
        root = ElementTree.fromstring(sheet)
        rows: list[list[str]] = []
        for row in root.findall(f".//{{{NAMESPACE}}}sheetData/{{{NAMESPACE}}}row"):
            values: dict[int, str] = {}
            for cell in row.findall(f"{{{NAMESPACE}}}c"):
                values[column_index(cell.attrib.get("r", ""))] = cell_value(cell, shared_strings)
            rows.append([values.get(index, "") for index in range(max(values.keys(), default=-1) + 1)])
        return rows


def clean(value: str) -> str:
    return re.sub(r"\s+", " ", value.strip())


def decimal_value(value: str) -> Decimal:
    text = clean(value).replace(" ", "")
    sign = "-" if text.startswith("-") else ""
    text = text.removeprefix("-")
    if re.fullmatch(r"\d{1,3}(\.\d{3})+,\d{1,2}", text):
        # 1.250,50: punto para miles, coma decimal
        text = text.replace(".", "").replace(",", ".")
    elif re.fullmatch(r"\d{1,3}(,\d{3})+\.\d{1,2}", text):
        # 1,250.50: coma para miles, punto decimal
        text = text.replace(",", "")
    elif re.fullmatch(r"\d{1,3}(\.\d{3}){2,}|\d{1,3}(,\d{3}){2,}", text):
        # 1.250.000 o 1,250,000: solo miles
        text = re.sub(r"[.,]", "", text)
    elif re.fullmatch(r"\d+[.,]\d{3}", text):
        # 1.250 o 1,250 puede ser miles o decimal: no se adivina
        raise ValueError(f"Ambiguous monetary value: {value}. Validate its format with SEPSA.")
    elif re.fullmatch(r"\d+[.,]\d{1,2}", text):
        # 1250,50 o 1250.50
        text = text.replace(",", ".")
    elif not re.fullmatch(r"\d+", text):
        raise ValueError(f"Invalid monetary value: {value}")
    try:
        return Decimal(sign + text)
    except InvalidOperation as error:
        raise ValueError(f"Invalid monetary value: {value}") from error


def cents(value: str) -> int:
    amount = (decimal_value(value) * 100).quantize(Decimal("1"), rounding=ROUND_HALF_UP)
    if amount < 0:
        raise ValueError(f"Debt cannot be negative: {value}")
    return int(amount)


def optional_number(value: str) -> str:
    text = clean(value)
    return "" if text in NO_DATA else text


def iso_timestamp(value: str) -> str | None:
    text = clean(value)
    if text in NO_DATA or text.casefold() in {"antigua", "n/a", "s/d"}:
        return None
    try:
        parsed = datetime.fromisoformat(text.replace("Z", "+00:00")).replace(tzinfo=timezone.utc)
    except ValueError as error:
        raise ValueError(f"Invalid source timestamp: {value!r}. Keep source value in context or validate with SEPSA.") from error
    return parsed.isoformat(timespec="milliseconds").replace("+00:00", "Z")


def sql_literal(value: object) -> str:
    if value is None:
        return "NULL"
    if isinstance(value, bool):
        return "TRUE" if value else "FALSE"
    if isinstance(value, int):
        return str(value)
    return "'" + str(value).replace("'", "''") + "'"


def json_literal(value: object) -> str:
    return sql_literal(json.dumps(value, ensure_ascii=False, separators=(",", ":"))) + "::jsonb"


def cut_order_eligible(row: dict[str, object]) -> bool:
    return int(row["debt_cents"]) > 0 and int(row["months_pending"]) >= 3


def map_row(headers: list[str], values: list[str], excel_row: int, dataset: str = "EXCEL_IMPORTED") -> dict[str, object]:
    raw = {header: clean(values[index] if index < len(values) else "") for index, header in enumerate(headers)}
    missing = sorted(header for header in REQUIRED_VALUE_HEADERS if not raw.get(header))
    if missing:
        raise ValueError(f"Excel row {excel_row} missing required values: {', '.join(missing)}")

    meter = raw["MEDIDOR"]
    meter_id, separator, brand = meter.partition("(")
    brand = brand.rstrip(") ") if separator else ""
    latitude = optional_number(raw["LATITUD"])
    longitude = optional_number(raw["LONGITUD"])
    phone = optional_number(raw["TELEFONO / CELULAR"])
    if latitude == "0" or latitude == "0.0":
        latitude = ""
    if longitude == "0" or longitude == "0.0":
        longitude = ""
    if phone == "0":
        phone = ""
    updated_at = iso_timestamp(raw["ULTIMA FECHA FACT."])

    return {
        "debtor_id": f"EXCEL-{raw['CODIGO']}",
        "account_id": raw["CODIGO"],
        "supply_id": f"SUM-{raw['CODIGO']}",
        "customer_name": raw["NOMBRE"],
        "address": raw["DIRECCION"],
        "reference_text": "" if raw["OBSERVACIONES"] in NO_DATA else raw["OBSERVACIONES"],
        "meter_id": meter_id.strip(),
        "area": raw["AREA COD"],
        "locality": f"{raw['LOC COD']} - {raw['LOCALIDAD']}",
        "route": raw["RUTA COD"],
        "debt_cents": cents(raw["DEUDA"]),
        "months_pending": int(raw["MESES"]),
        "updated_at": updated_at,
        "circuit": raw["CIRCUITO"],
        "customer_ci": None,
        "contact_phone": phone or None,
        "tariff": raw["CATEGORIA"],
        "supply_status": raw["ESTADO"],
        "enabling_title": None,
        "route_order": int(raw["CORREL"]),
        "cadastral_latitude": latitude or None,
        "cadastral_longitude": longitude or None,
        "meter_brand": brand or None,
        "meter_index": meter_id.strip(),
        "meter_multiplier": 1,
        "claims": None,
        "suspension_date": None,
        "reconnection_manual": None,
        "reconnection_date": None,
        "reconnection_technician": None,
        "kardex": [],
        "context": {
            "dataset": dataset,
            "meaning_status": "TODO: VALIDAR CON SEPSA",
            "source_updated_at": raw["ULTIMA FECHA FACT."],
            "updated_at_status": "UNAVAILABLE_SOURCE_VALUE" if updated_at is None else "PARSED_SOURCE_VALUE",
            "area_name": raw["AREA"],
            "ruta_name": raw["RUTA"],
            "ubicacion_url": raw["UBICACION"],
            "correl": raw["CORREL"],
            "excel_row": raw,
        },
    }


def cut_orders_sql(rows: list[dict[str, object]], admin_username: str, technician_username: str) -> str:
    candidates = [
        (str(uuid.uuid4()), f"CUC-{uuid.uuid4()}", str(row["debtor_id"]), str(uuid.uuid4()), str(uuid.uuid4()), str(uuid.uuid4()))
        for row in rows
    ]
    if not candidates:
        return ""
    values = ",\n    ".join(
        f"({sql_literal(order_id)}::uuid, {sql_literal(cuc)}, {sql_literal(debtor_id)}, "
        f"{sql_literal(assignment_id)}::uuid, {sql_literal(create_audit_id)}::uuid, {sql_literal(assign_audit_id)}::uuid)"
        for order_id, cuc, debtor_id, assignment_id, create_audit_id, assign_audit_id in candidates
    )
    admin = sql_literal(admin_username)
    technician = sql_literal(technician_username)
    return f"""DO $$
DECLARE
  v_admin uuid;
  v_technician uuid;
  v_created integer := 0;
  v_skipped integer := 0;
  r record;
BEGIN
  SELECT u.user_id INTO v_admin FROM users u
  WHERE u.username = {admin} AND u.enabled = true AND u.source = 'PILOT_PROVISIONAL'
    AND EXISTS (SELECT 1 FROM user_role_grants g WHERE g.user_id = u.user_id AND g.role = 'ADMIN');
  IF v_admin IS NULL THEN
    RAISE EXCEPTION 'Required pilot admin % is missing, disabled, or has no ADMIN grant.', {admin};
  END IF;
  SELECT u.user_id INTO v_technician FROM users u
  WHERE u.username = {technician} AND u.enabled = true AND u.source = 'PILOT_PROVISIONAL'
    AND EXISTS (SELECT 1 FROM user_role_grants g WHERE g.user_id = u.user_id AND g.role = 'TECHNICIAN');
  IF v_technician IS NULL THEN
    RAISE EXCEPTION 'Requested pilot technician % is missing, disabled, or has no TECHNICIAN grant.', {technician};
  END IF;

  FOR r IN
    SELECT * FROM (VALUES
    {values}
    ) AS c(order_id, cuc, debtor_id, assignment_id, create_audit_id, assign_audit_id)
  LOOP
    IF EXISTS (SELECT 1 FROM orders o WHERE o.debtor_id = r.debtor_id AND o.purpose = 'CUT' AND o.status = 'GENERADO') THEN
      v_skipped := v_skipped + 1;
      CONTINUE;
    END IF;

    INSERT INTO orders(order_id, cuc, debtor_id, purpose, status, physical_status, version, created_by, source)
    VALUES (r.order_id, r.cuc, r.debtor_id, 'CUT', 'GENERADO', 'NONE', 1, v_admin, 'PILOT_PROVISIONAL');
    INSERT INTO audit_events(audit_id, actor_id, actor_role, action, entity_id, order_id, operation_id, result, transition, metadata, source)
    VALUES (r.create_audit_id, v_admin, 'ADMIN', 'CREATE_ORDER', r.order_id::text, r.order_id, 'FIELD-TEST-CREATE-' || r.debtor_id, 'accepted',
      jsonb_build_object('before', NULL, 'after', 'GENERADO', 'version', 1),
      jsonb_build_object('field_test', true, 'debtor_id', r.debtor_id), 'PILOT_PROVISIONAL');
    UPDATE orders SET assigned_technician_id = v_technician, version = 2, updated_at = now()
    WHERE order_id = r.order_id AND status = 'GENERADO' AND version = 1;
    INSERT INTO order_assignments(assignment_id, order_id, technician_id, assigned_by, from_technician_id, version, source)
    VALUES (r.assignment_id, r.order_id, v_technician, v_admin, NULL, 2, 'PILOT_PROVISIONAL');
    INSERT INTO audit_events(audit_id, actor_id, actor_role, action, entity_id, order_id, operation_id, result, transition, metadata, source)
    VALUES (r.assign_audit_id, v_admin, 'ADMIN', 'ASSIGN_ORDER', r.order_id::text, r.order_id, 'FIELD-TEST-ASSIGN-' || r.debtor_id, 'accepted',
      jsonb_build_object('before', NULL, 'after', v_technician, 'version', 2),
      jsonb_build_object('field_test', true, 'technician_username', {technician}), 'PILOT_PROVISIONAL');
    v_created := v_created + 1;
  END LOOP;
  RAISE NOTICE 'Ordenes creadas: %. Omitidas por tener orden GENERADA: %.', v_created, v_skipped;
END $$;"""


def make_sql(rows: list[dict[str, object]], replace_pilot: bool = False, assign_technician: str | None = None, admin_username: str = "admin.sepsa") -> str:
    columns = [
        "debtor_id", "account_id", "supply_id", "customer_name", "address", "reference_text", "meter_id",
        "area", "locality", "route", "debt_cents", "months_pending", "kardex", "context", "updated_at",
        "source", "circuit", "customer_ci", "contact_phone", "tariff", "supply_status", "enabling_title",
        "route_order", "cadastral_latitude", "cadastral_longitude", "meter_brand", "meter_index",
        "meter_multiplier", "claims", "suspension_date", "reconnection_manual",
        "reconnection_date", "reconnection_technician",
    ]
    values = []
    for row in rows:
        values.append("(" + ", ".join([
            sql_literal(row["debtor_id"]), sql_literal(row["account_id"]), sql_literal(row["supply_id"]),
            sql_literal(row["customer_name"]), sql_literal(row["address"]), sql_literal(row["reference_text"]),
            sql_literal(row["meter_id"]), sql_literal(row["area"]), sql_literal(row["locality"]),
            sql_literal(row["route"]), sql_literal(row["debt_cents"]), sql_literal(row["months_pending"]),
            json_literal(row["kardex"]), json_literal(row["context"]), sql_literal(row["updated_at"]),
            sql_literal("PILOT_PROVISIONAL"), sql_literal(row["circuit"]), sql_literal(row["customer_ci"]),
            sql_literal(row["contact_phone"]), sql_literal(row["tariff"]), sql_literal(row["supply_status"]),
            sql_literal(row["enabling_title"]), sql_literal(row["route_order"]),
            sql_literal(row["cadastral_latitude"]), sql_literal(row["cadastral_longitude"]),
            sql_literal(row["meter_brand"]), sql_literal(row["meter_index"]), sql_literal(row["meter_multiplier"]),
            sql_literal(row["claims"]), sql_literal(row["suspension_date"]),
            sql_literal(row["reconnection_manual"]), sql_literal(row["reconnection_date"]),
            sql_literal(row["reconnection_technician"]),
        ]) + ")")

    updates = [
        "customer_name = EXCLUDED.customer_name",
        "address = EXCLUDED.address",
        "reference_text = CASE WHEN EXCLUDED.reference_text <> '' THEN EXCLUDED.reference_text ELSE debtors.reference_text END",
        "meter_id = EXCLUDED.meter_id",
        "area = EXCLUDED.area",
        "locality = EXCLUDED.locality",
        "route = EXCLUDED.route",
        "debt_cents = EXCLUDED.debt_cents",
        "months_pending = EXCLUDED.months_pending",
        "context = debtors.context || EXCLUDED.context",
        "updated_at = EXCLUDED.updated_at",
        "circuit = EXCLUDED.circuit",
        "contact_phone = COALESCE(EXCLUDED.contact_phone, debtors.contact_phone)",
        "tariff = EXCLUDED.tariff",
        "supply_status = EXCLUDED.supply_status",
        "route_order = EXCLUDED.route_order",
        "cadastral_latitude = COALESCE(EXCLUDED.cadastral_latitude, debtors.cadastral_latitude)",
        "cadastral_longitude = COALESCE(EXCLUDED.cadastral_longitude, debtors.cadastral_longitude)",
        "meter_brand = COALESCE(EXCLUDED.meter_brand, debtors.meter_brand)",
        "meter_index = EXCLUDED.meter_index",
        "meter_multiplier = COALESCE(EXCLUDED.meter_multiplier, debtors.meter_multiplier)",
    ]
    statements = ["BEGIN;"]
    if replace_pilot:
        statements.extend([
            "-- Explicit field-test replacement. Users remain so credentials and role identities stay stable.",
            "DELETE FROM sync_operations WHERE source = 'PILOT_PROVISIONAL';",
            "DELETE FROM cut_authorizations WHERE source = 'PILOT_PROVISIONAL';",
            "DELETE FROM order_assignments WHERE source = 'PILOT_PROVISIONAL';",
            "DELETE FROM audit_events WHERE source = 'PILOT_PROVISIONAL';",
            "DELETE FROM orders WHERE source = 'PILOT_PROVISIONAL';",
            "DELETE FROM sessions WHERE source = 'PILOT_PROVISIONAL';",
            "DELETE FROM command_operations WHERE source = 'PILOT_PROVISIONAL';",
            "DELETE FROM debtors WHERE source = 'PILOT_PROVISIONAL';",
        ])

    statements.append("""INSERT INTO debtors (%s)
VALUES
  %s
ON CONFLICT (debtor_id) DO UPDATE SET
  %s;""" % (", ".join(columns), ",\n  ".join(values), ",\n  ".join(updates)))

    if assign_technician:
        eligible_rows = [row for row in rows if cut_order_eligible(row)]
        block = cut_orders_sql(eligible_rows, admin_username, assign_technician)
        if block:
            statements.append(block)

    statements.append("COMMIT;")
    return "\n\n".join(statements) + "\n"


def parse_arguments(arguments: list[str]) -> dict[str, object]:
    if not arguments:
        raise ValueError("Usage: import-debtors-xlsx.py PATH [--dataset DATASET] [--dry-run] [--replace-pilot] [--create-cut-orders --assign-technician USERNAME [--admin-username USERNAME]]")

    path: Path | None = None
    dataset = "EXCEL_IMPORTED"
    dry_run = False
    replace_pilot = False
    create_cut_orders = False
    assign_technician: str | None = None
    admin_username: str | None = None
    index = 0
    while index < len(arguments):
        argument = arguments[index]
        if argument.startswith("--"):
            if argument == "--dry-run":
                dry_run = True
            elif argument == "--replace-pilot":
                replace_pilot = True
            elif argument == "--create-cut-orders":
                create_cut_orders = True
            elif argument in {"--dataset", "--assign-technician", "--admin-username"}:
                index += 1
                if index >= len(arguments) or arguments[index].startswith("--"):
                    raise ValueError(f"{argument} requires a value.")
                if argument == "--dataset":
                    dataset = arguments[index]
                elif argument == "--admin-username":
                    admin_username = arguments[index]
                else:
                    assign_technician = arguments[index]
            else:
                raise ValueError(f"Unknown option: {argument}")
        elif path is None:
            path = Path(argument).expanduser()
        else:
            raise ValueError(f"Unexpected argument: {argument}")
        index += 1

    if path is None:
        raise ValueError("An Excel path is required.")
    if not re.fullmatch(r"[A-Za-z0-9_-]+", dataset):
        raise ValueError("Dataset must contain only letters, numbers, underscores, or hyphens.")
    if create_cut_orders and not assign_technician:
        raise ValueError("--create-cut-orders requires --assign-technician.")
    if assign_technician and not create_cut_orders:
        raise ValueError("--assign-technician requires --create-cut-orders.")
    if admin_username and not create_cut_orders:
        raise ValueError("--admin-username requires --create-cut-orders.")
    return {
        "path": path,
        "dataset": dataset,
        "dry_run": dry_run,
        "replace_pilot": replace_pilot,
        "assign_technician": assign_technician,
        "admin_username": admin_username or "admin.sepsa",
    }


def main() -> int:
    options = parse_arguments(sys.argv[1:])
    path = options["path"]
    dataset = str(options["dataset"])
    dry_run = bool(options["dry_run"])
    replace_pilot = bool(options["replace_pilot"])
    assign_technician = options["assign_technician"]
    admin_username = str(options["admin_username"])
    if not isinstance(path, Path):
        raise ValueError("Invalid Excel path.")
    if not path.is_file():
        print(f"Excel file not found: {path}", file=sys.stderr)
        return 2
    rows = load_rows(path)
    if not rows:
        print("Excel contains no rows.", file=sys.stderr)
        return 2
    headers = [clean(value) for value in rows[0]]
    missing_headers = sorted(REQUIRED_HEADERS - set(headers))
    if missing_headers:
        print(f"Excel headers missing: {', '.join(missing_headers)}", file=sys.stderr)
        return 2

    mapped = [map_row(headers, values, index + 1, dataset) for index, values in enumerate(rows[1:], start=2) if any(clean(value) for value in values)]
    debtor_ids = [str(row["debtor_id"]) for row in mapped]
    account_ids = [str(row["account_id"]) for row in mapped]
    if len(debtor_ids) != len(set(debtor_ids)) or len(account_ids) != len(set(account_ids)):
        raise ValueError("Excel contains duplicate CODIGO values.")

    eligible_count = sum(cut_order_eligible(row) for row in mapped)
    print(f"Validated {len(mapped)} debtor rows from {path.name}.")
    print(f"Eligible cut orders (debt_cents > 0 and months_pending >= 3): {eligible_count}.")
    print(f"Rows without an eligible cut order: {len(mapped) - eligible_count}.")
    print(f"Dataset: {dataset}.")
    if dry_run:
        return 0

    output = SQL_DIR / f"carga-{path.stem}.sql"
    if output.exists():
        print(f"{output} already exists; move or delete it before generating again.", file=sys.stderr)
        return 2
    output.write_text(make_sql(mapped, replace_pilot, str(assign_technician) if assign_technician else None, admin_username), encoding="utf-8")
    print(f"SQL generated (no database write): {output}")
    print(f'Load it with: psql --dbname "$DATABASE_URL" --set ON_ERROR_STOP=1 --file "{output}"')
    return 0


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except (ValueError, KeyError, zipfile.BadZipFile) as error:
        print(str(error), file=sys.stderr)
        raise SystemExit(2) from error

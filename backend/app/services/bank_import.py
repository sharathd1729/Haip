"""Bank accounts and statement import (plan Phase 4).

A bank account here = one ledger account (group bank, or cash for a petty-cash book) plus how its statement reads.
Statements come in as the CSV or Excel file every Indian bank's net banking exports. Columns are found by their
headings (date, narration / description / particulars, reference / cheque no, withdrawal / debit, deposit / credit, or
one signed amount column, balance); the person can fix a mapping once and it is remembered on the account. A file
imported twice adds nothing: each line has a dedupe key (date, amount, words, reference, balance, and the number of
identical lines before it in the same file). Descriptions can hold names and account numbers, so they are stored
encrypted. "Undo last import" removes the newest import's lines while none of them is matched yet.
"""

from __future__ import annotations

import csv
import hashlib
import io
import re
from datetime import UTC, date, datetime
from decimal import Decimal, InvalidOperation

from cryptography.fernet import InvalidToken
from fastapi import HTTPException
from sqlalchemy.orm import Session

from app.core.audit import append_audit
from app.core.encryption import _get_fernet
from app.models.banking import BankAccount, BankImport, BankStatementLine
from app.models.ledger import LedgerAccount
from app.models.tenant import Tenant

MAX_FILE = 5 * 1024 * 1024
MAX_ROWS = 5000
FIELDS = ("date", "description", "reference", "debit", "credit", "amount", "balance")
BANKS = {
    "hdfc": "HDFC Bank",
    "icici": "ICICI Bank",
    "sbi": "State Bank of India",
    "axis": "Axis Bank",
    "kotak": "Kotak Mahindra Bank",
    "other": "Other bank",
}
# Headings (lower case, words only) each bank's export uses; the generic words below catch the rest.
HEADINGS = {
    "date": ("txn date", "transaction date", "tran date", "value date", "date"),
    "description": ("narration", "description", "particulars", "transaction remarks", "remarks", "details"),
    "reference": ("chq ref number", "chq ref no", "cheque no", "chq no", "ref no", "reference no", "reference", "utr"),
    "debit": ("withdrawal amt", "withdrawal amount", "withdrawal", "debit amount", "debit", "dr amount", "dr"),
    "credit": ("deposit amt", "deposit amount", "deposit", "credit amount", "credit", "cr amount", "cr"),
    "amount": ("amount", "transaction amount", "amount inr"),
    "balance": ("closing balance", "balance amt", "available balance", "balance"),
}
DATE_FORMATS = ("%d/%m/%Y", "%d/%m/%y", "%d-%m-%Y", "%d-%m-%y", "%d-%b-%Y", "%d-%b-%y", "%d %b %Y", "%d %b %y",
                "%Y-%m-%d", "%d.%m.%Y", "%d/%b/%Y", "%b %d, %Y")


# ── Accounts ─────────────────────────────────────────────────────────────────────────────────────────────────────────


def _desc_enc(text: str) -> str:
    return _get_fernet().encrypt(text.encode()).decode() if text else ""


def description(line: BankStatementLine) -> str:
    if not line.description_enc:
        return ""
    try:
        return _get_fernet().decrypt(line.description_enc.encode()).decode()
    except InvalidToken:
        return ""


def account_out(a: BankAccount, ledger: LedgerAccount | None, counts: dict | None = None) -> dict:
    return {
        "id": a.id,
        "name": a.name,
        "bank": a.bank,
        "bank_label": BANKS.get(a.bank or "other"),
        "last4": a.last4,
        "kind": a.kind,
        "ledger_account_id": a.ledger_account_id,
        "ledger_code": ledger.code if ledger else None,
        "has_mapping": bool(a.column_map),
        "is_active": a.is_active,
        **(counts or {}),
    }


def get_account(db: Session, tenant_id: str, account_id: str) -> BankAccount:
    a = db.query(BankAccount).filter(BankAccount.id == account_id, BankAccount.tenant_id == tenant_id).first()
    if a is None:
        raise HTTPException(status_code=404, detail="Bank account not found")
    return a


def add_account(db: Session, tenant: Tenant, actor: str | None, body) -> BankAccount:
    """A new bank account = a new ledger account in the Bank group (or Cash for a cash book), unless the person picks an
    existing bank/cash ledger account (e.g. the default "Bank" one) that has no statement yet."""
    from app.services import ledger_manual

    if body.ledger_account_id:
        led = (
            db.query(LedgerAccount)
            .filter(LedgerAccount.id == body.ledger_account_id, LedgerAccount.tenant_id == tenant.id)
            .first()
        )
        if led is None or led.group_key not in ("bank", "cash"):
            raise HTTPException(status_code=422, detail="Pick a bank or cash account from the chart.")
        if db.query(BankAccount.id).filter(BankAccount.tenant_id == tenant.id, BankAccount.ledger_account_id == led.id).first():
            raise HTTPException(status_code=409, detail="That account already has a statement here.")
    else:
        from types import SimpleNamespace

        led = ledger_manual.add_account(
            db,
            tenant,
            actor,
            SimpleNamespace(group="cash" if body.kind == "cash" else "bank", code=None, name=body.name, note=None),
        )
    a = BankAccount(
        tenant_id=tenant.id,
        ledger_account_id=led.id,
        name=body.name,
        bank=body.bank,
        last4=body.last4,
        kind=body.kind,
        created_by=actor,
    )
    db.add(a)
    db.flush()
    append_audit(
        db, tenant_id=tenant.id, actor_user_id=actor, action="accounts.bank_account_added",
        target_type="bank_account", target_id=a.id, payload={"bank": a.bank, "kind": a.kind},
    )
    return a


# ── Reading a file ───────────────────────────────────────────────────────────────────────────────────────────────────


def _rows(raw: bytes, filename: str) -> list[list[str]]:
    name = (filename or "").lower()
    if raw[:4] == b"PK\x03\x04" or name.endswith((".xlsx", ".xlsm")):
        from openpyxl import load_workbook

        try:
            wb = load_workbook(io.BytesIO(raw), read_only=True, data_only=True)
        except Exception as exc:  # noqa: BLE001 - any broken workbook is the same answer to the person
            raise HTTPException(status_code=422, detail="That Excel file could not be read.") from exc
        ws = wb.worksheets[0]
        out = []
        for row in ws.iter_rows(values_only=True):
            out.append(["" if v is None else (v.date().isoformat() if isinstance(v, datetime) else v.isoformat() if isinstance(v, date) else str(v)) for v in row])
            if len(out) > MAX_ROWS + 50:
                break
        return out
    if name.endswith(".xls") or raw[:8] == b"\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1":
        raise HTTPException(status_code=422, detail="Old .xls files cannot be read. Save it as .xlsx or CSV and upload again.")
    for enc in ("utf-8-sig", "cp1252", "latin-1"):
        try:
            text = raw.decode(enc)
            break
        except UnicodeDecodeError:
            continue
    try:
        dialect = csv.Sniffer().sniff(text[:4096], delimiters=",;\t|")
    except csv.Error:
        dialect = csv.excel
    return [r for r in csv.reader(io.StringIO(text), dialect)][: MAX_ROWS + 50]


def _norm(h: str) -> str:
    return " ".join(re.sub(r"[^a-z0-9]+", " ", (h or "").lower()).split())


def _detect(header: list[str]) -> dict[str, int]:
    names = [_norm(h) for h in header]
    found: dict[str, int] = {}
    for field, words in HEADINGS.items():
        for w in words:  # most specific heading first
            for i, n in enumerate(names):
                if i in found.values():
                    continue
                if n == w or (len(w) > 3 and n.startswith(w)):
                    found[field] = i
                    break
            if field in found:
                break
    if "debit" in found or "credit" in found:
        found.pop("amount", None)
    return found


def _header_row(rows: list[list[str]], mapping: dict | None) -> tuple[int, dict[str, int]]:
    """Banks put account details above the table: the header is the first row (of the first 40) naming a date and some
    money column."""
    for i, row in enumerate(rows[:40]):
        names = [_norm(c) for c in row]
        if mapping:
            if all(f in names for f in mapping.values() if f):
                return i, {k: names.index(v) for k, v in mapping.items() if v}
            continue
        cols = _detect(row)
        if "date" in cols and ({"debit", "credit"} & cols.keys() or "amount" in cols):
            return i, cols
    raise HTTPException(
        status_code=422,
        detail={
            "code": "map_columns",
            "message": "HAIP could not find the date and amount columns. Pick them below.",
            "headers": _guess_headers(rows),
        },
    )


def _guess_headers(rows: list[list[str]]) -> list[str]:
    best = max(rows[:40], key=lambda r: sum(1 for c in r if c and not _money(c) and not _day(c)), default=[])
    return [c for c in best if c]


def _day(v: str) -> date | None:
    v = (v or "").strip()
    if not v:
        return None
    if re.match(r"^\d{4}-\d{2}-\d{2}", v):
        try:
            return date.fromisoformat(v[:10])
        except ValueError:
            return None
    for f in DATE_FORMATS:
        try:
            return datetime.strptime(v, f).date()
        except ValueError:
            continue
    return None


def _money(v) -> Decimal | None:
    s = str(v or "").strip()
    if not s:
        return None
    sign = -1 if s.lower().endswith("dr") or (s.startswith("(") and s.endswith(")")) else 1
    s = re.sub(r"(?i)(cr|dr|inr|rs\.?|₹|,|\s|\(|\))", "", s)
    try:
        return Decimal(s) * sign
    except InvalidOperation:
        return None


def _text(raw: bytes) -> str:
    for enc in ("utf-8-sig", "latin-1"):
        try:
            return raw.decode(enc)
        except UnicodeDecodeError:
            continue
    return ""


def _sniff(raw: bytes, filename: str) -> str | None:
    """ofx | qif | camt | None (a spreadsheet or CSV)."""
    name = (filename or "").lower()
    head = _text(raw[:4096]).lstrip().upper()
    if name.endswith((".ofx", ".qfx")) or head.startswith("OFXHEADER") or "<OFX>" in head:
        return "ofx"
    if name.endswith(".qif") or head.startswith("!TYPE:") or head.startswith("!ACCOUNT"):
        return "qif"
    if name.endswith(".xml") or "CAMT.053" in head or "<BKTOCSTMT" in head:
        return "camt"
    return None


def _ofx_day(v: str) -> date | None:
    v = (v or "").strip()[:8]
    try:
        return date(int(v[:4]), int(v[4:6]), int(v[6:8]))
    except ValueError:
        return None


def _parse_ofx(text: str) -> list[dict]:
    """OFX 1.x (SGML, tags often unclosed) and 2.x (XML): each <STMTTRN>, its date, amount, name/memo, FITID."""
    import re

    out = []
    for block in re.findall(r"<STMTTRN>(.*?)(?:</STMTTRN>|(?=<STMTTRN>)|</BANKTRANLIST>)", text, re.S | re.I):
        def tag(t, b=block):
            m = re.search(rf"<{t}>([^<\r\n]*)", b, re.I)
            return m.group(1).strip() if m else ""

        day, amt = _ofx_day(tag("DTPOSTED")), _money(tag("TRNAMT"))
        if day is None or not amt:
            continue
        desc = " ".join(x for x in (tag("NAME"), tag("MEMO")) if x)
        out.append({"date": day, "description": " ".join(desc.split())[:500],
                    "reference": (tag("FITID") or tag("CHECKNUM") or tag("REFNUM"))[:80] or None,
                    "amount": amt.quantize(Decimal("0.01")), "balance": None})
    return out


def _parse_qif(text: str) -> list[dict]:
    out, cur = [], {}
    for raw_line in text.splitlines():
        line = raw_line.strip()
        if not line or line.startswith("!"):
            continue
        code, val = line[0], line[1:].strip()
        if code == "^":
            day, amt = _day(cur.get("D", "").replace("'", "/")), _money(cur.get("T") or cur.get("U"))
            if day and amt:
                desc = " ".join(x for x in (cur.get("P"), cur.get("M")) if x)
                out.append({"date": day, "description": " ".join(desc.split())[:500], "reference": (cur.get("N") or "")[:80] or None,
                            "amount": amt.quantize(Decimal("0.01")), "balance": None})
            cur = {}
        else:
            cur[code] = val
    return out


def _parse_camt(raw: bytes) -> list[dict]:
    """ISO 20022 camt.053 (bank-to-customer statement). A file with a DOCTYPE or ENTITY is refused (no entity tricks)."""
    import xml.etree.ElementTree as ET

    if b"<!DOCTYPE" in raw.upper() or b"<!ENTITY" in raw.upper():
        raise HTTPException(status_code=422, detail="That XML file cannot be read.")
    try:
        root = ET.fromstring(raw)
    except ET.ParseError:
        raise HTTPException(status_code=422, detail="That XML file cannot be read.") from None

    def local(el):
        return el.tag.rsplit("}", 1)[-1]

    def find(el, *path):
        cur = el
        for name in path:
            cur = next((c for c in cur if local(c) == name), None) if cur is not None else None
        return cur

    out = []
    for ntry in (e for e in root.iter() if local(e) == "Ntry"):
        amt_el = find(ntry, "Amt")
        amt = _money(amt_el.text if amt_el is not None else "")
        sign = (find(ntry, "CdtDbtInd").text or "").strip().upper() if find(ntry, "CdtDbtInd") is not None else "CRDT"
        d = find(ntry, "BookgDt", "Dt")
        if d is None:  # an Element with no children is falsy: never "or" two finds
            d = find(ntry, "ValDt", "Dt")
        day = _ofx_day((d.text or "").replace("-", "")) if d is not None else None
        if day is None or not amt:
            continue
        info = [x.text for x in ntry.iter() if local(x) in ("Ustrd", "AddtlNtryInf", "Nm") and x.text]
        ref = find(ntry, "AcctSvcrRef")
        if ref is None:
            ref = find(ntry, "NtryRef")
        out.append({"date": day, "description": " ".join(" ".join(info).split())[:500],
                    "reference": (ref.text or "").strip()[:80] or None if ref is not None else None,
                    "amount": (abs(amt) if sign == "CRDT" else -abs(amt)).quantize(Decimal("0.01")), "balance": None})
    return out


def parse(raw: bytes, filename: str, mapping: dict | None = None) -> tuple[list[dict], dict, list[str]]:
    """The file -> (lines, the columns used, skipped-row notes). A line: date, description, reference, amount (+ in,
    - out), balance. OFX / QFX, QIF and camt.053 XML are read as they are (no column map)."""
    if len(raw) > MAX_FILE:
        raise HTTPException(status_code=422, detail="The file is larger than 5 MB.")
    fmt = _sniff(raw, filename)
    if fmt is not None:
        lines = _parse_ofx(_text(raw)) if fmt == "ofx" else _parse_qif(_text(raw)) if fmt == "qif" else _parse_camt(raw)
        if not lines:
            raise HTTPException(status_code=422, detail="No transactions were found in that file.")
        if len(lines) > MAX_ROWS:
            raise HTTPException(status_code=422, detail=f"Upload at most {MAX_ROWS} lines at a time (one month is plenty).")
        lines.sort(key=lambda ln: ln["date"])  # stable: the file's own order within a day
        return lines, {"format": fmt.upper()}, []
    rows = _rows(raw, filename)
    start, cols = _header_row(rows, mapping)
    header = rows[start]
    used = {k: header[i] for k, i in cols.items() if i < len(header)}
    lines, skipped = [], []

    def cell(r, f):
        i = cols.get(f)
        return r[i] if i is not None and i < len(r) else ""

    for n, r in enumerate(rows[start + 1 :], start=start + 2):
        if not any(str(c).strip() for c in r):
            continue
        day = _day(cell(r, "date"))
        if day is None:
            if any(str(c).strip() for c in r):
                skipped.append(f"Row {n}: no readable date")
            continue
        if "amount" in cols:
            amt = _money(cell(r, "amount"))
        else:
            dr, cr = _money(cell(r, "debit")), _money(cell(r, "credit"))
            amt = (abs(cr) if cr else Decimal(0)) - (abs(dr) if dr else Decimal(0)) if (dr or cr) else None
        if not amt:
            skipped.append(f"Row {n}: no amount")
            continue
        lines.append(
            {
                "date": day,
                "description": " ".join(str(cell(r, "description")).split())[:500],
                "reference": " ".join(str(cell(r, "reference")).split())[:80] or None,
                "amount": amt.quantize(Decimal("0.01")),
                "balance": (b.quantize(Decimal("0.01")) if (b := _money(cell(r, "balance"))) is not None else None),
            }
        )
        if len(lines) > MAX_ROWS:
            raise HTTPException(status_code=422, detail=f"Upload at most {MAX_ROWS} lines at a time (one month is plenty).")
    if not lines:
        raise HTTPException(status_code=422, detail="No transactions were found in that file.")
    if lines[0]["date"] > lines[-1]["date"]:  # newest first (some banks): keep the day's order oldest first
        lines.reverse()
    return lines, used, skipped[:20]


def _key(ln: dict, seen: dict) -> str:
    base = "|".join(
        [ln["date"].isoformat(), str(ln["amount"]), _norm(ln["description"]), ln["reference"] or "", str(ln["balance"] or "")]
    )
    seen[base] = seen.get(base, 0) + 1
    return hashlib.sha256(f"{base}#{seen[base]}".encode()).hexdigest()


def preview(db: Session, tenant: Tenant, account: BankAccount, raw: bytes, filename: str, mapping: dict | None) -> dict:
    lines, used, skipped = parse(raw, filename, mapping or account.column_map)
    seen: dict = {}
    keys = [_key(ln, seen) for ln in lines]
    have = {
        k for (k,) in db.query(BankStatementLine.dedupe_key).filter(
            BankStatementLine.tenant_id == tenant.id,
            BankStatementLine.bank_account_id == account.id,
            BankStatementLine.dedupe_key.in_(keys),
        )
    }
    return {
        "columns": used,
        "lines": len(lines),
        "new": sum(1 for k in keys if k not in have),
        "duplicates": sum(1 for k in keys if k in have),
        "from": min(ln["date"] for ln in lines).isoformat(),
        "to": max(ln["date"] for ln in lines).isoformat(),
        "money_in": float(sum((ln["amount"] for ln in lines if ln["amount"] > 0), Decimal(0))),
        "money_out": float(-sum((ln["amount"] for ln in lines if ln["amount"] < 0), Decimal(0))),
        "sample": [
            {**ln, "date": ln["date"].isoformat(), "amount": float(ln["amount"]),
             "balance": float(ln["balance"]) if ln["balance"] is not None else None}
            for ln in lines[:5]
        ],
        "skipped": skipped,
    }


def import_file(
    db: Session, tenant: Tenant, actor: str | None, account: BankAccount, raw: bytes, filename: str, mapping: dict | None
) -> BankImport:
    from app.services import bank_matching

    lines, used, skipped = parse(raw, filename, mapping or account.column_map)
    if mapping:
        account.column_map = {k: v for k, v in used.items() if k in FIELDS}  # an OFX/QIF/XML file keeps no map
    seen: dict = {}
    keyed = [(_key(ln, seen), ln) for ln in lines]
    have = {
        k for (k,) in db.query(BankStatementLine.dedupe_key).filter(
            BankStatementLine.tenant_id == tenant.id,
            BankStatementLine.bank_account_id == account.id,
            BankStatementLine.dedupe_key.in_([k for k, _ in keyed]),
        )
    }
    imp = BankImport(
        tenant_id=tenant.id, bank_account_id=account.id, filename=(filename or "")[:200], rows=len(lines), created_by=actor
    )
    db.add(imp)
    db.flush()
    added = []
    for seq, (k, ln) in enumerate(keyed):
        if k in have:
            continue
        row = BankStatementLine(
            seq=seq,
            tenant_id=tenant.id,
            bank_account_id=account.id,
            import_id=imp.id,
            line_date=ln["date"],
            description_enc=_desc_enc(ln["description"]),
            reference=ln["reference"],
            amount=ln["amount"],
            balance=ln["balance"],
            dedupe_key=k,
            state="to_check",
        )
        db.add(row)
        added.append(row)
    imp.added, imp.duplicates = len(added), len(keyed) - len(added)
    db.flush()
    bank_matching.suggest_all(db, tenant, account, added, actor=actor)
    append_audit(
        db, tenant_id=tenant.id, actor_user_id=actor, action="accounts.bank_statement_imported",
        target_type="bank_account", target_id=account.id,
        payload={"import_id": imp.id, "added": imp.added, "duplicates": imp.duplicates, "skipped": len(skipped)},
    )
    return imp


def undo_last_import(db: Session, tenant: Tenant, actor: str | None, account: BankAccount) -> dict:
    imp = (
        db.query(BankImport)
        .filter(BankImport.tenant_id == tenant.id, BankImport.bank_account_id == account.id, BankImport.undone_at.is_(None))
        .order_by(BankImport.created_at.desc())
        .first()
    )
    if imp is None:
        raise HTTPException(status_code=404, detail="There is no import to undo.")
    lines = db.query(BankStatementLine).filter(BankStatementLine.import_id == imp.id).all()
    if any(ln.state in ("matched", "excluded") or ln.reconciliation_id for ln in lines):
        raise HTTPException(status_code=409, detail="Some lines of that import are matched already. Undo those first.")
    for ln in lines:
        db.delete(ln)
    imp.undone_at = datetime.now(UTC)
    append_audit(
        db, tenant_id=tenant.id, actor_user_id=actor, action="accounts.bank_import_undone",
        target_type="bank_account", target_id=account.id, payload={"import_id": imp.id, "removed": len(lines)},
    )
    return {"removed": len(lines)}

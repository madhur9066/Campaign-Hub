# File: emailer/app/utils/email_utils.py
import re
import io
import csv
import pandas as pd
from email_validator import validate_email, EmailNotValidError
from typing import List, Dict, Tuple
import logging

logger = logging.getLogger(__name__)

EMAIL_RE = re.compile(r"[a-zA-Z0-9._%+\-]+@[a-zA-Z0-9.\-]+\.[a-zA-Z]{2,}")


def is_valid_email(email: str) -> bool:
    try:
        validate_email(email, check_deliverability=False)
        return True
    except EmailNotValidError:
        return False


def normalize_email(email: str) -> str:
    return email.strip().lower()


def parse_emails_from_text(text: str) -> List[Dict]:
    """Parse emails from plain text (one per line or comma separated)."""
    emails = []
    seen = set()
    lines = re.split(r"[\n,;]", text)
    for line in lines:
        line = line.strip()
        if not line:
            continue
        m = EMAIL_RE.search(line)
        if m:
            email = normalize_email(m.group())
            if email not in seen and is_valid_email(email):
                seen.add(email)
                emails.append({"email": email})
    return emails


def parse_csv_content(content: bytes) -> Tuple[List[Dict], int, int]:
    """Parse CSV file and return (records, valid_count, invalid_count)."""
    records = []
    valid = 0
    invalid = 0
    seen = set()

    try:
        text = content.decode("utf-8-sig")
        reader = csv.DictReader(io.StringIO(text))

        # Try to detect email column
        email_col = None
        for col in (reader.fieldnames or []):
            if col.strip().lower() in ("email", "email address", "e-mail", "mail"):
                email_col = col
                break
        if not email_col and reader.fieldnames:
            email_col = reader.fieldnames[0]

        for row in reader:
            email = normalize_email(row.get(email_col, ""))
            if not email or not is_valid_email(email):
                invalid += 1
                continue
            if email in seen:
                continue
            seen.add(email)
            valid += 1
            records.append({
                "email": email,
                "first_name": row.get("first_name") or row.get("firstname") or row.get("name", ""),
                "last_name": row.get("last_name") or row.get("lastname", ""),
                "company": row.get("company") or row.get("organization", ""),
                "phone": row.get("phone") or row.get("mobile", ""),
            })
    except Exception as e:
        logger.error(f"CSV parse error: {e}")

    return records, valid, invalid


def parse_xlsx_content(content: bytes) -> Tuple[List[Dict], int, int]:
    """Parse XLSX file."""
    records = []
    valid = 0
    invalid = 0
    seen = set()

    try:
        df = pd.read_excel(io.BytesIO(content))
        df.columns = [str(c).strip().lower() for c in df.columns]

        email_col = None
        for col in df.columns:
            if col in ("email", "email address", "e-mail", "mail"):
                email_col = col
                break
        if not email_col:
            email_col = df.columns[0]

        for _, row in df.iterrows():
            email = normalize_email(str(row.get(email_col, "")))
            if not email or email == "nan" or not is_valid_email(email):
                invalid += 1
                continue
            if email in seen:
                continue
            seen.add(email)
            valid += 1
            records.append({
                "email": email,
                "first_name": str(row.get("first_name", row.get("firstname", row.get("name", "")))).replace("nan", ""),
                "last_name": str(row.get("last_name", row.get("lastname", ""))).replace("nan", ""),
                "company": str(row.get("company", row.get("organization", ""))).replace("nan", ""),
                "phone": str(row.get("phone", row.get("mobile", ""))).replace("nan", ""),
            })
    except Exception as e:
        logger.error(f"XLSX parse error: {e}")

    return records, valid, invalid


def extract_template_variables(html_content: str) -> List[str]:
    """Extract {{variable}} placeholders from template."""
    pattern = re.compile(r"\{\{(\w+)\}\}")
    return list(set(pattern.findall(html_content or "")))


def render_template(template: str, variables: Dict) -> str:
    """Replace {{variable}} placeholders with actual values."""
    for key, value in variables.items():
        template = template.replace(f"{{{{{key}}}}}", str(value) if value is not None else "")
    return template
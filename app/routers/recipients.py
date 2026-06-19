# File: emailer/app/routers/recipients.py
from fastapi import APIRouter, Depends, HTTPException, UploadFile, File, Form, Query
from fastapi.responses import StreamingResponse
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select, func, or_, delete
from sqlalchemy.orm import joinedload
from pydantic import BaseModel, EmailStr
from typing import Optional, List
import csv
import io
from datetime import datetime
from app.database import get_db
from app.models.models import Recipient, RecipientGroup, RecipientStatus, User
from app.utils.auth import get_current_user, require_admin, get_current_user_download
from app.utils.email_utils import (
    parse_emails_from_text, parse_csv_content, parse_xlsx_content,
    is_valid_email, normalize_email
)

router = APIRouter(prefix="/api/v1/recipients", tags=["recipients"])


# ─── Schemas ──────────────────────────────────────────────────────────────────

class RecipientCreate(BaseModel):
    email: EmailStr
    first_name: Optional[str] = None
    last_name: Optional[str] = None
    phone: Optional[str] = None
    company: Optional[str] = None
    group_id: Optional[int] = None
    custom_data: Optional[dict] = None


class GroupCreate(BaseModel):
    name: str
    description: Optional[str] = None


# ─── Groups ───────────────────────────────────────────────────────────────────

@router.get("/groups")
async def list_groups(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    result = await db.execute(select(RecipientGroup).order_by(RecipientGroup.name))
    groups = result.scalars().all()
    return [
        {
            "id": g.id,
            "name": g.name,
            "description": g.description,
            "total_count": g.total_count,
            "created_at": g.created_at,
        }
        for g in groups
    ]


@router.post("/groups", status_code=201)
async def create_group(
    data: GroupCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    group = RecipientGroup(
        name=data.name,
        description=data.description,
        created_by=current_user.id,
    )
    db.add(group)
    await db.commit()
    await db.refresh(group)
    return {"id": group.id, "name": group.name, "description": group.description}


@router.delete("/groups/{group_id}", status_code=204)
async def delete_group(
    group_id: int,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_admin),
):
    result = await db.execute(select(RecipientGroup).where(RecipientGroup.id == group_id))
    group = result.scalar_one_or_none()
    if not group:
        raise HTTPException(status_code=404, detail="Group not found")
    await db.delete(group)
    await db.commit()


# ─── Recipients ───────────────────────────────────────────────────────────────

@router.get("/export")
async def export_recipients(
    group_id: Optional[int] = None,
    status: Optional[str] = None,
    search: Optional[str] = None,
    fmt: str = Query("csv", pattern="^(csv|xlsx)$"),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user_download),
):
    """Export all recipients matching the current filters as CSV or XLSX."""
    base = select(Recipient).options(joinedload(Recipient.group))
    if group_id:
        base = base.where(Recipient.group_id == group_id)
    if status:
        base = base.where(Recipient.status == status)
    if search:
        term = f"%{search}%"
        base = base.where(
            or_(
                Recipient.email.ilike(term),
                Recipient.first_name.ilike(term),
                Recipient.last_name.ilike(term),
                Recipient.company.ilike(term),
            )
        )
    base = base.order_by(Recipient.id)
    result = await db.execute(base)
    recipients = result.scalars().all()

    COLUMNS = ["id", "email", "first_name", "last_name", "company", "phone",
               "group_name", "status", "is_valid", "created_at"]

    def _row(r):
        return {
            "id":         r.id,
            "email":      r.email,
            "first_name": r.first_name or "",
            "last_name":  r.last_name or "",
            "company":    r.company or "",
            "phone":      r.phone or "",
            "group_name": r.group.name if r.group else "",
            "status":     r.status.value if r.status else "active",
            "is_valid":   r.is_valid,
            "created_at": r.created_at.strftime("%Y-%m-%d %H:%M:%S") if r.created_at else "",
        }

    timestamp = datetime.utcnow().strftime("%Y%m%d_%H%M%S")

    if fmt == "xlsx":
        import pandas as pd
        df = pd.DataFrame([_row(r) for r in recipients], columns=COLUMNS)
        buf = io.BytesIO()
        with pd.ExcelWriter(buf, engine="openpyxl") as writer:
            df.to_excel(writer, index=False, sheet_name="Recipients")
        buf.seek(0)
        filename = f"recipients_{timestamp}.xlsx"
        media_type = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
        return StreamingResponse(
            buf,
            media_type=media_type,
            headers={"Content-Disposition": f'attachment; filename="{filename}"'},
        )

    # Default: CSV
    buf = io.StringIO()
    writer = csv.DictWriter(buf, fieldnames=COLUMNS)
    writer.writeheader()
    for r in recipients:
        writer.writerow(_row(r))
    buf.seek(0)
    filename = f"recipients_{timestamp}.csv"
    return StreamingResponse(
        iter([buf.getvalue()]),
        media_type="text/csv",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


@router.get("/")
async def list_recipients(
    group_id: Optional[int] = None,
    search: Optional[str] = None,
    status: Optional[str] = None,
    page: int = Query(1, ge=1),
    page_size: int = Query(50, ge=1, le=500),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    # Build base filter once and reuse for both count and data queries
    base = select(Recipient)
    if group_id:
        base = base.where(Recipient.group_id == group_id)
    if status:
        base = base.where(Recipient.status == status)
    if search:
        search_term = f"%{search}%"
        base = base.where(
            or_(
                Recipient.email.ilike(search_term),
                Recipient.first_name.ilike(search_term),
                Recipient.last_name.ilike(search_term),
                Recipient.company.ilike(search_term),
            )
        )

    total_result = await db.execute(select(func.count()).select_from(base.subquery()))
    total = total_result.scalar()

    data_q = (
        base
        .options(joinedload(Recipient.group))
        .offset((page - 1) * page_size)
        .limit(page_size)
        .order_by(Recipient.id)
    )
    result = await db.execute(data_q)
    recipients = result.scalars().all()

    return {
        "total": total,
        "page": page,
        "page_size": page_size,
        "pages": (total + page_size - 1) // page_size,
        "recipients": [
            {
                "id": r.id,
                "email": r.email,
                "first_name": r.first_name,
                "last_name": r.last_name,
                "company": r.company,
                "phone": r.phone,
                "group_id": r.group_id,
                "group_name": r.group.name if r.group else None,
                "status": r.status.value if r.status else "active",
                "is_valid": r.is_valid,
                "created_at": r.created_at,
            }
            for r in recipients
        ],
    }


@router.post("/", status_code=201)
async def create_recipient(
    data: RecipientCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    email = normalize_email(data.email)
    q = select(Recipient).where(Recipient.email == email)
    if data.group_id:
        q = q.where(Recipient.group_id == data.group_id)
    existing = await db.execute(q)
    if existing.scalar_one_or_none():
        raise HTTPException(status_code=409, detail="Recipient already exists in this group")

    r = Recipient(
        email=email,
        first_name=data.first_name,
        last_name=data.last_name,
        phone=data.phone,
        company=data.company,
        group_id=data.group_id,
        custom_data=data.custom_data,
        is_valid=is_valid_email(email),
    )
    db.add(r)
    await db.commit()

    if data.group_id:
        await _update_group_count(db, data.group_id)

    await db.refresh(r)
    return {"id": r.id, "email": r.email}


@router.delete("/{recipient_id}", status_code=204)
async def delete_recipient(
    recipient_id: int,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    result = await db.execute(select(Recipient).where(Recipient.id == recipient_id))
    r = result.scalar_one_or_none()
    if not r:
        raise HTTPException(status_code=404, detail="Recipient not found")
    group_id = r.group_id
    await db.delete(r)
    await db.commit()
    if group_id:
        await _update_group_count(db, group_id)


@router.post("/upload")
async def upload_recipients(
    file: UploadFile = File(...),
    group_id: Optional[int] = Form(None),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    content = await file.read()
    filename = file.filename.lower() if file.filename else ""

    if filename.endswith(".csv"):
        records, valid, invalid = parse_csv_content(content)
    elif filename.endswith(".xlsx") or filename.endswith(".xls"):
        records, valid, invalid = parse_xlsx_content(content)
    elif filename.endswith(".txt"):
        records = parse_emails_from_text(content.decode("utf-8", errors="ignore"))
        valid = len(records)
        invalid = 0
    else:
        raise HTTPException(status_code=400, detail="Unsupported file type. Use .csv, .xlsx, or .txt")

    inserted = 0
    duplicates = 0

    # Bulk-fetch existing emails for this group in one query
    existing_q = select(Recipient.email)
    if group_id:
        existing_q = existing_q.where(Recipient.group_id == group_id)
    existing_result = await db.execute(existing_q)
    existing_emails = {row[0] for row in existing_result.all()}

    new_recipients = []
    for rec in records:
        email = normalize_email(rec["email"])
        if email in existing_emails:
            duplicates += 1
            continue
        existing_emails.add(email)  # prevent intra-batch dupes
        new_recipients.append(
            Recipient(
                email=email,
                first_name=rec.get("first_name", ""),
                last_name=rec.get("last_name", ""),
                company=rec.get("company", ""),
                phone=rec.get("phone", ""),
                group_id=group_id,
                is_valid=True,
            )
        )
        inserted += 1

    if new_recipients:
        db.add_all(new_recipients)
    await db.commit()

    if group_id:
        await _update_group_count(db, group_id)

    return {
        "inserted": inserted,
        "duplicates_skipped": duplicates,
        "invalid_emails": invalid,
        "total_in_file": valid + invalid,
    }


@router.post("/paste")
async def paste_recipients(
    text: str = Form(...),
    group_id: Optional[int] = Form(None),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    records = parse_emails_from_text(text)

    # FIX: bulk-fetch existing emails in one query instead of one SELECT per email
    existing_q = select(Recipient.email)
    if group_id:
        existing_q = existing_q.where(Recipient.group_id == group_id)
    existing_result = await db.execute(existing_q)
    existing_emails = {row[0] for row in existing_result.all()}

    new_recipients = []
    inserted = 0
    duplicates = 0

    for rec in records:
        email = normalize_email(rec["email"])
        if email in existing_emails:
            duplicates += 1
            continue
        existing_emails.add(email)  # prevent intra-batch dupes
        new_recipients.append(Recipient(email=email, group_id=group_id, is_valid=True))
        inserted += 1

    if new_recipients:
        db.add_all(new_recipients)
    await db.commit()

    if group_id:
        await _update_group_count(db, group_id)

    return {"inserted": inserted, "duplicates_skipped": duplicates}


@router.post("/import")
async def import_recipients(
    group_id: Optional[str] = Form(None),
    emails: Optional[str] = Form(None),
    file: Optional[UploadFile] = File(None),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    gid = int(group_id) if group_id else None
    records = []

    if file and file.filename:
        content = await file.read()
        fname = file.filename.lower()
        if fname.endswith(".xlsx") or fname.endswith(".xls"):
            records, _, _ = parse_xlsx_content(content)
        else:
            records, _, _ = parse_csv_content(content)

    if emails:
        records += parse_emails_from_text(emails)

    imported = 0
    skipped = 0

    # Bulk-fetch existing emails for this group in one query
    existing_q = select(Recipient.email)
    if gid:
        existing_q = existing_q.where(Recipient.group_id == gid)
    existing_result = await db.execute(existing_q)
    existing_emails = {row[0] for row in existing_result.all()}

    new_recipients = []
    for rec in records:
        email = normalize_email(rec["email"])
        if email in existing_emails:
            skipped += 1
            continue
        existing_emails.add(email)  # prevent intra-batch dupes
        new_recipients.append(
            Recipient(
                email=email,
                first_name=rec.get("first_name") or None,
                last_name=rec.get("last_name") or None,
                company=rec.get("company") or None,
                group_id=gid,
                is_valid=True,
            )
        )
        imported += 1

    if new_recipients:
        db.add_all(new_recipients)
    await db.commit()
    if gid:
        await _update_group_count(db, gid)

    return {"imported": imported, "skipped": skipped}


async def _update_group_count(db: AsyncSession, group_id: int):
    count_result = await db.execute(
        select(func.count(Recipient.id)).where(Recipient.group_id == group_id)
    )
    count = count_result.scalar() or 0
    result = await db.execute(select(RecipientGroup).where(RecipientGroup.id == group_id))
    group = result.scalar_one_or_none()
    if group:
        group.total_count = count
        await db.commit()
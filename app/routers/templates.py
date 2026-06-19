# File: emailer/app/routers/templates.py
from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select, func
from pydantic import BaseModel
from typing import Optional
from app.database import get_db
from app.models.models import EmailTemplate, User, UserRole
from app.utils.auth import get_current_user
from app.utils.email_utils import extract_template_variables

router = APIRouter(prefix="/api/v1/templates", tags=["templates"])


class TemplateCreate(BaseModel):
    name: str
    subject: str
    html_content: Optional[str] = None
    text_content: Optional[str] = None
    is_public: bool = True


class TemplateUpdate(BaseModel):
    name: Optional[str] = None
    subject: Optional[str] = None
    html_content: Optional[str] = None
    text_content: Optional[str] = None
    is_public: Optional[bool] = None


def _assert_owner_or_admin(template: EmailTemplate, user: User) -> None:
    """Raise 403 if the user neither owns the template nor is an admin."""
    if template.created_by != user.id and user.role != UserRole.admin:
        raise HTTPException(
            status_code=403,
            detail="You do not have permission to modify this template",
        )


@router.get("/")
async def list_templates(
    page: int = Query(1, ge=1),
    page_size: int = Query(50, ge=1, le=200),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    base = select(EmailTemplate).order_by(EmailTemplate.name)

    count_result = await db.execute(select(func.count()).select_from(base.subquery()))
    total = count_result.scalar()

    result = await db.execute(
        base.offset((page - 1) * page_size).limit(page_size)
    )
    templates = result.scalars().all()
    return {
        "total": total,
        "page": page,
        "pages": (total + page_size - 1) // page_size,
        "templates": [
            {
                "id": t.id,
                "name": t.name,
                "subject": t.subject,
                "variables": t.variables,
                "is_public": t.is_public,
                "created_at": t.created_at,
            }
            for t in templates
        ],
    }


@router.post("/", status_code=201)
async def create_template(
    data: TemplateCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    variables = extract_template_variables(data.html_content or "")
    template = EmailTemplate(
        name=data.name,
        subject=data.subject,
        html_content=data.html_content,
        text_content=data.text_content,
        variables=variables,
        is_public=data.is_public,
        created_by=current_user.id,
    )
    db.add(template)
    await db.commit()
    await db.refresh(template)
    return {"id": template.id, "name": template.name, "variables": variables}


@router.get("/{template_id}")
async def get_template(
    template_id: int,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    result = await db.execute(select(EmailTemplate).where(EmailTemplate.id == template_id))
    t = result.scalar_one_or_none()
    if not t:
        raise HTTPException(status_code=404, detail="Template not found")
    return {
        "id": t.id,
        "name": t.name,
        "subject": t.subject,
        "html_content": t.html_content,
        "text_content": t.text_content,
        "variables": t.variables,
        "is_public": t.is_public,
        "created_at": t.created_at,
    }


@router.patch("/{template_id}")
async def update_template(
    template_id: int,
    data: TemplateUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    result = await db.execute(select(EmailTemplate).where(EmailTemplate.id == template_id))
    t = result.scalar_one_or_none()
    if not t:
        raise HTTPException(status_code=404, detail="Template not found")

    # FIX: only the owner or an admin may edit a template
    _assert_owner_or_admin(t, current_user)

    for field, value in data.model_dump(exclude_none=True).items():
        setattr(t, field, value)

    if data.html_content:
        t.variables = extract_template_variables(data.html_content)

    await db.commit()
    await db.refresh(t)
    return {"id": t.id, "name": t.name}


@router.delete("/{template_id}", status_code=204)
async def delete_template(
    template_id: int,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    result = await db.execute(select(EmailTemplate).where(EmailTemplate.id == template_id))
    t = result.scalar_one_or_none()
    if not t:
        raise HTTPException(status_code=404, detail="Template not found")

    # FIX: only the owner or an admin may delete a template
    _assert_owner_or_admin(t, current_user)

    await db.delete(t)
    await db.commit()
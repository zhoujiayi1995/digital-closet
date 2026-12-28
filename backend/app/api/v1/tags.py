from uuid import UUID

from fastapi import APIRouter, Depends
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import delete, select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.errors import Conflict, NotFound
from app.core.ids import uuid7
from app.db import get_session
from app.deps import current_user
from app.models.item import ItemTag, Tag
from app.models.user import User

router = APIRouter(prefix="/tags", tags=["tags"])


class TagIn(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True)
    name: str = Field(min_length=1, max_length=20)


@router.get("")
async def list_tags(user: User = Depends(current_user), session: AsyncSession = Depends(get_session)):
    rows = (
        await session.execute(
            select(Tag).where(Tag.user_id == user.id).order_by(Tag.usage_count.desc())
        )
    ).scalars().all()
    return [{"id": str(t.id), "name": t.name, "usage_count": t.usage_count} for t in rows]


@router.post("")
async def create_tag(body: TagIn, user: User = Depends(current_user), session: AsyncSession = Depends(get_session)):
    tag = (await session.execute(
        insert(Tag).values(id=uuid7(), user_id=user.id, name=body.name)
        .on_conflict_do_update(constraint="uq_tag_user_name", set_={"name": body.name})
        .returning(Tag)
    )).scalar_one()
    await session.commit()
    return {"id": str(tag.id), "name": tag.name, "usage_count": tag.usage_count}


@router.patch("/{tag_id}")
async def rename_tag(
    tag_id: UUID, body: TagIn, user: User = Depends(current_user), session: AsyncSession = Depends(get_session)
):
    tag = await session.get(Tag, tag_id)
    if not tag or tag.user_id != user.id:
        raise NotFound("ITEM_NOT_FOUND", "标签不存在")
    tag.name = body.name
    try:
        await session.commit()
    except IntegrityError as exc:
        await session.rollback()
        if getattr(exc.orig, "sqlstate", None) != "23505":
            raise
        raise Conflict("TAG_EXISTS", "标签已存在") from exc
    return {"id": str(tag.id), "name": tag.name}


@router.delete("/{tag_id}", status_code=204)
async def delete_tag(tag_id: UUID, user: User = Depends(current_user), session: AsyncSession = Depends(get_session)):
    tag = await session.get(Tag, tag_id)
    if tag and tag.user_id == user.id:
        await session.execute(delete(ItemTag).where(ItemTag.tag_id == tag.id))
        await session.delete(tag)
        await session.commit()

from uuid import UUID

from fastapi import APIRouter, Depends, Query
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.errors import NotFound
from app.db import get_session
from app.deps import current_user, job_service_dep
from app.models.user import User

router = APIRouter(prefix="/jobs", tags=["jobs"])


@router.get("")
async def list_jobs(
    ids: str | None = Query(default=None),
    user: User = Depends(current_user),
    jobs=Depends(job_service_dep),
):
    parsed = [UUID(x) for x in ids.split(",") if x] if ids else []
    rows = await jobs.list_by_ids(user.id, parsed)
    out = []
    for job in rows:
        pos, wait = await jobs.queue_meta(job)
        out.append(jobs.to_dict(job, pos, wait))
    return {"jobs": out}


@router.get("/{job_id}")
async def get_job(
    job_id: UUID,
    user: User = Depends(current_user),
    jobs=Depends(job_service_dep),
):
    job = await jobs.get(user.id, job_id)
    if not job:
        raise NotFound("JOB_NOT_FOUND", "任务不存在")
    pos, wait = await jobs.queue_meta(job)
    return jobs.to_dict(job, pos, wait)

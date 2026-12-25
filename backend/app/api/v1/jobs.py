from uuid import UUID

from fastapi import APIRouter, Depends, Query

from app.core.errors import NotFound
from app.deps import current_user, job_service_dep
from app.models.user import User

router = APIRouter(prefix="/jobs", tags=["jobs"])


@router.get("")
async def list_jobs(
    ids: str | None = Query(default=None),
    active: bool = Query(default=False),
    job_type: list[str] | None = Query(default=None),
    target_id: UUID | None = Query(default=None),
    user: User = Depends(current_user),
    jobs=Depends(job_service_dep),
):
    merged = {}
    if ids:
        parsed: list[UUID] = []
        for raw in ids.split(","):
            raw = raw.strip()
            if not raw:
                continue
            try:
                parsed.append(UUID(raw))
            except ValueError:
                continue
        for job in await jobs.list_by_ids(user.id, parsed):
            merged[job.id] = job
    if active:
        for job in await jobs.list_active(user.id, job_types=job_type, target_id=target_id):
            merged[job.id] = job

    rows = sorted(
        merged.values(),
        key=lambda j: j.created_at.timestamp() if j.created_at else 0.0,
        reverse=True,
    )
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

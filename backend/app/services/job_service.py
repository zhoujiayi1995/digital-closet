from __future__ import annotations

from datetime import UTC, datetime
from uuid import UUID

from arq.connections import ArqRedis
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import Settings
from app.core.ids import uuid7
from app.domain.enums import JobStatus, JobType
from app.models.job import Job


class JobService:
    def __init__(self, session: AsyncSession, settings: Settings, redis: ArqRedis | None = None) -> None:
        self.session = session
        self.settings = settings
        self.redis = redis

    async def enqueue(
        self,
        *,
        user_id: UUID,
        job_type: str,
        target_type: str | None,
        target_id: UUID | None,
        payload: dict | None = None,
    ) -> Job:
        job = Job(
            id=uuid7(),
            user_id=user_id,
            job_type=job_type,
            status=JobStatus.QUEUED,
            target_type=target_type,
            target_id=target_id,
            payload=payload or {},
            max_attempts=self.settings.JOB_MAX_ATTEMPTS,
        )
        self.session.add(job)
        await self.session.flush()
        await self.session.commit()
        if self.redis is not None:
            await self.redis.enqueue_job("dispatch_job", str(job.id))
        return job

    async def find_active(self, user_id: UUID, job_type: str, target_id: UUID) -> Job | None:
        stmt = select(Job).where(
            Job.user_id == user_id,
            Job.job_type == job_type,
            Job.target_id == target_id,
            Job.status.in_([JobStatus.QUEUED, JobStatus.PROCESSING]),
        )
        return (await self.session.execute(stmt)).scalar_one_or_none()

    async def get(self, user_id: UUID, job_id: UUID) -> Job | None:
        stmt = select(Job).where(Job.id == job_id, Job.user_id == user_id)
        return (await self.session.execute(stmt)).scalar_one_or_none()

    async def list_by_ids(self, user_id: UUID, ids: list[UUID]) -> list[Job]:
        if not ids:
            return []
        stmt = select(Job).where(Job.user_id == user_id, Job.id.in_(ids))
        return list((await self.session.execute(stmt)).scalars().all())

    async def queue_meta(self, job: Job) -> tuple[int, int]:
        stmt = select(func.count()).select_from(Job).where(
            Job.job_type == job.job_type,
            Job.status.in_([JobStatus.QUEUED, JobStatus.PROCESSING]),
            Job.created_at < job.created_at,
        )
        ahead = (await self.session.execute(stmt)).scalar_one()
        avg = 10
        recent = (
            await self.session.execute(
                select(func.avg(func.extract("epoch", Job.finished_at - Job.started_at))).where(
                    Job.job_type == job.job_type,
                    Job.status == JobStatus.SUCCEEDED,
                    Job.finished_at.is_not(None),
                    Job.started_at.is_not(None),
                )
            )
        ).scalar_one()
        if recent:
            avg = max(6, int(recent))
        wait = ahead * avg if job.status == JobStatus.QUEUED else avg
        position = ahead if job.status == JobStatus.QUEUED else 0
        return position, wait

    def to_dict(self, job: Job, queue_position: int = 0, estimated_wait_seconds: int = 0) -> dict:
        return {
            "id": str(job.id),
            "job_type": job.job_type,
            "status": job.status,
            "progress": job.progress,
            "target_type": job.target_type,
            "target_id": str(job.target_id) if job.target_id else None,
            "queue_position": queue_position,
            "estimated_wait_seconds": estimated_wait_seconds,
            "result": job.result,
            "error_code": job.error_code,
            "created_at": job.created_at.isoformat().replace("+00:00", "Z") if job.created_at else None,
            "started_at": job.started_at.isoformat().replace("+00:00", "Z") if job.started_at else None,
            "finished_at": job.finished_at.isoformat().replace("+00:00", "Z") if job.finished_at else None,
        }

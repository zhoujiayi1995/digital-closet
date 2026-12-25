from __future__ import annotations

from datetime import UTC, datetime
from types import SimpleNamespace
from uuid import uuid4

import pytest

from app.api.v1.jobs import list_jobs
from app.domain.enums import JobStatus, JobType
from app.services.job_service import JobService


@pytest.mark.asyncio
async def test_list_jobs_merges_active_and_ids_without_duplicates():
    user = SimpleNamespace(id=uuid4())
    j1 = SimpleNamespace(
        id=uuid4(),
        user_id=user.id,
        job_type=JobType.SEGMENTATION,
        status=JobStatus.PROCESSING,
        progress=35,
        target_type="item",
        target_id=uuid4(),
        result=None,
        error_code=None,
        error_message=None,
        created_at=datetime(2026, 12, 24, 9, 0, 0, tzinfo=UTC),
        started_at=datetime(2026, 12, 24, 9, 0, 1, tzinfo=UTC),
        finished_at=None,
    )
    j2 = SimpleNamespace(
        id=uuid4(),
        user_id=user.id,
        job_type=JobType.AI_STYLING,
        status=JobStatus.SUCCEEDED,
        progress=100,
        target_type="suggestion",
        target_id=uuid4(),
        result={"suggestion_id": "abc", "outfits_count": 3},
        error_code=None,
        error_message=None,
        created_at=datetime(2026, 12, 24, 9, 1, 0, tzinfo=UTC),
        started_at=datetime(2026, 12, 24, 9, 1, 1, tzinfo=UTC),
        finished_at=datetime(2026, 12, 24, 9, 1, 5, tzinfo=UTC),
    )

    class _FakeJobService(JobService):
        def __init__(self):
            pass

        async def list_by_ids(self, uid, ids):
            return [j for j in (j1, j2) if j.id in ids]

        async def list_active(self, uid, *, job_types=None, target_id=None, limit=30):
            return [j1]

        async def queue_meta(self, job):
            return (0, 8) if job.status in (JobStatus.QUEUED, JobStatus.PROCESSING) else (0, 0)

    res = await list_jobs(
        ids=f"{j1.id},{j2.id},invalid-uuid",
        active=True,
        job_type=None,
        target_id=None,
        user=user,
        jobs=_FakeJobService(),
    )
    jobs = res["jobs"]
    assert len(jobs) == 2
    assert jobs[0]["id"] == str(j2.id)
    assert jobs[1]["id"] == str(j1.id)
    assert jobs[0]["estimated_wait_seconds"] == 0
    assert jobs[1]["estimated_wait_seconds"] == 8
    assert "error_message" in jobs[0]

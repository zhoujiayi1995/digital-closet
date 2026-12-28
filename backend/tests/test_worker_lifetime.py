import signal

from app.workers.main import WorkerLifetime


def test_shared_worker_drains_once_at_limit(monkeypatch):
    received = []
    monkeypatch.setattr(signal, "raise_signal", received.append)
    ctx = {"lifetime": WorkerLifetime(2)}
    dict(ctx)["lifetime"].record_completion()
    assert not received
    dict(ctx)["lifetime"].record_completion()
    dict(ctx)["lifetime"].record_completion()
    assert received == [signal.SIGTERM]

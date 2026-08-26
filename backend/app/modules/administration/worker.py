"""Background-worker façade for Administration-owned durable jobs."""

from app.modules.administration.campaigns import campaign_fanout_worker_loop

__all__ = ["campaign_fanout_worker_loop"]

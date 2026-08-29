"""Background worker entrypoints for media asset enhancement."""

from app.modules.media.media_enhancement import worker_loop as media_enhancement_worker_loop

__all__ = [
    "media_enhancement_worker_loop",
]

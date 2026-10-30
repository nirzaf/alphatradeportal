"""Explicit task transitions; task status never drives business-domain actions."""

TASK_TRANSITIONS: dict[str, frozenset[str]] = {
    "pending": frozenset({"in_progress", "blocked", "completed"}),
    "in_progress": frozenset({"blocked", "completed"}),
    "blocked": frozenset({"pending", "in_progress"}),
    "completed": frozenset({"pending"}),
}


def validate_task_transition(source: str, target: str, *, manager: bool) -> bool:
    """Return False for a no-op; reject invalid or unauthorized transitions."""
    if source not in TASK_TRANSITIONS or target not in TASK_TRANSITIONS:
        raise ValueError("INVALID_TRANSITION")
    if source == target:
        return False
    if target not in TASK_TRANSITIONS[source]:
        raise ValueError("INVALID_TRANSITION")
    if source == "completed" and not manager:
        raise PermissionError("INSUFFICIENT_PERMISSION")
    return True

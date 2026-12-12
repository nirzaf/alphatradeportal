"""Optional audit notes for actions that do not require a justification."""

from typing import Annotated

from pydantic import StringConstraints

# The empty string represents no note in non-null decision and schedule records.
# Strip before validation so omission and whitespace have the same replay identity.
OptionalActionReason = Annotated[
    str,
    StringConstraints(
        strict=True, strip_whitespace=True, max_length=500, pattern=r"^(?:[^\x00]{10,})?$"
    ),
]

"""Platform authentication primitives independent of business modules."""

from .jwt_verifier import CurrentIdentity, get_current_identity

__all__ = ["CurrentIdentity", "get_current_identity"]

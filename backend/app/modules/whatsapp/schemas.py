"""Bounded outbound Cloud API payloads constructed by channel owners."""

from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, StringConstraints

TextBody = Annotated[str, StringConstraints(min_length=1, max_length=1024)]
OpaqueId = Annotated[str, StringConstraints(pattern=r"^[A-Za-z0-9_-]{1,128}$")]


class Payload(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)


class TextMessage(Payload):
    kind: Literal["text"] = "text"
    body: Annotated[str, StringConstraints(min_length=1, max_length=4096)]


class ReplyButton(Payload):
    id: OpaqueId
    title: Annotated[str, StringConstraints(min_length=1, max_length=20)]


class ButtonsMessage(Payload):
    kind: Literal["buttons"] = "buttons"
    body: TextBody
    buttons: Annotated[tuple[ReplyButton, ...], Field(min_length=1, max_length=3)]


class ListRow(Payload):
    id: OpaqueId
    title: Annotated[str, StringConstraints(min_length=1, max_length=24)]
    description: Annotated[str, StringConstraints(max_length=72)] = ""


class ListMessage(Payload):
    kind: Literal["list"] = "list"
    body: TextBody
    button: Annotated[str, StringConstraints(min_length=1, max_length=20)]
    title: Annotated[str, StringConstraints(min_length=1, max_length=24)]
    rows: Annotated[tuple[ListRow, ...], Field(min_length=1, max_length=10)]


class ImageMessage(Payload):
    kind: Literal["image"] = "image"
    link: Annotated[str, StringConstraints(min_length=1, max_length=2048)]
    caption: Annotated[str, StringConstraints(max_length=1024)] = ""


class TemplateMessage(Payload):
    kind: Literal["template"] = "template"
    name: Annotated[str, StringConstraints(pattern=r"^[a-z0-9_]{1,128}$")]
    # The caller must pass the locale of a verified approved template.
    language: Annotated[str, StringConstraints(pattern=r"^[a-z]{2,3}(?:_[A-Z]{2})?$")]
    body_parameters: Annotated[tuple[TextBody, ...], Field(max_length=10)] = ()


class FlowMessage(Payload):
    kind: Literal["flow"] = "flow"
    body: TextBody
    token: OpaqueId
    cta: Annotated[str, StringConstraints(min_length=1, max_length=20)]


OutboundMessage = (
    TextMessage | ButtonsMessage | ListMessage | ImageMessage | TemplateMessage | FlowMessage
)

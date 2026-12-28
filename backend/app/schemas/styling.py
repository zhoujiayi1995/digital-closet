from typing import Literal, Self
from uuid import UUID

from pydantic import BaseModel, model_validator


class FeedbackIn(BaseModel):
    suggestion_outfit_id: UUID
    sentiment: Literal["like", "dislike"]
    reason_code: (
        Literal["occasion_mismatch", "color_clash", "temperature_mismatch", "item_disliked"] | None
    ) = None
    disliked_item_id: UUID | None = None

    @model_validator(mode="after")
    def check_reason(self) -> Self:
        if self.sentiment == "like" and (self.reason_code or self.disliked_item_id):
            raise ValueError("喜欢的搭配不能指定不喜欢的原因或单品")
        if self.disliked_item_id and self.reason_code not in (None, "item_disliked"):
            raise ValueError("反馈原因与单品不匹配")
        return self

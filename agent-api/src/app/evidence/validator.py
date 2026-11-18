"""Validate candidates against one exact observed invocation, never LLM claims."""
from collections.abc import Sequence

from app.agent.ports import Observation
from app.agent.schemas import Evidence
from app.evidence.builder import EvidenceBuilder


class EvidenceValidator:
    def __init__(self, builder: EvidenceBuilder | None = None) -> None:
        self.builder = builder or EvidenceBuilder()

    def validate(self, candidate: Evidence, *, call_id: str, observations: Sequence[Observation]) -> bool:
        matches = [item for item in observations if item.call_id == call_id]
        if len(matches) != 1:
            return False
        return any(
            candidate.tool == actual.tool and candidate.resource == actual.resource
            and candidate.field == actual.field and type(candidate.value) is type(actual.value)
            and candidate.value == actual.value
            for actual in self.builder.build(matches[0])
        )

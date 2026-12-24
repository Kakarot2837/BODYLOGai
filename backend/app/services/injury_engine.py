import json
from pathlib import Path
from typing import Literal

from pydantic import BaseModel, Field

InjuryBodyPart = Literal[
    "shoulder",
    "lower_back",
    "knee",
    "wrist",
    "elbow",
    "ankle",
    "neck",
    "hip",
]
InjuryStatus = Literal["active", "recovering", "resolved"]
ExerciseRiskLevel = Literal["safe", "caution", "locked"]

DATA_FILE = Path(__file__).resolve().parent.parent / "data" / "injury_protocols.json"

LOCK_PAIN_THRESHOLD = 5
RED_FLAG_PAIN_THRESHOLD = 8

MEDICAL_DISCLAIMER = (
    "Informational tracking & general mobility reference only—not a medical diagnosis "
    "or physiotherapy prescription. Consult a qualified clinician for persistent or sharp pain."
)


class RestrictedMovementRule(BaseModel):
    pattern: str
    reason: str
    safe_swap: str


class RehabDrill(BaseModel):
    name: str
    dosage: str
    focus: str


class InjuryProtocol(BaseModel):
    id: str
    body_part: InjuryBodyPart
    injury_label: str
    summary: str
    restricted_movements: list[RestrictedMovementRule]
    safe_alternatives: list[str]
    rehab_and_core_mobility: list[RehabDrill]
    return_to_training_checklist: list[str]
    red_flags: list[str]


class ProtocolsResponse(BaseModel):
    disclaimer: str
    lock_pain_threshold: int
    red_flag_pain_threshold: int
    protocols: list[InjuryProtocol]


class ActiveInjuryInput(BaseModel):
    body_part: InjuryBodyPart
    injury_label: str = ""
    pain_level: int = Field(..., ge=1, le=10)
    status: InjuryStatus = "active"
    movement_limitations: str = ""


class WorkoutExerciseInput(BaseModel):
    exercise_name: str
    swap_alternative: str = ""


class WorkoutDayInput(BaseModel):
    day_number: int = 1
    day_name: str = ""
    exercises: list[WorkoutExerciseInput]


class ExerciseSafetyResult(BaseModel):
    day_number: int
    exercise_name: str
    risk_level: ExerciseRiskLevel
    locked: bool
    matched_body_part: InjuryBodyPart | None = None
    matched_injury_label: str | None = None
    pain_level: int | None = None
    reason: str | None = None
    safe_alternative: str | None = None


class FilterWorkoutRequest(BaseModel):
    active_injuries: list[ActiveInjuryInput] = Field(default_factory=list)
    days: list[WorkoutDayInput] = Field(default_factory=list)


class FilterWorkoutResponse(BaseModel):
    disclaimer: str
    red_flag_triggered: bool
    red_flag_message: str | None = None
    red_flag_items: list[str] = Field(default_factory=list)
    results: list[ExerciseSafetyResult]
    locked_count: int
    caution_count: int


_PROTOCOLS_CACHE: list[InjuryProtocol] | None = None


def load_injury_protocols() -> list[InjuryProtocol]:
    global _PROTOCOLS_CACHE
    if _PROTOCOLS_CACHE is None:
        raw = json.loads(DATA_FILE.read_text(encoding="utf-8"))
        _PROTOCOLS_CACHE = [InjuryProtocol.model_validate(item) for item in raw]
    return _PROTOCOLS_CACHE


def get_protocols_response() -> ProtocolsResponse:
    """Return the clinician-aligned static injury protocol library."""
    return ProtocolsResponse(
        disclaimer=MEDICAL_DISCLAIMER,
        lock_pain_threshold=LOCK_PAIN_THRESHOLD,
        red_flag_pain_threshold=RED_FLAG_PAIN_THRESHOLD,
        protocols=load_injury_protocols(),
    )


def _match_protocol_for_injury(
    injury: ActiveInjuryInput,
    protocols: list[InjuryProtocol],
) -> InjuryProtocol | None:
    label_lower = injury.injury_label.lower().strip()
    for p in protocols:
        if p.body_part == injury.body_part and (
            not label_lower or label_lower in p.injury_label.lower() or p.id in label_lower
        ):
            return p
    for p in protocols:
        if p.body_part == injury.body_part:
            return p
    return None


def _evaluate_exercise_against_injuries(
    exercise_name: str,
    active_injuries: list[ActiveInjuryInput],
    protocols: list[InjuryProtocol],
) -> tuple[ExerciseRiskLevel, ActiveInjuryInput | None, str | None, str | None]:
    ex_lower = exercise_name.lower()
    highest_risk: ExerciseRiskLevel = "safe"
    matched_injury: ActiveInjuryInput | None = None
    matched_reason: str | None = None
    matched_swap: str | None = None

    for injury in active_injuries:
        if injury.status == "resolved":
            continue

        protocol = _match_protocol_for_injury(injury, protocols)
        if not protocol:
            continue

        hit_rule: RestrictedMovementRule | None = None
        for rule in protocol.restricted_movements:
            if rule.pattern.lower() in ex_lower:
                hit_rule = rule
                break

        # Also check custom user-entered movement limitations keywords (>=4 chars)
        custom_hit = False
        if not hit_rule and injury.movement_limitations.strip():
            tokens = [
                tok.strip().lower()
                for tok in injury.movement_limitations.replace(";", ",").split(",")
                if len(tok.strip()) >= 4
            ]
            for tok in tokens:
                if tok in ex_lower:
                    custom_hit = True
                    break

        if not hit_rule and not custom_hit:
            continue

        risk: ExerciseRiskLevel = (
            "locked" if injury.pain_level >= LOCK_PAIN_THRESHOLD else "caution"
        )
        # Prefer locked over caution, and higher pain level if multiple injuries match
        should_override = (
            highest_risk == "safe"
            or (highest_risk == "caution" and risk == "locked")
            or (
                risk == highest_risk
                and matched_injury is not None
                and injury.pain_level > matched_injury.pain_level
            )
        )
        if should_override:
            highest_risk = risk
            matched_injury = injury
            if hit_rule:
                matched_reason = hit_rule.reason
                matched_swap = hit_rule.safe_swap
            else:
                matched_reason = (
                    f"Matches your logged limitation ({injury.movement_limitations.strip()})."
                )
                matched_swap = (
                    protocol.safe_alternatives[0]
                    if protocol.safe_alternatives
                    else "Pain-free controlled alternative"
                )

    return highest_risk, matched_injury, matched_reason, matched_swap


def filter_workout_for_injuries(payload: FilterWorkoutRequest) -> FilterWorkoutResponse:
    """Deterministically flag or lock restricted exercises based on active injuries."""
    protocols = load_injury_protocols()
    non_resolved = [inj for inj in payload.active_injuries if inj.status != "resolved"]

    red_flag_items: list[str] = []
    red_flag_triggered = False
    for inj in non_resolved:
        if inj.pain_level >= RED_FLAG_PAIN_THRESHOLD:
            red_flag_triggered = True
            proto = _match_protocol_for_injury(inj, protocols)
            if proto:
                for rf in proto.red_flags:
                    if rf not in red_flag_items:
                        red_flag_items.append(rf)

    red_flag_message = (
        "Pain reported at 8+/10. Pause loading this joint and see a doctor or physiotherapist before resuming heavy training."
        if red_flag_triggered
        else None
    )

    results: list[ExerciseSafetyResult] = []
    locked_count = 0
    caution_count = 0

    for day in payload.days:
        for ex in day.exercises:
            risk, inj, reason, safe_swap = _evaluate_exercise_against_injuries(
                ex.exercise_name, non_resolved, protocols
            )
            is_locked = risk == "locked"
            if is_locked:
                locked_count += 1
            elif risk == "caution":
                caution_count += 1

            results.append(
                ExerciseSafetyResult(
                    day_number=day.day_number,
                    exercise_name=ex.exercise_name,
                    risk_level=risk,
                    locked=is_locked,
                    matched_body_part=inj.body_part if inj else None,
                    matched_injury_label=(
                        (inj.injury_label or inj.body_part.replace("_", " ").title())
                        if inj
                        else None
                    ),
                    pain_level=inj.pain_level if inj else None,
                    reason=reason,
                    safe_alternative=safe_swap or (ex.swap_alternative or None),
                )
            )

    return FilterWorkoutResponse(
        disclaimer=MEDICAL_DISCLAIMER,
        red_flag_triggered=red_flag_triggered,
        red_flag_message=red_flag_message,
        red_flag_items=red_flag_items,
        results=results,
        locked_count=locked_count,
        caution_count=caution_count,
    )


def build_injury_prompt_constraints(active_injuries: list[ActiveInjuryInput]) -> str:
    """Summarize deterministic injury restrictions for workout generation prompt."""
    non_resolved = [inj for inj in active_injuries if inj.status != "resolved"]
    if not non_resolved:
        return ""

    protocols = load_injury_protocols()
    lines: list[str] = ["ACTIVE INJURY CONSTRAINTS (STRICTLY AVOID RESTRICTED MOVEMENTS):"]
    for inj in non_resolved:
        proto = _match_protocol_for_injury(inj, protocols)
        if not proto:
            continue
        avoid = ", ".join(r.pattern for r in proto.restricted_movements[:6])
        prefer = ", ".join(proto.safe_alternatives[:3])
        lines.append(
            f"- {inj.body_part} ({inj.injury_label or proto.injury_label}, pain {inj.pain_level}/10): "
            f"AVOID [{avoid}]; PREFER [{prefer}]."
        )
    return "\n".join(lines)

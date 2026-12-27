"""경로를 음성 안내 문장으로 바꾼다.

횡단을 지시하거나 안전을 보장하는 말은 만들지 않는다. 모든 문장은 check_text 를 거친다.
"""
import math
import re

LEAD_M = 10.0
HAZARD, CROSSING, DIRECTION, INFO = 1, 2, 3, 4   # 숫자가 작을수록 먼저 읽는다
NEAR_M = 0.5
TURN_JOIN_M = 6.0

FORBIDDEN = [re.compile(p) for p in (
    r"건너\s*(세요|십시오|시면|가세요|도\s*(됩|돼|좋))", r"건널\s*수\s*있", r"횡단(하세요|하십시오|해도)",
    r"안전\s*(합니다|해요|하니|한\s*(길|경로|구간))", r"(초록|녹색|파란)\s*불", r"지금\s*(건너|출발하세요)",
    r"점자\s*블록이\s*없",
)]

DISCLAIMER = "연구용 데모이며 실제 보행에 사용하지 마세요."
ACOUSTIC_UNKNOWN = "음향신호기 정보는 확인되지 않았습니다."


def check_text(text):
    for p in FORBIDDEN:
        if p.search(text):
            raise ValueError(f"금지 표현이 있는 안내 문장: {text}")
    return text


def meters(v):
    return f"{max(1, math.floor(v + 0.5))}미터"


def acoustic_text(crossing):
    """음향신호기·버튼 안내 자리. 지금은 데이터가 없어 항상 미확인으로 안내한다."""
    info = crossing.get("acoustic_signal")
    if not info:
        return ACOUSTIC_UNKNOWN
    text = "음향신호기가 있는 것으로 등록되어 있습니다."
    if info.get("button") and info.get("location"):
        text += f" 버튼 위치는 {info['location']}입니다."
    return text


def summary_text(route, snap=None):
    parts = [f"출발 전 안내입니다. 전체 {meters(route['length_m'])}이고, 점자블록 자료가 있는 구간은 "
             f"{math.floor(route['coverage'] * 100 + 0.5)}퍼센트입니다."]
    n = route["crossing_count"]
    parts.append(f"횡단보도는 {n}곳입니다." if n else "경로에 등록된 횡단보도는 0곳입니다.")
    if route["road_m"]:
        parts.append(f"차도와 섞인 구간이 {meters(route['road_m'])} 있습니다.")
    for key, label in (("start", "출발"), ("end", "도착")):
        if snap and snap[key]["distance_m"] >= 1:
            parts.append(f"고른 {label} 지점은 안내 경로에서 약 {meters(snap[key]['distance_m'])} 떨어져 있습니다.")
    return " ".join(parts)


def _turn_word(angle):
    side = "오른쪽" if angle > 0 else "왼쪽"
    a = abs(angle)
    return "뒤쪽" if a > 150 else side if a >= 60 else f"비스듬히 {side}"


def _turns(route):
    """(위치, 안내 문장, 방향, 횡단보도 시작점 여부) 목록. 가까이 붙은 꺾임은 하나로 합친다."""
    pts, cum = route["points_m"], route["cumulative_m"]
    starts = [c["start_m"] for c in route["crossings"]]
    at_crossing = lambda m: any(abs(m - s) < NEAR_M for s in starts)
    groups = []
    for i in range(1, len(pts) - 1):
        h = [math.degrees(math.atan2(q[0] - p[0], q[1] - p[1])) for p, q in ((pts[i-1], pts[i]), (pts[i], pts[i+1]))]
        angle, m = (h[1] - h[0] + 180) % 360 - 180, cum[i]
        if abs(angle) < 20:
            continue
        own = at_crossing(m)
        if groups and not own and not groups[-1]["own"] and m - groups[-1]["last"] <= TURN_JOIN_M \
                and not any(groups[-1]["last"] < s < m for s in starts):
            groups[-1]["angles"].append(angle)
            groups[-1]["last"] = m
        else:
            groups.append({"at": m, "last": m, "own": own, "angles": [angle]})
    out = []
    for g in groups:
        net = sum(g["angles"])
        if abs(net) >= 30:
            text = f"경로가 {_turn_word(net)}으로 꺾입니다."
        elif max(map(abs, g["angles"])) >= 45:
            text = "경로가 짧게 꺾였다가 원래 방향으로 이어집니다."
        else:
            continue
        out.append((g["at"], text, _turn_word(net), g["own"]))
    return out


def build(route, snap=None):
    """안내 문장 목록. trigger_m 에서 읽기 시작하고, target_m 은 안내 대상의 위치다."""
    total, events = route["length_m"], []

    def add(kind, priority, target, make, trigger=None):
        trigger = max(0.0, target - LEAD_M) if trigger is None else trigger
        ahead = target - trigger
        where = f"약 {meters(ahead)} 앞" if ahead >= 1 else "바로 앞"
        events.append({"type": kind, "priority": priority, "trigger_m": round(trigger, 1),
                       "target_m": round(target, 1), "text": check_text(make(where))})

    turns = _turns(route)
    gap_at = lambda m: next((g for g in route["gaps"] if abs(g["start_m"] - m) < NEAR_M), None)
    told = []

    def gap_note(m):
        """같은 자리에서 자료가 끊기면 따로 읽지 않고 한 문장으로 붙인다."""
        g = gap_at(m)
        if not g:
            return ""
        told.append(g)
        return f" 여기서부터 약 {meters(g['length_m'])}는 점자블록 자료가 없는 구간입니다."

    for r in route["roads"]:
        note = gap_note(r["start_m"])
        names = ", ".join(r["unmarked_roads"])
        extra = (f" 이 구간은 {names}와 만나지만 횡단보도 자료가 없습니다." if names else "")
        add("road", HAZARD, r["start_m"], lambda w: (
            f"위험 알림입니다. {w}부터 약 {meters(r['length_m'])}는 차도와 섞인 구간입니다.{extra}"
            f" 차량과 주변을 직접 확인해 주세요.{note}"))
    for c in route["crossings"]:
        note = gap_note(c["start_m"])
        turn = next((t[2] for t in turns if t[3] and abs(t[0] - c["start_m"]) < NEAR_M), None)
        add("crossing", CROSSING, c["start_m"], lambda w: (
            f"{w}{f', {turn} 방향' if turn else ''}에 횡단보도가 있습니다. 길이는 약 {meters(c['length_m'])}입니다."
            f" 신호와 주변을 직접 확인해 주세요. {acoustic_text(c)}{note}"))
    previous = 0.0
    for at, text, _, own in turns:
        if not own:
            # 앞선 꺾임을 지난 뒤에 읽어야 어느 쪽 안내인지 헷갈리지 않는다
            add("turn", DIRECTION, at, lambda w: f"{w}에서 {text}",
                trigger=max(0.0, previous, at - LEAD_M))
        previous = at
    for g in route["gaps"]:
        if g not in told:
            if g["start_m"] < NEAR_M:
                add("gap", INFO, 0.0, lambda w: f"여기서부터 약 {meters(g['length_m'])}는 점자블록 자료가 없는 구간입니다.", 0.0)
            else:
                add("gap", INFO, g["start_m"], lambda w: f"{w}부터 약 {meters(g['length_m'])}는 점자블록 자료가 없는 구간입니다.")
        if g["end_m"] < total - NEAR_M:
            add("resume", INFO, g["end_m"], lambda w: "점자블록 자료가 있는 구간이 다시 이어집니다.", g["end_m"])
    events.sort(key=lambda e: (e["trigger_m"], e["priority"], e["target_m"]))
    first = {"type": "summary", "priority": 0, "trigger_m": 0.0, "target_m": 0.0, "text": check_text(summary_text(route, snap))}
    last = {"type": "arrive", "priority": INFO, "trigger_m": total, "target_m": total,
            "text": check_text("도착 지점입니다. 모의 보행 안내를 마칩니다.")}
    return [{"id": i, **e} for i, e in enumerate([first, *events, last])]

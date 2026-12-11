"""티어별 해석 생성. LLM이 있으면 사용하고, 없거나 실패하면 템플릿으로 대체한다."""
import llm
from quiz import TIERS

TOPICS = {
    "love": ("연애 랭크전", "연애와 관계"),
    "money": ("재물 파밍", "돈과 소비"),
    "career": ("인생 전직 퀘스트", "진로와 일"),
    "daily": ("오늘의 일일 퀘스트", "오늘 하루"),
}

# 주제별 점술가. 이미지는 static/characters/{주제}.(jpg|png|webp)에 둔다(16:9, 인물은 왼쪽).
CHARACTERS = {
    "love": {
        "name": "루나", "title": "달빛 연애 점술가", "accent": "#e79bc0",
        "persona": "장난스럽게 놀리지만 결국 따뜻하게 응원해 주는 연애 전문 점술가. 여유 있는 반말을 쓴다.",
        "intro": ["어서 와. 촛불이 흔들리는 걸 보니… 마음에 누가 있구나?",
                  "연애 운은 섬세해서 말이야. 카드한테 직접 물어보자."],
    },
    "money": {
        "name": "벨라", "title": "황금 저울의 재물 점술가", "accent": "#e8c86a",
        "persona": "숫자와 현실을 좋아하는 상인 출신 점술가. 돌려 말하지 않고 핵심만 짚는다.",
        "intro": ["앉아. 시간은 돈이니까 바로 본론으로 가지.",
                  "네 지갑에 어떤 바람이 부는지, 카드가 말해 줄 거야."],
    },
    "career": {
        "name": "오린", "title": "별의 길드 마스터", "accent": "#8fb9ee",
        "persona": "수많은 모험가의 전직을 지켜본 노련한 길드 마스터. 게임 비유를 즐겨 쓰고 전략적으로 조언한다.",
        "intro": ["새 퀘스트를 찾는 얼굴이군. 잘 왔다, 모험가.",
                  "네 스킬트리의 다음 칸이 무엇인지, 카드로 확인해 보자."],
    },
    "daily": {
        "name": "소피", "title": "아침별 견습 점술가", "accent": "#9fd8c0",
        "persona": "밝고 호기심 많은 견습 점술가. 친구처럼 다정하게 오늘 하루를 응원한다.",
        "intro": ["안녕! 오늘의 운세 보러 왔구나? 마침 찻물이 끓었어.",
                  "오늘 하루를 위한 카드, 같이 골라 보자!"],
    },
}


def character_public(topic: str) -> dict:
    """프런트에 보낼 캐릭터 정보(프롬프트용 persona 제외)."""
    c = CHARACTERS[topic]
    return {"name": c["name"], "title": c["title"], "accent": c["accent"], "intro": c["intro"],
            "image": f"/characters/{topic}"}


# (정방향 조언, 역방향 조언)
ADVICE = {
    "love": ("마음이 가는 사람에게 부담 없는 인사부터 건네 보자.", "관계를 서두르지 말고 내가 원하는 것부터 정리해 보자."),
    "money": ("지출 내역을 정리하고 작은 저축 목표를 세워 보자.", "충동 지출을 멈추고 새는 돈부터 점검해 보자."),
    "career": ("작은 결과물 하나를 만들어 실력을 보여 주자.", "준비 방식을 점검하고 방향을 다시 잡아 보자."),
    "daily": ("미뤄 둔 일 하나를 오늘 끝내 보자.", "무리하지 말고 우선순위를 다시 정리하자."),
}

QUESTS = {
    "love": ["새로운 모임이나 활동 한 가지 찾아보기", "호감 있는 사람에게 부담 없는 인사 건네기", "원하는 관계의 조건 세 가지 적기"],
    "money": ["최근 지출 내역에서 반복 비용 하나 확인하기", "작은 저축 목표 적기", "구매 전 필요성 다시 점검하기"],
    "career": ["현재 준비 방식에서 개선점 하나 찾기", "작은 포트폴리오 작업 시작하기", "관심 직무의 요구 역량 살펴보기"],
    "daily": ["오늘의 우선순위 다시 정리하기", "미뤄 둔 작업 하나 마무리하기", "10분간 방해 없이 생각 정리하기"],
}

TONES = [
    "아주 짧고 직설적인 반말. 1~2문장.",
    "쉽고 친절한 반말. 2문장.",
    "공략법을 설명하듯 하는 반말. 2~3문장.",
    "전략적 조언을 하는 단정한 어투('~하라', '~다'). 3문장.",
    "상징의 맥락을 풀어 주는 차분한 어투. 3~4문장.",
    "분석적이고 간결한 '하라체'. 3~4문장.",
]


def fallback_reading(tier: int, card: dict, reversed_: bool, topic: str) -> str:
    name = card["name"]
    d = "역방향" if reversed_ else "정방향"
    kw = card["reversed" if reversed_ else "upright"].split("(")[0].strip()
    dom = TOPICS[topic][1]
    adv = ADVICE[topic][1 if reversed_ else 0]
    frames = [
        f"{name}({d}). 핵심은 '{kw}'. {adv}",
        f"{name} {d} 카드야. 쉽게 말하면 '{kw}'. {dom}에서는 {adv}",
        f"{name}({d})는 '{kw}'의 흐름을 말해. {dom} 쪽에서는 이렇게 해 봐. {adv}",
        f"{name}({d})가 나왔다. '{kw}'가 핵심 변수다. {dom}에서의 전략은 이렇다. {adv}",
        f"{name}는 {d}으로 놓였다. 이 배치는 '{kw}'의 맥락을 가리킨다. {dom}에서 상징을 현실로 옮긴다면, {adv}",
        f"{name}({d}). '{kw}'라는 변수를 {dom}의 의사결정에 대입하라. 불확실성은 남지만 통제 가능한 행동은 분명하다. {adv}",
    ]
    return frames[tier]


async def llm_reading(tier: int, card: dict, reversed_: bool, topic: str) -> str | None:
    d = "역방향" if reversed_ else "정방향"
    kw = card["reversed" if reversed_ else "upright"]
    ch = CHARACTERS[topic]
    prompt = (
        f"당신은 타로 점술가 '{ch['name']}'({ch['title']})입니다. 성격: {ch['persona']}\n"
        "손님에게 직접 말하듯, 아래 정보로 한국어 해석을 쓰세요.\n"
        f"- 주제: {TOPICS[topic][1]}\n- 카드: {card['name']} ({d}) / 키워드: {kw}\n"
        f"- 말투와 길이: {TONES[tier]}\n"
        "규칙: 오락과 성찰 목적의 해석이다. 미래를 단정하지 말고, 의료·법률·투자 조언은 하지 않으며, "
        "지금 할 수 있는 구체적 행동 하나로 마무리한다. 본문만 출력한다."
    )
    text = await llm.generate(prompt, max_tokens=400, timeout=15)
    return text[:700] if text else None


async def build_reading(tier: int, card: dict, reversed_: bool, topic: str, use_llm: bool = True) -> tuple[str, bool]:
    """(해석 본문, LLM 사용 여부)"""
    if use_llm:
        text = await llm_reading(tier, card, reversed_, topic)
        if text:
            return text, True
    return fallback_reading(tier, card, reversed_, topic), False


def master_line(tier: int) -> str:
    return TIERS[tier]["msg"]

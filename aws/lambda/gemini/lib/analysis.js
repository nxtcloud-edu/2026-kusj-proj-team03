// 공통 해석 규격: 프롬프트 생성, AI 응답 파싱, 결과 정규화.
// Python(bedrock/lambda_function.py)에도 같은 규칙이 구현되어 있다. 규격은 lambda/shared/ 에 있다.
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));

/** ZIP 안에서는 ./shared, 저장소에서 바로 실행할 때는 ../../shared 에 있다. */
function loadShared(name) {
  for (const p of [join(here, '..', 'shared', name), join(here, '..', '..', 'shared', name)]) {
    if (existsSync(p)) return readFileSync(p, 'utf8');
  }
  throw new Error(`${name}를 찾을 수 없습니다.`);
}

const PROMPT_TEMPLATE = loadShared('reading-prompt.txt');
const DATA = JSON.parse(loadShared('tarot-prompt-data.json'));

const clean = (v, max = 200) => String(v ?? '').replace(/[<>]/g, '').slice(0, max); // 태그로 프롬프트 구조를 깨지 못하게 한다

/** DB의 readings 행으로 프롬프트를 만든다. */
export function buildPrompt(r) {
  if (r.topic === 'classic') {
    const values = { NAME: '루나', TITLE: '클래식 타로', PERSONA: '차분하고 다정한 해설자',
      TONE: '위치별 의미를 이어서 5~8문장으로 설명하세요.',
      DOMAIN: '질문 ' + clean(r.question, 300), CARD: clean(r.base_reading, 1200),
      DIRECTION: '각 카드의 표시를 따름', KEYWORDS: '카드별 키워드 참고' };
    return PROMPT_TEMPLATE.replace(/\{\{(\w+)\}\}/g, (_, k) => values[k] ?? '');
  }
  const ch = DATA.characters[r.topic];
  const topic = DATA.topics[r.topic];
  if (!ch || !topic) throw new Error(`알 수 없는 주제입니다: ${clean(r.topic, 20)}`);
  const values = {
    NAME: ch.name,
    TITLE: ch.title,
    PERSONA: ch.persona,
    TONE: DATA.tones[Number(r.tier)] ?? DATA.tones[0],
    DOMAIN: topic.domain,
    CARD: clean(r.card_name, 64),
    DIRECTION: r.reversed ? '역방향' : '정방향',
    KEYWORDS: clean(r.card_keywords, 255),
  };
  return PROMPT_TEMPLATE.replace(/\{\{(\w+)\}\}/g, (_, k) => values[k] ?? '');
}

/** 모델 출력 텍스트에서 JSON 객체를 꺼낸다. 코드 블록이나 앞뒤 설명이 붙어 있어도 처리한다. */
export function parseAiJson(text) {
  if (typeof text !== 'string' || !text.trim()) throw new Error('AI 응답이 비어 있습니다.');
  let s = text.trim().replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '');
  const start = s.indexOf('{');
  const end = s.lastIndexOf('}');
  if (start === -1 || end <= start) throw new Error('AI 응답에서 JSON을 찾지 못했습니다.');
  s = s.slice(start, end + 1);
  try {
    return JSON.parse(s);
  } catch {
    throw new Error('AI 응답 JSON 파싱에 실패했습니다.');
  }
}

const str = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : v == null ? '' : String(v).slice(0, max));

/** 어떤 모델이든 같은 모양(version 1)으로 맞춘다. */
export function normalizeReading(raw, model) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('AI 응답이 JSON 객체가 아닙니다.');
  const kw = Array.isArray(raw.keywords) ? raw.keywords : typeof raw.keywords === 'string' && raw.keywords ? [raw.keywords] : [];
  const out = {
    version: 1,
    reading: str(raw.reading ?? raw.interpretation, 2000),
    advice: str(raw.advice, 400),
    keywords: kw.map((k) => str(k, 40)).filter(Boolean).slice(0, 5),
    model: str(model, 100),
  };
  if (!out.reading) throw new Error('AI 응답에 해석 내용이 없습니다.');
  return out;
}

/** AWS 키나 API Key 형태의 문자열이 오류 메시지로 DB에 저장되지 않게 가리고 길이를 자른다. */
export function safeErrorMessage(err) {
  // 예외 원문에는 질문, 계정 정보, 요청 헤더가 포함될 수 있다.
  const msg = String(err?.message || '');
  if (process.env.MOCK_AI === 'true' && msg.startsWith('Mock AI 실패')) return 'Mock AI 실패';
  if (msg === '세션이 만료되었습니다.') return msg;
  if (err?.status === 429 || /quota|resource_exhausted|throttl/i.test(msg)) return 'AI 요청 한도에 도달했습니다. 잠시 후 다시 시도하세요.';
  if ([401,403].includes(err?.status)) return 'AI 서비스 인증 또는 접근 권한을 확인하세요.';
  if (/timeout|timed out|abort/i.test(msg + err?.name)) return 'AI 응답 시간이 초과되었습니다.';
  if (msg.startsWith('AI 응답')) return 'AI가 올바른 형식의 결과를 보내지 않았습니다.';
  return 'AI 해석을 완료하지 못했습니다. 잠시 후 다시 시도하세요.';
}

/**
 * 키 없이 개발할 때 쓰는 가짜 해석. MOCK_FAIL_TOPIC 환경변수가 리딩 주제와 같으면 실패를 흉내 낸다.
 */
export function mockReading(r, model = 'mock') {
  if (process.env.MOCK_FAIL_TOPIC && process.env.MOCK_FAIL_TOPIC === r.topic) throw new Error(`Mock AI 실패(MOCK_FAIL_TOPIC=${r.topic})`);
  if (r.topic === 'classic') return normalizeReading({reading: '(Mock 해석) ' + r.base_reading, advice: '지금 할 수 있는 일을 적어 보세요.', keywords: ['성찰']}, model);
  const dir = r.reversed ? '역방향' : '정방향';
  const kw = String(r.card_keywords).split('(')[0].trim();
  return normalizeReading(
    {
      reading: `(Mock 해석) ${r.card_name} ${dir}. 핵심은 '${kw}'입니다. 로컬 테스트 모드(MOCK_AI=true)에서 만든 결과이며 실제 AI 해석이 아닙니다.`,
      advice: '오늘 미뤄 둔 일 하나를 끝내 보세요.',
      keywords: kw.split(',').map((s) => s.trim()).filter(Boolean).slice(0, 3),
    },
    model,
  );
}

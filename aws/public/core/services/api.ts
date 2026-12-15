import type { Reading, Topic, QuizQuestion, QuizAnswer, DrawInfo } from '../types.ts';
import { DECK, DRAW_COUNT, GRACE_MS, LIMIT_MS, QUESTIONS, TIERS, TOPICS, cardKeywords, characterPublic,
  fallbackReading, isTopic, masterLine, questFor, tierIndex } from '../rules.js';

export class ApiError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

function random(n: number) {
  const size = 2 ** 32, top = size - size % n;
  const value = new Uint32Array(1);
  do { crypto.getRandomValues(value); } while (value[0]! >= top);
  return value[0]! % n;
}
function shuffled<T>(items: T[]) {
  const a = [...items];
  for (let i = a.length - 1; i > 0; --i) {
    const k = random(i + 1);
    [a[k], a[i]] = [a[i]!, a[k]!];
  }
  return a;
}
function drawCards(count: number) {
  return shuffled(DECK).slice(0, count).map(card => {
    const reversed = Boolean(random(2));
    return { id:card.id, name:card.name, symbol:card.symbol, reversed, keywords:cardKeywords(card,reversed) };
  });
}
function result(topic: Topic, score: number, id: number, reversed: boolean): Reading {
  const rank=tierIndex(score), tier=TIERS[rank]!, card=DECK[id]!;
  const now=new Date().toISOString();
  return {
    share_id:[topic,score,id,Number(reversed)].join('/'),
    topic, topic_name:TOPICS[topic].name, tier:{index:rank,name:tier.name,title:tier.title},score,
    card:{id,name:card.name,reversed,keywords:cardKeywords(card,reversed)},
    base_reading:fallbackReading(rank,card,reversed,topic),master:masterLine(rank),quest:questFor(topic,id),
    created_at:now,updated_at:now,ai_status:'idle',ai_type:null,ai_result:null,request_id:null,error_message:null
  };
}
export function decodeResult(hash: string):Reading | null {
  const m=/^#r\/(love|money|career|daily)\/(10|[0-9])\/([0-9]|[1-7][0-9])\/([01])$/.exec(hash);
  if(!m || !isTopic(m[1]) || !DECK[+m[3]!]) return null;
  return result(m[1],+m[2]!,+m[3]!,m[4]==='1');
}

export type ClassicCard = Reading['card'] & {position:string;symbol:string};
export function classicMeaning(c:ClassicCard) {
  const theme=c.keywords.split('(')[0]!.trim();
  const lines:Record<string,string>={
    '오늘의 카드':'오늘 해 볼 작은 행동 하나를 정해 보세요.',
    '과거':'비슷한 마음이 든 적이 있었나요? 그때 어떤 선택이 도움이 됐는지 떠올려 보세요.',
    '현재':'지금 당장 바꿀 수 있는 것과 기다려야 하는 것을 나눠 보세요.',
    '미래':'원하는 방향으로 한 걸음 나아가려면 무엇을 준비하면 좋을까요?',
  };
  const line=c.reversed?'지금은 잠시 멈춰 ‘'+theme+'’의 신호를 살펴볼 때예요.':'이 카드의 중심에는 ‘'+theme+'’이 있어요.';
  return line+' '+lines[c.position];
}

function newSession() {
  const questions=QUESTIONS.map(q=>{
    const order=shuffled(q.choices.map((_,n)=>n));
    return {...q,choices:order.map(n=>q.choices[n]!),answer:order.indexOf(q.answer)};
  });
  return {sid:Array.from(crypto.getRandomValues(new Uint8Array(12))).join('-'),questions,started:performance.now(),
    i:0,answered:false,done:false,score:0,deal:null as {topic:Topic;cards:ReturnType<typeof drawCards>}|null};
}
let active:ReturnType<typeof newSession>|undefined;
function session(sid:string){
  if(!active||sid!==active.sid) throw new ApiError(410,'배치고사를 다시 시작해 주세요.');
  return active;
}
function question(s:ReturnType<typeof newSession>):QuizQuestion{
  const {q,choices}=s.questions[s.i]!;
  s.started=performance.now();
  return {q,choices,limit_ms:LIMIT_MS,i:s.i,total:s.questions.length};
}
export const api={
  async quizStart(){active=newSession();return {sid:active.sid,...question(active)};},
  async quizAnswer(sid:string, choice:number|null):Promise<QuizAnswer>{
    const s=session(sid);
    if(s.done||s.answered)throw new ApiError(409,'이미 답한 문제예요.');
    const q=s.questions[s.i]!;
    const timed_out=choice===null||performance.now()-s.started>LIMIT_MS+GRACE_MS;
    const correct=!timed_out&&choice===q.answer;
    if(correct) s.score++;
    s.answered=true;
    s.done=s.i===s.questions.length-1;
    const out:QuizAnswer={answer:q.answer,explain:q.explain,correct,timed_out,done:s.done};
    if(s.done){
      const tier=tierIndex(s.score),r=TIERS[tier]!;
      out.result={score:s.score,tier,name:r.name,title:r.title,msg:r.msg};
    }
    return out;
  },
  async quizNext(sid:string) {
    const s=session(sid);
    if(!s.answered||s.done)throw new ApiError(409,'문제를 먼저 풀어 주세요.');
    s.i++;s.answered=false;
    return question(s);
  },
  async draw(sid:string,topic:Topic):Promise<DrawInfo>{
    const s=session(sid);
    if(!s.done||!isTopic(topic))throw new ApiError(409,'티어를 먼저 확인해 주세요.');
    s.deal={topic,cards:drawCards(DRAW_COUNT)};
    return {count:DRAW_COUNT,topic,topic_name:TOPICS[topic].name,character:characterPublic(topic)};
  },
  async pick(sid:string,n:number) {
    const s=session(sid),deal=s.deal;
    if(!deal||!Number.isInteger(n)||!deal.cards[n]) throw new ApiError(409,'카드를 다시 펼쳐 주세요.');
    const c=deal.cards[n]!;
    s.deal=null;
    return result(deal.topic,s.score,c.id,c.reversed);
  },
  async classic(mode:'one'|'three'):Promise<ClassicCard[]> {
    const labels=mode==='one'?['오늘의 카드']:['과거','현재','미래'];
    return drawCards(labels.length).map((card,n)=>({...card,position:labels[n]!}));
  }
};

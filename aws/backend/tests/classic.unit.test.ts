import { describe, it, expect, vi, afterEach } from 'vitest';
import { classicInput, drawClassic } from '../src/services/classic.js';
import { TarotService } from '../src/services/tarotService.js';
import { loadConfig } from '../src/config.js';
import { DECK } from '../src/tarot.js';
import { FakeInvoker } from './helpers.js';

afterEach(()=>vi.unstubAllEnvs());
describe('클래식 타로', () => {
  it('한 장, 세 장과 중복 없는 추첨', () => {
    expect(drawClassic('one')[0]?.position).toBe('오늘의 카드');
    for(let i=0;i<50;i++) {
      const cards=drawClassic('three');
      expect(new Set(cards.map(c=>c.id)).size).toBe(3);
      expect(cards.map(c=>c.position)).toEqual(['과거','현재','미래']);
    }
  });
  it('입력 검증과 서버 카드 원문 복구', () => {
    const c={id:0,reversed:false,name:'이름 변경',keywords:'조작'};
    expect(classicInput({cards:[c]}).cards[0]?.name).toBe(DECK[0]!.name);
    for(const v of [{cards:[c,c,c]}, {cards:[c,c]}, {cards:[{...c,id:78}]}, {cards:[c],question:'x'.repeat(301)}])
      expect(()=>classicInput(v)).toThrow();
    expect(()=>drawClassic('invalid')).toThrow();
  });
  it('미인증 Function URL이 운영 환경에서 거부된다',()=>{
    vi.stubEnv('NODE_ENV','production'); vi.stubEnv('LAMBDA_INVOKE_MODE','url'); vi.stubEnv('LAMBDA_URL_AUTH','none');
    expect(()=>loadConfig()).toThrow(/IAM/);
  });
  it('질문과 세션을 비공개로 유지하고 만료 후 요청을 거부한다',async()=>{
    let live=true;
    const row={id:1,topic:'classic',session_id:'mysid',share_id:'abcde123',card_id:0,tier:0,ai_status:'idle'};
    const db={create:vi.fn(async()=>row),getByShareId:async()=>row,markPending:async()=>'ok'};
    const sessions={create:vi.fn(async()=>'mysid'),isLive:async()=>live};
    const jobs=new FakeInvoker();
    const service=new TarotService(db as any,sessions as any,jobs,{staleSeconds:120,sessionTtlSeconds:3600});
    const {reading}=await service.createClassic({cards:drawClassic(),question:'private question'});
    expect(JSON.stringify(reading)).not.toContain('private question');
    await expect(service.getReading('abcde123')).rejects.toMatchObject({status:403});
    await expect(service.status('abcde123','wrong')).rejects.toMatchObject({status:403});
    expect((await service.getReading('abcde123','mysid')).topic).toBe('classic');
    await service.requestAnalysis('nova',{shareId:'abcde123',sid:'mysid'});
    expect(jobs.jobs[0]?.aiType).toBe('nova');
    live=false;
    await expect(service.requestAnalysis('gemini',{shareId:'abcde123',sid:'mysid'})).rejects.toMatchObject({status:410});
    expect(jobs.jobs).toHaveLength(1);
  });
});

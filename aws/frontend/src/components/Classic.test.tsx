import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { afterEach, it, expect, vi } from 'vitest';
import { Classic } from './Classic';
import { api } from '../services/api';
import type { Reading } from '../types';

afterEach(()=>vi.restoreAllMocks());
it('클래식 한 장과 질문 저장, 비공개 상태 확인, AI 완료 후 다시 뽑기',async()=>{
  const card={position:'오늘의 카드',id:0,name:'바보',symbol:'★',keywords:'출발',reversed:false};
  const reading={topic:'classic',share_id:'abcd1234',ai_status:'idle'} as Reading;
  const draw=vi.spyOn(api,'classic').mockResolvedValue([card]);
  const save=vi.spyOn(api,'saveClassic').mockResolvedValue({sid:'mysid',reading});
  vi.spyOn(api,'requestAnalysis').mockResolvedValue({ai_status:'pending',share_id:'abcd1234',request_id:'xx',ai_type:'gemini',status_url:'/status'});
  const poll=vi.spyOn(api,'getStatus').mockResolvedValue({share_id:'abcd1234',request_id:'xx',ai_type:'gemini',ai_status:'completed',ai_result:{version:1,reading:'완료된 리딩',advice:'메모',keywords:[],model:'test'},updated_at:'',error_message:null});
  render(<Classic/>);
  fireEvent.click(screen.getByText('한 장 · 오늘'));
  fireEvent.change(screen.getByRole('textbox'),{target:{value:'진로는?'}});
  fireEvent.click(screen.getByText('카드 뽑기'));
  await screen.findByText('바보');
  expect(draw).toHaveBeenCalledWith('one');
  expect(save).toHaveBeenCalledWith([card],'진로는?');
  fireEvent.click(await screen.findByRole('button',{name:/Gemini.*해석/}));
  await waitFor(()=>expect(screen.getByText('완료된 리딩')).toBeVisible());
  expect(poll).toHaveBeenCalledWith('abcd1234','mysid');
  fireEvent.click(screen.getByText('다시 뽑기'));
  expect(screen.getByText('카드 뽑기')).toBeVisible();
});

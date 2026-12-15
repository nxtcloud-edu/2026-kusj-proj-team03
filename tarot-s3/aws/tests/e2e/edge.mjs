import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
const tf=readFileSync('infrastructure/terraform/frontend.tf','utf8');
const script=tf.match(/(function handler\(event\) \{[\s\S]*?return req;\s*\})/);
assert.ok(script);
const handler=runInNewContext(script[1]+'\nhandler',Object.create(null),{timeout:1000});
for(const [uri,expected] of [
  ['/','/about.html'],['/play','/index.html'],['/classic','/index.html'],
  ['/r/abcd1234','/index.html'],['/static/common.js','/static/common.js'],
  ...Array.from({length:78},(_,i)=>['/cards/'+i,'/cards/'+i+'.jpg']),
  ...['love','career','money','daily'].map(t=>['/characters/'+t,'/characters/'+t+'.jpg'])
]){
  const result=handler({request:{uri}});
  assert.equal(result.uri, expected);
  assert.ok(existsSync('frontend/dist'+result.uri),uri);
}
assert.ok(tf.includes('"/api/*"'));
assert.ok(tf.includes('local.cache_disabled'));
const html=readFileSync('frontend/dist/about.html','utf8');
for(const m of html.matchAll(/(?:href|src)="(\/[^"]+)"/g)){
  if (['/play','/classic'].includes(m[1])) continue;
  assert.ok(existsSync('frontend/dist'+m[1].split('?')[0]),m[1]);
}
console.log('PASS edge function and built landing links, 78 cards, 4 characters');

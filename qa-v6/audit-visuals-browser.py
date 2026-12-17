import json,base64,html,sys,os
from pathlib import Path
from playwright.sync_api import sync_playwright
repo=Path(__file__).resolve().parents[1]
root=Path(sys.argv[1]) if len(sys.argv)>1 else repo/'qa-v6/local-results/visual-inventory'
fontbase=repo/'public/fonts'
css=''.join("@font-face{font-family:'Be Vietnam Pro';font-weight:"+str(w)+";src:url(data:font/ttf;base64,"+base64.b64encode((fontbase/f).read_bytes()).decode()+");}" for w,f in [(400,'BeVietnamPro-Regular.ttf'),(700,'BeVietnamPro-Bold.ttf')])
css+='body{margin:0;font:13pt "Be Vietnam Pro"}article{width:695px;padding:10px;box-sizing:border-box}svg{display:block;margin:auto;max-width:100%;height:auto}table{width:100%;border-collapse:collapse;font:inherit}th,td{border:1px solid #555;padding:5px}h3{font-size:14pt}p{margin:8px 0}'
items=json.loads((root/'all-visuals.json').read_text());results=[]
with sync_playwright() as p:
 browser=p.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH','/usr/bin/chromium'),args=['--no-sandbox'])
 page=browser.new_page(viewport={'width':1450,'height':1000})
 for batch in range(0,len(items),60):
  page.set_content('<meta charset="utf-8"><style>'+css+'</style>'+''.join('<article data-id="'+html.escape(q['id'])+'">'+q['markup']+'</article>' for q in items[batch:batch+60]))
  page.evaluate('document.fonts.ready')
  results+=page.evaluate('''()=>[...document.querySelectorAll('article')].map(a=>{const svg=a.querySelector('svg');if(!svg)return {id:a.dataset.id,table:true};const b=svg.getBoundingClientRect();return {id:a.dataset.id,width:b.width,height:b.height,labels:[...svg.querySelectorAll('text')].map(t=>{const r=t.getBoundingClientRect(),m=t.getScreenCTM();return {text:t.textContent,sizePx:parseFloat(getComputedStyle(t).fontSize)*Math.hypot(m.a,m.b),clip:r.left<b.left-1||r.right>b.right+1||r.top<b.top-1||r.bottom>b.bottom+1,rect:[r.x-b.x,r.y-b.y,r.width,r.height]};})};})''')
 samples=json.loads((root/'samples.json').read_text())
 for idx in range(0,len(samples),8):
  batch=samples[idx:idx+8];page.set_content('<meta charset="utf-8"><style>'+css+'section{display:grid;grid-template-columns:1fr 1fr}article{border:1px solid #bbb;min-height:330px}h3{font-family:Arial;font-size:13px;color:#555}</style><section>'+''.join('<article><h3>'+html.escape(q['family'])+'</h3><p>'+html.escape(q['stem'])+'</p>'+q['markup']+'</article>' for q in batch)+'</section>');page.evaluate('document.fonts.ready');page.screenshot(path=str(root/f'gallery-{idx//8+1}.png'),full_page=True)
 page.set_content('<meta charset="utf-8"><style>'+css+'</style><article><h3>S\u01a1 \u0111\u1ed3 m\u1ea3nh v\u01b0\u1eddn sau khi s\u1eeda</h3><p>M\u1ea3nh v\u01b0\u1eddn h\u00ecnh ch\u1eef nh\u1eadt c\u00f3 k\u00edch th\u01b0\u1edbc v\u00e0 di\u1ec7n t\u00edch \u0111\u00e3 tr\u1ed3ng nh\u01b0 s\u01a1 \u0111\u1ed3.</p>'+ (root/'garden.svg').read_text()+'</article>');page.evaluate('document.fonts.ready');page.locator('article').screenshot(path=str(root/'garden-after.png'))
 browser.close()
small=[{'id':r['id'],'text':x['text'],'px':x['sizePx']} for r in results for x in r.get('labels',[]) if x['text'].strip() and x['sizePx']<15.5]
clipped=[{'id':r['id'],'text':x['text'],'rect':x['rect'],'box':[r['width'],r['height']]} for r in results for x in r.get('labels',[]) if x['text'].strip() and x['clip']]
(root/'browser-audit.json').write_text(json.dumps({'records':len(results),'smallLabels':small,'clippedLabels':clipped,'details':results},ensure_ascii=False,indent=2))
print('records',len(results),'small',len(small),'clipped',len(clipped));print(json.dumps(clipped[:10],ensure_ascii=False))

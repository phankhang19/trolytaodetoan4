import json, pathlib, sys, os
from playwright.sync_api import sync_playwright
repo=pathlib.Path(__file__).resolve().parents[1]
root=pathlib.Path(sys.argv[1]) if len(sys.argv)>1 else repo/'qa-v6/local-results/revision16'
fonts=repo/'public/fonts'
with sync_playwright() as p:
 b=p.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH','/usr/bin/chromium'),args=['--no-sandbox']);page=b.new_page(viewport={'width':1100,'height':900});errors=[];page.on('pageerror',lambda e:errors.append(str(e)))
 def route(req):
  name=req.request.url.split('/')[-1];f=fonts/name
  if f.is_file():req.fulfill(status=200,body=f.read_bytes(),content_type='font/ttf',headers={'Access-Control-Allow-Origin':'*'})
  else:req.fulfill(status=404,body='')
 page.route('**/*',route);results=[]
 for size in [11,13,16]:
  html=(root/'font-samples'/f'exam-{size}pt.html').read_text().replace('<head>','<head><base href="http://qa.local/">')
  for width in [1100,390]:
   page.set_viewport_size({'width':width,'height':900});page.set_content(html);page.evaluate('document.fonts.ready')
   data=page.evaluate('''()=>({viewport:innerWidth,pageWidth:document.documentElement.scrollWidth,zoom:document.getElementById('zoom-value').textContent,bodyPt:parseFloat(getComputedStyle(document.body).fontSize)*.75,titlePt:parseFloat(getComputedStyle(document.querySelector('.exam-heading h2')).fontSize)*.75,fontLoaded:document.fonts.check('13pt "Be Vietnam Pro"'),tables:document.querySelectorAll('.question-data-table').length,svg:document.querySelectorAll('svg').length})''')
   data.update(size=size,width=width);assert data['pageWidth']<=width+2,data;assert data['titlePt']>data['bodyPt'],data
   page.screenshot(path=str(root/'font-samples'/f'preview-{size}pt-{width}.png'),full_page=True)
   page.locator('#zoom-in').click();after=page.evaluate('({zoom:document.getElementById("zoom-value").textContent,pageWidth:document.documentElement.scrollWidth})');assert after['pageWidth']<=width+2,after
   page.locator('#fit-page').click();results.append(data)
  page.set_viewport_size({'width':1100,'height':900});page.emulate_media(media='print');page.pdf(path=str(root/'font-samples'/f'print-{size}pt.pdf'),prefer_css_page_size=True,print_background=True);page.emulate_media(media='screen')
 (root/'browser-results.json').write_text(json.dumps({'samples':results,'browserErrors':errors},ensure_ascii=False,indent=2));assert not errors,errors
 b.close();print(json.dumps(results,ensure_ascii=False))

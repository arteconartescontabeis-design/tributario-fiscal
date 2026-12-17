from playwright.sync_api import sync_playwright,expect
from pathlib import Path
import os,shutil
url='https://arteconartescontabeis-design.github.io/tributario-fiscal/simulador-ibs-cbs/'
with sync_playwright() as pw:
 b=pw.chromium.launch(executable_path=shutil.which('chromium'))
 for width in (360,1366):
  p=b.new_page(viewport={'width':width,'height':850},locale='pt-BR',ignore_https_errors=os.getenv("TEST_PROXY")=="1")
  errors=[]
  p.on('pageerror',lambda err:errors.append(str(err)))
  if not os.getenv('LIVE'):p.route(url,lambda r:r.fulfill(content_type='text/html',body=Path('simulador-ibs-cbs/index.html').read_text()))
  p.goto(url)
  def check(must,optional=''):
   for id in (must+' '+optional).split():
    x=p.locator('label[for="'+id+'"]')
    r=x.evaluate("el=>[getComputedStyle(el,'::after').content,getComputedStyle(el,'::after').color,el.control.getAttribute('aria-required')]")
    if id in must.split(): assert '*' in r[0] and r[1]=='rgb(179, 21, 33)' and r[2]=='true',(id,r)
    else: assert '*' not in r[0] and not r[2],(id,r)
   assert p.evaluate('document.documentElement.scrollWidth')<=width
  check('date','buySN buyREG product clientTax')
  p.fill('#date','2027-01-10')
  p.select_option('#clientTax','actual')
  expect(p.locator('#rateNote')).to_contain_text('9,25%')
  expect(p.locator('#legacyCustom')).to_be_hidden()
  p.fill('#buyREG','140')
  check('purchaseMode')
  p.select_option('#purchaseMode','final')
  check('oldREG','oldSN')
  p.fill('#oldREG','140')
  p.click('#calc')
  expect(p.locator('#legacyText')).to_contain_text('12,95')
  p.select_option('#clientTax','')
  p.click('[data-mode=sell]')
  check('date marginVal uf ncm cst cclass tipo municipio rateCbs rateIbsUf rateIbsMun','serviceCost serviceTarget serviceName')
  p.select_option('#marginType','fixed')
  assert 'R$' in p.inner_text('label[for=marginVal]')
  p.click('[data-mode=service]')
  check('serviceTarget serviceCost serviceClass serviceCst nbs','marginVal serviceExtra serviceName')
  p.fill('#date','2026-12-16')
  check('date','rateCbs rateIbsUf rateIbsMun')
  p.select_option('#clientTax','presumed')
  expect(p.locator('#rateNote')).to_contain_text('3,65%')
  p.click('#legacyRule')
  p.select_option('#periodCompare','yes')
  check('oldPis oldCofins oldPaid oldDue')
  p.click('#restart');p.click('#confirmNew')
  check('date','oldPis oldCofins oldPaid oldDue')
  p.locator('#modeTitle').locator('..').screenshot(path=f'/tmp/screen20-{width}.png')
  p.click('[data-mode=service]')
  p.locator('section[data-service]').first.screenshot(path=f'/tmp/svc20-{width}.png')
  print('OK',width,errors)
  assert not errors
  p.close()

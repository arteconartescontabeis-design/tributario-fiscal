"""Testes sem login, sem salvar dados, com valores fictícios no site publicado."""
from playwright.sync_api import sync_playwright,expect
from shutil import which
from decimal import Decimal as D, ROUND_HALF_UP
import os, json
url=os.getenv('ARTECON_URL','https://arteconartescontabeis-design.github.io/tributario-fiscal/simulador-ibs-cbs/')
def q(v):return v.quantize(D('.01'),rounding=ROUND_HALF_UP)
with sync_playwright() as pw:
    browser=pw.chromium.launch(executable_path=which('chromium'))
    p=browser.new_page(locale='pt-BR',ignore_https_errors=os.getenv('TEST_PROXY')=='1')
    p.set_default_timeout(8000)
    errors=[]
    p.on('pageerror',lambda x:errors.append(str(x)))
    p.on('response',lambda r:print('HTTP',r.status,r.url.split('/')[-1]) if r.status>=400 else None)
    p.goto(url)
    def calc():
        p.click('#calc')
        expect(p.locator('#results')).to_be_visible()
        return p.locator('#highlights strong').all_text_contents()
    p.click('#calc')
    expect(p.locator('#results')).to_be_hidden()
    p.fill('#buySN','1.500,00')
    p.fill('#buyREG','1.520,00')
    p.click('#calc')
    expect(p.locator('#purchaseModeError')).to_be_visible()
    expect(p.locator('#results')).to_be_hidden()
    p.select_option('#purchaseMode','final')
    print(calc())
    p.locator('details').filter(has=p.locator('#costType')).locator('summary').click()
    p.fill('#creditREGibs','2')
    p.fill('#creditREGcbs','28')
    p.fill('#costVal','20')
    assert [v[-8:] for v in calc()]==['1.520,00','1.510,00']
    p.select_option('#costType','percent')
    p.fill('#costVal','10')
    assert [v[-8:] for v in calc()]==['1.650,00','1.642,00']
    p.fill('#creditREGcbs','1600')
    p.click('#calc')
    expect(p.locator('#results')).to_be_hidden()
    p.click('#clear')
    p.fill('#buySN','0,05')
    p.fill('#buyREG','0,10')
    assert [v[-4:] for v in calc()]==['0,06','0,11']
    p.click('#restart');p.click('#confirmNew')
    # Comparação independente de preços intermediários em centavos usando Decimal.
    cases=[];expected=[]
    for cost in ['0.05','12.55','80','1500','2100.01']:
        for extra in ['0','1.5','20']:
            for margin in ['0','5','20','33.33','50','90']:
                for mode in ['fixed','percent']:
                    for typ in ['fixed','percent']:
                        total=D(cost)+(D(extra) if mode=='fixed' else q(D(cost)*D(extra)/100))
                        price=q(total/(1-D(margin)/100)) if typ=='percent' else total+D(margin)
                        cases.append([cost,extra,margin,mode,typ])
                        expected.append([total,price,price-total])
    actual=p.evaluate("""cases=>cases.map(([cost,extra,m,mode,typ])=>{
      const values={buySN:cost,costVal:extra,marginVal:m,costType:mode,marginType:typ,serviceCost:cost,serviceExtra:extra,serviceTarget:m,serviceCostType:mode,serviceMode:typ==='percent'?'margin':'fixed'};
      for(const [k,v] of Object.entries(values)) document.getElementById(k).value=v;
      return [getScenario('SN',true),serviceScenario()].map(s=>[s.total,s.price,s.profit]);
    })""",cases)
    failures=[(cases[i],r,expected[i]) for i,pair in enumerate(actual) for r in pair if list(map(lambda v:D(str(v)),r))!=expected[i]]
    print('Casos comerciais',len(cases)*2,'erros',len(failures),failures[:2])
    p.click('#restart');p.click('#confirmNew')
    def load(prod):
        xml=f'<NFe><infNFe><ide><mod>55</mod><nNF>15</nNF><dhEmi>2026-12-15</dhEmi></ide><emit><CRT>3</CRT></emit><det><prod><xProd>Teste</xProd><NCM>94033000</NCM><qCom>2</qCom>{prod}</prod></det></infNFe></NFe>'
        p.set_input_files('#invoice',dict(name='teste.xml',mimeType='application/xml',buffer=xml.encode()))
        expect(p.locator('#invoicePanel')).to_be_visible()
        return p.input_value('#paid')
    print('XML preço preenchido',load('<vUnCom>50</vUnCom><vProd>100</vProd><vDesc>20</vDesc><vFrete>4</vFrete>'))
    print('XML só total',load('<vProd>100</vProd>'))
    for mode in ['sell','service']:
        p.click('#restart');p.click('#confirmNew')
        p.click('[data-mode='+mode+']')
        p.click('#calc')
        expect(p.locator('#results')).to_be_hidden()
        service=mode=='service'
        p.evaluate("""service=>{
        const v=service?{serviceCost:'1500',serviceExtra:'20',serviceTarget:'20',nbs:'113022100',serviceCst:'000',serviceClass:'000001'}:{buySN:'1500',costVal:'20',marginVal:'20',ncm:'94033000',tipo:'55',cst:'000',cclass:'000001'};
        for(const [k,x] of Object.entries({...v,date:'2026-12-15',uf:'SP',municipio:'3550308'}))document.getElementById(k).value=x;
        }""",service)
        with p.expect_request(lambda r:r.method=='POST' and ('simulador-ibs-cbs' in r.url or r.url.endswith('/api/calcular'))) as request:p.click('#calc')
        print(mode,'base',request.value.post_data_json['itens'][0]['baseCalculo'])
        assert request.value.post_data_json['itens'][0]['baseCalculo']==1900
        p.wait_for_selector('#results.show,#taxActions:visible',timeout=22000)
        print(mode,p.inner_text('#taxError') if p.is_visible('#taxActions') else p.inner_text('#highlights'))
    print('JS',errors)
    assert not failures and not errors

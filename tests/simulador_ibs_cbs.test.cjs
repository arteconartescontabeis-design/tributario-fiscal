// Executar com node --test tests/simulador_ibs_cbs.test.cjs
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const vm = require('node:vm');
const html = readFileSync(require.resolve('../simulador-ibs-cbs/index.html'), 'utf8');
const script = html.match(/<script>([\s\S]*?)<\/script>/)[1];
function app(origin='http://localhost:8000') {
  const controls = {};
  const get = id => controls[id] ??= { value: '', dataset: {}, addEventListener() {} };
  const context = vm.createContext({
    location: { origin },
    document: { getElementById: get, addEventListener() {}, querySelectorAll: () => [] },
  });
  vm.runInContext(script, context);
  return { context, get };
}
test('preço brasileiro com e sem centavos', () => {
  const {context, get} = app();
  for (const [value, expected] of [['1.234',1234], ['1.234.567,89',1234567.89], ['100.25',100.25], ['1,25',1.25]]) {
    get('buySN').value=value;
    assert.equal(context.num('buySN'),expected);
  }
});
test('centavos e valores fora da precisão monetária', () => {
  const {context} = app();
  assert.equal(context.roundMoney(10.075),10.08);
  assert.throws(()=>context.roundMoney(Infinity));
});
test('compra, custo percentual e custo fixo', () => {
  const {context} = app();
  assert.equal(context.purchaseCost(150,5,10,'percent').total,160);
  assert.equal(context.purchaseCost(150,5,10,'fixed').total,155);
  assert.throws(()=>context.purchaseCost(100,101,0,'fixed'));
});
test('margem líquida, lucro fixo e limites', () => {
  const {context} = app();
  assert.equal(context.salePrice(110,20,'percent').price,137.5);
  assert.equal(context.salePrice(110,20,'fixed').price,130);
  assert.equal(context.salePrice(110,0,'percent').profit,0);
  assert.throws(()=>context.salePrice(110,100,'percent'));
  assert.throws(()=>context.salePrice(0,20,'percent'));
});
test('resposta fiscal incompleta, rejeitada e zerada', () => {
  const {context} = app();
  const data={objetos:[{estadoItem:'CALCULADO'}],total:{tribCalc:{IBSCBSTot:{gIBS:{vIBS:'0.00'},gCBS:{vCBS:0}}}}};
  assert.equal(context.taxValues({data}).ibs,0);
  data.total.tribCalc.IBSCBSTot.gCBS.vCBS=null;
  assert.throws(()=>context.taxValues({data}));
  data.objetos[0].estadoItem='FALHA_TECNICA';
  assert.throws(()=>context.taxValues({data}));
});
test('venda preserva o preço bruto e separa créditos excedentes por tributo', () => {
  const {context} = app();
  const scenario = {buy:100, extra:10, ci:6, cc:1, price:128.75};
  const result = context.saleResult(scenario, {ibs:4,cbs:10});
  assert.equal(result.final,142.75);
  assert.equal(result.net,9);
  assert.equal(result.unusedIbs,2);
  assert.equal(result.unusedCbs,0);
  assert.equal(result.outlay,119);
});
test('cotação ausente e recálculo pendente não produzem imposto zero', () => {
  const {context} = app();
  assert.equal(context.saleResult(null,null),null);
  const scenario = {buy:100,price:125};
  assert.equal(context.saleResult(scenario,null).net,undefined);
});

test('serviço com créditos, custos percentuais, lucro fixo e preço abaixo do custo', () => {
  const {context, get} = app();
  const fields = {
    serviceCost:'100,00', serviceCostType:'percent', serviceExtra:'10',
    creditServiceIbs:'2', creditServiceCbs:'3', serviceTarget:'20', serviceMode:'margin'
  };
  for (const [key,value] of Object.entries(fields)) get(key).value=value;
  assert.equal(context.serviceScenario().price,131.25);
  get('serviceMode').value='fixed';
  assert.equal(context.serviceScenario().price,125);
  get('serviceMode').value='price';
  assert.equal(context.serviceScenario().profit,-85);
  get('creditServiceCbs').value='120';
  assert.throws(()=>context.serviceScenario());
});

test('contabilidade em 2026 com base de R$ 1.900,00 e divergência de CBS', () => {
  const {context,get} = app();
  for (const [key,value] of Object.entries({serviceCost:'1500',serviceExtra:'20',serviceCostType:'fixed',
    serviceTarget:'20',serviceMode:'margin',date:'2026-12-12',serviceName:'Contabilidade'})) get(key).value=value;
  const {price,profit}=context.serviceScenario();
  assert.equal(price,1900);
  assert.equal(profit,380);
  assert.equal(context.readyForTax(true),false);
  const [full,reduced]=context.accountingExamples(price);
  assert.equal(full.cbs,17.10);
  assert.equal(full.ibs,1.90);
  assert.equal(reduced.cbs,11.97);
  assert.equal(reduced.ibs,1.33);
  const data={total:{tribCalc:{IBSCBSTot:{gCBS:{vCBS:'212.80'}}}}};
  const item={nbs:'113022100',cClassTrib:'000001',baseCalculo:price};
  assert.throws(()=>context.validateFiscalResponse(data,'2026-12-12',item),/diverge/);
});

function form(values) {
  const {context,get} = app();
  for (const [key,value] of Object.entries(values)) get(key).value = value;
  return {context,get,missing:()=>Array.from(context.inputIssues(), ([id])=>id)};
}

test('compra exige uma cotação e o preço de cada fornecedor com crédito', () => {
  const {missing,get} = form({operation:'buy'});
  assert.deepEqual(missing(),['buySN']);
  get('buyREG').value='150';
  assert.deepEqual(missing(),[]);
  get('creditSNibs').value='1';
  assert.deepEqual(missing(),['buySN']);
});

test('venda de produto exige margem e classificação própria', () => {
  const {missing,get} = form({operation:'sell',buySN:'100',marginType:'percent',tipo:'55',
    date:'2026-12-12',uf:'SP',municipio:'3550308',cst:'000',cclass:'000001'});
  assert.deepEqual(missing(),['marginVal','ncm']);
  get('ncm').value='12345678';
  get('marginVal').value='100';
  assert.deepEqual(missing(),['marginVal']);
  get('marginVal').value='0';
  assert.deepEqual(missing(),[]);
});

test('serviço incompleto bloqueia até a formação do preço e a consulta', async () => {
  const {context,get,missing} = form({operation:'service',serviceMode:'margin',serviceCost:'1500',
    serviceExtra:'20',serviceTarget:'20',date:'2026-12-12',nbs:'113022100'});
  get('results').classList={remove(){}};
  const blocked=[];
  context.showIssues = issues => blocked.push(...issues.map(([id])=>id));
  let calls=0;
  context.serviceScenario=context.calcTax=context.presentComparison=()=>{calls++};
  await context.calculate();
  assert.deepEqual(blocked,['uf','municipio','serviceCst','serviceClass']);
  assert.equal(calls,0);
  get('serviceCost').value='';
  get('serviceTarget').value='';
  assert.deepEqual(missing().slice(0,2),['serviceCost','serviceTarget']);
});

test('serviço com preço definido exige custo explícito, data válida e alíquotas a partir de 2027', () => {
  const {missing,get} = form({operation:'service',serviceMode:'price',serviceTarget:'0',
    date:'2026-02-30',uf:'SP',municipio:'3550308',nbs:'113022100',serviceCst:'000',serviceClass:'000001'});
  assert.deepEqual(missing(),['serviceCost','serviceTarget','date']);
  get('serviceCost').value='0';
  get('serviceTarget').value='1900';
  get('date').value='2027-01-01';
  assert.deepEqual(missing(),['rateCbs','rateIbsUf','rateIbsMun']);
  for (const id of missing()) get(id).value='0';
  assert.deepEqual(missing(),[]);
});

test('indisponibilidade, limite de consultas e tempo esgotado têm avisos próprios', async () => {
  const {context}=app();
  context.AbortSignal=AbortSignal;
  for (const [status,pattern] of [[503,/temporariamente indisponível/],[429,/Aguarde um minuto/],[200,/resposta inválida/]]) {
    context.fetch=async()=>new Response('html',{status});
    await assert.rejects(context.requestTax({}),pattern);
  }
  assert.match(context.taxErrorMessage({name:'TimeoutError'}),/demorou demais/);
});

test('falha parcial bloqueia a comparação e permite repetir a consulta pendente', async () => {
  const {context,get}=form({operation:'sell',buySN:'100',buyREG:'200',marginType:'percent',marginVal:'0',
    date:'2026-12-12',uf:'SP',municipio:'3550308',tipo:'55',ncm:'12345678',cst:'000',cclass:'000001'});
  get('results').classList={remove(){}};
  get('taxActions').scrollIntoView=()=>{};
  const calls=[];
  context.verifyCodes=async()=>{};
  let shown;
  context.presentComparison=(...args)=>shown=args;
  context.calcTax=async ({price})=>{
    calls.push(price);
    return {receivedAt:'13/12/2026, 10:30:00',data:{objetos:[{estadoItem:'CALCULO_SIMULADO'}],
      total:{tribCalc:{IBSCBSTot:{gIBS:{vIBS:1},gCBS:{vCBS:price===200 && calls.length===2 ? null : 9}}}}}};
  };
  await context.calculate();
  assert.equal(shown,undefined);
  assert.equal(get('taxActions').hidden,false);
  assert.match(get('taxError').textContent,/sem totais válidos/);
  await context.calculate();
  assert.deepEqual(calls,[100,200,200]);
  assert.equal(get('taxActions').hidden,true);
  assert.equal(shown[1].final,210);
  assert.match(shown[3][0],/Receita Federal.*10:30:00.*simulado/);
});

function officialForm() {
  const {context,get}=form({operation:'service',date:'2026-12-13',uf:'SP',municipio:'3550308',
    nbs:'1.1302.21.00',serviceClass:'200052',serviceCst:'200'});
  const tables={
    municipios:[{codigo:3550308,nome:'São Paulo'}],
    nbs:[{codigo:'113022100',descricao:'Serviços de contabilidade'}],
    classes:[{codigo:'200',descricao:'Redução',classificacoesTributarias:[
      {codigo:'200052',descricao:'Profissões intelectuais'},{codigo:'200099',descricao:'Outro'}]},
      {codigo:'000',descricao:'Integral',classificacoesTributarias:[{codigo:'000001',descricao:'Integral'}]}],
    aplicaveis:['200052','000001']
  };
  context.catalog=async kind=>tables[kind];
  return {context,get,tables};
}

test('busca sem acento, filtro por NBS e vínculo de CST sem presumir benefício', async () => {
  const {context,get}=officialForm();
  assert.equal(context.normalizeSearch('São Paulo'),'sao paulo');
  const rows=await context.officialRows('classes',context.fiscalContext());
  assert.deepEqual(Array.from(rows,x=>x.code),['200052','000001']);
  get('serviceCst').value='';
  await context.completeCst('serviceClass');
  assert.equal(get('serviceCst').value,'200');
  assert.equal(context.readyForTax(true),true);
  await context.verifyCodes();
  get('serviceClass').value='000001';
  await assert.rejects(context.verifyCodes(),/combinação/);
  await context.completeCst('serviceClass');
  assert.equal(get('serviceCst').value,'000');
});

test('município, NBS e cClassTrib fora das tabelas impedem a venda', async () => {
  const {context,get}=officialForm();
  for (const [id,bad,message] of [['municipio','9999999',/município/],['nbs','999999999',/NBS/],['serviceClass','200099',/combinação/]]) {
    const original=get(id).value;
    get(id).value=bad;
    await assert.rejects(context.verifyCodes(),message);
    get(id).value=original;
  }
});

test('falha da tabela oficial bloqueia envio ao cálculo fiscal', async () => {
  const {context,get}=officialForm();
  get('serviceMode').value='margin';
  get('serviceCost').value='100';
  get('serviceTarget').value='20';
  get('results').classList={remove(){}};
  get('taxActions').scrollIntoView=()=>{};
  context.catalog=async()=>{throw Error('Tabela indisponível')};
  let calls=0;
  context.calcTax=()=>{calls++};
  await context.calculate();
  assert.equal(calls,0);
  assert.match(get('taxError').textContent,/Tabela indisponível/);
});

test('preço e despesas percentuais arredondam meio centavo para cima', () => {
  const {context}=app();
  assert.equal(context.salePrice(0.18,20,'percent').price,0.23);
  assert.equal(context.purchaseCost(0.29,0,50,'percent').extra,0.15);
  assert.equal(context.salePrice(89.5,10.5,'percent').price,100);
  for (let cents=1;cents<=10000;cents++) {
    assert.equal(context.salePrice(cents/100,20,'percent').price,Math.round(cents*1.25)/100);
  }
});

test('venda com preço zero é bloqueada mesmo com crédito integral', () => {
  const {context}=form({buySN:'100',creditSNibs:'100',marginType:'percent',marginVal:'0'});
  assert.equal(context.getScenario('SN',false).total,0);
  assert.throws(()=>context.getScenario('SN',true),/maior que zero/);
});

test('XML mostra a diferença na quarta célula e sinaliza divergências', () => {
  const {context,get}=app();
  vm.runInContext(html.split('<script>')[2].split('</script>')[0],context);
  const item={state:2,municipal:1,ibs:3,cbs:8};
  const data={total:{tribCalc:{IBSCBSTot:{
    gIBS:{vIBS:3,gIBSUF:{vIBSUF:2},gIBSMun:{vIBSMun:1}},gCBS:{vCBS:9}
  }}}};
  assert.match(context.renderAudit(item,{data}),/diferenças/);
  assert.equal(get('auditRows').innerHTML.match(/<td/g).length,16);
  assert.match(get('auditRows').innerHTML,/class="negative".*1,00<\/td>/);
  context.auditInvoiceTotals({querySelector:()=>null},[item]);
  assert.equal(get('sumRows').innerHTML.match(/<td/g).length,24);
  assert.match(get('sumRows').innerHTML,/Pendente<\/td>/);
});

test('produto com alíquota de homologação divergente ou base trocada é rejeitado', () => {
  const {context}=app();
  const item={ncm:'94033000',baseCalculo:125,cst:'000',cClassTrib:'000001'};
  const data={total:{tribCalc:{IBSCBSTot:{vBCIBSCBS:'125.00',gCBS:{vCBS:'14.00'}}}}};
  assert.throws(()=>context.validateFiscalResponse(data,'2026-12-13',item),/diverge/);
  data.total.tribCalc.IBSCBSTot.vBCIBSCBS='130.00';
  assert.throws(()=>context.validateFiscalResponse(data,'2027-01-01',item),/base/);
});

test('conferência de CBS respeita o arredondamento HALF_EVEN da calculadora oficial 1.7.3', () => {
  const {context}=app();
  const item={ncm:'94033000',baseCalculo:125,cst:'000',cClassTrib:'000001'};
  const data={total:{tribCalc:{IBSCBSTot:{vBCIBSCBS:'125.00',gCBS:{vCBS:'1.12'}}}}};
  assert.doesNotThrow(()=>context.validateFiscalResponse(data,'2026-12-13',item));
  assert.equal(context.accountingExamples(125)[0].cbs,1.12);
  assert.equal(context.accountingExamples(375)[0].cbs,3.38);
});

test('XML sem vItem usa subtotal comercial com os ajustes uma única vez',()=>{
  const {context}=app();
  vm.runInContext(html.split('<script>')[2].split('</script>')[0],context);
  const item={quantity:2,amount:100,unitPrice:50,total:null,adjustments:[20,4,0,0]};
  const price=changes=>context.xmlUnitPrice({...item,...changes});
  assert.equal(price({}),42);
  assert.equal(price({unitPrice:null}),42);
  assert.equal(price({amount:null}),42);
  assert.equal(price({total:111}),55.5);
  assert.equal(price({adjustments:[20,4,2,1]}),43.5);
  assert.equal(price({quantity:0}),null);
  assert.equal(price({invalidTotal:true}),null);
  assert.equal(price({adjustments:[null,4,0,0]}),null);
});

test('503 mostra somente o preço comercial validado e limpa ao editar', async()=>{
  const {context,get}=form({operation:'service',serviceMode:'margin',serviceCost:'1500',serviceExtra:'20',serviceTarget:'20',
    date:'2026-12-15',uf:'SP',municipio:'3550308',nbs:'113022100',serviceCst:'000',serviceClass:'000001'});
  get('results').classList={remove(){}};
  get('taxActions').scrollIntoView=()=>{};
  context.verifyCodes=async()=>{};
  context.calcTax=async()=>{throw Object.assign(new Error(),{name:'TaxUnavailable'})};
  await context.calculate();
  assert.equal(get('commercialOnly').hidden,false);
  assert.match(get('commercialValues').textContent,/1\.900,00[^]*1\.520,00[^]*380,00[^]*20%/);
  context.hideResult();
  assert.equal(get('commercialOnly').hidden,true);
  assert.equal(get('commercialValues').textContent,'');
  context.verifyCodes=async()=>{throw Error('Códigos inválidos')};
  await context.calculate();
  assert.equal(get('commercialOnly').hidden,true);
});

test('PIS e Cofins comparativos por regime e base efetiva',()=>{
  const {context,get}=form({clientTax:'presumed',legacyRule:'standard',operation:'sell',date:'2027-01-10'});
  const amounts=base=>Object.values(context.legacyAmounts(base,context.legacyRates()));
  assert.deepEqual(amounts(1900),[12.35,57,69.35]);
  get('clientTax').value='actual';
  assert.deepEqual(amounts(1900),[31.35,144.4,175.75]);
  get('operation').value='buy';
  get('oldREG').value='140';
  assert.match(context.legacyReport([null,{ci:0,cc:0}],false,false),/12,95/);
  get('oldREG').value='0';
  assert.doesNotMatch(context.legacyReport([null,{ci:0,cc:0}],false,false),/12,95/);
  get('legacyRule').value='custom';
  get('oldPis').value=get('oldCofins').value='0';
  assert.deepEqual(amounts(1900),[0,0,0]);
});

test('compensação em 2026 usa pagamentos efetivos e respeita o débito da empresa',()=>{
  const {context,get}=form({clientTax:'presumed',legacyRule:'standard',operation:'sell',date:'2026-12-16',periodCompare:'yes',oldDue:'18,50',oldPaid:'24'});
  const report=()=>context.legacyReport([{price:1900,cbs:212.80}],true,false);
  assert.match(report(),/Excedente para análise = R\$\s5,50/);
  get('oldPaid').value='0';
  assert.match(report(),/restantes = R\$\s18,50/);
  get('date').value='2027-01-10';
  assert.doesNotMatch(report(),/Compensação estimada/);
});

test('a seleção do regime basta para a comparação de PIS e Cofins',()=>{
  const {context,get}=form({operation:'service',date:'2027-01-10',clientTax:'presumed'});
  const issues=[];
  context.legacyIssues(issues);
  assert.deepEqual(issues,[]);
  assert.match(context.rateNotice(),/0,65%.*3,00%.*3,65%/);
  get('clientTax').value='actual';
  assert.match(context.rateNotice(),/1,65%.*7,60%.*9,25%/);
  get('legacyRule').value='custom';
  context.legacyIssues(issues);
  assert.deepEqual(issues.map(([id])=>id),['oldPis','oldCofins']);
  assert.doesNotMatch(context.rateNotice(),/padrão/);
});

test('piloto 2026 bloqueia divergência de IBS ou CBS na compra, venda e conferência da nota',()=>{
  const {context}=app();
  const item={baseCalculo:1600,cst:'000',cClassTrib:'000001',ncm:'94033000'};
  const total={vBCIBSCBS:1600,gIBS:{vIBS:1.60},gCBS:{vCBS:179.20}};
  const detail={CST:'000',cClassTrib:'000001'};
  const data={objetos:[{estadoItem:'CALCULADO',tribCalc:{IBSCBS:detail}}],total:{tribCalc:{IBSCBSTot:total}}};
  const verify=()=>context.validateFiscalResponse(data,'2026-12-16',item,true);
  assert.throws(verify,/179,20.*14,40.*bloqueado/);
  total.gCBS.vCBS=14.4;
  assert.doesNotThrow(verify);
  total.gIBS.vIBS=16;
  assert.throws(verify,/Divergência/);
  Object.assign(item,{nbs:'113022100',cClassTrib:'200052',baseCalculo:1900,cst:'200'});
  Object.assign(detail,{CST:'200',cClassTrib:'200052'});
  total.vBCIBSCBS=1900;
  assert.throws(verify,/11,97/);
  total.gIBS.vIBS=1.33;
  total.gCBS.vCBS=11.97;
  assert.doesNotThrow(verify);
});

test('simulação padrão usa a capital da UF e preserva a cidade indicada, XML e exceções',()=>{
  const {context,get}=app('https://arteconartescontabeis-design.github.io');
  for(const [k,v] of Object.entries({operation:'sell',date:'2027-01-01',uf:'SP',cclass:'000001',cst:'000'}))get(k).value=v;
  get('invoicePanel').hidden=true;
  assert.equal(context.simulationCity(),'3550308');
  assert.equal(context.num('rateIbsUf'),0.05);
  assert.equal(context.num('rateIbsMun'),0.05);
  get('uf').value='RJ';
  assert.equal(context.simulationCity(),'3304557');
  get('municipio').value='3303302';
  assert.equal(context.simulationCity(),'3303302');
  get('municipio').value='';
  get('rateIbsMun').value='0';
  assert.equal(context.simulationCity(),'');
  get('rateIbsMun').value='';
  get('invoicePanel').hidden=false;
  assert.equal(context.simulationCity(),'');
  get('invoicePanel').hidden=true;
  get('date').value='2029-01-01';
  assert.equal(context.simulationCity(),'');
  get('date').value='2026-12-16';
  assert.equal(context.simulationCity(),'3304557');
  get('cclass').value='200052';
  assert.equal(context.simulationCity(),'');
});

test('sugestão automática só aceita a regra integral única, sem presumir benefício',async()=>{
  const {context,tables}=officialForm();
  const options=()=>context.officialRows('classes',context.fiscalContext());
  assert.equal(context.soleStandardClass(await options()),null);
  tables.aplicaveis=['200052'];
  assert.equal(context.soleStandardClass(await options()),null);
  tables.aplicaveis=[];
  assert.equal(context.soleStandardClass(await options()),null);
  tables.aplicaveis=['000001'];
  assert.equal(context.soleStandardClass(await options()).cst,'000');
});

test('uma resposta atrasada da tabela não preenche outro serviço',async()=>{
  const {context,get,tables}=officialForm();
  tables.aplicaveis=['000001'];
  get('serviceClass').value=get('serviceCst').value='';
  const pending=context.suggestServiceTax();
  get('nbs').value='123456789';
  await pending;
  assert.equal(get('serviceClass').value,'');
  assert.equal(get('serviceCst').value,'');
});

test('NCM com e sem pontos preserva zero inicial e rejeita código parcial',()=>{
  const {context}=app();
  assert.equal(context.normalizedNcm('0102.31.10'),'01023110');
  assert.equal(context.normalizedNcm('94033000'),'94033000');
  assert.equal(context.normalizedNcm('0102311'),'');
  assert.equal(context.normalizedNcm('0102.31.1X'),'');
});

test('conferência da Receita exige o NCM, data e classificação consultados e bloqueia regra incompatível',async()=>{
  const {context,get}=app('https://arteconartescontabeis-design.github.io');
  const row={nome:'Móveis',ncm:'94033000',data:'2027-01-01',codigo:'000001',valido:false};
  for(const [id,value] of Object.entries({operation:'sell',ncm:row.ncm,date:row.data,cclass:row.codigo,cst:'000',uf:'SP',municipio:'3550308'}))get(id).value=value;
  context.catalog=async kind=>kind==='ncm'?[{...row}]:kind==='municipios'?[{codigo:3550308,nome:'São Paulo'}]:
    [{codigo:'000',descricao:'Integral',classificacoesTributarias:[{codigo:'000001',descricao:'Integral'}]}];
  await assert.rejects(context.verifyCodes(),/NCM/);
  row.valido=true;
  await context.verifyCodes();
  for (const [key,value] of Object.entries({ncm:'01023110',data:'2026-01-01',codigo:'200052',valido:'true'})){
    const before=row[key];row[key]=value;
    await assert.rejects(context.verifyCodes());
    row[key]=before;
  }
});

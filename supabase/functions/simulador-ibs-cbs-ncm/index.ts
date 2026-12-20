// Dados públicos da Receita. Não recebe valores da operação nem XML.
const origin = "https://arteconartescontabeis-design.github.io";
const base = "https://piloto-cbs.tributos.gov.br/servico/calculadora-consumo/api/calculadora/dados-abertos/";
const headers = {
  "Access-Control-Allow-Origin":origin,
  "Access-Control-Allow-Headers":"apikey, content-type",
  "Access-Control-Allow-Methods":"GET, OPTIONS",
  "Cache-Control":"no-store"
};
const calls:number[]=[];
Deno.serve(async req => {
  const fail=(status:number)=>new Response(null,{status,headers});
  if(req.headers.get("origin")!==origin)return fail(403);
  if(req.method==="OPTIONS")return fail(204);
  if(req.method!=="GET")return fail(405);
  if(req.headers.get("apikey")!=="sb_publishable_4eHrESOoQYRC7bR9rYKGBg_If2lOjnE")return fail(401);
  const q=new URL(req.url).searchParams;
  const ncm=q.get("ncm")||"", data=q.get("data")||"", code=q.get("codigo")||"";
  if(!/^\d{8}$/.test(ncm)||!/^\d{6}$/.test(code)||!/^\d{4}-\d{2}-\d{2}$/.test(data)
    ||data<"2026-01-01"||!Number.isFinite(Date.parse(data))||!new Date(data).toISOString().startsWith(data))return fail(400);
  const now=Date.now();
  while(calls.length && calls[0]<now-60000)calls.shift();
  if(calls.length>=120)return fail(429);
  calls.push(now);
  const read=async(path:string)=>{
    const r=await fetch(base+path,{headers:{Accept:"application/json"},redirect:"error",signal:AbortSignal.timeout(15000)});
    if(!r.ok)throw Error("consulta");
    return r.json();
  };
  try{
    const [product,rule]=await Promise.all([
      read("ncm?ncm="+ncm+"&data="+data),
      read("classificacoes-tributarias/ncm-aplicavel?cClassTrib="+code+"&ncm="+ncm+"&dataOcorrenciaFatoGerador="+data)
    ]);
    if(rule.ncm!==ncm||rule.cClassTrib!==code||rule.dataOcorrenciaFatoGerador!==data||typeof rule.valido!=="boolean")return fail(502);
    const name=[product.subitem,product.item,product.subposicao,product.posicao].find(v=>typeof v==="string" && v.trim());
    if(!name)return fail(502);
    return Response.json([{ncm,data,codigo:code,nome:name,valido:rule.valido}],{headers});
  }catch{return fail(502)}
});

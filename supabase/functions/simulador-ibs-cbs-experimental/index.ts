import { calcular } from "../simulador-ibs-cbs/calcular.ts";

// Piloto público sem acesso ao banco ou a documentos dos clientes.
const publicKey = "sb_publishable_4eHrESOoQYRC7bR9rYKGBg_If2lOjnE";
Deno.serve((req) => {
  if (req.method === "OPTIONS") return calcular(req);
  if (req.headers.get("origin") !== "https://arteconartescontabeis-design.github.io")
    return new Response(null, {status:403});
  if (req.headers.get("apikey") !== publicKey) return new Response(null, {status:401});
  if (req.method !== "POST") return new Response(null, {status:405});
  return calcular(req, undefined, true);
});

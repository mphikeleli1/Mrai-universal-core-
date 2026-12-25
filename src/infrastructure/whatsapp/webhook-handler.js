function constantTimeEqual(a,b) {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) return false;
  let diff=0; for(let i=0;i<a.length;i++) diff |= a.charCodeAt(i)^b.charCodeAt(i);
  return diff===0;
}
export function createGreenApiWebhookHandler({ webhookToken, channelService, headerName = "x-webhook-token" }) {
  if (!webhookToken || !channelService || typeof channelService.receive !== "function") throw new TypeError("Webhook configuration is incomplete");
  return async function handle(request) {
    if (request.method !== "POST") return new Response("Method not allowed",{status:405});
    const supplied=request.headers.get(headerName);
    if (!constantTimeEqual(supplied,webhookToken)) return new Response("Unauthorized",{status:401});
    let body;
    try { body=await request.json(); } catch { return new Response("Bad request",{status:400}); }
    if (!body || typeof body !== "object" || Array.isArray(body) || typeof body.typeWebhook !== "string" || !body.senderData) return new Response("Bad request",{status:400});
    try {
      const result=await channelService.receive(body);
      return new Response(JSON.stringify({ accepted:true, status:result.status }),{status:200,headers:{"content-type":"application/json"}});
    } catch (error) {
      if (error?.code === "INVALID_WEBHOOK_EVENT") return new Response("Bad request",{status:400});
      return new Response("Temporarily unavailable",{status:503});
    }
  };
}

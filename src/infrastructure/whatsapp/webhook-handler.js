function constantTimeEqual(a,b) {
  if(typeof a!=="string" || typeof b!=="string" || a.length!==b.length) return false;
  let diff=0; for(let i=0;i<a.length;i++) diff|=a.charCodeAt(i)^b.charCodeAt(i); return diff===0;
}
export function createGreenApiWebhookHandler({webhookToken,channelService,headerName="x-webhook-token"}) {
  if(!webhookToken || !channelService || typeof channelService.receive!=="function" || typeof channelService.process!=="function") throw new TypeError("Webhook configuration is incomplete");
  return async function handle(request,_env,context) {
    if(request.method!=="POST") return new Response("Method not allowed",{status:405});
    if(!constantTimeEqual(request.headers.get(headerName),webhookToken)) return new Response("Unauthorized",{status:401});
    let body; try { body=await request.json(); } catch { return new Response("Bad request",{status:400}); }
    if(!body || typeof body!=="object" || Array.isArray(body) || typeof body.typeWebhook!=="string") return new Response("Bad request",{status:400});
    if(body.typeWebhook!=="incomingMessageReceived") return new Response(JSON.stringify({accepted:true,status:"ignored"}),{status:200,headers:{"content-type":"application/json"}});
    if(!body.senderData || !body.messageData) return new Response("Bad request",{status:400});
    try {
      const accepted=await channelService.receive(body);
      if(accepted.inboundEventId && accepted.pending) {
        const work=channelService.process(accepted.inboundEventId);
        if(context?.waitUntil) context.waitUntil(work);
        else await work;
      }
      return new Response(JSON.stringify({accepted:true,status:accepted.status}),{status:200,headers:{"content-type":"application/json"}});
    } catch(error) {
      if(error?.code==="INVALID_WEBHOOK_EVENT") return new Response("Bad request",{status:400});
      return new Response("Temporarily unavailable",{status:503});
    }
  };
}

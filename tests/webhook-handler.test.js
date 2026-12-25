import test from "node:test";
import assert from "node:assert/strict";
import {createGreenApiWebhookHandler} from "../src/infrastructure/whatsapp/webhook-handler.js";

test("webhook validates token, durably accepts before scheduling Core work",async()=>{
 const order=[];
 const service={async receive(){order.push("durable-write");return {status:"new",inboundEventId:"event-1",pending:true};},
  async process(){order.push("process");}};
 const handler=createGreenApiWebhookHandler({webhookToken:"secret",channelService:service});
 const request=new Request("https://worker.example/webhooks/whatsapp/green-api",{method:"POST",
  headers:{"authorization":"Bearer secret","content-type":"application/json"},
  body:JSON.stringify({typeWebhook:"incomingMessageReceived",senderData:{sender:"27821234567@c.us"},messageData:{typeMessage:"textMessage"}})});
 const response=await handler(request,{}, {waitUntil(promise){order.push("scheduled");promise;}});
 assert.equal(response.status,200);
 assert.deepEqual(order,["durable-write","process","scheduled"].slice(0,2).concat("scheduled"));
});
test("invalid webhook token is rejected before parsing or processing",async()=>{
 let calls=0;
 const handler=createGreenApiWebhookHandler({webhookToken:"secret",channelService:{receive:async()=>{calls++;},process:async()=>{calls++;}}});
 const response=await handler(new Request("https://worker.example",{method:"POST",headers:{"authorization":"Bearer wrong"},body:"{}"}));
 assert.equal(response.status,401);assert.equal(calls,0);
});
test("non-inbound provider events are acknowledged but ignored",async()=>{
 let calls=0;
 const handler=createGreenApiWebhookHandler({webhookToken:"secret",channelService:{receive:async()=>{calls++;},process:async()=>{calls++;}}});
 const response=await handler(new Request("https://worker.example",{method:"POST",headers:{"authorization":"Bearer secret","content-type":"application/json"},body:JSON.stringify({typeWebhook:"stateInstanceChanged"})}));
 assert.equal(response.status,200);assert.equal(calls,0);
});

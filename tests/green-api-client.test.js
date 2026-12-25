import test from "node:test";
import assert from "node:assert/strict";
import {createGreenApiClient} from "../src/infrastructure/whatsapp/green-api-client.js";

test("Green API text send uses provider chat ID and returns provider message ID",async()=>{
 let request;
 const client=createGreenApiClient({baseUrl:"https://api.green-api.com",instanceId:"instance-1",apiToken:"token-1",
  fetchImpl:async(url,options)=>{request={url:String(url),body:JSON.parse(options.body)};return {ok:true,json:async()=>({idMessage:"provider-id"})};}});
 const result=await client.sendText({chatId:"+27821234567",message:"Hello"});
 assert.equal(result.providerMessageId,"provider-id");
 assert.equal(request.body.chatId,"27821234567@c.us");
 assert.match(request.url,/sendMessage/);
});
test("Green API quick replies use supported interactive reply endpoint",async()=>{
 let request;
 const client=createGreenApiClient({baseUrl:"https://api.green-api.com",instanceId:"i",apiToken:"t",
  fetchImpl:async(url,options)=>{request={url:String(url),body:JSON.parse(options.body)};return {ok:true,json:async()=>({idMessage:"p"})};}});
 await client.sendButtons({chatId:"+27821234567",message:"Choose",buttons:[{id:"a",title:"A"},{id:"b",title:"B"}]});
 assert.match(request.url,/sendInteractiveButtonsReply/);
 assert.equal(request.body.buttons[0].buttonId,"a");
});
test("Green API unavailable list and standard templates fail closed",async()=>{
 const client=createGreenApiClient({baseUrl:"https://api.green-api.com",instanceId:"i",apiToken:"t",fetchImpl:async()=>{throw new Error("must not call");}});
 await assert.rejects(client.sendList({}),{code:"PROVIDER_FEATURE_UNAVAILABLE",status:422});
 await assert.rejects(client.sendTemplate({chatId:"+27821234567",templateId:"approved",params:[]}),{code:"PROVIDER_TEMPLATE_UNAVAILABLE",status:422});
});

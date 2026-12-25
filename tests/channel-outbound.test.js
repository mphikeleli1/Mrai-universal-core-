import test from "node:test";
import assert from "node:assert/strict";
import { createWhatsAppFormatAdapter } from "../src/core/channel/format-adapter.js";

test("formats text and converts supported Markdown",()=>{
 const formatted=createWhatsAppFormatAdapter().format({type:"text",text:"Hello **there** and __you__"});
 assert.equal(formatted.text,"Hello *there* and _you_");
});
test("enforces WhatsApp quick reply button limit and unique IDs",()=>{
 const f=createWhatsAppFormatAdapter();
 assert.equal(f.format({type:"buttons",text:"Choose",buttons:[{id:"a",title:"A"},{id:"b",title:"B"},{id:"c",title:"C"}]}).buttons.length,3);
 assert.throws(()=>f.format({type:"buttons",text:"Choose",buttons:[{id:"a",title:"A"},{id:"b",title:"B"},{id:"c",title:"C"},{id:"d",title:"D"}]}),/up to 3/);
 assert.throws(()=>f.format({type:"buttons",text:"Choose",buttons:[{id:"a",title:"A"},{id:"a",title:"B"}]}),/Invalid/);
});
test("enforces list row limit and disables file sends until scanner",()=>{
 const f=createWhatsAppFormatAdapter();
 assert.throws(()=>f.format({type:"list",text:"Choose",rows:Array.from({length:11},(_,i)=>({id:String(i),title:"Row "+i}))}),/at most 10/);
 assert.throws(()=>f.format({type:"file",fileRef:"ref"}),{code:"MEDIA_DISABLED_PENDING_SCANNER"});
});

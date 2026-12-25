import test from "node:test";
import assert from "node:assert/strict";
import {createWhatsAppChannelRuntime} from "../src/infrastructure/whatsapp/runtime.js";

test("Batch B Core stub cannot be activated in production",()=>{
 assert.throws(()=>createWhatsAppChannelRuntime({db:{prepare(){}},env:{APP_ENV:"production"}}),{code:"PRODUCTION_BLOCKED_PENDING_AI_GATE"});
});

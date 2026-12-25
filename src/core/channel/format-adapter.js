const MAX_TEXT=4096;
function escapeWhatsAppText(text) { return String(text).replace(/\\/g,"\\\\"); }
function markdownToWhatsApp(text) { return String(text).replace(/\*\*(.+?)\*\*/g,"*$1*").replace(/__(.+?)__/g,"_$1_"); }
export function createWhatsAppFormatAdapter() {
 return {
  format(message) {
   if(!message || typeof message!=="object") throw new TypeError("Outbound message required");
   if(message.type==="text") {
    if(typeof message.text!=="string" || !message.text.trim() || message.text.length>MAX_TEXT) throw new TypeError("Invalid WhatsApp text");
    return {type:"text",text:escapeWhatsAppText(markdownToWhatsApp(message.text.trim()))};
   }
   if(message.type==="template") {
    if(typeof message.templateId!=="string" || !message.templateId || !Array.isArray(message.params??[])) throw new TypeError("Approved template ID and parameters required");
    return {type:"template",templateId:message.templateId,params:message.params??[]};
   }
   if(message.type==="buttons") {
    if(typeof message.text!=="string" || !Array.isArray(message.buttons) || message.buttons.length<1 || message.buttons.length>3) throw new TypeError("WhatsApp supports up to 3 quick reply buttons");
    const ids=new Set();
    for(const b of message.buttons) if(!b || typeof b.id!=="string" || !b.id || typeof b.title!=="string" || !b.title || b.title.length>20 || ids.has(b.id)) throw new TypeError("Invalid WhatsApp button");
    else ids.add(b.id);
    return {type:"buttons",text:escapeWhatsAppText(message.text),buttons:message.buttons.map(b=>({id:b.id,title:b.title}))};
   }
   if(message.type==="list") {
    if(typeof message.text!=="string" || !Array.isArray(message.rows) || message.rows.length<1 || message.rows.length>10) throw new TypeError("WhatsApp lists support at most 10 total rows");
    const ids=new Set();
    for(const row of message.rows) if(!row || typeof row.id!=="string" || !row.id || typeof row.title!=="string" || !row.title || row.title.length>24 || ids.has(row.id)) throw new TypeError("Invalid WhatsApp list row");
    else ids.add(row.id);
    return {type:"list",text:escapeWhatsAppText(message.text),rows:message.rows.map(r=>({id:r.id,title:r.title,description:typeof r.description==="string"?r.description.slice(0,72):""}))};
   }
   if(message.type==="file") throw Object.assign(new Error("File sending is disabled until malware scanning is available"),{code:"MEDIA_DISABLED_PENDING_SCANNER"});
   throw new TypeError("Unsupported WhatsApp outbound message type");
  }
 };
}

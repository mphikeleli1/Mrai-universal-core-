export function createGreenApiClient({baseUrl,instanceId,apiToken,fetchImpl=fetch,wabaEnabled=false}) {
  if(!baseUrl || !instanceId || !apiToken || typeof fetchImpl!=="function") throw new TypeError("Green API configuration is incomplete");
  const root=new URL(baseUrl);
  if(root.protocol!=="https:") throw new TypeError("Green API must use HTTPS");
  async function request(method,body) {
    const url=new URL("/waInstance"+encodeURIComponent(instanceId)+"/"+method+"/"+encodeURIComponent(apiToken),root);
    const response=await fetchImpl(url,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(body),redirect:"error"});
    if(!response.ok) throw Object.assign(new Error("Green API request failed"),{code:"PROVIDER_HTTP_ERROR",status:response.status});
    const result=await response.json();
    if(!result?.idMessage) throw Object.assign(new Error("Provider response missing message ID"),{code:"PROVIDER_INVALID_RESPONSE"});
    return {providerMessageId:result.idMessage};
  }
  return {
    sendText({chatId,message}) { return request("sendMessage",{chatId,message}); },
    sendButtons({chatId,message,buttons}) {
      return request("sendInteractiveButtonsReply",{chatId,body:message,buttons:buttons.map(b=>({buttonId:b.id,buttonText:b.title}))});
    },
    async sendList() {
      throw Object.assign(new Error("Green API list-message method is currently unavailable; refusing to silently substitute another format"),{code:"PROVIDER_FEATURE_UNAVAILABLE",status:501});
    },
    sendTemplate({chatId,templateId,params=[]}) {
      if(!wabaEnabled) throw Object.assign(new Error("Approved templates require Green API WABA; standard Green API template method is unavailable"),{code:"PROVIDER_TEMPLATE_UNAVAILABLE",status:501});
      if(!templateId || !Array.isArray(params)) throw new TypeError("WABA template ID and parameters required");
      return request("sendTemplate",{chatId,templateId,params});
    }
  };
}

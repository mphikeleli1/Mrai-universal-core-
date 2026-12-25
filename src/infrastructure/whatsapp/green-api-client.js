export function createGreenApiClient({ baseUrl, instanceId, apiToken, fetchImpl = fetch }) {
  if (!baseUrl || !instanceId || !apiToken || typeof fetchImpl !== "function") throw new TypeError("Green API configuration is incomplete");
  const root = new URL(baseUrl);
  if (root.protocol !== "https:") throw new TypeError("Green API must use HTTPS");
  async function request(method, body) {
    const url = new URL(`/waInstance${encodeURIComponent(instanceId)}/${method}/${encodeURIComponent(apiToken)}`, root);
    const response = await fetchImpl(url, { method:"POST", headers:{ "content-type":"application/json" }, body:JSON.stringify(body), redirect:"error" });
    if (!response.ok) throw Object.assign(new Error("Green API request failed"), { code:"PROVIDER_HTTP_ERROR", status:response.status });
    return response.json();
  }
  return {
    async sendText({ chatId, message }) {
      const result = await request("sendMessage", { chatId, message });
      if (!result?.idMessage) throw Object.assign(new Error("Provider response missing message ID"),{code:"PROVIDER_INVALID_RESPONSE"});
      return { providerMessageId:result.idMessage };
    },
    async sendButtons({ chatId, message, buttons }) {
      const result = await request("sendButtons", { chatId, message, buttons:buttons.map(b=>({buttonId:b.id,buttonText:b.title})) });
      if (!result?.idMessage) throw Object.assign(new Error("Provider response missing message ID"),{code:"PROVIDER_INVALID_RESPONSE"});
      return { providerMessageId:result.idMessage };
    },
    async sendList({ chatId, message, rows }) {
      const result = await request("sendListMessage", { chatId, message, buttonText:"Choose", sections:[{title:"Options",rows:rows.map(r=>({rowId:r.id,title:r.title,description:r.description}))}] });
      if (!result?.idMessage) throw Object.assign(new Error("Provider response missing message ID"),{code:"PROVIDER_INVALID_RESPONSE"});
      return { providerMessageId:result.idMessage };
    }
  };
}

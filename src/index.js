import { createWhatsAppChannelRuntime } from "./infrastructure/whatsapp/runtime.js";

export default {
  async fetch(request,env,context) {
    const runtime=createWhatsAppChannelRuntime({db:env.DB,env});
    return runtime.fetch(request,context);
  }
};

const MAX_TEXT_LENGTH_DEFAULT = 4096;

export function createMessageNormalizer({ maxTextLength = MAX_TEXT_LENGTH_DEFAULT } = {}) {
  if (!Number.isSafeInteger(maxTextLength) || maxTextLength < 1 || maxTextLength > 65536) throw new TypeError("Invalid text length limit");
  return {
    normalize(input) {
      if (!input || typeof input !== "object") return { supported:false, messageType:"unsupported", failureCode:"malformed_message" };
      const type = input.type;
      if (type === "text") {
        if (typeof input.text !== "string") return { supported:false, messageType:"unsupported", failureCode:"malformed_text" };
        const text = input.text.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "").replace(/[ \t]+/g, " ").replace(/\r\n?/g, "\n").trim();
        if (!text || text.length > maxTextLength) return { supported:false, messageType:"unsupported", failureCode:!text ? "empty_text" : "text_too_long" };
        return { supported:true, messageType:"text", text };
      }
      if (type === "link") {
        if (typeof input.url !== "string") return { supported:false, messageType:"unsupported", failureCode:"malformed_link" };
        try {
          const url = new URL(input.url);
          if (!["http:","https:"].includes(url.protocol) || url.username || url.password) throw new Error();
          return { supported:true, messageType:"link", url:url.toString() };
        } catch { return { supported:false, messageType:"unsupported", failureCode:"invalid_link" }; }
      }
      if (["voice","photo","document"].includes(type)) {
        if (typeof input.mediaRef !== "string" || !input.mediaRef) return { supported:false, messageType:"unsupported", failureCode:"missing_media_reference" };
        return { supported:true, messageType:type, mediaRef:input.mediaRef, mimeType:typeof input.mimeType === "string" ? input.mimeType : null,
          sizeBytes:Number.isSafeInteger(input.sizeBytes) && input.sizeBytes >= 0 ? input.sizeBytes : null,
          fileName:typeof input.fileName === "string" ? input.fileName.slice(0,255) : null,
          mediaStatus:"refused_pending_scanner" };
      }
      if (type === "button_reply" || type === "list_reply") {
        if (typeof input.choiceId !== "string" || !input.choiceId) return { supported:false, messageType:"unsupported", failureCode:"missing_choice_id" };
        return { supported:true, messageType:type, choiceId:input.choiceId.slice(0,256), title:typeof input.title === "string" ? input.title.slice(0,256) : null };
      }
      return { supported:false, messageType:"unsupported", failureCode:"unsupported_message_type" };
    }
  };
}

export function createHmacHasher({keyProvider,cryptoImpl=globalThis.crypto}){
 if(!keyProvider?.getHmacKey)throw new TypeError("HMAC key provider required");
 return {async digest(keyId,value){const raw=await keyProvider.getHmacKey(keyId);const key=await cryptoImpl.subtle.importKey("raw",raw,{name:"HMAC",hash:"SHA-256"},false,["sign"]);const sig=await cryptoImpl.subtle.sign("HMAC",key,new TextEncoder().encode(value));return [...new Uint8Array(sig)].map(b=>b.toString(16).padStart(2,"0")).join("");}};
}
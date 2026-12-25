const enc=b=>btoa(String.fromCharCode(...new Uint8Array(b)));
const dec=s=>Uint8Array.from(atob(s),c=>c.charCodeAt(0));
export function createAesGcmSealer({keyProvider,cryptoImpl=globalThis.crypto}){
 if(!keyProvider?.getEncryptionKey)throw new TypeError("Encryption key provider required");
 return {
  async seal({ownerUserId,payloadId,purpose,plaintext,keyId}){if(!ownerUserId||!payloadId||!purpose||typeof plaintext!=="string"||!keyId)throw new TypeError("Invalid protected payload");const raw=await keyProvider.getEncryptionKey(keyId);const key=await cryptoImpl.subtle.importKey("raw",raw,{name:"AES-GCM"},false,["encrypt"]);const nonce=cryptoImpl.getRandomValues(new Uint8Array(12));const aad=new TextEncoder().encode(JSON.stringify([ownerUserId,payloadId,purpose]));const data=new Uint8Array(await cryptoImpl.subtle.encrypt({name:"AES-GCM",iv:nonce,additionalData:aad,tagLength:128},key,new TextEncoder().encode(plaintext)));return {payloadId,ownerUserId,purpose,keyId,algorithm:"AES-256-GCM",nonceB64:enc(nonce),ciphertextB64:enc(data.slice(0,-16)),authTagB64:enc(data.slice(-16))};},
  async open(r){const raw=await keyProvider.getEncryptionKey(r.keyId);const key=await cryptoImpl.subtle.importKey("raw",raw,{name:"AES-GCM"},false,["decrypt"]);const aad=new TextEncoder().encode(JSON.stringify([r.ownerUserId,r.payloadId,r.purpose]));const combined=new Uint8Array([...dec(r.ciphertextB64),...dec(r.authTagB64)]);const clear=await cryptoImpl.subtle.decrypt({name:"AES-GCM",iv:dec(r.nonceB64),additionalData:aad,tagLength:128},key,combined);return new TextDecoder().decode(clear);}
 };
}
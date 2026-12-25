export function canonicalize(v){
 if(v===null||typeof v==="string"||typeof v==="boolean") return JSON.stringify(v);
 if(typeof v==="number"){if(!Number.isFinite(v))throw new TypeError("Non-finite number");return JSON.stringify(v);}
 if(Array.isArray(v))return "["+v.map(canonicalize).join(",")+"]";
 if(typeof v!=="object"||Object.getPrototypeOf(v)!==Object.prototype)throw new TypeError("Only plain JSON values supported");
 return "{"+Object.keys(v).sort().map(k=>JSON.stringify(k)+":"+canonicalize(v[k])).join(",")+"}";
}
export async function sha256Hex(v,cryptoImpl=globalThis.crypto){
 const data=new TextEncoder().encode(typeof v==="string"?v:canonicalize(v));
 const digest=await cryptoImpl.subtle.digest("SHA-256",data);
 return [...new Uint8Array(digest)].map(x=>x.toString(16).padStart(2,"0")).join("");
}
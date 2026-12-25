export function canonicalize(v,seen=new Set()){
 if(v===null||typeof v==="string"||typeof v==="boolean") return JSON.stringify(v);
 if(typeof v==="number"){if(!Number.isFinite(v))throw new TypeError("Non-finite number");return JSON.stringify(v);}
 if(Array.isArray(v)){if(seen.has(v))throw new TypeError("Circular JSON value");seen.add(v);const out="["+v.map(x=>{if(x===undefined||typeof x==="function"||typeof x==="symbol")throw new TypeError("Unsupported JSON value");return canonicalize(x,seen);}).join(",")+"]";seen.delete(v);return out;}
 if(typeof v!=="object"||Object.getPrototypeOf(v)!==Object.prototype)throw new TypeError("Only plain JSON values supported");
 if(seen.has(v))throw new TypeError("Circular JSON value");seen.add(v);
 const keys=Object.keys(v).sort();for(const k of keys)if(v[k]===undefined||typeof v[k]==="function"||typeof v[k]==="symbol")throw new TypeError("Unsupported JSON value");
 const out="{"+keys.map(k=>JSON.stringify(k)+":"+canonicalize(v[k],seen)).join(",")+"}";seen.delete(v);return out;
}
export async function sha256Hex(v,cryptoImpl=globalThis.crypto){
 const data=new TextEncoder().encode(typeof v==="string"?v:canonicalize(v));
 const digest=await cryptoImpl.subtle.digest("SHA-256",data);
 return [...new Uint8Array(digest)].map(x=>x.toString(16).padStart(2,"0")).join("");
}

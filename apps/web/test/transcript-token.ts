const base64Url = (bytes: Uint8Array | string): string => {
  const binary = typeof bytes === "string" ? bytes : String.fromCharCode(...Array.from(bytes));
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
};

export const signTranscriptToken = async (claims: Record<string, unknown>, secret = "secret") => {
  const payload = { aud: "conclave-transcript-worker", exp: Math.floor(Date.now() / 1000) + 60, ...claims };
  const input = `${base64Url(JSON.stringify({ alg: "HS256", typ: "JWT" }))}.${base64Url(JSON.stringify(payload))}`;
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const signature = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(input));
  return `${input}.${base64Url(new Uint8Array(signature))}`;
};

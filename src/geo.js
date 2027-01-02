function isPrivateIp(ip) {
  return !ip
    || ip === "0.0.0.0"
    || ip === "::1"
    || ip.startsWith("127.")
    || ip.startsWith("10.")
    || ip.startsWith("192.168.")
    || /^172\.(1[6-9]|2\d|3[01])\./.test(ip);
}

function providerTimeout() {
  return Number(process.env.GEO_PROVIDER_TIMEOUT_MS || 1500);
}

export async function providerA(ip) {
  const response = await fetch(`http://ip-api.com/json/${encodeURIComponent(ip)}?fields=status,message,country,regionName,city,query`, {
    signal: AbortSignal.timeout(providerTimeout()),
  });
  if (!response.ok) throw new Error("Provider A returned an HTTP error");

  const data = await response.json();
  if (data.status !== "success") throw new Error(data.message || "Provider A lookup failed");

  return {
    provider: "ip-api",
    country: data.country || null,
    region: data.regionName || null,
    city: data.city || null,
  };
}

export async function providerB(ip) {
  const response = await fetch(`https://ipapi.co/${encodeURIComponent(ip)}/json/`, {
    signal: AbortSignal.timeout(providerTimeout()),
  });
  if (!response.ok) throw new Error("Provider B returned an HTTP error");

  const data = await response.json();
  if (data.error) throw new Error(data.reason || "Provider B lookup failed");

  return {
    provider: "ipapi-co",
    country: data.country_name || null,
    region: data.region || null,
    city: data.city || null,
  };
}

export async function enrichGeo(ip, providers = [providerA, providerB]) {
  if (isPrivateIp(ip)) return null;

  for (const provider of providers) {
    try {
      const geo = await provider(ip);
      if (geo) return geo;
    } catch {
      // Try the next provider. A geo outage must not block submission storage.
    }
  }

  return null;
}

export const siteOf = (address: string): string => {
  try {
    const { protocol, host } = new URL(address);
    const site = host.replace(/^www\./, "");
    return protocol === "http:" ? `http://${site}` : site;
  } catch {
    return address;
  }
};

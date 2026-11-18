export const configURL = (baseURI) => new URL("game-config.json", baseURI).href;

export async function loadWebsocketAddress(baseURI, pageURL, signal, fetcher = globalThis.fetch) {
  const response = await fetcher(configURL(baseURI), { cache: "no-store", signal });
  if (!response.ok) throw new Error("설정을 불러오지 못했어요.");
  return websocketAddress(await response.json(), pageURL);
}

export function websocketAddress(config, pageURL) {
  const page = new URL(pageURL);
  const base = config.base_path ?? "/";
  if (!/^\/(?:[A-Za-z0-9_-]+\/)*$/.test(base)) throw new Error("게임 경로 설정을 확인해 주세요.");
  const url = new URL(config.ws_url || `${base}ws`, page);
  if (!["http:", "https:", "ws:", "wss:"].includes(url.protocol) || url.username || url.password) {
    throw new Error("게임 서버 주소를 확인해 주세요.");
  }
  if (url.protocol === "http:") url.protocol = "ws:";
  if (url.protocol === "https:") url.protocol = "wss:";
  // Root local development uses two public ports. A deployment prefix uses
  // the current origin's gateway; internal port 8000 must not leak outside.
  if (!config.ws_url && base === "/") {
    if (!Number.isInteger(config.game_port) || config.game_port < 1 || config.game_port > 65535) {
      throw new Error("게임 서버 포트를 확인해 주세요.");
    }
    url.port = String(config.game_port);
  }
  if (page.protocol === "https:" && url.protocol !== "wss:") {
    throw new Error("HTTPS 화면에서는 WSS 연결이 필요해요.");
  }
  return url.href;
}

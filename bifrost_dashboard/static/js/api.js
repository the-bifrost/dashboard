/**
 * Bifrost Dispatcher v2.0.0 — Cliente REST + WebSocket /events desacoplado.
 * - Armazena URL e API Key no localStorage (com fallback para defaults do servidor).
 * - Envia X-API-Key no REST e ?api_key= no WS /events.
 * - Gerencia estado offline graciosamente sem poluir o console.
 */
(function () {
  const STORAGE_URL_KEY = "bifrost.dispatcher_url";
  const STORAGE_APIKEY_KEY = "bifrost.api_key";

  function normalizeBaseUrl(url) {
    const raw = (url || "").trim();
    if (!raw) return window.BIFROST_DEFAULTS?.dispatcherUrl || "http://localhost:8000";
    return raw.replace(/\/+$/, "");
  }

  function toWsUrl(httpUrl, apiKey) {
    const base = normalizeBaseUrl(httpUrl);
    let wsBase;
    if (base.startsWith("https://")) {
      wsBase = "wss://" + base.slice("https://".length);
    } else if (base.startsWith("http://")) {
      wsBase = "ws://" + base.slice("http://".length);
    } else {
      wsBase = "ws://" + base;
    }
    const url = new URL(`${wsBase}/events`);
    if (apiKey) {
      url.searchParams.set("api_key", apiKey);
    }
    return url.toString();
  }

  class BifrostClient {
    constructor() {
      this.status = {
        online: false,
        checking: false,
        system: null,
        wsState: "disconnected", // disconnected | connecting | connected | unauthorized
        lastError: null,
        lastCheckedAt: null,
        eventCount: 0,
      };
      this.ws = null;
      this.reconnectTimer = null;
      this.healthTimer = null;
      this._healthPromise = null;
      this.listeners = new Map(); // event -> Set<fn>
    }

    getConfig() {
      const defaults = window.BIFROST_DEFAULTS || {
        dispatcherUrl: "http://localhost:8000",
        apiKey: "",
      };
      const url = normalizeBaseUrl(localStorage.getItem(STORAGE_URL_KEY) || defaults.dispatcherUrl);
      const apiKey = (localStorage.getItem(STORAGE_APIKEY_KEY) ?? defaults.apiKey ?? "").trim();
      return { url, apiKey };
    }

    setConfig({ url, apiKey }) {
      const cleanUrl = normalizeBaseUrl(url);
      const cleanKey = (apiKey || "").trim();
      localStorage.setItem(STORAGE_URL_KEY, cleanUrl);
      localStorage.setItem(STORAGE_APIKEY_KEY, cleanKey);
      this.emit("config_changed", { url: cleanUrl, apiKey: cleanKey });
      return this.reconnect();
    }

    on(event, fn) {
      if (!this.listeners.has(event)) this.listeners.set(event, new Set());
      this.listeners.get(event).add(fn);
      return () => this.listeners.get(event)?.delete(fn);
    }

    emit(event, payload) {
      this.listeners.get(event)?.forEach((fn) => {
        try {
          fn(payload);
        } catch (err) {
          console.error(`[BifrostClient] listener error (${event}):`, err);
        }
      });
    }

    async request(path, options = {}) {
      const { url, apiKey } = this.getConfig();
      const headers = new Headers(options.headers || {});
      if (options.body !== undefined && !headers.has("Content-Type")) {
        headers.set("Content-Type", "application/json");
      }
      if (apiKey) {
        headers.set("X-API-Key", apiKey);
      }

      const controller = new AbortController();
      const timeoutMs = options.timeoutMs || 6000;
      const timer = setTimeout(() => controller.abort(), timeoutMs);

      try {
        const res = await fetch(`${url}${path}`, {
          method: options.method || "GET",
          headers,
          body:
            options.body !== undefined
              ? typeof options.body === "string"
                ? options.body
                : JSON.stringify(options.body)
              : undefined,
          signal: controller.signal,
        });

        const contentType = res.headers.get("content-type") || "";
        const data = contentType.includes("application/json")
          ? await res.json().catch(() => null)
          : await res.text().catch(() => "");

        if (!res.ok) {
          const err = new Error(
            (data && (data.detail || data.message)) || `HTTP ${res.status} ${res.statusText}`
          );
          err.status = res.status;
          err.data = data;
          throw err;
        }
        return data;
      } catch (err) {
        if (err.name === "AbortError") {
          const timeoutErr = new Error(
            `Tempo limite excedido ao conectar à Dispatcher em ${url}.`
          );
          timeoutErr.status = 0;
          timeoutErr.offline = true;
          throw timeoutErr;
        }
        if (err.status === undefined) {
          const rawMsg = String(err.message || "");
          const isNetwork =
            err instanceof TypeError ||
            /failed to fetch|networkerror|load failed|fetch/i.test(rawMsg);
          const friendly = isNetwork
            ? `Não foi possível conectar à Dispatcher em ${url}. Verifique se o serviço está ativo.`
            : rawMsg || `Dispatcher indisponível em ${url}.`;
          const netErr = new Error(friendly);
          netErr.status = 0;
          netErr.offline = true;
          throw netErr;
        }
        throw err;
      } finally {
        clearTimeout(timer);
      }
    }

    async waitReady() {
      if (this._healthPromise) {
        await this._healthPromise;
      }
      return this.status.online;
    }

    async checkHealth({ connectWs = true } = {}) {
      const wasOnline = this.status.online;
      this.status.checking = true;
      this.emit("status_changed", { ...this.status });

      const run = (async () => {
        try {
          const res = await this.request("/", { timeoutMs: 3500 });
          this.status.online = true;
          this.status.system = res?.system || "Bifrost Dispatcher";
          this.status.lastError = null;
          this.status.lastCheckedAt = new Date().toISOString();
          this.status.checking = false;
          this.emit("status_changed", { ...this.status });

          if (connectWs && (!this.ws || this.ws.readyState === WebSocket.CLOSED)) {
            this.connectWebSocket();
          }
          if (!wasOnline) {
            this.emit("online", { ...this.status });
          }
          return { ok: true, data: res };
        } catch (err) {
          this.status.online = false;
          this.status.system = null;
          this.status.lastError = err.message || "Dispatcher indisponível";
          this.status.lastCheckedAt = new Date().toISOString();
          this.status.checking = false;
          this.disconnectWebSocket();
          this.emit("status_changed", { ...this.status });
          return { ok: false, error: err };
        }
      })();

      this._healthPromise = run;
      try {
        return await run;
      } finally {
        if (this._healthPromise === run) {
          this._healthPromise = null;
        }
      }
    }

    connectWebSocket() {
      this.disconnectWebSocket();
      const { url, apiKey } = this.getConfig();
      const wsUrl = toWsUrl(url, apiKey);

      this.status.wsState = "connecting";
      this.emit("status_changed", { ...this.status });

      try {
        const socket = new WebSocket(wsUrl);
        this.ws = socket;

        socket.onopen = () => {
          if (this.ws !== socket) return;
          this.status.wsState = "connected";
          this.emit("status_changed", { ...this.status });
        };

        socket.onmessage = (evt) => {
          try {
            const parsed = JSON.parse(evt.data);
            this.status.eventCount += 1;
            const eventName = parsed?.event || "unknown";
            const eventData = parsed?.data ?? parsed;
            this.emit("ws_any", { event: eventName, data: eventData, ts: Date.now() });
            this.emit(`ws:${eventName}`, eventData);
            this.emit("status_changed", { ...this.status });
          } catch {
            // Ignora payload malformado
          }
        };

        socket.onclose = (evt) => {
          if (this.ws !== socket) return;
          this.ws = null;
          if (evt.code === 1008) {
            this.status.wsState = "unauthorized";
            this.status.lastError = "WebSocket recusado (API Key inválida ou ausente).";
          } else {
            this.status.wsState = "disconnected";
          }
          this.emit("status_changed", { ...this.status });

          if (evt.code !== 1008 && this.status.online) {
            clearTimeout(this.reconnectTimer);
            this.reconnectTimer = setTimeout(() => {
              this.checkHealth({ connectWs: true });
            }, 5000);
          }
        };

        socket.onerror = () => {
          // Tratado no onclose
        };
      } catch {
        this.status.wsState = "disconnected";
        this.emit("status_changed", { ...this.status });
      }
    }

    disconnectWebSocket() {
      clearTimeout(this.reconnectTimer);
      if (this.ws) {
        const old = this.ws;
        this.ws = null;
        try {
          old.close();
        } catch {
          // noop
        }
      }
      if (this.status.wsState !== "disconnected") {
        this.status.wsState = "disconnected";
      }
    }

    async reconnect() {
      this.disconnectWebSocket();
      return this.checkHealth({ connectWs: true });
    }

    startPolling() {
      clearInterval(this.healthTimer);
      const initial = this.checkHealth({ connectWs: true });
      this.healthTimer = setInterval(() => {
        if (!this.status.online) {
          this.checkHealth({ connectWs: true });
        }
      }, 15000);
      return initial;
    }

    // --- Endpoints tipados da Dispatcher v2.0.0 ---
    getHealth() {
      return this.request("/");
    }
    getDevices() {
      return this.request("/devices");
    }
    createDevice(payload) {
      return this.request("/devices", { method: "POST", body: payload });
    }
    updateDevice(deviceId, payload) {
      return this.request(`/devices/${encodeURIComponent(deviceId)}`, {
        method: "PUT",
        body: payload,
      });
    }
    deleteDevice(deviceId) {
      return this.request(`/devices/${encodeURIComponent(deviceId)}`, { method: "DELETE" });
    }
    getStates() {
      return this.request("/states");
    }
    getHistory(deviceId = "", limit = 50) {
      const qs = new URLSearchParams({ limit: String(limit) });
      if (deviceId) qs.set("device_id", deviceId);
      return this.request(`/history?${qs.toString()}`);
    }
    sendMessage(envelope) {
      return this.request("/messages", { method: "POST", body: envelope });
    }
    getPairingStatus() {
      return this.request("/onboarding/pairing");
    }
    setPairingStatus(enabled, ttlSeconds = 120) {
      return this.request("/onboarding/pairing", {
        method: "POST",
        body: { enabled: Boolean(enabled), ttl_seconds: Number(ttlSeconds) },
      });
    }
    getPendingDevices() {
      return this.request("/onboarding/pending");
    }
    approvePending(deviceId, override = null) {
      return this.request(`/onboarding/pending/${encodeURIComponent(deviceId)}/approve`, {
        method: "POST",
        body: override || {},
      });
    }
    rejectPending(deviceId) {
      return this.request(`/onboarding/pending/${encodeURIComponent(deviceId)}`, {
        method: "DELETE",
      });
    }
    getAutomations() {
      return this.request("/automations");
    }
    saveAutomations(doc) {
      return this.request("/automations", { method: "POST", body: doc });
    }
  }

  window.BifrostAPI = new BifrostClient();
})();

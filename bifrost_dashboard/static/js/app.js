/**
 * Bifrost Dashboard — Controlador Principal (Overview, Dispositivos/Onboarding, Configurações)
 * Integrado com HTMX (htmx:afterSwap) e BifrostAPI (REST + WS /events).
 */
(function () {
  const VIEW_META = {
    overview: { title: "Painel", subtitle: "Como estão seus dispositivos agora" },
    devices: { title: "Dispositivos", subtitle: "Cadastrar, parear e acompanhar o acesso" },
    flows: { title: "Automações", subtitle: "Quando algo acontecer, faça outra coisa" },
    settings: { title: "Configurações", subtitle: "Conexão com a Dispatcher" },
  };

  const state = {
    activeView: "overview",
    devices: [],
    states: Object.create(null),
    history: [],
    historyChart: null,
    liveFeed: [],
    pairing: { enabled: false, remaining_seconds: 0, timerId: null },
    pending: [],
    securityAlerts: [],
  };

  function escHtml(value) {
    return String(value ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function formatTime(ts) {
    if (!ts) return "—";
    try {
      const normalized =
        typeof ts === "string" && /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}/.test(ts)
          ? `${ts.replace(" ", "T")}Z`
          : ts;
      const d =
        typeof normalized === "number"
          ? new Date(normalized > 1e12 ? normalized : normalized * 1000)
          : new Date(normalized);
      if (Number.isNaN(d.getTime())) return String(ts);
      return d.toLocaleTimeString("pt-BR", { hour12: false });
    } catch {
      return String(ts);
    }
  }

  function protoBadge(proto) {
    const p = String(proto || "other").toLowerCase();
    const map = {
      mqtt: { cls: "badge-mqtt", icon: "mdi-lan-connect", label: "MQTT" },
      espnow: { cls: "badge-espnow", icon: "mdi-wifi-sync", label: "ESP-NOW" },
      lora: { cls: "badge-lora", icon: "mdi-radio-tower", label: "LoRa" },
      api: { cls: "badge-api", icon: "mdi-api", label: "API" },
    };
    const meta = map[p] || { cls: "badge-other", icon: "mdi-chip", label: p.toUpperCase() };
    return `<span class="badge-proto ${meta.cls}"><i class="mdi ${meta.icon} text-xs"></i>${escHtml(meta.label)}</span>`;
  }

  function toast(message, type = "info") {
    const stack = document.getElementById("bf-toast-stack");
    if (!stack) return;
    const styles = {
      ok: "bg-emerald-950/95 border-emerald-500/40 text-emerald-200",
      err: "bg-red-950/95 border-red-500/45 text-red-200",
      warn: "bg-amber-950/95 border-amber-500/45 text-amber-200",
      info: "bg-bf-dark/95 border-bf-blue/45 text-sky-100",
    };
    const icons = {
      ok: "mdi-check-circle-outline text-emerald-400",
      err: "mdi-alert-circle-outline text-red-400",
      warn: "mdi-alert-outline text-amber-400",
      info: "mdi-information-outline text-bf-blue",
    };
    const el = document.createElement("div");
    el.className = `pointer-events-auto rounded-xl border px-4 py-3 shadow-xl backdrop-blur-md flex items-start gap-2.5 text-xs ${styles[type] || styles.info}`;
    el.innerHTML = `<i class="mdi ${icons[type] || icons.info} text-base mt-0.5 shrink-0"></i><div class="flex-1 leading-relaxed">${escHtml(message)}</div>`;
    stack.appendChild(el);
    setTimeout(() => {
      el.style.opacity = "0";
      el.style.transition = "opacity 0.25s ease";
      setTimeout(() => el.remove(), 260);
    }, 4200);
  }

  let modalLocked = false;

  function openModal(title, htmlContent, { locked = false } = {}) {
    modalLocked = locked;
    const backdrop = document.getElementById("bf-modal-backdrop");
    const titleEl = document.getElementById("bf-modal-title");
    const bodyEl = document.getElementById("bf-modal-body");
    if (!backdrop || !titleEl || !bodyEl) return;
    titleEl.textContent = title;
    bodyEl.innerHTML = htmlContent;
    backdrop.classList.remove("hidden");
    backdrop.classList.add("flex");
    bodyEl.querySelector("input:not([disabled]), select, textarea")?.focus();
  }

  // Clique fora ou Escape: ignorado quando o conteúdo não pode ser recuperado
  function dismissModal() {
    if (!modalLocked) closeModal();
  }

  function closeModal() {
    const backdrop = document.getElementById("bf-modal-backdrop");
    if (!backdrop) return;
    backdrop.classList.add("hidden");
    backdrop.classList.remove("flex");
    // Apaga o conteúdo: o token de exibição única não pode ficar no DOM
    document.getElementById("bf-modal-body")?.replaceChildren();
  }

  function toggleSidebar(open) {
    const sidebar = document.getElementById("app-sidebar");
    const backdrop = document.getElementById("mobile-sidebar-backdrop");
    if (!sidebar || !backdrop) return;
    if (open) {
      sidebar.classList.remove("-translate-x-full");
      backdrop.classList.remove("hidden");
    } else {
      sidebar.classList.add("-translate-x-full");
      backdrop.classList.add("hidden");
    }
  }

  function copyText(text, label = "Copiado") {
    if (navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(text).then(
        () => toast(`${label} para a área de transferência.`, "ok"),
        () => toast("Não foi possível copiar automaticamente.", "warn")
      );
    } else {
      toast("Clipboard indisponível neste navegador.", "warn");
    }
  }

  // --- Status Global (Topbar + Sidebar + Banner Offline) ---
  function updateConnectionUI(status) {
    const { url } = window.BifrostAPI.getConfig();

    const sidebarUrl = document.getElementById("sidebar-url");
    if (sidebarUrl) {
      sidebarUrl.textContent = url;
      sidebarUrl.title = url;
    }

    const banner = document.getElementById("offline-banner");
    const bannerUrl = document.getElementById("offline-banner-url");
    if (bannerUrl) bannerUrl.textContent = url;
    if (banner) {
      if (!status.online && !status.checking) banner.classList.remove("hidden");
      else banner.classList.add("hidden");
    }

    const topBadge = document.getElementById("topbar-status-badge");
    const sideApi = document.getElementById("sidebar-api-pill");
    if (topBadge) {
      if (status.checking) {
        topBadge.className =
          "flex items-center gap-2 px-3 py-1.5 rounded-full text-xs font-medium bg-white/5 border border-white/10 text-slate-300";
        topBadge.innerHTML = `<span class="w-2 h-2 rounded-full bg-bf-blue animate-pulse"></span><span>Verificando</span>`;
      } else if (status.online) {
        topBadge.className =
          "flex items-center gap-2 px-3 py-1.5 rounded-full text-xs font-medium bg-emerald-500/15 border border-emerald-500/35 text-emerald-300";
        topBadge.innerHTML = `<span class="w-2 h-2 rounded-full bg-emerald-400"></span><span>Online</span>`;
      } else {
        topBadge.className =
          "flex items-center gap-2 px-3 py-1.5 rounded-full text-xs font-medium bg-amber-500/15 border border-amber-500/35 text-amber-300";
        topBadge.innerHTML = `<span class="w-2 h-2 rounded-full bg-amber-400"></span><span>Offline</span>`;
      }
    }

    if (sideApi) {
      if (status.online) {
        sideApi.innerHTML = `<span class="w-2 h-2 rounded-full bg-emerald-400"></span><span class="text-emerald-300">Online</span>`;
      } else if (status.checking) {
        sideApi.innerHTML = `<span class="w-2 h-2 rounded-full bg-bf-blue animate-pulse"></span><span class="text-sky-300">Checando…</span>`;
      } else {
        sideApi.innerHTML = `<span class="w-2 h-2 rounded-full bg-amber-400"></span><span class="text-amber-300">Offline</span>`;
      }
    }

    const sideWs = document.getElementById("sidebar-ws-pill");
    if (sideWs) {
      const wsLabels = {
        connected: `<span class="text-emerald-300">Conectado</span>`,
        connecting: `<span class="text-sky-300">Conectando…</span>`,
        unauthorized: `<span class="text-red-400">401 API Key</span>`,
        disconnected: `<span class="text-slate-500">Desconectado</span>`,
      };
      sideWs.innerHTML = wsLabels[status.wsState] || wsLabels.disconnected;
    }

    if (state.activeView === "settings") {
      renderSettingsDiagnostics(status);
    }
  }

  function updateNavBadge() {
    const badge = document.getElementById("nav-badge-devices");
    if (!badge) return;
    const total = state.pending.length + state.securityAlerts.length;
    if (total > 0) {
      badge.textContent = String(total);
      badge.classList.remove("hidden");
    } else {
      badge.classList.add("hidden");
    }
  }

  // --- Navegação e Inicialização de Visões ---
  function detectActiveView() {
    const root = document.querySelector("#view-container [data-view]");
    return root ? root.getAttribute("data-view") : "overview";
  }

  function syncNavUI(viewName) {
    state.activeView = viewName;
    document.querySelectorAll("[data-nav]").forEach((el) => {
      if (el.getAttribute("data-nav") === viewName) el.classList.add("active");
      else el.classList.remove("active");
    });
    const meta = VIEW_META[viewName] || VIEW_META.overview;
    const titleEl = document.getElementById("topbar-title");
    const subEl = document.getElementById("topbar-subtitle");
    if (titleEl) titleEl.textContent = meta.title;
    if (subEl) subEl.textContent = meta.subtitle;

    // P2.2: Ocultar botão "Configurar" no banner offline quando já estiver em /settings
    const cfgBtn = document.getElementById("offline-banner-config-btn");
    if (cfgBtn) {
      if (viewName === "settings") cfgBtn.classList.add("hidden");
      else cfgBtn.classList.remove("hidden");
    }
  }

  async function initActiveView() {
    const viewName = detectActiveView();
    syncNavUI(viewName);

    // Garante que o healthcheck inicial termine antes de decidir entre online/offline
    if (window.BifrostAPI?.waitReady) {
      await window.BifrostAPI.waitReady();
    }

    if (viewName === "overview") {
      await loadOverview();
    } else if (viewName === "devices") {
      await loadDevicesView();
    } else if (viewName === "flows") {
      if (window.BifrostFlowEditor) {
        await window.BifrostFlowEditor.init();
      }
    } else if (viewName === "settings") {
      initSettingsView();
    }
  }

  async function refreshCurrentView(recheckHealth = false) {
    if (recheckHealth) {
      await window.BifrostAPI.checkHealth({ connectWs: true });
    }
    await initActiveView();
  }

  async function retryConnection() {
    const res = await window.BifrostAPI.reconnect();
    if (res.ok) {
      toast("Conectado à Bifrost Dispatcher v2.0.0!", "ok");
      await initActiveView();
    } else {
      toast(res.error?.message || "Dispatcher ainda indisponível.", "warn");
    }
  }

  // =========================================================================
  // VISÃO 1: OVERVIEW & TELEMETRIA
  // =========================================================================
  async function loadOverview() {
    renderLiveFeed();
    if (!window.BifrostAPI.status.online) {
      renderOverviewOffline();
      return;
    }

    try {
      const [devices, states] = await Promise.all([
        window.BifrostAPI.getDevices(),
        window.BifrostAPI.getStates(),
      ]);
      state.devices = Array.isArray(devices) ? devices : [];
      state.states = Object.assign(Object.create(null), states);

      populateHistoryDeviceSelect();
      updateOverviewKpis();
      renderOverviewDevices();
      await loadHistory();
    } catch (err) {
      if (err.status === 401) {
        toast("API Key inválida ou ausente. Informe em Configurações.", "err");
      }
      renderOverviewOffline(
        err.status === 401 ? "Informe a API Key em Configurações." : err.message,
        err.status === 401 ? "Falta a API Key" : undefined
      );
    }
  }

  function renderOverviewOffline(reason = "", title = "Sem dados: Dispatcher offline") {
    const kpiDev = document.getElementById("kpi-devices");
    const kpiSt = document.getElementById("kpi-states");
    const kpiPr = document.getElementById("kpi-protocols");
    if (kpiDev) kpiDev.textContent = "—";
    if (kpiSt) kpiSt.textContent = "—";
    if (kpiPr) kpiPr.textContent = "—";

    const grid = document.getElementById("ov-devices-grid");
    if (grid) {
      grid.innerHTML = `
        <div class="col-span-full rounded-xl bg-bf-canvas/60 border border-dashed border-white/10 py-10 px-4 text-center space-y-2">
          <i class="mdi mdi-server-network-off text-3xl text-slate-500"></i>
          <p class="text-sm font-medium text-slate-300">${escHtml(title)}</p>
          <p class="text-xs text-slate-500 max-w-md mx-auto">
            ${escHtml(reason || "Inicie a Dispatcher ou ajuste o endereço em Configurações.")}
          </p>
        </div>
      `;
    }
    const tbody = document.getElementById("history-table-body");
    if (tbody) {
      tbody.innerHTML = `<tr><td colspan="3" class="px-3 py-6 text-center text-slate-500">Conecte-se à Dispatcher para ver o histórico.</td></tr>`;
    }
  }

  function updateOverviewKpis() {
    const kpiDev = document.getElementById("kpi-devices");
    const kpiSt = document.getElementById("kpi-states");
    const kpiPr = document.getElementById("kpi-protocols");
    if (kpiDev) kpiDev.textContent = String(state.devices.length);
    if (kpiSt) kpiSt.textContent = String(Object.keys(state.states).length);
    const protos = new Set(state.devices.map((d) => String(d.protocol || "").toLowerCase()).filter(Boolean));
    if (kpiPr) kpiPr.textContent = String(protos.size);
  }

  function renderOverviewDevices(flashDeviceId = null) {
    const grid = document.getElementById("ov-devices-grid");
    if (!grid) return;

    const query = (document.getElementById("ov-search")?.value || "").trim().toLowerCase();
    const protoFilter = document.getElementById("ov-proto-filter")?.value || "all";

    const mergedIds = new Set([
      ...state.devices.map((d) => d.id),
      ...Object.keys(state.states || {}),
    ]);
    const devMap = new Map(state.devices.map((d) => [d.id, d]));

    const items = Array.from(mergedIds)
      .map((id) => ({
        id,
        device: devMap.get(id) || { id, protocol: "api", config: {} },
        st: state.states[id] || null,
      }))
      .filter((item) => {
        if (query && !item.id.toLowerCase().includes(query)) return false;
        if (protoFilter !== "all" && String(item.device.protocol || "").toLowerCase() !== protoFilter) {
          return false;
        }
        return true;
      })
      .sort((a, b) => a.id.localeCompare(b.id));

    if (!items.length) {
      grid.innerHTML = `
        <div class="col-span-full rounded-xl bg-bf-canvas/60 border border-dashed border-white/10 py-10 text-center space-y-2">
          <i class="mdi mdi-chip text-3xl text-slate-500"></i>
          <p class="text-sm font-medium text-slate-300">Nenhum dispositivo encontrado</p>
          <p class="text-xs text-slate-500">Cadastre ou pareie um dispositivo na aba Dispositivos.</p>
        </div>
      `;
      return;
    }

    grid.innerHTML = items
      .map(({ id, device, st }) => {
        const payload =
          (st?.attributes && typeof st.attributes === "object" ? st.attributes : null) ||
          st?.payload ||
          st ||
          {};
        const entries = Object.entries(payload).filter(
          ([k]) => !["timestamp", "updated_at", "last_seen", "device_id"].includes(k)
        );
        const lastSeen = st?.updated_at || st?.timestamp || st?.last_seen;
        const flashCls = flashDeviceId === id ? "bf-flash" : "";

        const metricsHtml = entries.length
          ? `<div class="grid grid-cols-2 gap-2 mt-3">
              ${entries
                .slice(0, 6)
                .map(
                  ([k, v]) => `
                <div class="rounded-lg bg-bf-canvas/75 border border-white/5 px-2.5 py-2">
                  <div class="text-[10px] uppercase tracking-wider text-slate-500 truncate">${escHtml(k)}</div>
                  <div class="font-mono-tech text-sm font-semibold text-white truncate mt-0.5 tabular-nums">
                    ${escHtml(typeof v === "object" ? JSON.stringify(v) : v)}
                  </div>
                </div>
              `
                )
                .join("")}
            </div>`
          : `<div class="mt-3 rounded-lg bg-bf-canvas/55 border border-white/5 px-3 py-3 text-[11px] text-slate-500">
              Nenhum dado recebido ainda
            </div>`;

        return `
          <div class="rounded-xl bg-bf-dark/90 border border-white/10 p-4 flex flex-col justify-between hover:border-bf-blue/40 transition-colors ${flashCls}">
            <div>
              <div class="flex items-start justify-between gap-2">
                <div class="min-w-0">
                  <div class="font-mono-tech text-sm font-semibold text-white truncate">${escHtml(id)}</div>
                  <div class="text-[11px] text-slate-500 mt-0.5">
                    ${lastSeen ? `Atualizado às ${escHtml(formatTime(lastSeen))}` : entries.length ? "Último valor conhecido" : "Aguardando dados"}
                  </div>
                </div>
                ${protoBadge(device.protocol)}
              </div>
              ${metricsHtml}
            </div>

            <div class="mt-3.5 pt-2.5 border-t border-white/5 flex items-center justify-between text-[11px]">
              <button
                type="button"
                data-click="history" data-arg="${escHtml(id)}"
                class="text-sky-300 hover:text-sky-200 flex items-center gap-1"
              >
                <i class="mdi mdi-chart-line text-sm"></i> Histórico
              </button>
              <button
                type="button"
                data-click="simulate" data-arg="${escHtml(id)}"
                class="text-purple-300 hover:text-purple-200 flex items-center gap-1"
              >
                <i class="mdi mdi-send-outline text-sm"></i> Testar
              </button>
            </div>
          </div>
        `;
      })
      .join("");
  }

  function populateHistoryDeviceSelect() {
    const sel = document.getElementById("hist-device-select");
    if (!sel) return;
    const current = sel.value;
    const ids = Array.from(
      new Set([...state.devices.map((d) => d.id), ...Object.keys(state.states || {})])
    ).sort();
    sel.innerHTML =
      `<option value="">Todos dispositivos</option>` +
      ids.map((id) => `<option value="${escHtml(id)}">${escHtml(id)}</option>`).join("");
    if (ids.includes(current)) sel.value = current;
  }

  function selectHistoryDevice(deviceId) {
    const sel = document.getElementById("hist-device-select");
    if (sel) {
      sel.value = deviceId;
      loadHistory();
      sel.scrollIntoView({ behavior: "smooth", block: "center" });
    }
  }

  function prefillSimulator(deviceId) {
    const src = document.getElementById("sim-src");
    if (src) {
      document.getElementById("test-tools").open = true;
      src.value = deviceId;
      src.focus();
      src.scrollIntoView({ behavior: "smooth", block: "center" });
    }
  }

  async function loadHistory() {
    if (!window.BifrostAPI.status.online) return;
    const deviceId = document.getElementById("hist-device-select")?.value || "";
    const limit = Number(document.getElementById("hist-limit-select")?.value || 50);

    try {
      const rows = await window.BifrostAPI.getHistory(deviceId, limit);
      state.history = Array.isArray(rows) ? rows : [];
      populateHistoryFieldSelect();
      renderHistoryTable();
      renderHistoryChart();
    } catch (err) {
      const tbody = document.getElementById("history-table-body");
      if (tbody) {
        tbody.innerHTML = `<tr><td colspan="3" class="px-3 py-5 text-center text-red-300">${escHtml(err.message)}</td></tr>`;
      }
    }
  }

  function populateHistoryFieldSelect() {
    const sel = document.getElementById("hist-field-select");
    if (!sel) return;
    const prev = sel.value;
    const numericFields = new Set();

    state.history.forEach((row) => {
      const p = typeof row.payload === "string" ? safeJsonParse(row.payload) : row.payload;
      if (p && typeof p === "object") {
        Object.entries(p).forEach(([k, v]) => {
          if (typeof v === "number" && Number.isFinite(v)) numericFields.add(k);
        });
      }
    });

    const fields = Array.from(numericFields).sort();
    sel.innerHTML =
      `<option value="">Campo gráfico…</option>` +
      fields.map((f) => `<option value="${escHtml(f)}">${escHtml(f)}</option>`).join("");

    if (fields.includes(prev)) sel.value = prev;
    else if (fields.length > 0) sel.value = fields[0];
  }

  function safeJsonParse(str) {
    try {
      return JSON.parse(str);
    } catch {
      return null;
    }
  }

  function renderHistoryTable() {
    const tbody = document.getElementById("history-table-body");
    if (!tbody) return;
    if (!state.history.length) {
      tbody.innerHTML = `<tr><td colspan="3" class="px-3 py-6 text-center text-slate-500">Nenhum registro encontrado no histórico.</td></tr>`;
      return;
    }

    tbody.innerHTML = state.history
      .slice(0, 60)
      .map((row) => {
        const ts = row.timestamp || row.created_at || row.ts;
        const dev = row.device_id || row.src || "—";
        const payloadStr =
          typeof row.payload === "string" ? row.payload : JSON.stringify(row.payload ?? {});
        return `
          <tr class="hover:bg-white/5">
            <td class="px-3 py-2 font-mono-tech text-[11px] text-slate-400 whitespace-nowrap tabular-nums">${escHtml(formatTime(ts))}</td>
            <td class="px-3 py-2 font-mono-tech text-[11px] text-sky-300 whitespace-nowrap">${escHtml(dev)}</td>
            <td class="px-3 py-2 font-mono-tech text-[11px] text-slate-200 break-all">${escHtml(payloadStr)}</td>
          </tr>
        `;
      })
      .join("");
  }

  function renderHistoryChart() {
    const canvas = document.getElementById("history-chart");
    const emptyEl = document.getElementById("history-chart-empty");
    const field = document.getElementById("hist-field-select")?.value || "";
    if (!canvas) return;

    if (state.historyChart) {
      state.historyChart.destroy();
      state.historyChart = null;
    }

    const device = document.getElementById("hist-device-select")?.value;
    const emptyText = document.getElementById("history-chart-empty-text");
    if (emptyText) {
      emptyText.textContent = device ? "Nenhum valor numérico para mostrar" : "Escolha um dispositivo para ver o gráfico";
    }
    if (!device || !field || !state.history.length || typeof Chart === "undefined") {
      if (emptyEl) emptyEl.classList.remove("hidden");
      return;
    }

    const points = [...state.history]
      .reverse()
      .map((row) => {
        const p = typeof row.payload === "string" ? safeJsonParse(row.payload) : row.payload;
        const val = p && typeof p === "object" ? p[field] : null;
        if (typeof val !== "number" || !Number.isFinite(val)) return null;
        return {
          label: formatTime(row.timestamp || row.created_at || row.ts),
          value: val,
        };
      })
      .filter(Boolean);

    if (!points.length) {
      if (emptyEl) emptyEl.classList.remove("hidden");
      return;
    }
    if (emptyEl) emptyEl.classList.add("hidden");

    const ctx = canvas.getContext("2d");
    const grad = ctx.createLinearGradient(0, 0, 0, 210);
    grad.addColorStop(0, "rgba(52, 152, 219, 0.36)");
    grad.addColorStop(1, "rgba(155, 89, 182, 0.02)");

    state.historyChart = new Chart(ctx, {
      type: "line",
      data: {
        labels: points.map((p) => p.label),
        datasets: [
          {
            label: field,
            data: points.map((p) => p.value),
            borderColor: "#3498DB",
            backgroundColor: grad,
            borderWidth: 2,
            pointRadius: points.length > 35 ? 0 : 3,
            pointBackgroundColor: "#9B59B6",
            tension: 0.3,
            fill: true,
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: {
          legend: { display: false },
          tooltip: {
            backgroundColor: "#1A2530",
            borderColor: "#364B66",
            borderWidth: 1,
            titleColor: "#ECF0F1",
            bodyColor: "#6CC2F5",
          },
        },
        scales: {
          x: {
            ticks: { color: "#7F8C8D", maxTicksLimit: 7, font: { size: 10 } },
            grid: { color: "rgba(255,255,255,0.04)" },
          },
          y: {
            ticks: { color: "#7F8C8D", font: { size: 10 } },
            grid: { color: "rgba(255,255,255,0.06)" },
          },
        },
      },
    });
  }

  async function submitSimulator(event) {
    event.preventDefault();
    const src = document.getElementById("sim-src")?.value.trim();
    const dst = document.getElementById("sim-dst")?.value.trim() || null;
    const type = document.getElementById("sim-type")?.value || "data";
    const token = document.getElementById("sim-token")?.value.trim() || null;
    const rawPayload = document.getElementById("sim-payload")?.value || "{}";
    const feedback = document.getElementById("sim-feedback");

    let payload;
    try {
      payload = JSON.parse(rawPayload);
      if (typeof payload !== "object" || payload === null || Array.isArray(payload)) {
        throw new Error("Payload deve ser um objeto JSON.");
      }
    } catch (err) {
      if (feedback) feedback.textContent = `JSON inválido: ${err.message}`;
      toast(`Payload JSON inválido: ${err.message}`, "err");
      return;
    }

    try {
      const res = await window.BifrostAPI.sendMessage({
        v: 1,
        src,
        dst,
        type,
        payload,
        token,
      });
      if (feedback) feedback.textContent = `Enviado (${res?.status || "queued"})`;
      toast(`Mensagem enfileirada de '${src}' (${type}).`, "ok");
    } catch (err) {
      if (feedback) feedback.textContent = err.message;
      toast(`Falha ao enviar: ${err.message}`, "err");
    }
  }

  function pushLiveFeed(eventName, data) {
    state.liveFeed.unshift({ event: eventName, data, ts: Date.now() });
    if (state.liveFeed.length > 60) state.liveFeed.pop();
    renderLiveFeed();
  }

  function renderLiveFeed() {
    const el = document.getElementById("ov-live-feed");
    if (!el) return;
    if (!state.liveFeed.length) {
      el.innerHTML = `<p class="text-slate-500">Aguardando eventos em tempo real…</p>`;
      return;
    }
    const colorMap = {
      message: "text-sky-300",
      state_changed: "text-emerald-300",
      device_discovered: "text-purple-300",
      device_unregistered: "text-amber-300",
      auth_failed: "text-red-400",
      debug: "text-indigo-300",
    };
    el.innerHTML = state.liveFeed
      .slice(0, 30)
      .map(
        (item) => `
        <div class="flex items-start gap-2 border-b border-white/5 pb-1">
          <span class="text-slate-500 shrink-0 tabular-nums">${escHtml(formatTime(item.ts))}</span>
          <span class="${colorMap[item.event] || "text-slate-300"} font-semibold shrink-0">${escHtml(item.event)}</span>
          <span class="text-slate-300 break-all">${escHtml(JSON.stringify(item.data))}</span>
        </div>
      `
      )
      .join("");
  }

  function clearLiveFeed() {
    state.liveFeed = [];
    renderLiveFeed();
  }

  // =========================================================================
  // VISÃO 2: DISPOSITIVOS & ONBOARDING (CRUD + PAIRING + ALERTAS)
  // =========================================================================
  async function loadDevicesView() {
    renderSecurityAlerts();
    if (!window.BifrostAPI.status.online) {
      const tbody = document.getElementById("devices-table-body");
      if (tbody) {
        tbody.innerHTML = `<tr><td colspan="4" class="px-4 py-8 text-center text-slate-500">Dispatcher offline. Conecte-se para gerenciar dispositivos.</td></tr>`;
      }
      return;
    }

    try {
      const [devices, pairing, pending] = await Promise.all([
        window.BifrostAPI.getDevices(),
        window.BifrostAPI.getPairingStatus(),
        window.BifrostAPI.getPendingDevices(),
      ]);
      state.devices = Array.isArray(devices) ? devices : [];
      state.pending = Array.isArray(pending) ? pending : [];
      applyPairingState(pairing);
      renderDevicesTable();
      renderPendingList();
      updateNavBadge();
    } catch (err) {
      toast(`Erro ao carregar dispositivos: ${err.message}`, "err");
    }
  }

  function applyPairingState(pairingData) {
    clearInterval(state.pairing.timerId);
    const enabled = Boolean(pairingData?.enabled);
    const remaining = Math.max(0, Math.round(Number(pairingData?.remaining_seconds || 0)));
    state.pairing.enabled = enabled && remaining > 0;
    state.pairing.remaining_seconds = state.pairing.enabled ? remaining : 0;

    updatePairingUI();
    if (state.pairing.enabled) {
      state.pairing.timerId = setInterval(() => {
        state.pairing.remaining_seconds = Math.max(0, state.pairing.remaining_seconds - 1);
        if (state.pairing.remaining_seconds <= 0) {
          state.pairing.enabled = false;
          clearInterval(state.pairing.timerId);
        }
        updatePairingUI();
      }, 1000);
    }
  }

  function updatePairingUI() {
    const active = state.pairing.enabled;
    const secs = state.pairing.remaining_seconds;

    // Chip global na topbar
    const chip = document.getElementById("topbar-pairing-chip");
    const chipTimer = document.getElementById("topbar-pairing-timer");
    if (chip && chipTimer) {
      if (active) {
        chip.classList.remove("hidden");
        chip.classList.add("flex");
        chipTimer.textContent = `${secs}s`;
      } else {
        chip.classList.add("hidden");
        chip.classList.remove("flex");
      }
    }

    // Painel na visão Dispositivos
    const pill = document.getElementById("pairing-status-pill");
    const btn = document.getElementById("pairing-toggle-btn");
    const btnLabel = document.getElementById("pairing-btn-label");
    const iconWrap = document.getElementById("pairing-icon-wrap");
    if (pill) {
      if (active) {
        pill.className =
          "text-[11px] font-semibold px-2.5 py-0.5 rounded-full bg-bf-blue/20 text-sky-300 border border-bf-blue/50 font-mono-tech tabular-nums";
        pill.textContent = `ATIVO · ${secs}s restantes`;
      } else {
        pill.className =
          "text-[11px] font-semibold px-2 py-0.5 rounded-full bg-white/10 text-slate-300";
        pill.textContent = "Inativo";
      }
    }
    if (iconWrap) {
      iconWrap.className = active
        ? "w-11 h-11 rounded-xl bg-bf-blue/20 border border-bf-blue/50 flex items-center justify-center shrink-0 bf-pulse-pairing"
        : "w-11 h-11 rounded-xl bg-bf-elevated border border-white/10 flex items-center justify-center shrink-0";
    }
    if (btn && btnLabel) {
      if (active) {
        btn.className =
          "bf-btn-danger px-4 py-2 rounded-lg text-xs font-semibold flex items-center gap-2";
        btnLabel.textContent = "Parar pareamento";
      } else {
        btn.className =
          "bf-btn-primary px-4 py-2 rounded-lg text-xs font-semibold flex items-center gap-2";
        btnLabel.textContent = "Ativar pareamento";
      }
    }
  }

  function setPairingFeedback(message, tone = "warn") {
    const el = document.getElementById("pairing-feedback");
    if (!el) return;
    if (!message) {
      el.classList.add("hidden");
      el.textContent = "";
      return;
    }
    const cls =
      tone === "err"
        ? "mt-2 text-xs text-red-200 bg-red-500/12 border border-red-500/35 rounded-lg px-2.5 py-1.5 flex items-center gap-1.5"
        : "mt-2 text-xs text-amber-200 bg-amber-500/12 border border-amber-500/35 rounded-lg px-2.5 py-1.5 flex items-center gap-1.5";
    el.className = cls;
    el.innerHTML = `<i class="mdi ${tone === "err" ? "mdi-alert-circle-outline text-red-400" : "mdi-lan-disconnect text-amber-400"} text-sm shrink-0"></i><span>${escHtml(message)}</span>`;
  }

  async function togglePairing() {
    setPairingFeedback("");
    const ttl = Number(document.getElementById("pairing-ttl-select")?.value || 120);
    const nextEnabled = !state.pairing.enabled;

    if (!window.BifrostAPI.status.online) {
      const { url } = window.BifrostAPI.getConfig();
      const msg = `Dispatcher offline (${url}). Conecte-se antes de ativar o pareamento.`;
      setPairingFeedback(msg, "warn");
      toast(msg, "warn");
      return;
    }

    try {
      const res = await window.BifrostAPI.setPairingStatus(nextEnabled, ttl);
      applyPairingState(res);
      toast(
        nextEnabled
          ? `Pareamento ativado por ${res.remaining_seconds || ttl}s.`
          : "Pareamento desativado.",
        nextEnabled ? "ok" : "info"
      );
    } catch (err) {
      const msg = err.message || "Falha ao alternar o Modo Pairing.";
      setPairingFeedback(msg, "err");
      toast(`Falha ao alternar Pairing: ${msg}`, "err");
    }
  }

  async function loadPending() {
    if (!window.BifrostAPI.status.online) return;
    try {
      const pending = await window.BifrostAPI.getPendingDevices();
      state.pending = Array.isArray(pending) ? pending : [];
      renderPendingList();
      updateNavBadge();
    } catch (err) {
      toast(`Erro ao consultar pendentes: ${err.message}`, "err");
    }
  }

  function renderPendingList() {
    const list = document.getElementById("pending-list");
    const badge = document.getElementById("pending-count-badge");
    if (badge) badge.textContent = String(state.pending.length);
    if (!list) return;

    if (!state.pending.length) {
      list.innerHTML = `
        <div class="rounded-xl bg-bf-canvas/60 border border-dashed border-white/10 py-8 text-center text-xs text-slate-500">
          <i class="mdi mdi-radar text-2xl block mb-1.5 opacity-50"></i>
          Nada aguardando. Ative o pareamento para encontrar dispositivos novos.
        </div>
      `;
      return;
    }

    list.innerHTML = state.pending
      .map((item) => {
        const devId = item.device_id || item.id || "desconhecido";
        const proto = item.protocol || "mqtt";
        const cfgStr = JSON.stringify(item.suggested_config || {});
        return `
          <div class="rounded-xl bg-bf-dark/90 border border-bf-blue/35 p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div class="min-w-0">
              <div class="flex items-center gap-2 flex-wrap">
                <span class="font-mono-tech text-sm font-semibold text-white">${escHtml(devId)}</span>
                ${protoBadge(proto)}
              </div>
              <div class="font-mono-tech text-[11px] text-slate-400 truncate mt-1" title="${escHtml(cfgStr)}">
                configuração sugerida: ${escHtml(cfgStr)}
              </div>
            </div>
            <div class="flex items-center gap-2 shrink-0">
              <button
                type="button"
                data-click="approve" data-arg="${escHtml(devId)}"
                class="bf-btn-primary px-3 py-1.5 rounded-lg text-xs flex items-center gap-1.5"
              >
                <i class="mdi mdi-check-decagram-outline text-sm"></i>
                Aprovar
              </button>
              <button
                type="button"
                data-click="reject" data-arg="${escHtml(devId)}"
                class="bf-btn-danger px-2.5 py-1.5 rounded-lg text-xs"
                title="Descartar pendente" aria-label="Descartar pendente"
              >
                <i class="mdi mdi-close"></i>
              </button>
            </div>
          </div>
        `;
      })
      .join("");
  }

  function openApproveModal(deviceId) {
    const item = state.pending.find((p) => (p.device_id || p.id) === deviceId);
    const proto = (item?.protocol || "mqtt").toLowerCase();
    const cfg = JSON.stringify(item?.suggested_config || {}, null, 2);

    openModal(
      `Aprovar ${deviceId}`,
      `
      <form data-submit="approve" data-arg="${escHtml(deviceId)}" class="space-y-4">
        <p class="text-xs text-slate-400">
          Ao aprovar, a Dispatcher gera o token do dispositivo e o envia pelo mesmo protocolo em que ele apareceu.
        </p>
        <div>
          <label class="block text-xs font-medium text-slate-300 mb-1">Protocolo</label>
          <select id="approve-proto" class="bf-select w-full px-3 py-2 text-xs">
            <option value="mqtt" ${proto === "mqtt" ? "selected" : ""}>MQTT</option>
            <option value="espnow" ${proto === "espnow" ? "selected" : ""}>ESP-NOW</option>
            <option value="lora" ${proto === "lora" ? "selected" : ""}>LoRa</option>
          </select>
        </div>
        <div>
          <label class="block text-xs font-medium text-slate-300 mb-1">Endereço (JSON): "address" ou "topic_out"</label>
          <textarea id="approve-config" rows="4" class="bf-textarea w-full px-3 py-2 text-xs font-mono-tech">${escHtml(cfg)}</textarea>
        </div>
        <div class="flex justify-end gap-2 pt-2">
          <button type="button" data-click="close" class="bf-btn-secondary px-3.5 py-2 rounded-lg text-xs">Cancelar</button>
          <button type="submit" class="bf-btn-primary px-4 py-2 rounded-lg text-xs">Aprovar e enviar token</button>
        </div>
      </form>
      `
    );
  }

  async function confirmApprove(event, deviceId) {
    event.preventDefault();
    const protocol = document.getElementById("approve-proto")?.value;
    const rawCfg = document.getElementById("approve-config")?.value || "{}";
    let config;
    try {
      config = JSON.parse(rawCfg);
    } catch (err) {
      toast(`Config JSON inválida: ${err.message}`, "err");
      return;
    }
    try {
      const res = await window.BifrostAPI.approvePending(deviceId, { protocol, config });
      closeModal();
      showOneTimeTokenModal(deviceId, res.token, "Dispositivo aprovado e provisionado!");
      await loadDevicesView();
    } catch (err) {
      toast(`Falha ao aprovar: ${err.message}`, "err");
    }
  }

  async function rejectPending(deviceId) {
    try {
      await window.BifrostAPI.rejectPending(deviceId);
      state.pending = state.pending.filter((p) => (p.device_id || p.id) !== deviceId);
      renderPendingList();
      updateNavBadge();
      toast(`Pendente '${deviceId}' descartado.`, "info");
    } catch (err) {
      toast(`Erro ao descartar: ${err.message}`, "err");
    }
  }

  function pushSecurityAlert(kind, data) {
    state.securityAlerts.unshift({ kind, data, ts: Date.now() });
    if (state.securityAlerts.length > 30) state.securityAlerts.pop();
    renderSecurityAlerts();
    updateNavBadge();
  }

  function renderSecurityAlerts() {
    const el = document.getElementById("security-alerts-list");
    if (!el) return;
    if (!state.securityAlerts.length) {
      el.innerHTML = `
        <div class="rounded-xl bg-bf-canvas/60 border border-white/5 py-8 text-center text-xs text-slate-500">
          <i class="mdi mdi-shield-check-outline text-2xl text-emerald-400/60 block mb-1.5"></i>
          Nenhum alerta.
        </div>
      `;
      return;
    }

    el.innerHTML = state.securityAlerts
      .map((al) => {
        const isAuth = al.kind === "auth_failed";
        const src = al.data?.envelope?.src || al.data?.device_id || al.data?.src || "desconhecido";
        const proto = al.data?.protocol || "";
        const reasons = { missing_token: "sem token", invalid_token: "token inválido" };
        const label = isAuth ? `Acesso negado: ${reasons[al.data?.reason] || "falha de autenticação"}` : "Não cadastrado";
        return `
          <div class="rounded-xl px-3.5 py-2.5 border ${isAuth ? "bg-red-500/10 border-red-500/35" : "bg-amber-500/10 border-amber-500/35"} flex items-start justify-between gap-2">
            <div class="min-w-0">
              <div class="flex items-center gap-2">
                <i class="mdi ${isAuth ? "mdi-lock-alert-outline text-red-400" : "mdi-help-network-outline text-amber-400"} text-sm"></i>
                <span class="font-mono-tech text-xs font-semibold text-white">${escHtml(src)}</span>
                <span class="text-[10px] uppercase font-semibold ${isAuth ? "text-red-300" : "text-amber-300"}">${escHtml(label)}</span>
              </div>
              <p class="text-[11px] text-slate-400 mt-0.5">
                ${proto ? `Via ${escHtml(proto)} · ` : ""}${escHtml(formatTime(al.ts))}
              </p>
            </div>
          </div>
        `;
      })
      .join("");
  }

  function clearSecurityAlerts() {
    state.securityAlerts = [];
    renderSecurityAlerts();
    updateNavBadge();
  }

  function renderDevicesTable() {
    const tbody = document.getElementById("devices-table-body");
    if (!tbody) return;
    const query = (document.getElementById("dev-search")?.value || "").trim().toLowerCase();
    const filtered = state.devices.filter(
      (d) =>
        !query ||
        String(d.id || "").toLowerCase().includes(query) ||
        String(d.protocol || "").toLowerCase().includes(query)
    );

    if (!filtered.length) {
      tbody.innerHTML = `<tr><td colspan="4" class="px-4 py-8 text-center text-slate-500">Nenhum dispositivo cadastrado.</td></tr>`;
      return;
    }

    tbody.innerHTML = filtered
      .map((dev) => {
        const cfgStr = JSON.stringify(dev.config || {});
        return `
          <tr class="hover:bg-white/5">
            <td class="px-4 py-3 font-mono-tech font-semibold text-white whitespace-nowrap">${escHtml(dev.id)}</td>
            <td class="px-4 py-3 whitespace-nowrap">${protoBadge(dev.protocol)}</td>
            <td class="px-4 py-3 font-mono-tech text-[11px] text-slate-300 break-all">${escHtml(cfgStr)}</td>
            <td class="px-4 py-3 text-right whitespace-nowrap space-x-1.5">
              <button
                type="button"
                data-click="edit" data-arg="${escHtml(dev.id)}"
                class="bf-btn-secondary px-2.5 py-1.5 rounded-lg text-xs"
                title="Editar dispositivo" aria-label="Editar dispositivo"
              >
                <i class="mdi mdi-pencil-outline"></i>
              </button>
              <button
                type="button"
                data-click="delete" data-arg="${escHtml(dev.id)}"
                class="bf-btn-danger px-2.5 py-1.5 rounded-lg text-xs"
                title="Remover dispositivo" aria-label="Remover dispositivo"
              >
                <i class="mdi mdi-trash-can-outline"></i>
              </button>
            </td>
          </tr>
        `;
      })
      .join("");
  }

  function openDeviceModal(editDeviceId = null) {
    const existing = editDeviceId ? state.devices.find((d) => d.id === editDeviceId) : null;
    const isEdit = Boolean(existing);
    const proto = (existing?.protocol || "mqtt").toLowerCase();
    const cfg = JSON.stringify(
      existing?.config || { topic_out: "bifrost/sensor_01/cmd" },
      null,
      2
    );

    openModal(
      isEdit ? `Editar Dispositivo · ${existing.id}` : "Cadastrar Novo Dispositivo",
      `
      <form data-submit="device" data-arg="${escHtml(isEdit ? existing.id : "")}" class="space-y-4">
        <div>
          <label for="dev-modal-id" class="block text-xs font-medium text-slate-300 mb-1">Nome (ID) *</label>
          <input
            id="dev-modal-id"
            type="text"
            required
            value="${escHtml(existing?.id || "")}"
            ${isEdit ? "disabled" : ""}
            placeholder="ex: esp32_estufa_01"
            class="bf-input w-full px-3 py-2 text-xs font-mono-tech ${isEdit ? "opacity-60" : ""}"
          />
        </div>
        <div>
          <label for="dev-modal-proto" class="block text-xs font-medium text-slate-300 mb-1">Protocolo *</label>
          <select id="dev-modal-proto" data-change="protocol" class="bf-select w-full px-3 py-2 text-xs">
            <option value="mqtt" ${proto === "mqtt" ? "selected" : ""}>MQTT</option>
            <option value="espnow" ${proto === "espnow" ? "selected" : ""}>ESP-NOW</option>
            <option value="lora" ${proto === "lora" ? "selected" : ""}>LoRa</option>
          </select>
        </div>
        <div>
          <label for="dev-modal-config" class="block text-xs font-medium text-slate-300 mb-1">Endereço (JSON)</label>
          <textarea id="dev-modal-config" rows="4" class="bf-textarea w-full px-3 py-2 text-xs font-mono-tech">${escHtml(cfg)}</textarea>
          <p class="text-[11px] text-slate-500 mt-1">
            MQTT: <span class="font-mono-tech">{"topic_out": "..."}</span> · ESP-NOW: <span class="font-mono-tech">{"address": "AA:BB:..."}</span> · LoRa: <span class="font-mono-tech">{"address": 12}</span>
          </p>
        </div>
        <div class="flex justify-end gap-2 pt-2">
          <button type="button" data-click="close" class="bf-btn-secondary px-3.5 py-2 rounded-lg text-xs">Cancelar</button>
          <button type="submit" class="bf-btn-primary px-4 py-2 rounded-lg text-xs">
            ${isEdit ? "Salvar Alterações" : "Cadastrar e gerar token"}
          </button>
        </div>
      </form>
      `
    );
  }

  function applyProtocolConfigHint() {
    const proto = document.getElementById("dev-modal-proto")?.value;
    const id = document.getElementById("dev-modal-id")?.value.trim() || "node_01";
    const area = document.getElementById("dev-modal-config");
    if (!area || document.getElementById("dev-modal-id")?.disabled) return;
    const presets = {
      mqtt: { topic_out: `bifrost/${id}/cmd` },
      espnow: { address: "AA:BB:CC:DD:EE:FF" },
      lora: { address: 10 },
    };
    if (presets[proto]) {
      area.value = JSON.stringify(presets[proto], null, 2);
    }
  }

  async function submitDeviceModal(event, editDeviceId) {
    event.preventDefault();
    const id = editDeviceId || document.getElementById("dev-modal-id")?.value.trim();
    const protocol = document.getElementById("dev-modal-proto")?.value;
    const rawCfg = document.getElementById("dev-modal-config")?.value || "{}";
    let config;
    try {
      config = JSON.parse(rawCfg);
    } catch (err) {
      toast(`Config JSON inválida: ${err.message}`, "err");
      return;
    }

    try {
      if (editDeviceId) {
        await window.BifrostAPI.updateDevice(editDeviceId, { protocol, config });
        closeModal();
        toast(`Dispositivo '${editDeviceId}' atualizado.`, "ok");
      } else {
        // POST /devices sobrescreve um ID existente e troca o token dele
        const current = await window.BifrostAPI.getDevices();
        if (current.some((d) => d.id === id)) {
          toast(`Já existe um dispositivo '${id}'. Use editar.`, "warn");
          return;
        }
        const res = await window.BifrostAPI.createDevice({ id, protocol, config });
        closeModal();
        showOneTimeTokenModal(id, res.token, "Dispositivo cadastrado com sucesso!");
      }
      await loadDevicesView();
    } catch (err) {
      toast(`Erro ao salvar dispositivo: ${err.message}`, "err");
    }
  }

  function showOneTimeTokenModal(deviceId, token, heading) {
    openModal(
      "Token do dispositivo (aparece só agora)",
      `
      <div class="space-y-4">
        <div class="rounded-xl bg-amber-500/10 border border-amber-500/35 p-3.5 flex items-start gap-2.5 text-xs text-amber-200">
          <i class="mdi mdi-key-alert-outline text-lg text-amber-400 shrink-0"></i>
          <div>
            <p class="font-semibold">${escHtml(heading)}</p>
            <p class="text-amber-200/80 mt-0.5">
              Copie e grave este token no firmware de
              <span class="font-mono-tech text-white">${escHtml(deviceId)}</span> agora. Ele não será exibido novamente.
            </p>
          </div>
        </div>

        <div class="rounded-xl bg-bf-canvas border border-bf-blue/40 p-3 flex items-center justify-between gap-2">
          <code id="bf-token" class="font-mono-tech text-xs text-sky-300 break-all select-all">${escHtml(token || "—")}</code>
          <button
            type="button"
            data-click="copyToken"
            class="bf-btn-primary px-3 py-1.5 rounded-lg text-xs shrink-0 flex items-center gap-1"
          >
            <i class="mdi mdi-content-copy text-sm"></i>
            Copiar
          </button>
        </div>

        <div class="flex justify-end">
          <button type="button" data-click="close" class="bf-btn-secondary px-4 py-2 rounded-lg text-xs">
            Já copiei
          </button>
        </div>
      </div>
      `,
      { locked: true }
    );
  }

  async function deleteDevice(deviceId) {
    if (!window.confirm(`Remover o dispositivo '${deviceId}'? Ele deixa de ser aceito.`)) return;
    try {
      await window.BifrostAPI.deleteDevice(deviceId);
      toast(`Dispositivo '${deviceId}' removido.`, "ok");
      await loadDevicesView();
    } catch (err) {
      toast(`Erro ao remover dispositivo: ${err.message}`, "err");
    }
  }

  // =========================================================================
  // VISÃO 4: CONFIGURAÇÕES & CONEXÃO
  // =========================================================================
  function initSettingsView() {
    const { url, apiKey } = window.BifrostAPI.getConfig();
    const urlInput = document.getElementById("cfg-url");
    const keyInput = document.getElementById("cfg-apikey");
    if (urlInput) urlInput.value = url;
    if (keyInput) keyInput.value = apiKey;
    renderSettingsDiagnostics(window.BifrostAPI.status);
  }

  function renderSettingsDiagnostics(status) {
    const restPill = document.getElementById("diag-rest-pill");
    const restSys = document.getElementById("diag-rest-system");
    const restChk = document.getElementById("diag-rest-checked");
    const restErr = document.getElementById("diag-rest-error");
    const wsPill = document.getElementById("diag-ws-pill");
    const wsCnt = document.getElementById("diag-ws-count");

    if (restPill) {
      restPill.className = status.online
        ? "text-xs font-semibold px-2.5 py-0.5 rounded-full bg-emerald-500/15 text-emerald-300 border border-emerald-500/35"
        : "text-xs font-semibold px-2.5 py-0.5 rounded-full bg-amber-500/15 text-amber-300 border border-amber-500/35";
      restPill.textContent = status.online ? "Online" : "Offline";
    }
    if (restSys) restSys.textContent = status.system || "—";
    if (restChk) restChk.textContent = formatTime(status.lastCheckedAt);
    if (restErr) restErr.textContent = status.lastError || "OK";

    if (wsPill) {
      const clsMap = {
        connected: "bg-emerald-500/15 text-emerald-300 border border-emerald-500/35",
        connecting: "bg-sky-500/15 text-sky-300 border border-sky-500/35",
        unauthorized: "bg-red-500/15 text-red-300 border border-red-500/35",
        disconnected: "bg-white/10 text-slate-400",
      };
      wsPill.className = `text-xs font-semibold px-2.5 py-0.5 rounded-full ${clsMap[status.wsState] || clsMap.disconnected}`;
      wsPill.textContent = status.wsState;
    }
    if (wsCnt) wsCnt.textContent = String(status.eventCount || 0);
  }

  function toggleApiKeyVisibility() {
    const input = document.getElementById("cfg-apikey");
    const eye = document.getElementById("cfg-apikey-eye");
    if (!input || !eye) return;
    const hidden = input.type === "password";
    input.type = hidden ? "text" : "password";
    eye.className = hidden ? "mdi mdi-eye-off-outline text-base" : "mdi mdi-eye-outline text-base";
  }

  async function saveSettings(event) {
    event.preventDefault();
    const url = document.getElementById("cfg-url")?.value.trim();
    const apiKey = document.getElementById("cfg-apikey")?.value.trim() || "";
    const res = await window.BifrostAPI.setConfig({ url, apiKey });
    if (res?.ok) {
      toast(`Conectado à Dispatcher em ${url}!`, "ok");
    } else {
      toast(res?.error?.message || "Configuração salva, mas Dispatcher está offline.", "warn");
    }
  }

  async function testSettingsConnection() {
    const url = document.getElementById("cfg-url")?.value.trim();
    const apiKey = document.getElementById("cfg-apikey")?.value.trim() || "";
    const res = await window.BifrostAPI.setConfig({ url, apiKey });
    if (res.ok) {
      toast(`Conexão OK: ${res.data?.system || "Bifrost Dispatcher"}`, "ok");
    } else {
      toast(`Sem conexão: ${res.error?.message || "indisponível"}`, "err");
    }
  }

  function resetSettings() {
    const defaults = window.BIFROST_DEFAULTS || {
      dispatcherUrl: "http://localhost:8000",
      apiKey: "",
    };
    window.BifrostAPI.setConfig({ url: defaults.dispatcherUrl, apiKey: defaults.apiKey });
    initSettingsView();
    toast("Configurações restauradas para o padrão.", "info");
  }

  // --- Eventos WebSocket /events ---
  function bindWebSocketEvents() {
    window.BifrostAPI.on("status_changed", updateConnectionUI);

    // Recarrega automaticamente a visão ativa quando a Dispatcher transita de offline -> online
    window.BifrostAPI.on("online", () => {
      if (state.activeView !== "settings") {
        initActiveView();
      }
    });

    window.BifrostAPI.on("ws_any", ({ event, data }) => {
      pushLiveFeed(event, data);
    });

    window.BifrostAPI.on("ws:state_changed", (data) => {
      const devId = data?.device_id;
      if (devId && data.new_state) {
        state.states[devId] = { ...data.new_state, updated_at: Date.now() };
        if (state.activeView === "overview") {
          updateOverviewKpis();
          renderOverviewDevices(devId);
        }
      }
    });

    window.BifrostAPI.on("ws:device_discovered", (data) => {
      const devId = data?.device_id || data?.id || data?.envelope?.src;
      if (devId) {
        state.pending = state.pending.filter((p) => (p.device_id || p.id) !== devId);
        state.pending.unshift({
          device_id: devId,
          protocol: data?.protocol || "mqtt",
          suggested_config: data?.suggested_config || {},
        });
        renderPendingList();
        updateNavBadge();
        toast(`Novo dispositivo descoberto: ${devId}`, "info");
      }
    });

    window.BifrostAPI.on("ws:auth_failed", (data) => {
      pushSecurityAlert("auth_failed", data);
      toast(`Falha de autenticação: ${data?.envelope?.src || data?.src || "dispositivo"}`, "err");
    });

    window.BifrostAPI.on("ws:device_unregistered", (data) => {
      pushSecurityAlert("device_unregistered", data);
    });

    window.BifrostAPI.on("ws:debug", (data) => {
      if (window.BifrostFlowEditor?.onDebugEvent) {
        window.BifrostFlowEditor.onDebugEvent(data);
      }
    });
  }

  // IDs vêm de dispositivos (hostis): nunca interpolar em onclick=, usar data-*
  function delegate(type, actions) {
    document.addEventListener(type, (evt) => {
      const el = evt.target.closest?.(`[data-${type}]`);
      const action = el && actions[el.getAttribute(`data-${type}`)];
      if (action) action(el.dataset.arg, evt);
    });
  }
  delegate("click", {
    history: selectHistoryDevice,
    simulate: prefillSimulator,
    approve: openApproveModal,
    reject: rejectPending,
    edit: openDeviceModal,
    delete: deleteDevice,
    close: closeModal,
    copyToken: () => copyText(document.getElementById("bf-token").textContent, "Token copiado"),
  });
  delegate("submit", {
    approve: (id, evt) => confirmApprove(evt, id),
    device: (id, evt) => submitDeviceModal(evt, id || null),
  });
  delegate("change", { protocol: applyProtocolConfigHint });
  document.addEventListener("keydown", (evt) => {
    if (evt.key === "Escape") dismissModal();
  });

  // --- Bootstrap ---
  document.addEventListener("DOMContentLoaded", async () => {
    bindWebSocketEvents();
    syncNavUI(detectActiveView());
    await window.BifrostAPI.startPolling();
    // Quando online, o evento "online" já carregou a visão (exceto Configurações)
    if (!window.BifrostAPI.status.online || state.activeView === "settings") {
      await initActiveView();
    }

    // Sincroniza quando HTMX troca de visão
    document.body.addEventListener("htmx:afterSwap", (evt) => {
      if (evt.detail?.target?.id === "view-container") {
        initActiveView();
      }
    });
  });

  // API pública para handlers inline nos templates (somente conteúdo estático)
  window.BifrostApp = {
    toast,
    openModal,
    closeModal,
    dismissModal,
    toggleSidebar,
    copyText,
    refreshCurrentView,
    retryConnection,
    renderOverviewDevices,
    loadHistory,
    renderHistoryChart,
    submitSimulator,
    clearLiveFeed,
    togglePairing,
    loadPending,
    clearSecurityAlerts,
    renderDevicesTable,
    openDeviceModal,
    toggleApiKeyVisibility,
    saveSettings,
    testSettingsConnection,
    resetSettings,
  };
})();
